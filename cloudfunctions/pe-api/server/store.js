/**
 * 云函数侧状态容器 —— 按《数据库设计说明书》的 8 张表分表持久化
 *
 * 对外仍保持与小程序端 utils/store.js 相同的接口（load / get / save / flush / reset），
 * 因此 services/api.js 的业务代码不用改：
 *   load()   → 首次冷启动时从各表读行（全量缓存 rows）
 *   bind()   → 按当前账号把全量行切成「只有本人数据」的视图（数据隔离）
 *   业务处理 → 同步修改该视图
 *   flush()  → 只把视图里的行（私有集合）与共享行写回，删除仅限私有集合
 *
 * 数据隔离口径（PRD F1.2 / 说明书 3.7）：
 *   · 学生：答题 / 错题 / 方案 / 报告 / 学习状态 / 会话 只属于本人 UserID；
 *   · 家长：上述数据只属于其绑定的孩子（USER.ParentID / account.studentId）；
 *   · 教师：没有个人学习数据，只能看到班级聚合结果（名册由 repo.classRoster 计算）。
 */

const { createSeed } = require('../mock/seed');
const seedWords = require('../mock/words').WORDS;
const repo = require('./repo');
const users = require('./users');

let rowsAll = null;    // 全量行（按集合），冷启动加载一次，之后增量更新
let current = null;    // 当前请求的按账号视图 { state, baseline, dirty, account }
let guest = null;      // 未绑定账号时的只读视图（公开 action 用）
let database = null;
let source = '';
let classAt = 0;       // CLASS 上一次刷新时间
let userAt = 0;        // USER（名册）上一次刷新时间
let bound = null;      // 当前登录账号（用于回写学生级别）

// 班级名与名册的刷新节奏：班级 10s、名册 5s；注册/重置时强制刷新。
// 每次请求都重读会明显拉长响应时间，这里用短 TTL 折中「新鲜」与「快」。
const CLASS_TTL = 10000;
const USER_TTL = 5000;

async function load(db) {
  database = db || database;
  if (!database) throw new Error('database not ready');
  if (rowsAll) return rowsAll;

  const res = await repo.init(database, createSeed);
  rowsAll = res.rows;
  // USER 不在 repo 的差量写范围内（由 users.js 维护），单独读进全量缓存供名册使用。
  // CLASS 已随 readTables 一起读到，这里直接用 USER 算人数，省掉再查一次 CLASS。
  try {
    rowsAll.USER = await repo.readUsers(database);
  } catch (e) {
    rowsAll.USER = [];
  }
  if (!rowsAll.CLASS || !rowsAll.CLASS.length) {
    try {
      rowsAll.CLASS = await repo.readClasses(database);
    } catch (e) {
      rowsAll.CLASS = [];
    }
  } else {
    recountClasses();
  }
  classAt = Date.now();
  userAt = Date.now();
  source = res.source;
  console.log('[store] 数据来源 ' + source + '，已加载 ' + Object.keys(rowsAll).length + ' 个集合');
  await repairConfig();
  try {
    await repairSeedWords();
  } catch (e) {
    // 自愈失败只记日志，绝不能让登录 / 首页跟着挂
    console.log('[store] 种子词自愈失败：' + ((e && e.message) || e));
  }
  return rowsAll;
}

/**
 * 历史数据自愈：补齐「代码里有、库里没有」的种子词。
 *
 * 为什么需要：repo.init 只在**所有表都空**时灌种子。早期版本 mock/words 只有 7 个词，
 * 线上库就是那时候建的；后来词库扩到 78 个，新增的词永远不会进库 ——
 * 表现就是「教师这边题库很全，学生那边分级测试提示题库不足」。
 *
 * 只按 WordID 增量插入缺失的种子词，不动教师自建 / 导入的词，也不删任何行；
 * 已存在时只是一次内存比对，开销可以忽略。
 */
