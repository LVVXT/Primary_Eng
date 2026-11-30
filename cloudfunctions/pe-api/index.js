/**
 * 云函数 pe-api —— 「词阶」小程序后端唯一入口
 *
 * 调用：wx.cloud.callFunction({ name: 'pe-api', data: { action, payload, token } })
 * 返回：{ code, message, data, action, ts }
 *
 * 分层：
 *   鉴权层（server/auth.js）—— 账号口令校验、令牌签发与校验、openid 绑定
 *   业务层（lib/services/api.js）—— 与小程序端同一份代码，经 scripts/sync-cloud.js 同步
 *   存储层（server/store.js）—— 业务快照落到集合 pe_state
 *
 * 除公开 action 外，其余请求都必须带有效令牌，并按角色做访问控制（登录能力见 PRD F1.1）。
 */

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const store = require('./lib/utils/store');
const api = require('./lib/services/api');
const users = require('./lib/mock/users');
const auth = require('./server/auth');
const logger = require('./server/logger');

const VERSION = '1.9.19';
// 云函数运行时里 TCB_ENV 可能为空，SCF_NAMESPACE 一定带当前环境 ID
const ENV_ID = process.env.TCB_ENV || process.env.SCF_NAMESPACE || '';
const DEMO = process.env.PE_DEMO_MODE !== '0';

const ACTIONS = Object.keys(api).filter((k) => typeof api[k] === 'function');

/**
 * 会读写答题会话的 action：执行前先确认会话在内存视图里，
 * 不在就从 QUIZ_SESSION 读回来（多实例冷启动时缓存可能没有这条会话）。
 */
const SESSION_ACTIONS = {
  quizStart: 1,
  quizResume: 1,
  submitAnswer: 1,
  masterWord: 1,
  quizFinish: 1,
  finishSession: 1,
  trainStart: 1,
  retryWrong: 1,
  getTrainState: 1
};

/**
 * 会展示班级信息的 action：只有这些请求需要刷新 CLASS 表。
 * 答题 / 训练 / 词库这类高频请求直接用缓存，少一次数据库往返（约 50~100ms）。
 */
const ROSTER_ACTIONS = {
  getHome: 1,
  getProfile: 1,
  getSessionInfo: 1,
  classReport: 1,
  exportClass: 1
};

/**
 * 会读「逐词掌握状态」的 action：执行前重读一次 USER_WORD_STATE
 *
 * 掌握 / 撤销掌握可能由另一个实例写入，本实例的内存快照看不到；
 * 不重读会出现「已掌握列表缺词」「下一轮又抽到已掌握的词」。
 */
const WORD_STATE_ACTIONS = {
  quizStart: 1,
  listWords: 1,
  listMasteredWords: 1
};

const ROUTE = { 1: '/pages/home/home', 2: '/pages/class/class', 3: '/pages/report/report' };
const PERMISSION = {
  1: ['word:read', 'quiz:write', 'wrong:read', 'train:read', 'listen:read', 'report:read'],
  2: ['word:write', 'word:audit', 'config:write', 'class:read', 'report:read', 'report:export'],
  3: ['report:read:child']
};

/** 免登录 action */
const PUBLIC = ['ping', 'getRoleOptions', 'getSessionInfo', 'loginByPassword', 'loginByWx', 'register', 'checkAvailability', 'refreshToken'];

/**
 * 单次请求的耗时打点（只在本实例内存里，随响应用 cost 字段返回）
 * 用于定位「点击后太久」这类问题：auth 鉴权 / load 冷启动读表 / biz 业务 / flush 写库
 */
let prof = null;

function lap(name) {
  if (prof) prof[name] = Date.now() - prof.t0;
}

function ok(data, action, started) {
  return { code: 0, message: 'ok', data: data === undefined ? null : data, action, ts: started };
}

function fail(code, message, action, started) {
  return { code, message, data: null, action, ts: started };
}

