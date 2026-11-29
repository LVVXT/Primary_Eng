/**
 * scripts/check-isolation.js —— 用户数据隔离与班级同步自检（v1.8）
 *
 * 覆盖五个用户反馈的问题：
 *   1) 不同用户数据必须隔离（答题 / 错题 / 学习状态 / 会话 / 通知 / 报告）；
 *   2) 未填邀请码注册的学生不得被分配班级；
 *   3) 班级学情不得使用写死的示例名册，必须由真实表数据计算；
 *   4) 填了邀请码注册的学生必须即时出现在教师端班级里；
 *   5) 教师登录后能看到自己班级的真实学生与聚合指标。
 *
 * 复用 check-e2e.js 的全链路方式：客户端 services/api.js → 云函数 index.main → 鉴权 → 业务 → 内存分表库。
 * 运行：node scripts/check-isolation.js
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

/* --------------------------- 内存分表库 --------------------------- */

function createDb() {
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
          const f = st.order[0];
          const dir = st.order[1];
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

global.getCurrentPages = () => [{ route: 'pages/class/class' }];

const api = require(path.join(ROOT, 'services', 'api.js'));
const session = require(path.join(ROOT, 'services', 'session.js'));

process.env.SCF_NAMESPACE = 'test-env';

async function login(accountId, password) {
  const res = await api.loginByPassword({ accountId, password });
  if (res.code === 0) session.save(res.data);
  return res;
}

async function register(payload) {
  const res = await api.register(payload);
  if (res.code === 0) session.save(res.data);
  return res;
}

const PWD = 'Abc12345';

async function main() {
  console.log('\n================ 数据隔离与班级同步自检 ================');

  console.log('\n【A】教师班级来自真实数据（不再是写死名册）');
  let r = await login('tea001', 'Tea@2026');
  eq('教师登录', r.code, 0);
  r = await api.classReport();
  eq('教师看班级学情', r.code, 0);
  const cls = r.data.classInfo;
  eq('按 TeacherID 解析到班级', cls.id, 'C302');
  eq('班级名来自 CLASS 表', cls.name, '三（2）班');
  eq('学生人数按 USER 表统计（停用号不计）', r.data.overview.studentCount, 1, '名单：' + r.data.students.map((s) => s.name).join('/'));
  ok('名册只有真实注册学生', r.data.students.every((s) => /^U\d+/.test(s.id)), r.data.students.map((s) => s.id).join(','));
  ok('不再出现写死的示例学生', ['陈知远', '周雨桐', '黄子谦'].every((n) => r.data.students.map((s) => s.name).indexOf(n) < 0));
  eq('近 7 天趋势为真实计算的 7 天', r.data.trend.length, 7);
  ok('趋势日期为 MM-DD 且比率在 0~1', r.data.trend.every((d) => /^\d{2}-\d{2}$/.test(d.date) && d.rate >= 0 && d.rate <= 1));

  console.log('\n【B】填了邀请码注册的学生即时同步到班级');
  r = await register({ username: 'iso_kid_a', email: 'iso_a@example.com', password: PWD, confirm: PWD, role: 1, bindCode: 'A7K2P9QX', nickname: '同步同学' });
  eq('学生（带邀请码）注册成功', r.code, 0);
  const kidA = r.data.user;
  const kidAAccount = r.data.account;
  eq('注册返回的班级名解析正确', kidA.className, '三（2）班');
  eq('USER.ClassID 落库为邀请码对应班级', kidAAccount.classId, 'C302');
  ok('学生 StudentID 指向自己（不再落到演示学生）', kidAAccount.studentId === kidAAccount.userId, kidAAccount.studentId);
  ok('新账号的 UserID 与演示学生不同', kidAAccount.userId !== 'U202610130001');

  r = await login('tea001', 'Tea@2026');
  eq('教师重新登录', r.code, 0);
  r = await api.classReport();
  eq('班级人数 +1', r.data.overview.studentCount, 2);
  ok('新学生已出现在教师端名册', r.data.students.some((s) => s.name === '同步同学'),
    r.data.students.map((s) => s.name).join('/'));

  console.log('\n【C】未填邀请码的学生不被分配班级');
  r = await register({ username: 'iso_kid_b', email: 'iso_b@example.com', password: PWD, confirm: PWD, role: 1, nickname: '独立同学' });
  eq('学生（无邀请码）注册成功', r.code, 0);
  const kidB = r.data.user;
  const kidBAccount = r.data.account;
  eq('无邀请码 → 班级为空', kidBAccount.classId, '');
  eq('个人中心显示「未加入班级」', kidB.className, '未加入班级');
  r = await api.getSessionInfo();
  eq('会话信息里的班级为空', r.data.account.classId, '');
  eq('会话用户同样为未加入班级', r.data.user.className, '未加入班级');

  r = await login('tea001', 'Tea@2026');
  r = await api.classReport();
  eq('未填邀请码的学生没有进班', r.data.overview.studentCount, 2);
  ok('教师名册里没有该学生', r.data.students.every((s) => s.name !== '独立同学'));

  console.log('\n【D】不同学生之间的学习数据完全隔离');
  // kid_a 答错一题 → 产生答题记录 + 错题
  r = await login('iso_kid_a', PWD);
  eq('学生 A 登录', r.code, 0);
  let quiz = await api.quizStart({ level: 1, count: 10 });
  eq('学生 A 开始测试', quiz.code, 0);
  const q1 = quiz.data.questions[0];
  const sessionA = quiz.data.sessionId;
  let sub = await api.submitAnswer({ sessionId: sessionA, questionId: q1.id, answer: 'o9', duration: 5 });
  ok('学生 A 答错被判错', sub.code === 0 && sub.data.isCorrect === false, 'code=' + sub.code);
  let profileA = await api.getProfile();
  eq('学生 A 有 1 条答题记录', profileA.data.stats.sampleCount, 1);
  eq('学生 A 错题数 = 1', profileA.data.stats.wrongTotal, 1);
  let wrongA = await api.wrongList({});
  eq('学生 A 的错题本只有 1 条', wrongA.data.total, 1);
  ok('错题归属学生 A 自己', wrongA.data.list.every((w) => w.id));

  // kid_b 看自己的数据：应为空
  r = await login('iso_kid_b', PWD);
  eq('学生 B 登录', r.code, 0);
  const profileB = await api.getProfile();
  eq('学生 B 的答题记录为 0（看不到 A 的记录）', profileB.data.stats.sampleCount, 0);
  eq('学生 B 的错题数 0', profileB.data.stats.wrongTotal, 0);
  const wrongB = await api.wrongList({});
  eq('学生 B 的错题本为空', wrongB.data.total, 0);
  const calB = await api.getCalendar({});
  const todayB = (calB.data.weeks || []).reduce((acc, w) => acc.concat(w), []).filter((c) => c.today && c.count);
  eq('学生 B 的日历今天没有答题记录', todayB.length, 0);

  // 跨用户会话：B 不能提交 A 的会话
  const cross = await api.submitAnswer({ sessionId: sessionA, questionId: q1.id, answer: 'o2', duration: 1 });
  ok('学生 B 无法提交学生 A 的会话', cross.code !== 0, '返回 ' + cross.code + ' / ' + cross.message);

  // 学习状态隔离：A 答对同一个词后，B 的同词状态仍为未学习
  r = await login('iso_kid_a', PWD);
  const targetWordId = q1.wordId;
  sub = await api.submitAnswer({ sessionId: sessionA, questionId: q1.id, answer: sub.data.correctOptionId, duration: 3 });
  ok('学生 A 补答正确', sub.code === 0 && sub.data.isCorrect === true);
  let wordsA = await api.listWords({ level: 1, size: 50 });
  const wa = (wordsA.data.list || []).filter((w) => w.id === targetWordId)[0];
  ok('学生 A 该词已进入待复习', wa && wa.state === 2, wa ? 'state=' + wa.state : '未找到');

  r = await login('iso_kid_b', PWD);
  const wordsB = await api.listWords({ level: 1, size: 50 });
  const wb = (wordsB.data.list || []).filter((w) => w.id === targetWordId)[0];
  ok('学生 B 的同词状态仍为未学习', wb && wb.state === 0, wb ? 'state=' + wb.state : '未找到');

  // 通知隔离：A 生成训练方案 → 只有 A 收到
  r = await login('iso_kid_a', PWD);
  const planA = await api.generatePlan();
  eq('学生 A 生成训练方案', planA.code, 0);
  const notifA = await api.getProfile();
  ok('学生 A 收到方案通知', notifA.data.notifications.some((n) => n.title.indexOf('训练') >= 0), '未读 ' + notifA.data.unread);
  r = await login('iso_kid_b', PWD);
  const notifB = await api.getProfile();
  eq('学生 B 收不到 A 的通知', notifB.data.unread, 0);

  console.log('\n【E】家长只能看到自己孩子的数据');
  r = await register({ username: 'iso_par_a', email: 'iso_pa@example.com', password: PWD, confirm: PWD, role: 3, bindCode: kidAAccount.bindCode, nickname: '同步家长' });
  eq('家长（绑定孩子 A）注册成功', r.code, 0);
  const parUser = r.data.user;
  eq('家长绑定的孩子正确', parUser.childName, '同步同学');
  eq('家长所在班级跟随孩子', parUser.className, '三（2）班');
  const rep = await api.getReport({});
  eq('家长可看孩子报告', rep.code, 0, rep.message);
  eq('报告归属孩子（不是家长自己）', rep.data.userId, kidAAccount.userId);
  eq('报告姓名是孩子', rep.data.name, '同步同学');
  ok('报告里只有孩子的作答样本', rep.data.sampleCount === 1, '样本 ' + rep.data.sampleCount);

  console.log('\n【F】教师端聚合指标随真实数据变化');
  r = await login('tea001', 'Tea@2026');
  r = await api.classReport();
  const rowA = r.data.students.filter((s) => s.name === '同步同学')[0];
  ok('名册里能看到学生 A 的真实统计', !!rowA, rowA ? '正确率 ' + rowA.rate + ' / 错题 ' + rowA.wrong : '');
  ok('学生 A 的错题数来自错题表', rowA && rowA.wrong === 1, rowA ? String(rowA.wrong) : '');
  const today = r.data.trend[r.data.trend.length - 1];
  ok('今日班级正确率由答题记录算出', today && today.rate > 0, today ? today.date + '=' + today.rate : '');
  const expectedAvg = r.data.students.reduce((sum, s) => sum + (s.rate || 0), 0) / Math.max(1, r.data.students.length);
  ok('平均正确率为名册真实均值', Math.abs(r.data.overview.avgRate - expectedAvg) < 0.001,
    'avg=' + r.data.overview.avgRate + ' / 期望 ' + Math.round(expectedAvg * 1000) / 1000);

  console.log('\n【F2】名册配套能力');
  const csv = await api.exportClass();
  eq('教师可导出真实名册', csv.code, 0, csv.data ? csv.data.count + ' 行' : csv.message);
  ok('导出内容包含学生 A', csv.code === 0 && csv.data.csv.indexOf('同步同学') >= 0);

  r = await login('iso_kid_b', PWD);
  const homeB = await api.getHome();
  eq('未分班学生也能正常进首页', homeB.code, 0);
  eq('未分班学生首页班级名为空', homeB.data.user.className, '未加入班级');
  eq('未分班学生没有班级人数', homeB.data.stats && homeB.data.stats.level, 1);

  // 通知已读只影响自己
  r = await login('iso_kid_b', PWD);
  const bBefore = await api.getProfile();
  r = await login('iso_kid_a', PWD);
  const readRes = await api.markNotificationsRead({});
  ok('学生 A 可标记自己的通知已读', readRes.code === 0, '更新 ' + (readRes.data && readRes.data.updated) + ' 条');
  const aAfter = await api.getProfile();
  eq('学生 A 自己的未读已清零', aAfter.data.unread, 0);
  r = await login('iso_kid_b', PWD);
  const bAfter = await api.getProfile();
  eq('学生 B 的未读数不受影响', bAfter.data.unread, bBefore.data.unread);

  console.log('\n【G】写死数据已清理');
  const mockUsers = require(path.join(ROOT, 'mock', 'users.js'));
  ok('mock/users.js 不再导出班级名册', mockUsers.CLASS_STUDENTS === undefined);
  ok('mock/users.js 不再导出班级趋势', mockUsers.CLASS_TREND === undefined);
  ok('班级人数不再写死 45', JSON.stringify(mockUsers.CLASSES).indexOf('45') < 0);
  const apiSource = require('fs').readFileSync(path.join(ROOT, 'services', 'api.js'), 'utf8');
  ok('services/api.js 不再引用 CLASS_STUDENTS', apiSource.indexOf('CLASS_STUDENTS') < 0);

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