async function repairSeedWords() {
  if (!database || !rowsAll) return 0;
  const rowsInDb = rowsAll.WORD || [];
  const haveId = new Set(rowsInDb.map((r) => r.WordID || r._id));
  // WORD 表有 Word 唯一索引：同词形的教师导入词已经占位，不能再插一条种子词，
  // 否则整个批量写入会被唯一键冲突打回（这正是第一次自愈失败的原因）
  const haveWord = new Set(rowsInDb.map((r) => String(r.Word || '').toLowerCase()));
  const missing = seedWords.filter((w) => !haveId.has(w.id) && !haveWord.has(String(w.word).toLowerCase()));
  if (!missing.length) return 0;

  const rows = repo.toRows({ words: missing }).WORD || [];
  if (!rows.length) return 0;
  const res = await repo.writeRowsSafe(database, 'WORD', rows);
  if (res.ok) rowsAll.WORD = rowsInDb.concat(rows.slice(0, res.ok));
  console.log('[store] 补齐种子词 ' + res.ok + '/' + rows.length +
    '（库中原有 ' + haveId.size + ' 个，同词形跳过 ' + (missing.length - rows.length) + '，失败 ' + res.failed.length + '）');
  return res.ok;
}

/**
 * 历史数据自愈：CONFIG.Rules 缺字段时用默认值补全并写回一次。
 *
 * 旧环境里 Rules 曾被写成 {}，而 `rules.ability.A` 没有兜底，
 * 会让首页 / 个人中心 / 报告页整条链路报 "Cannot read properties of undefined"。
 * 读取侧已用 normalizeRules 兜底，这里把数据库也修好，避免每个新实例再遇到。
 */
async function repairConfig() {
  const row = (rowsAll.CONFIG || [])[0];
  if (!row || !repo.rulesIncomplete(row.Rules)) return;
  row.Rules = repo.normalizeRules(row.Rules);
  try {
    await repo.writeDiff(database, {}, { CONFIG: [row] }, { deleteAllow: [] });
    console.log('[store] CONFIG.Rules 已补全默认字段');
  } catch (e) {
    // 写失败不影响读取：fromRows 已经用默认值兜底
  }
}

/** 用内存里的 USER 行重算班级人数（不查库） */
function recountClasses() {
  const people = rowsAll.USER || [];
  const countOf = (classId) => people.filter((u) => u.Role === 1 && u.ClassID === classId && u.Status !== 0).length;
  (rowsAll.CLASS || []).forEach((c) => {
    c.Extra = Object.assign({}, c.Extra, { StudentCount: countOf(c.ClassID) });
  });
}

/**
 * 重新读 USER / CLASS：注册、换班、教师接管班级后立刻可见
 * @param {boolean} force 忽略 TTL，立即重读
 * @param {boolean} withUsers 是否需要名册（只有教师端需要；学生/家长跳过，减少一次查询）
 * @param {boolean} withClass 是否刷新班级（答题类 action 传 false，直接用缓存）
 */
async function refreshRoster(db, force, withUsers, withClass) {
  if (!rowsAll) return;
  const target = db || database;
  if (!target) return;
  const now = Date.now();
  // 答题这类高频请求不必刷新班级（页面上也不显示班级），沿用缓存，少一次数据库往返
  const wantClass = withClass === undefined ? true : !!withClass;
  const needClass = wantClass && (force || !classAt || now - classAt >= CLASS_TTL);
  const needUsers = force || (withUsers === true && (!userAt || now - userAt >= USER_TTL));
  if (!needClass && !needUsers) return;
  try {
    if (needClass) {
      const list = await repo.readClasses(target);
      const people = rowsAll.USER || [];
      const countOf = (classId) => people.filter((u) => u.Role === 1 && u.ClassID === classId && u.Status !== 0).length;
      rowsAll.CLASS = list.map((c) => ({
        _id: c.id,
        ClassID: c.id,
        ClassName: c.name,
        Grade: c.grade,
        TeacherID: c.teacherId || '',
        CreateTime: c.createTime,
        InviteCode: c.inviteCode,
        Extra: { StudentCount: countOf(c.id) }
      }));
      classAt = Date.now();
    }
    if (needUsers) {
      const people = await repo.readUsers(target);
      const countOf = (classId) => people.filter((u) => u.Role === 1 && u.ClassID === classId && u.Status !== 0).length;
      // 名册刷新后同步班级人数，避免班级卡显示旧值
      (rowsAll.CLASS || []).forEach((c) => {
        c.Extra = Object.assign({}, c.Extra, { StudentCount: countOf(c.ClassID) });
      });
      rowsAll.USER = people;
      userAt = Date.now();
    }
  } catch (e) {
    // 读失败沿用缓存，不阻断请求
  }
}