async function buildSession(state, account, action, started) {
  // 只强制重读名册（USER），班级人数由内存里的 USER 直接重算，少一次 CLASS 查询
  await store.refreshRoster(db, true, true, false);
  const view = store.bind(account);
  store.bindAccount(account);
  // 说明书 3.6(4)：登录成功写审计日志
  logger.audit(view, { userId: account.userId, action: 'LOGIN', detail: account.accountId + ' / ' + (action || '') });
  store.save();
  await store.flush();
  const signed = auth.issueTokens(account);
  return ok({
    token: signed.token,
    expiresIn: signed.expiresIn,
    refreshToken: signed.refreshToken,
    refreshExpiresIn: signed.refreshExpiresIn,
    role: account.role,
    route: ROUTE[account.role],
    permissions: PERMISSION[account.role] || [],
    user: view.user,
    account: auth.sanitize(account)
  }, action, started);
}

async function dispatch(event, context) {
  const started = Date.now();
  prof = { t0: started };
  const action = String((event && event.action) || '').trim();
  const payload = (event && (event.payload || event.data)) || {};
  const token = (event && event.token) || payload.token || '';

  if (action === 'ping') {
    return ok({
      service: 'pe-api',
      env: ENV_ID,
      version: VERSION,
      schemaVersion: 'db-design-v1.0',
      actionCount: ACTIONS.length,
      demoMode: DEMO,
      publicActions: PUBLIC,
      serverTime: new Date().toISOString(),
      requestId: (context && context.request_id) || ''
    }, action, started);
  }

  if (!action || ACTIONS.indexOf(action) < 0) {
    return fail(1001, '未知 action：' + (action || '(空)'), action, started);
  }

  try {
    const wxContext = cloud.getWXContext() || {};
    const openid = wxContext.OPENID || '';

    /* ---------------- 公开：登录相关 ---------------- */

    if (action === 'loginByPassword') {
      await store.load(db);
      const account = await auth.loginWithPassword(db, payload);
      return await buildSession(store.get(), account, action, started);
    }

    if (action === 'loginByWx') {
      await store.load(db);
      const account = await auth.loginWithOpenid(db, openid);
      return await buildSession(store.get(), account, action, started);
    }

    if (action === 'register') {
      await store.load(db);
      const account = await auth.registerAccount(db, payload);
      // 注册会改 USER.ClassID / CLASS.TeacherID，必须重读名册后再绑定视图，
      // 否则新学生不会出现在教师端班级里（这正是「填了邀请码却不同步」的根因）
      await store.refreshRoster(db, true);
      return await buildSession(store.get(), account, action, started);
    }

    if (action === 'refreshToken') {
      const refresh = payload.refreshToken || (event && event.refreshToken) || '';
      const r = await auth.refreshTokens(db, refresh);
      return ok({
        token: r.token,
        expiresIn: r.expiresIn,
        refreshToken: r.refreshToken,
        refreshExpiresIn: r.refreshExpiresIn,
        role: r.account.role,
        route: ROUTE[r.account.role] || '',
        account: auth.sanitize(r.account)
      }, action, started);
    }

    if (action === 'checkAvailability') {
      const availability = await auth.checkAvailability(db, payload);
      return ok(availability, action, started);
    }

    if (action === 'getRoleOptions') {
      await store.load(db);
      const base = await api.getRoleOptions({});
      return ok(Object.assign({}, base.data, {
        testAccounts: DEMO ? auth.testAccounts(DEMO) : [],
        demoMode: DEMO
      }), action, started);
    }

    if (action === 'getSessionInfo') {
      if (!token) return ok({ role: 0, user: null, route: '', account: null }, action, started);
      let account = null;
      try {
        account = await auth.authenticate(db, token);
      } catch (e) {
        return ok({ role: 0, user: null, route: '', account: null, reason: e.message }, action, started);
      }
      await store.load(db);
      await store.refreshRoster(db, false, account.role === 2, true);
      const view = store.bind(account);
      return ok({
        role: account.role,
        user: view.user,
        route: ROUTE[account.role],
        account: auth.sanitize(account)
      }, action, started);
    }

    /* ---------------- 以下均需登录 ---------------- */

    if (action === 'login') {
      return fail(3001, '请使用账号密码或微信登录（自助注册请用 register）', action, started);
    }

    const account = await auth.authenticate(db, token);
    lap('auth');

    if (action === 'switchRole') {
      return fail(3002, '线上版本请使用对应角色账号登录', action, started);
    }

    if (!auth.canAccess(account.role, action)) {
      return fail(3002, '当前账号无权访问该功能', action, started);
    }

    await store.load(db);
    lap('load');

    if (action === 'bindWx') {
      const r = await auth.bindOpenid(db, account.accountId, openid);
      const next = Object.assign({}, account, { openid });
      store.bind(account);
      return ok({ wxBound: !!openid, reboundFrom: r.reboundFrom, account: auth.sanitize(next) }, action, started);
    }

    if (action === 'logout') {
      await auth.revoke(db, account);
      logger.audit(store.get(), { userId: account.userId, action: 'LOGOUT', detail: account.accountId });
      await store.flush();
      return ok({ ok: true }, action, started);
    }

    await store.refreshRoster(db, false, account.role === 2, !!ROSTER_ACTIONS[action]);
    store.bind(account);
    store.bindAccount(account);
    lap('bind');
    if (SESSION_ACTIONS[action] && account.role === 1) {
      const sid = String((payload && (payload.sessionId || payload.sessionID)) || '');
      // 视图里没有这条会话时才查库，正常答题路径不增加任何查询
      if (!sid || !store.hasSession(sid)) await store.syncSessions(db, account, sid);
      lap('sync');
    }
    if (WORD_STATE_ACTIONS[action] && account && (account.role === 1 || account.role === 3)) {
      await store.syncWordStates(db, account);
      lap('states');
    }
    const res = await api[action](payload);
    lap('biz');
    await store.flush();
    lap('flush');
    return Object.assign({ action, ts: started }, res);
  } catch (e) {
    if (e && e.code) {
      logger.business('FAIL', action + ' / ' + e.code + ' / ' + e.message);
      return fail(e.code, e.message, action, started);
    }
    logger.error(action, e);
    return fail(2001, '云函数执行失败', action, started);
  }
};

