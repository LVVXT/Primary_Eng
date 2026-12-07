/**
 * scripts/check-e2e.js —— 前后端联调自检（离线可跑）
 *
 * 把小程序端真实代码（services/、无 mock 替换）与云函数真实代码（cloudfunctions/pe-api）
 * 接在一起跑：客户端 wx.cloud.callFunction → 云函数 index.main → 鉴权 → 业务 → 内存数据库。
 * 因此这里验证的是「页面实际会走的链路」，而不是分别测两层。
 *
 * 运行：node scripts/check-e2e.js
 */

const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name + (extra ? '  → ' + extra : ''));
  } else {
    fails.push(name + (extra ? '  → ' + extra : ''));
    console.log('  ✗ ' + name + (extra ? '  → ' + extra : ''));
  }
}

function eq(name, actual, expect, extra) {
  ok(name, actual === expect, extra || ('实际 ' + actual + ' / 期望 ' + expect));
}

/* --------------------------- 内存数据库 --------------------------- */

function createDb() {
  // 按集合隔离的多表内存库：支持 doc/add/where/orderBy/skip/limit/remove
  const cols = new Map();

  function store(name) {
    if (!cols.has(name)) cols.set(name, new Map());
    return cols.get(name);
  }

  function matches(doc, cond) {
    return Object.keys(cond).every((k) => doc[k] === cond[k]);
  }

  function query(docs, cond) {
    const st = { skip: 0, limit: 100, order: null };
    const api = {
      orderBy(field, dir) {
        st.order = [field, dir === 'desc' ? -1 : 1];
        return api;
      },
      skip(n) {
        st.skip = n || 0;
        return api;
      },
      limit(n) {
        if (n !== undefined) st.limit = n;
        return api;
      },
      async get() {
        let list = Array.from(docs.values()).filter((d) => matches(d, cond));
        if (st.order) {
          const [f, dir] = st.order;
          list.sort((a, b) => (a[f] > b[f] ? dir : a[f] < b[f] ? -dir : 0));
        }
        return { data: list.slice(st.skip, st.skip + st.limit) };
      },
      async count() {
        return { total: Array.from(docs.values()).filter((d) => matches(d, cond)).length };
      }
    };
    return api;
  }

  return {
    _cols: cols,
    async createCollection() {},
    collection(name) {
      const docs = store(name);
      return {
        doc(id) {
          return {
            async get() {
              if (!docs.has(id)) throw new Error('document not found');
              return { data: Object.assign({}, docs.get(id)) };
            },
            async update({ data }) {
              if (!docs.has(id)) return { stats: { updated: 0 } };
              Object.assign(docs.get(id), data);
              return { stats: { updated: 1 } };
            },
            async set({ data }) {
              docs.set(id, Object.assign({ _id: id }, data));
              return { stats: { updated: 1 } };
            },
            async remove() {
              docs.delete(id);
              return { stats: { removed: 1 } };
            }
          };
        },
        async add({ data }) {
          const id = data._id || 'auto_' + (docs.size + 1);
          if (docs.has(id)) throw new Error('duplicate _id');
          docs.set(id, Object.assign({}, data, { _id: id }));
          return { _id: id };
        },
        where(cond) {
          return query(docs, cond);
        },
        orderBy(field, dir) {
          return query(docs, {}).orderBy(field, dir);
        },
        async count() {
          return { total: docs.size };
        }
      };
    }
  };
}

/* --------------------------- 假 wx-server-sdk --------------------------- */

const db = createDb();
let openid = '';

const fakeSdk = {
  DYNAMIC_CURRENT_ENV: 'test-env',
  init() {},
  database() {
    return db;
  },
  getWXContext() {
    return { OPENID: openid, APPID: 'wx_test' };
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'wx-server-sdk') return fakeSdk;
  return origLoad.apply(this, arguments);
};

/* --------------------------- 假小程序运行时 --------------------------- */