function resolveClass(account, classes, people) {
  const list = classes || [];
  const find = (id) => list.filter((c) => c.id === id)[0] || null;
  if (account.role === 2) {
    const mine = list.filter((c) => c.teacherId && c.teacherId === account.userId)[0];
    if (mine) return mine;
    return find(account.classId);
  }
  if (account.role === 3) {
    const child = (people || []).filter((u) => u.UserID === account.studentId)[0];
    return find((child && child.ClassID) || account.classId);
  }
  return find(account.classId);
}

function teacherNameOf(klass, people) {
  if (!klass || !klass.teacherId) return '';
  const hit = (people || []).filter((u) => u.UserID === klass.teacherId)[0];
  return hit ? hit.Name : '';
}

function buildUser(account, klass, people) {
  const name = account.name || account.username || '';
  const avatar = account.avatar || (name ? name.slice(0, 1) : '词');
  // 微信头像：只有绑定微信并同步过头像才有值；没有就沿用首字母头像（avatar）
  const avatarUrl = account.avatarUrl || '';
  const wxBound = !!account.openid;
  const school = '阳光小学';
  const className = klass ? klass.name : (account.role === 1 ? '未加入班级' : '尚未接管班级');

  if (account.role === 1) {
    return {
      id: account.userId,
      role: 1,
      name,
      avatar,
      avatarUrl,
      wxBound,
      school,
      className,
      classId: klass ? klass.id : '',
      teacher: teacherNameOf(klass, people),
      level: account.level || 1,
      bindCode: account.bindCode || '',
      joinDate: account.createdAt ? new Date(account.createdAt).toISOString().slice(0, 10) : ''
    };
  }
  if (account.role === 2) {
    return {
      id: account.userId,
      role: 2,
      name,
      avatar,
      avatarUrl,
      wxBound,
      school,
      className: klass ? klass.name : '尚未接管班级',
      classId: klass ? klass.id : '',
      teacherCode: account.bindCode || '',
      isAuditor: true
    };
  }
  const child = (people || []).filter((u) => u.UserID === account.studentId)[0];
  return {
    id: account.userId,
    role: 3,
    name,
    avatar,
    avatarUrl,
    wxBound,
    school,
    className: klass ? klass.name : '未加入班级',
    classId: klass ? klass.id : '',
    childId: account.studentId || '',
    childName: child ? child.Name : '',
    childLevel: child ? child.Level : 0,
    bindCode: account.bindCode || ''
  };
}

/**
 * 绑定当前账号：生成「只有本人数据」的视图，并装配用户/班级/名册聚合
 * @param {object} account 登录账号（auth.sanitize 前后的对象均可）
 */
function bind(account) {
  if (!rowsAll) throw new Error('store not loaded');
  const acc = account || {};
  const scoped = repo.scopeRows(rowsAll, acc);
  const state = repo.fromRows(scoped);
  const people = rowsAll.USER || [];
  const klass = resolveClass(acc, state.classes, people);
  const shown = klass
    ? Object.assign({}, klass, {
      studentCount: people.filter((u) => u.Role === 1 && u.ClassID === klass.id && u.Status !== 0).length,
      teacher: teacherNameOf(klass, people)
    })
    : null;

  state.classes = (state.classes || []).map((c) => Object.assign({}, c, {
    studentCount: people.filter((u) => u.Role === 1 && u.ClassID === c.id && u.Status !== 0).length
  }));
  state.classInfo = shown;
  state.user = buildUser(acc, klass, people);
  state.role = acc.role;
  state.savedStudent = acc.role === 1 ? state.user : null;

  // 教师视角：班级名册与近 7 天趋势由真实表数据聚合，内置到视图里
  if (acc.role === 2) {
    state.classRoster = repo.classRoster(rowsAll, klass ? klass.id : '');
    state.classTrend = repo.classTrend(rowsAll, klass ? klass.id : '');
  }

  current = {
    account: { role: acc.role, userId: acc.userId, studentId: acc.studentId || '', level: acc.level },
    state,
    baseline: scoped,
    dirty: false
  };
  bound = {
    userId: acc.userId,
    role: acc.role,
    level: acc.level,
    avatarUrl: acc.avatarUrl || ''
  };
  return state;
}