/**
 * 入口：包一层访问日志（说明书 10.2）
 * 记录 action、角色、用户、耗时、结果码；令牌只留后 6 位。
 */
/**
 * 单实例内的请求串行队列：
 * store 是全实例共享的内存快照，同一容器并发处理请求会互相覆盖「当前账号视图」，
 * 因此这里把 dispatch 串起来执行（单个请求 10~50ms，对演示规模无影响）。
 */
let queue = Promise.resolve();

function serialize(task) {
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

exports.main = async (event, context) => {
  const started = Date.now();
  const action = String((event && event.action) || '').trim();
  const token = (event && (event.token || (event.payload && event.payload.token))) || '';
  let res = null;
  try {
    res = await serialize(() => dispatch(event, context));
    if (res && typeof res === 'object') {
      res.cost = Object.assign({}, prof, { total: Date.now() - started });
    }
    return res;
  } catch (e) {
    logger.error(action, e);
    res = fail(2001, '云函数执行失败', action, started);
    return res;
  } finally {
    let payload = null;
    try {
      payload = token ? auth.verifyToken(token) : null;
    } catch (e) {
      payload = null;
    }
    logger.access({
      action,
      role: payload ? payload.role : 0,
      userId: payload ? payload.sub : '',
      code: res ? res.code : 2001,
      ms: Date.now() - started,
      requestId: (context && context.request_id) || '',
      token
    });
  }
};
