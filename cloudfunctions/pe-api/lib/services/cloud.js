/**
 * services/cloud.js —— 云函数调用适配层
 *
 * 把 { action, payload, token } 发给云函数 pe-api，并把返回值规范成
 * { code, message, data }。页面与 services/api.js 无需感知云开发细节。
 *
 * 登录态处理：
 *   - 每次调用自动带上 services/session.js 里的访问令牌；
 *   - 访问令牌 2 小时，过期收到 3001 时先用刷新令牌静默续期并重试一次，
 *     续期也失败才清除会话并回登录页（说明书 3.1 + 体验兜底）；
 *   - 同一时间只触发一次跳转与一次续期，避免并发请求放大。
 */

const config = require('./config');
const session = require('./session');

let redirectingAt = 0;
let refreshing = null;

/**
 * 页面来回切换时同一个只读接口会被反复请求（onShow 每次都会 load），
 * 这里做一层 5 秒的内存缓存 + 同请求合并：
 *   · 只缓存白名单里的只读 action，且只缓存成功结果；
 *   · 任何写操作（答题、保存、注册…）都会清空缓存，保证「写完立刻看到新数据」；
 *   · 同一时刻重复的相同请求共用一次网络往返，避免并发放大。
 */
const READ_TTL = 5000;
// 单次调用上限：超时按失败处理，避免答题页一直等（读 config.callTimeout，可运行时调整）
const DEFAULT_TIMEOUT = 15000;
const READ_ACTIONS = {
  getHome: 1,
  getProfile: 1,
  getSessionInfo: 1,
  getRoleOptions: 1,
  getWordBooks: 1,
  listWords: 1,
  searchWords: 1,
  getWordDetail: 1,
  listMasteredWords: 1,
  getTrainState: 1,
  getReport: 1,
  classReport: 1,
  getCalendar: 1,
  wrongList: 1,
  listBank: 1,
  listListenBank: 1,
  listAudit: 1,
  listAllWords: 1,
  getGradeConfig: 1
};

const readCache = new Map();
const inflight = new Map();

function cacheKey(action, payload) {
  let body = '';
  try {
    body = JSON.stringify(payload || {});
  } catch (e) {
    body = String(payload);
  }
  return action + '|' + body;
}

function clearCache() {
  readCache.clear();
}

function supported() {
  return !!(wx && wx.cloud && typeof wx.cloud.callFunction === 'function');
}

/** 登录态失效：清理会话并回登录页（2 秒内只触发一次） */
function handleUnauthorized(message) {
  session.clear();
  const now = Date.now();
  if (now - redirectingAt < 2000) return;
  redirectingAt = now;
  try {
    const pages = getCurrentPages ? getCurrentPages() : [];
    const current = pages.length ? pages[pages.length - 1].route : '';
    if (current === 'pages/login/login') return;
  } catch (e) {
    /* ignore */
  }
  if (typeof wx.reLaunch === 'function') {
    wx.reLaunch({ url: '/pages/login/login?reason=' + encodeURIComponent(message || '请重新登录') });
  }
}

/** 原始调用，不做续期；15 秒没回来按超时处理，避免答题页一直转圈/锁死 */
function rawCall(action, payload, token) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    const timeout = Number(config.callTimeout) || DEFAULT_TIMEOUT;
    const timer = setTimeout(() => {
      finish({ code: 2001, message: '请求超时，请检查网络后重试', data: null });
    }, timeout);

    wx.cloud.callFunction({
      name: config.functionName,
      data: { action, payload: payload || {}, token: token || '' }
    }).then((res) => {
      clearTimeout(timer);
      const r = res && res.result;
      if (r && typeof r === 'object' && typeof r.code === 'number') {
        finish(r);
        return;
      }
      finish({ code: 2001, message: '接口返回格式异常', data: r || null });
    }).catch((err) => {
      clearTimeout(timer);
      const msg = (err && (err.errMsg || err.message)) || '网络异常，请稍后重试';
      finish({
        code: 2001,
        message: msg.indexOf('FunctionName') >= 0 || msg.indexOf('not found') >= 0
          ? '后端函数未部署，请先部署 pe-api'
          : msg,
        data: null
      });
    });
  });
}