/** 不绑定账号时的只读视图（getRoleOptions 等公开 action 用） */
function guestView() {
  if (!guest) {
    const scoped = repo.scopeRows(rowsAll || {}, { role: 0 });
    guest = { state: repo.fromRows(scoped), baseline: scoped, dirty: false, account: { role: 0 } };
  }
  return guest.state;
}

function get() {
  if (current) return current.state;
  return guestView();
}

/** 当前视图里是否已有该会话（有则不必再查库） */
function hasSession(sessionId) {
  if (!current || !sessionId) return false;
  return (current.state.sessions || []).some((s) => s.id === sessionId);
}

/**
 * 从数据库读回会话并重建视图。
 *
 * 触发场景：云函数是多实例的——会话在 A 实例创建并落库，紧接着的提交可能落到 B 实例，
 * B 的内存快照里没有这条会话，旧实现直接返回 1002「会话已失效，请重新开始」，
 * 表现为答题中途反复提示会话失效。这里在提交/结算/续考之前把会话读回来。
 *
 * @param {object} db 数据库
 * @param {object} account 当前账号
 * @param {string} sessionId 指定会话 id；为空时读该学生的全部会话（续考/继续训练）
 * @returns {boolean} 是否读到了新会话
 */
async function syncSessions(db, account, sessionId) {
  if (!rowsAll || !account || account.role !== 1) return false;
  const target = db || database;
  if (!target) return false;
  const list = [];
  if (sessionId) {
    const row = await repo.readSessionById(target, sessionId);
    if (row && row.UserID === account.userId) list.push(row);
  } else {
    const rows = await repo.readSessionsByUser(target, account.userId);
    rows.forEach((row) => {
      if (row.UserID === account.userId) list.push(row);
    });
  }
  if (!list.length) return false;

  const map = new Map((rowsAll.QUIZ_SESSION || []).map((r) => [r._id, r]));
  let changed = false;
  list.forEach((row) => {
    const old = map.get(row._id);
    if (!old || JSON.stringify(old) !== JSON.stringify(row)) {
      map.set(row._id, row);
      changed = true;
    }
  });
  if (!changed) return false;
  rowsAll.QUIZ_SESSION = Array.from(map.values());
  bind(account); // 用最新的行重建视图与基线
  return true;
}

/**
 * 重新读当前账号的逐词状态（掌握 / 撤销掌握跨实例可见）
 *
 * USER_WORD_STATE 与其它业务表一样是「冷启动读一次 + 只合并本实例写回」的快照：
 * 另一个实例刚把某个词标成已掌握，本实例的内存里还是旧状态 ——
 * 不重读就会出现「已掌握列表里没有它」「下一轮又抽到它」。
 */
async function syncWordStates(db, account) {
  if (!rowsAll || !account) return false;
  const target = db || database;
  if (!target) return false;
  const userId = account.role === 3 ? account.studentId : account.userId;
  if (!userId) return false;
  const rows = await repo.readWordStatesByUser(target, userId);
  if (!rows.length) return false;

  const map = new Map((rowsAll.USER_WORD_STATE || []).map((r) => [r._id, r]));
  let changed = false;
  rows.forEach((row) => {
    const old = map.get(row._id);
    if (!old || JSON.stringify(old) !== JSON.stringify(row)) {
      map.set(row._id, row);
      changed = true;
    }
  });
  if (!changed) return false;
  rowsAll.USER_WORD_STATE = Array.from(map.values());
  bind(account); // 用最新行重建视图与基线
  return true;
}

/**
 * 自检专用：从内存缓存里去掉一条会话（保留数据库行），
 * 用来模拟「提交落到了另一个实例、那个实例的缓存里没有这条会话」。
 */
function forgetSession(sessionId) {
  if (!rowsAll || !sessionId) return false;
  const before = (rowsAll.QUIZ_SESSION || []).length;
  rowsAll.QUIZ_SESSION = (rowsAll.QUIZ_SESSION || []).filter((r) => r._id !== sessionId);
  if (current) current.state.sessions = (current.state.sessions || []).filter((s) => s.id !== sessionId);
  return rowsAll.QUIZ_SESSION.length !== before;
}

function save() {
  if (!current) return guestView();
  current.dirty = true;
  return current.state;
}