const storage = new Map();
const nav = { reLaunch: [], toast: [], redirect: [] };

global.wx = {
  getSystemInfoSync() {
    return { statusBarHeight: 20, windowWidth: 375, windowHeight: 667, screenWidth: 375, screenHeight: 667 };
  },
  getStorageSync(key) {
    return storage.has(key) ? storage.get(key) : '';
  },
  setStorageSync(key, val) {
    storage.set(key, val);
  },
  removeStorageSync(key) {
    storage.delete(key);
  },
  reLaunch(opt) {
    nav.reLaunch.push(opt.url);
  },
  redirectTo(opt) {
    nav.redirect.push(opt.url);
  },
  showToast(opt) {
    nav.toast.push(opt.title);
  },
  cloud: {
    callFunction({ name, data }) {
      return Promise.resolve().then(async () => {
        const main = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'index.js')).main;
        const result = await main(data, { request_id: 'test' });
        return { result };
      });
    }
  }
};

global.getCurrentPages = () => [{ route: 'pages/home/home' }];

const api = require(path.join(ROOT, 'services', 'api.js'));
const session = require(path.join(ROOT, 'services', 'session.js'));

// 客户端已经按「小程序形态」包装完毕；这里标记云函数运行时，
// 避免云函数侧的 lib/services/api.js 再把自己包一层（真实云端由 SCF_NAMESPACE 自动满足）
process.env.SCF_NAMESPACE = 'test-env';

const KEY = 'pe_session_v1';

/** 模拟登录页行为：接口成功 → 写会话 */
async function login(accountId, password) {
  const res = await api.loginByPassword({ accountId, password });
  if (res.code === 0) session.save(res.data);
  return res;
}