/**
 * 用刷新令牌换新的访问令牌；并发调用共用同一次续期。
 * @returns {Promise<{token:string, code:number, message:string}>}
 *   code=0 续期成功；code=2001 网络问题（登录态应保留）；其余（3001/3002…）视为登录失效
 */
function refresh() {
  if (refreshing) return refreshing;
  const refreshToken = session.getRefreshToken();
  if (!refreshToken) {
    return Promise.resolve({ token: '', code: 3001, message: '登录状态已失效，请重新登录' });
  }
  refreshing = rawCall('refreshToken', { refreshToken }, '')
    .then((r) => {
      if (r && r.code === 0 && r.data && r.data.token) {
        session.save(r.data);
        return { token: r.data.token, code: 0, message: 'ok' };
      }
      return { token: '', code: (r && r.code) || 2001, message: (r && r.message) || '' };
    })
    .catch(() => ({ token: '', code: 2001, message: '网络异常' }))
    .then((out) => {
      refreshing = null;
      return out;
    });
  return refreshing;
}

/**
 * @param {string} action 业务 action（与 services/api.js 方法名一致）
 * @param {object} payload 入参
 * @returns {Promise<{code:number,message:string,data:any}>}
 */
async function call(action, payload) {
  if (!config.useCloud) return { code: 2001, message: '当前为本地模式', data: null };
  if (!supported()) return { code: 2001, message: '当前基础库不支持云开发，请升级微信', data: null };

  const readOnly = !!READ_ACTIONS[action];
  const key = cacheKey(action, payload);

  if (readOnly) {
    const hit = readCache.get(key);
    if (hit && Date.now() - hit.at < READ_TTL) return hit.res;
  }
  if (inflight.has(key)) return inflight.get(key);

  const task = doCall(action, payload)
    .then((res) => {
      if (readOnly) {
        if (res.code === 0) readCache.set(key, { at: Date.now(), res });
      } else {
        // 写操作成功与否都清缓存，避免读到写前快照
        clearCache();
      }
      return res;
    })
    .catch((e) => {
      clearCache();
      return { code: 2001, message: (e && e.message) || '请求失败，请稍后重试', data: null };
    })
    .then((res) => {
      inflight.delete(key);
      return res;
    });
  inflight.set(key, task);
  return task;
}

/** 真正发请求（含 3001 静默续期） */
async function doCall(action, payload) {
  const skipRefresh = action === 'getSessionInfo' || action === 'refreshToken' || action === 'loginByPassword'
    || action === 'loginByWx' || action === 'register';

  // 临近过期（5 分钟内）先续期，避免答题中途再多一次 3001 往返
  if (!skipRefresh) {
    const sess = session.get();
    if (sess && sess.expiresAt && sess.expiresAt - Date.now() < 300000) {
      await refresh();
    }
  }

  const first = await rawCall(action, payload, session.getToken());
  if (first.code !== 3001 || skipRefresh) {
    if (first.code === 3001 && !skipRefresh) handleUnauthorized(first.message);
    return first;
  }

  const out = await refresh();
  if (!out.token) {
    if (out.code === 2001) {
      // 网络抖动导致续期失败：保留登录态，让页面重试，不能把答题中的学生踢回登录页
      return { code: 2001, message: '网络不稳定，登录状态已保留，请重试', data: null };
    }
    handleUnauthorized(out.message || first.message);
    return first;
  }

  const second = await rawCall(action, payload, out.token);
  if (second.code === 3001) handleUnauthorized(second.message);
  return second;
}

module.exports = { call, supported, refresh, clearCache };