/** 绑定当前登录账号：学生升级后把 Level 回写到 USER 表 */
function bindAccount(account) {
  if (!account) {
    bound = null;
    return;
  }
  bound = {
    userId: account.userId,
    role: account.role,
    level: account.level,
    avatarUrl: account.avatarUrl || ''
  };
}

/**
 * 头像地址变了就写回 USER.Extra.AvatarUrl（与 syncProfile 同一套「只写变动字段」思路）
 */
async function syncAvatar() {
  if (!bound || !bound.userId || !current || !current.state.user) return;
  const url = current.state.user.avatarUrl || '';
  if (url === (bound.avatarUrl || '')) return;
  await users.updateAvatar(database, bound.userId, url);
  bound.avatarUrl = url;
  const row = (rowsAll.USER || []).filter((u) => u.UserID === bound.userId)[0];
  if (row) {
    row.Extra = Object.assign({}, row.Extra || {}, { AvatarUrl: url });
    row.AvatarUrl = url;
  }
}

async function syncProfile() {
  if (!bound || !bound.userId || !current || !current.state.user) return;
  if (bound.role !== 1) return;
  const lv = current.state.user.level;
  if (!lv || lv === bound.level) return;
  await users.updateLevel(database, bound.userId, lv);
  bound.level = lv;
  const row = (rowsAll.USER || []).filter((u) => u.UserID === bound.userId)[0];
  if (row) row.Level = lv;
}

/** 把本次写回的行合并进全量缓存，保证同容器内后续请求读到最新数据 */
function mergeRows(rows, account) {
  const owned = {};
  if (account.role === 1 && account.userId) owned[account.userId] = true;
  if (account.role === 3 && account.studentId) owned[account.studentId] = true;

  repo.OWNED_COLLECTIONS.forEach((name) => {
    const keep = (rowsAll[name] || []).filter((r) => !owned[r.UserID]);
    rowsAll[name] = keep.concat(rows[name] || []);
  });
  // 题目表按 id 合并（本次只产出自己的题，不能覆盖别人的题）
  const qMap = new Map((rowsAll.QUESTION || []).map((r) => [r._id, r]));
  (rows.QUESTION || []).forEach((r) => qMap.set(r._id, r));
  rowsAll.QUESTION = Array.from(qMap.values());
  // 词库 / 班级 / 配置 / 审计是全量的，直接覆盖
  ['WORD', 'CLASS', 'CONFIG', 'AUDIT_LOG'].forEach((name) => {
    if (rows[name]) rowsAll[name] = rows[name];
  });
}

async function flush() {
  if (!current || !current.dirty || !database) return;
  const state = current.state;
  const rows = repo.toRows(state);
  // CLASS 由 auth 在注册/接管班级时直接写库，业务视图不回写，避免旧缓存把 TeacherID 覆盖回去
  delete rows.CLASS;
  repo.validateAll(rows); // 说明书第 6 章约束：写前校验，失败直接抛错
  await repo.writeDiff(database, current.baseline, rows, { deleteAllow: repo.OWNED_COLLECTIONS });
  mergeRows(rows, current.account);
  current.baseline = rows;
  current.dirty = false;
  classAt = 0; // 名册可能在本次写入中变化，下次请求重新读
  userAt = 0;
  await syncProfile();
  await syncAvatar();
}

/** 重置：清空业务表并重灌种子（USER 表保持不变） */
async function reset() {
  if (!database) throw new Error('database not ready');
  const res = await repo.reset(database, createSeed);
  rowsAll = res.rows;
  if (!rowsAll.USER) rowsAll.USER = await repo.readUsers(database);
  current = null;
  guest = null;
  recountClasses();
  classAt = Date.now();
  userAt = Date.now();
  return res.state;
}

/** 兼容旧接口 */
function init() {
  return get();
}

function info() {
  const counts = {};
  Object.keys(rowsAll || {}).forEach((k) => {
    counts[k] = (rowsAll[k] || []).length;
  });
  return {
    source,
    collections: repo.COLLECTIONS,
    rows: counts
  };
}

module.exports = {
  init,
  load,
  bind,
  get,
  hasSession,
  syncSessions,
  syncWordStates,
  forgetSession,
  save,
  flush,
  reset,
  refreshRoster,
  bindAccount,
  info,
  COLLECTION: 'WORD',
  DOC_ID: 'main'
};