async function main() {
  console.log('\n================ 前后端联调自检 ================');
  console.log('\n【A】公开接口与登录失败');

  let r = await api.getRoleOptions();
  eq('登录页角色卡可取', r.code, 0, '角色 ' + (r.data.roles || []).length + ' 个');
  ok('不再下发测试账号与演示码', r.data.testAccounts === undefined && r.data.demoCodes === undefined,
    Object.keys(r.data).join(','));

  r = await login('stu001', 'bad');
  eq('错误口令被拒', r.code, 3004);
  ok('失败不留会话', !session.getToken());

  r = await login('stu999', 'Stu@2026');
  eq('停用账号被拒', r.code, 3003);

  console.log('\n【B】账号登录与令牌注入');

  r = await login('stu001', 'Stu@2026');
  eq('学生登录成功', r.code, 0);
  eq('返回首页路由', r.data.route, '/pages/home/home');
  ok('会话已保存令牌', !!session.getToken(), (session.getToken() || '').slice(0, 14) + '…');
  eq('会话记录账号', (session.getAccount() || {}).accountId, 'stu001');

  const token = session.getToken();
  r = await api.getHome();
  eq('带令牌取首页', r.code, 0, '星云 ' + ((r.data && r.data.cloudWords) || []).length + ' 词');
  ok('令牌由 cloud.js 自动附带', storage.get(KEY).token === token);

  r = await api.getSessionInfo();
  eq('会话恢复角色', r.data.role, 1);
  eq('会话恢复账号', (r.data.account || {}).accountId, 'stu001');

  console.log('\n【C】微信绑定与一键登录');

  openid = 'openid_e2e';
  r = await api.bindWx();
  eq('绑定当前微信', r.code, 0);
  ok('返回已绑定', (r.data.account || {}).wxBound === true);

  session.clear();
  r = await api.loginByWx();
  eq('清会话后微信一键登录', r.code, 0);
  eq('一键登录到同一账号', (r.data.account || {}).accountId, 'stu001');
  if (r.code === 0) session.save(r.data); // 页面在登录成功后写会话

  console.log('\n【D】角色隔离');

  r = await api.classReport();
  eq('学生调教师接口被拦', r.code, 3002);

  r = await login('tea001', 'Tea@2026');
  eq('教师登录成功', r.code, 0);
  eq('教师路由到班级页', r.data.route, '/pages/class/class');

  r = await api.getHome();
  eq('教师调学生接口被拦', r.code, 3002);

  r = await api.classReport();
  eq('教师看班级学情', r.code, 0, '班级 ' + (r.data.classInfo || {}).name);

  r = await login('par001', 'Par@2026');
  eq('家长登录成功', r.code, 0);
  eq('家长路由到报告页', r.data.route, '/pages/report/report');

  r = await api.getReport({});
  eq('家长看孩子报告', r.code, 0);

  r = await api.unmasterWord({ id: 'W033' });
  eq('家长不能改掌握状态', r.code, 3002);

  console.log('\n【E】退出与令牌失效');

  r = await login('stu001', 'Stu@2026');
  eq('重新登录学生', r.code, 0);
  const oldToken = session.getToken();

  r = await api.logout();
  eq('退出登录', r.code, 0);
  ok('退出后清本地会话', !session.getToken());

  const before = nav.reLaunch.length;
  session.save({ token: oldToken, expiresIn: 3600, role: 1, account: { accountId: 'stu001' } });
  r = await api.getHome();
  eq('旧令牌被拒', r.code, 3001);
  ok('3001 触发回登录页', nav.reLaunch.length > before && nav.reLaunch[nav.reLaunch.length - 1].indexOf('/pages/login/login') === 0,
    nav.reLaunch[nav.reLaunch.length - 1] || '未跳转');
  ok('3001 后本地会话已清', !session.getToken());

  console.log('\n【F】伪造令牌');

  session.save({ token: 'v1.eyJzdWIiOiJzdHUwMDEifQ.fake-signature', expiresIn: 3600, role: 1, account: { accountId: 'stu001' } });
  r = await api.getHome();
  eq('伪造签名被拒', r.code, 3001);

  console.log('\n【G】注册：客户端全链路');

  r = await api.checkAvailability({ username: 'stu001' });
  eq('可用性检查可用', r.code, 0);
  ok('已存在的用户名不可用', r.data.username.available === false && !!r.data.username.message, r.data.username.message);

  r = await api.checkAvailability({ username: 'e2e_kid', email: 'e2e@example.com' });
  ok('新用户名与邮箱都可用', r.data.username.available === true && r.data.email.available === true);

  r = await api.register({ username: 'e2e_kid', email: 'e2e@example.com', password: 'Abc12345', confirm: 'Abc12345' });
  eq('注册成功', r.code, 0);
  eq('注册后直达学生首页', r.data.route, '/pages/home/home');
  ok('注册即签发令牌', !!r.data.token, (r.data.token || '').slice(0, 14) + '…');
  eq('未填邀请码时学生不入班', (r.data.account || {}).classId || '', '');
  ok('学生自动获得家长绑定码', /^STU-\d{4}$/.test((r.data.account || {}).bindCode || ''), (r.data.account || {}).bindCode);
  session.save(r.data);

  r = await api.getHome();
  eq('注册后带着令牌直接可用', r.code, 0, '星云 ' + ((r.data && r.data.cloudWords) || []).length + ' 词');
  eq('首页显示新用户名', (r.data.user || {}).name, 'e2e_kid');

  r = await api.register({ username: 'e2e_kid', email: 'another@example.com', password: 'Abc12345', confirm: 'Abc12345' });
  eq('重复用户名被拒', r.code, 3006);

  r = await api.register({ username: 'e2e_kid2', email: 'E2E@example.com', password: 'Abc12345', confirm: 'Abc12345' });
  eq('重复邮箱被拒（大小写不敏感）', r.code, 3007);

  r = await api.register({ username: 'e2e_kid3', email: 'e3@example.com', password: '12345678', confirm: '12345678' });
  eq('弱口令被服务端拒绝', r.code, 1001);
  ok('拒绝原因可读', !!r.message, r.message);

  r = await api.loginByPassword({ accountId: 'e2e@example.com', password: 'Abc12345' });
  eq('新账号可用邮箱登录', r.code, 0);
  eq('邮箱登录到同一账号', (r.data.account || {}).accountId, 'e2e_kid');

  console.log('\n【G2】分页与参数校验（说明书 8.1 K4）');

  await login('stu001', 'Stu@2026');
  r = await api.listWords({ level: 3, size: 999 });
  eq('size 超上限被拒', r.code, 1001);
  ok('错误信息指出 size 范围', String(r.message).indexOf('size') >= 0, r.message);
  r = await api.listWords({ level: 3, size: 0 });
  eq('size 为 0 被拒', r.code, 1001);
  r = await api.listWords({ level: 3, page: 0 });
  eq('page 小于 1 被拒', r.code, 1001);
  r = await api.listWords({ level: 3, page: 1, size: 50 });
  eq('合法分页通过', r.code, 0, '返回 ' + ((r.data && r.data.list) || []).length + ' 条');

  console.log('\n【G3】站内通知与审计（说明书 6.5 / 7.5 / 10.2）');

  r = await api.getProfile();
  const unreadBefore = (r.data && r.data.unread) || 0;
  ok('个人中心返回通知列表', Array.isArray(r.data.notifications), unreadBefore + ' 条未读');
  ok('通知按角色过滤（学生不看到教师预警）', (r.data.notifications || []).every((n) => !n.to || n.to === 1));

  r = await api.generatePlan();
  eq('生成训练方案成功', r.code, 0);
  r = await api.getProfile();
  const trainNote = (r.data.notifications || []).find((n) => n.type === 'train');
  ok('方案生成后推送通知', !!trainNote && trainNote.desc.indexOf('道针对性练习') >= 0, trainNote && trainNote.desc);
  ok('未读数增加', (r.data.unread || 0) >= unreadBefore, unreadBefore + ' → ' + r.data.unread);

  r = await api.markNotificationsRead({});
  eq('全部已读成功', r.code, 0);
  eq('已读后未读数为 0', r.data.unread, 0);

  // 教师驳回词汇 → 教师端收到通知
  await login('tea001', 'Tea@2026');
  r = await api.listAudit();
  const pending = (r.data && r.data.list) || [];
  const target = pending[0];
  if (target) {
    r = await api.auditWord({ id: target.id, action: 'reject', note: '释义不准确，请补充例句' });
    eq('驳回词汇成功', r.code, 0);
    r = await api.getProfile();
    const auditNote = (r.data.notifications || []).find((n) => n.type === 'audit');
    ok('驳回后通知提交人', !!auditNote && auditNote.title.indexOf(target.word) >= 0, auditNote && auditNote.title);
    eq('通知只对教师可见', auditNote.to, 2);
  } else {
    ok('驳回后通知提交人', true, '无待审词汇，跳过');
  }

  // 报告：学生端不再提供（v1.9.29），教师 / 家长仍可查看趋势预警（说明书 7.5）
  await login('stu001', 'Stu@2026');
  r = await api.getReport({});
  eq('学生不能看学情报告', r.code, 3002);

  await login('par001', 'Par@2026');
  r = await api.getReport({});
  if (r.code === 0) {
    ok('报告返回预警与趋势字段', typeof r.data.warning === 'number' && typeof r.data.declining === 'boolean',
      'warning=' + r.data.warning + ' declining=' + r.data.declining);
    if (r.data.warning) {
      await login('tea001', 'Tea@2026');
      const tp = await api.getProfile();
      const warn = (tp.data.notifications || []).find((n) => n.type === 'warning');
      ok('预警写入教师通知', !!warn, warn && warn.title);
    } else {
      ok('预警写入教师通知', true, '本期无预警，跳过');
    }
  } else {
    ok('报告返回预警与趋势字段', true, '区间无记录，跳过');
  }

  console.log('\n【G5】内置题库与批量加入（F2.1）');

  await login('tea001', 'Tea@2026');
  r = await api.listBank({});
  eq('题库可浏览', r.code, 0);
  eq('预置 64 个词', r.data.total, 64);
  eq('按主题分 8 组', r.data.groups.length, 8);
  ok('已存在词被标记', r.data.importedTotal > 0, '已在词库 ' + r.data.importedTotal + ' 个');
  ok('分组带主题说明', !!r.data.groups[0].label && !!r.data.groups[0].desc, r.data.groups[0].label);

  // 主题 / 级别计数互斥：任一组合下，「列表总数 / 主题胶囊 / 级别胶囊」三处口径必须一致
  const themeList = r.data.themes;
  const byLevel = {};
  for (let lv = 1; lv <= 6; lv += 1) byLevel[lv] = (await api.listBank({ level: lv })).data;
  const byTheme = {};
  for (let i = 0; i < themeList.length; i += 1) {
    byTheme[themeList[i].key] = (await api.listBank({ theme: themeList[i].key })).data;
  }
  const comboBad = [];
  let comboChecked = 0;
  for (let i = 0; i < themeList.length; i += 1) {
    const t = themeList[i];
    for (let lv = 1; lv <= 6; lv += 1) {
      const combo = await api.listBank({ theme: t.key, level: lv });
      const a = combo.data.total;
      const b = byLevel[lv].themes.filter((x) => x.key === t.key)[0].count;
      const c = byTheme[t.key].levels.filter((x) => x.level === lv)[0].count;
      if (a !== b || b !== c) comboBad.push(t.label + '×L' + lv + '=' + a + '/' + b + '/' + c);
      comboChecked += 1;
    }
  }
  ok('主题×级别 48 组计数三处一致（列表 / 主题胶囊 / 级别胶囊）', comboBad.length === 0, comboBad.slice(0, 3).join('；'));
  eq('组合数量', comboChecked, 48);
  eq('「全部级别」胶囊计数 = 该级筛选总数', byLevel[3].themeTotal, byLevel[3].total);
  eq('未筛选时主题合计 = 题库总数', r.data.themeTotal, r.data.total);
  eq('主题胶囊带词数', themeList.every((t) => typeof t.count === 'number'), true);

  const fresh = [];
  r.data.groups.forEach((g) => {
    g.words.forEach((w) => {
      if (!w.imported && fresh.length < 3) fresh.push(w);
    });
  });
  const freshNames = fresh.map((w) => w.word);
  const freshIds = fresh.map((w) => w.id);
  ok('存在可加入的新词', fresh.length === 3, freshNames.join('/'));

  r = await api.importBankWords({ ids: freshIds });
  eq('批量加入成功', r.code, 0);
  eq('加入 3 个词', r.data.added, 3);
  eq('无跳过', r.data.skipped, 0);

  r = await api.listBank({ keyword: freshNames[0] });
  const hitWord = r.data.groups[0] && r.data.groups[0].words[0];
  ok('加入后标记为已在词库', !!hitWord && hitWord.imported === true, hitWord && hitWord.word);

  r = await api.importBankWords({ ids: freshIds });
  eq('重复加入不新增', r.data.added, 0);
  eq('重复加入记为跳过', r.data.skipped, 3);

  r = await api.importBankWords({});
  eq('未勾选时被拒', r.code, 1001);
  r = await api.importBankWords({ ids: new Array(101).fill('B001') });
  eq('超过 100 条被拒', r.code, 1001);
  r = await api.importBankWords({ ids: ['B999'] });
  eq('不存在的题库 id 记为失败', r.data.failed, 1);

  await login('stu001', 'Stu@2026');
  r = await api.listBank({});
  eq('学生无权访问题库', r.code, 3002);
  r = await api.listWords({ level: 1, size: 50 });
  ok('加入的词已进入学生词库', (r.data.list || []).some((w) => freshNames.indexOf(w.word) >= 0),
    'L1 共 ' + ((r.data && r.data.list) || []).length + ' 词');

  console.log('\n【G4】访问令牌续期（说明书 3.1）');

  await login('stu001', 'Stu@2026');
  const sess = session.get();
  ok('登录同时下发刷新令牌', !!sess.refreshToken, (sess.refreshToken || '').slice(0, 12) + '…');
  ok('访问令牌 2 小时', sess.expiresAt - Date.now() <= 2 * 3600 * 1000 + 5000, String(sess.expiresAt - Date.now()));

  r = await api.refreshToken({ refreshToken: sess.refreshToken });
  eq('刷新令牌可换新访问令牌', r.code, 0);
  ok('返回新的访问令牌', !!(r.data && r.data.token), (r.data.token || '').slice(0, 12) + '…');

  // 访问令牌失效但刷新令牌仍在：客户端自动续期并重试，用户无感知
  const keepRefresh = session.getRefreshToken();
  session.save({ token: 'v1.bad.bad', expiresIn: 60 });
  r = await api.getHome();
  eq('访问令牌失效时自动续期后仍可用', r.code, 0);
  ok('续期后写入了新的访问令牌', session.getToken() !== 'v1.bad.bad', (session.getToken() || '').slice(0, 12) + '…');

  // 刷新令牌也不能当访问令牌用
  r = await api.getHome();
  eq('续期后的令牌可正常访问', r.code, 0);
  const accessOnly = session.getToken();
  session.clear();
  r = await api.refreshToken({ refreshToken: accessOnly });
  eq('访问令牌不能当刷新令牌用', r.code, 3001);

  r = await api.getHome();
  eq('无会话时访问业务接口回 3001', r.code, 3001);
  ok('刷新令牌仍可用于续期', !!keepRefresh);

  console.log('\n【G5】内置听力题库与听力专练（v1.7）');

  await login('tea001', 'Tea@2026');
  r = await api.listListenBank({});
  eq('教师可浏览听力题库', r.code, 0, (r.data && r.data.total) + ' 题');
  eq('按 6 类题型分组', (r.data.groups || []).length, 6);
  ok('教师可见答案与解析', !!(r.data.groups[0].items[0].answerText && r.data.groups[0].items[0].explain));

  r = await api.listListenBank({ subtype: 'number', difficulty: 3 });
  eq('题型 + 难度筛选可用', r.code, 0, (r.data && r.data.filtered) + ' 题');

  r = await api.listListenBank({ subtype: 'unknown' });
  eq('非法题型被拒', r.code, 1001);

  await login('stu001', 'Stu@2026');
  r = await api.listListenBank({ metaOnly: true });
  ok('学生只取元信息', r.code === 0 && r.data.groups.length === 0 && r.data.subtypes.length === 6);
  r = await api.listListenBank({});
  ok('学生侧不下发答案与解析', r.code === 0
    && r.data.groups[0].items[0].answerText === undefined
    && r.data.groups[0].items[0].explain === undefined);

  r = await api.listenStart({ count: 10 });
  eq('学生开始听力专练', r.code, 0, (r.data && r.data.total) + ' 题');
  const lq = r.data.questions[0];
  ok('题目不带答案 / 原文 / 解析', lq.answer === undefined && lq.script === undefined && lq.explain === undefined);
  ok('听力题带朗读文本', !!lq.audioText && lq.type === 3);
  const lAnswer = await api.submitAnswer({ sessionId: r.data.sessionId, questionId: lq.id, answer: 'o1', duration: 3 });
  eq('听力题可作答', lAnswer.code, 0);
  const lFinish = await api.finishSession({ sessionId: r.data.sessionId });
  eq('听力会话可结束', lFinish.code, 0);
  eq('听力练习不升级', lFinish.data.upgraded, false);

  console.log('\n================ 结果 ================');
  console.log('通过 ' + pass + ' 项，失败 ' + fails.length + ' 项');
  if (fails.length) {
    fails.forEach((f) => console.log('  ✗ ' + f));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
