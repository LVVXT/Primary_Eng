/**
 * server/auth.js —— 账号、口令与访问令牌
 *
 * 设计要点：
 *   1. 账号独立存集合 pe_accounts（不放进业务快照 pe_state），重置演示数据不会清掉登录能力；
 *   2. 口令用 PBKDF2-SHA256（随机盐 + 10 万次迭代）存储，任何接口都不回传盐与摘要；
 *   3. 令牌为无状态 HMAC-SHA256 签名串 v1.<payload>.<sig>：
 *      访问令牌 2 小时（说明书 3.1 约束），刷新令牌 7 天，客户端到期前静默续期；
 *      账号上带 tokenVersion，退出登录时 +1，可让该账号已签发的令牌全部失效；
 *   4. 微信登录用云函数上下文里的 OPENID 识别身份，不依赖 code2session 与 AppSecret；
 *      首次需用账号密码登录后在「我的」绑定微信，之后可一键登录。
 */

const crypto = require('crypto');
const users = require('./users');
// 校验规则与小程序端共用：部署包里走 lib/（sync-cloud 生成），本地跑测试时回退到源码目录
let validate;
try {
  validate = require('../lib/utils/validate');
} catch (e) {
  validate = require('../../utils/validate');
}

const COLLECTION = users.COLLECTION;
// 说明书 3.1：访问令牌有效期 2 小时；刷新令牌 7 天，用于到期前静默续期
const TOKEN_TTL = 2 * 3600;
const REFRESH_TTL = 7 * 24 * 3600;
const TOKEN_TYPE = { ACCESS: 'access', REFRESH: 'refresh' };
const ITERATIONS = 100000;
const KEY_LEN = 32;
const DIGEST = 'sha256';

/**
 * 测试账号（首次调用自动写入 pe_accounts，已存在则跳过）
 * 口令只在这里出现，落库前一律转成盐 + 摘要。
 */
const SEED_ACCOUNTS = [
  { userId: 'U202610130001', accountId: 'stu001', username: 'stu001', email: '', password: 'Stu@2026', name: '林小满', role: 1, bindCode: 'STU-8821', studentId: 'U202610130001', classId: 'C302', level: 3, status: 1, tag: '学生 · 3 级' },
  { userId: 'U202609010002', accountId: 'tea001', username: 'tea001', email: '', password: 'Tea@2026', name: '王雅静', role: 2, bindCode: 'TCH-3021', studentId: '', classId: '', status: 1, tag: '教师 · 兼审核员' },
  { userId: 'U202609200003', accountId: 'par001', username: 'par001', email: '', password: 'Par@2026', name: '林女士', role: 3, bindCode: 'STU-8821', studentId: 'U202610130001', classId: 'C302', status: 1, tag: '家长 · 林小满妈妈' },
  { userId: 'U202611090099', accountId: 'stu999', username: 'stu999', email: '', password: 'Stu@2026', name: '停用演示号', role: 1, bindCode: 'STU-8821', studentId: 'U202610130001', classId: 'C302', status: 0, tag: '已停用 · 验证 3003' }
];

/* ------------------------------ 基础工具 ------------------------------ */

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(s, 'base64');
}

function secret() {
  return process.env.PE_TOKEN_SECRET || 'pe-demo-token-secret';
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(String(password), String(salt), ITERATIONS, KEY_LEN, DIGEST).toString('hex');
}

/** 学生绑定码：STU- 加 4 位数字，供家长注册时关联 */
function makeBindCode() {
  return 'STU-' + String(Math.floor(1000 + Math.random() * 9000));
}

function makeSalt() {
  return crypto.randomBytes(16).toString('hex');
}

/** 定长比较，避免时序侧信道；长度不一致直接判负 */
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

function bizError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** 角色访问白名单：未列出的 action 视为任意已登录角色可访问 */
const ROLE_RULES = {
  getHome: [1],
  getWordBooks: [1],
  quizStart: [1],
  quizResume: [1],
  submitAnswer: [1],
  quizFinish: [1],
  finishSession: [1],
  retryWrong: [1],
  getTrainState: [1],
  generatePlan: [1],
  trainStart: [1],
  saveAvatar: [1, 2, 3],
  listMasteredWords: [1],
  unmasterWord: [1],
  touchWord: [1],
  getCalendar: [1],
  listWords: [1, 2],
  searchWords: [1, 2],
  getWordDetail: [1, 2],
  wrongList: [1, 3],
  classReport: [2],
  exportClass: [2],
  listAllWords: [2],
  listBank: [2],
  importBankWords: [2],
  listListenBank: [1, 2],
  listenStart: [1, 2],
  saveWord: [2],
  auditWord: [2],
  listAudit: [2],
  getGradeConfig: [2],
  previewGrade: [2],
  saveGradeConfig: [2]
};

/** @returns {boolean} 该角色能否访问该 action */
function canAccess(role, action) {
  const allow = ROLE_RULES[action];
  if (!allow) return true;
  return allow.indexOf(Number(role)) >= 0;
}

/* ------------------------------ 账号存储（USER 表） ------------------------------ */

/**
 * 构造账号对象：口令在这里加盐哈希，落库由 users.insert / users.save 映射成 USER 行。
 * 说明书 8-1 的 UserID / Name / Role / Password / ClassID / ParentID / Status 一一对应，
 * 扩展字段（Username / Email / OpenId / Extra）见 docs/db-mapping.md。
 */
function buildAccount(item) {
  const salt = makeSalt();
  const username = validate.normalize(item.username || item.accountId);
  const name = String(item.name || username || '').trim();
  return {
    userId: item.userId || users.makeUserId(),
    accountId: username,
    username,
    email: validate.normalize(item.email || ''),
    name,
    avatar: item.avatar || (name ? name.slice(0, 1).toUpperCase() : '词'),
    role: item.role,
    studentId: item.studentId || '',
    classId: item.classId || '',
    parentId: item.parentId || '',
    status: item.status === 0 ? 0 : 1,
    tag: item.tag || '',
    source: item.source || 'seed',
    // 学生若是自助注册，给一个家长绑定用的码（STU-XXXX），家长注册时用它关联
    bindCode: item.bindCode || (item.role === 1 ? makeBindCode() : ''),
    salt,
    hash: hashPassword(item.password, salt),
    tokenVersion: 0,
    openid: '',
    level: item.level,
    createdAt: Date.now(),
    lastLoginAt: null
  };
}

/** 首次调用时写入测试账号（USER 表），已存在则跳过 */
async function ensureSeed(db) {
  await users.ensureCollection(db);
  const total = await users.count(db);
  if (total > 0) return { created: 0, total };

  let created = 0;
  for (let i = 0; i < SEED_ACCOUNTS.length; i += 1) {
    try {
      await users.insert(db, buildAccount(SEED_ACCOUNTS[i]));
      created += 1;
    } catch (e) {
      // 已存在（主键冲突）视为已创建
    }
  }
  return { created, total: created };
}

/** 按登录名查（USER.Username 扩展列） */
function findByAccountId(db, accountId) {
  return users.findByUsername(db, accountId);
}

/** 按邮箱查（USER.Email 扩展列，不区分大小写） */
function findByEmail(db, email) {
  return users.findByEmail(db, email);
}

/** 登录标识：用户名 → 邮箱 → UserID */
function findByLogin(db, input) {
  return users.findByLogin(db, input);
}

function findByOpenid(db, openid) {
  return users.findByOpenid(db, openid);
}

/** 局部更新账号：读改写，避免覆盖 USER.Extra 中的其它字段 */
async function patchAccount(db, account, patch) {
  const next = Object.assign({}, account, patch);
  await users.save(db, next);
  Object.assign(account, patch);
  return true;
}

/** 对外可见字段：绝不包含 salt / hash */
function sanitize(account) {
  if (!account) return null;
  return {
    accountId: account.accountId,
    userId: account.userId || '',
    username: account.username || account.accountId,
    email: account.email || '',
    name: account.name,
    avatar: account.avatar || '',
    avatarUrl: account.avatarUrl || '',
    role: account.role,
    bindCode: account.bindCode || '',
    studentId: account.studentId || '',
    classId: account.classId || '',
    parentId: account.parentId || '',
    status: account.status,
    tag: account.tag || '',
    source: account.source || 'seed',
    wxBound: !!account.openid,
    createdAt: account.createdAt || null,
    lastLoginAt: account.lastLoginAt || null
  };
}

/* ------------------------------ 口令与令牌 ------------------------------ */

function verifyPassword(account, password) {
  if (!account || !account.salt || !account.hash) return false;
  return safeEqual(hashPassword(password, account.salt), account.hash);
}

/**
 * 签发令牌
 * @param {object} account 账号
 * @param {number} ttl 有效期（秒）
 * @param {string} typ access / refresh
 */
function sign(account, ttl, typ) {
  const now = Math.floor(Date.now() / 1000);
  const type = typ || TOKEN_TYPE.ACCESS;
  const life = ttl || (type === TOKEN_TYPE.REFRESH ? REFRESH_TTL : TOKEN_TTL);
  const payload = {
    sub: account.userId || account.accountId,
    role: account.role,
    typ: type,
    v: account.tokenVersion || 0,
    iat: now,
    exp: now + life
  };
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(crypto.createHmac('sha256', secret()).update('v1.' + body).digest());
  return { token: 'v1.' + body + '.' + sig, expiresIn: life, payload };
}

/** 同时签发访问令牌与刷新令牌 */
function issueTokens(account) {
  const access = sign(account, TOKEN_TTL, TOKEN_TYPE.ACCESS);
  const refresh = sign(account, REFRESH_TTL, TOKEN_TYPE.REFRESH);
  return {
    token: access.token,
    expiresIn: access.expiresIn,
    refreshToken: refresh.token,
    refreshExpiresIn: refresh.expiresIn
  };
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const body = parts[1];
  const expect = b64url(crypto.createHmac('sha256', secret()).update('v1.' + body).digest());
  if (!safeEqual(parts[2], expect)) return null;
  let payload = null;
  try {
    payload = JSON.parse(fromB64url(body).toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!payload || !payload.sub || !payload.exp) return null;
  if (payload.exp * 1000 <= Date.now()) return null;
  return payload;
}

/**
 * 校验请求令牌并返回账号
 * @param {object} db 数据库
 * @param {string} token 客户端携带的令牌
 * @throws {code:3001} 未登录 / 已过期 / 令牌已失效
 */
async function authenticate(db, token) {
  const payload = verifyToken(token);
  if (!payload) throw bizError(3001, '登录状态已失效，请重新登录');
  // 刷新令牌只能用于续期，不能直接访问业务接口
  if (payload.typ === TOKEN_TYPE.REFRESH) throw bizError(3001, '刷新令牌不能直接访问接口');
  const account = (await users.findByUserId(db, payload.sub)) || (await findByAccountId(db, payload.sub));
  if (!account) throw bizError(3001, '账号不存在，请重新登录');
  if ((account.tokenVersion || 0) !== (payload.v || 0)) {
    throw bizError(3001, '登录状态已失效，请重新登录');
  }
  if (account.status !== 1) throw bizError(3003, '账号已停用，请联系老师');
  return account;
}

/**
 * 用刷新令牌换取新的访问令牌（静默续期）
 * @throws {3001} 刷新令牌无效 / 已过期 / 已注销
 * @throws {3003} 账号停用
 */
async function refreshTokens(db, refreshToken) {
  const payload = verifyToken(refreshToken);
  if (!payload || payload.typ !== TOKEN_TYPE.REFRESH) {
    throw bizError(3001, '登录状态已失效，请重新登录');
  }
  const account = (await users.findByUserId(db, payload.sub)) || (await findByAccountId(db, payload.sub));
  if (!account) throw bizError(3001, '账号不存在，请重新登录');
  if ((account.tokenVersion || 0) !== (payload.v || 0)) {
    throw bizError(3001, '登录状态已失效，请重新登录');
  }
  if (account.status !== 1) throw bizError(3003, '账号已停用，请联系老师');
  return Object.assign({ account }, issueTokens(account));
}

/* ------------------------------ 登录流程 ------------------------------ */

async function loginWithPassword(db, payload) {
  await ensureSeed(db);
  const accountId = String((payload && payload.accountId) || '').trim().toLowerCase();
  const password = String((payload && payload.password) || '');
  if (!accountId || !password) throw bizError(1001, '请填写账号和密码');

  const account = await findByLogin(db, accountId);
  // 账号不存在与密码错误返回同一提示，避免账号枚举
  if (!account || !verifyPassword(account, password)) {
    throw bizError(3004, '账号或密码错误');
  }
  if (account.status !== 1) throw bizError(3003, '账号已停用，请联系老师');

  await patchAccount(db, account, { lastLoginAt: Date.now() });
  return account;
}

async function loginWithOpenid(db, openid) {
  await ensureSeed(db);
  if (!openid) throw bizError(1001, '未获取到微信身份，请在小程序内操作');
  const account = await findByOpenid(db, openid);
  if (!account) {
    throw bizError(3005, '当前微信还未绑定账号，请先用账号密码登录后在「我的」里绑定');
  }
  if (account.status !== 1) throw bizError(3003, '账号已停用，请联系老师');
  await patchAccount(db, account, { lastLoginAt: Date.now() });
  return account;
}

/* ------------------------------ 注册 ------------------------------ */

/** 按邀请码查班级（说明书 M1-1：学生与教师都用班级邀请码绑定） */
async function findClassByInvite(db, code) {
  const key = String(code || '').trim().toUpperCase();
  if (!key) return null;
  try {
    const res = await db.collection('CLASS').where({ InviteCode: key }).limit(1).get();
    const list = (res && res.data) || [];
    return list[0] || null;
  } catch (e) {
    return null;
  }
}

/** 教师注册后把班级的 TeacherID 指向新账号（说明书 3.7.5 第 3 步） */
async function bindClassTeacher(db, classId, userId) {
  if (!classId || !userId) return false;
  try {
    await db.collection('CLASS').doc(classId).update({ data: { TeacherID: userId } });
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * 解析注册时的角色与绑定目标
 * 学生：班级邀请码 → ClassID；家长：学生绑定码 → ParentID + ClassID；教师：班级邀请码 → ClassID 并回写 TeacherID
 * @throws {1001} 角色非法 / 必填缺失
 * @throws {1002} 邀请码或绑定码无效
 */
async function resolveBinding(db, role, bindCode) {
  if ([1, 2, 3].indexOf(role) < 0) throw bizError(1001, '角色非法');
  const code = String(bindCode || '').trim().toUpperCase();

  if (role === 1) {
    // 学生：填了邀请码就必须有效；不填则建立不进班的独立账号（见 docs/dd-mapping.md 偏差说明）
    if (!code) return { classId: '', parentId: '', target: null };
    const klass = await findClassByInvite(db, code);
    if (!klass) throw bizError(1002, '邀请码或绑定码无效');
    return { classId: klass.ClassID || '', parentId: '', target: klass };
  }

  if (!code) throw bizError(1001, role === 2 ? '请填写班级邀请码' : '请填写孩子的绑定码');

  if (role === 2) {
    const klass = await findClassByInvite(db, code);
    if (!klass) throw bizError(1002, '邀请码或绑定码无效');
    return { classId: klass.ClassID || '', parentId: '', target: klass };
  }

  const child = await users.findByBindCode(db, code);
  if (!child) throw bizError(1002, '邀请码或绑定码无效');
  return { classId: child.classId || '', parentId: child.userId || '', target: child };
}



/**
 * 检查用户名 / 邮箱是否可用（注册页失焦时调用）
 * @returns {{username:object, email:object}}
 */
async function checkAvailability(db, payload) {
  await ensureSeed(db);
  const name = validate.normalize(payload && payload.username);
  const mail = validate.normalize(payload && payload.email);
  const out = {
    username: { value: name, valid: false, available: false, message: '' },
    email: { value: mail, valid: false, available: false, message: '' }
  };

  if (name) {
    const c = validate.checkUsername(name);
    out.username.valid = c.ok;
    out.username.message = c.message;
    if (c.ok) {
      const hit = await findByAccountId(db, name);
      out.username.available = !hit;
      if (hit) out.username.message = validate.MSG.usernameTaken;
    }
  }

  if (mail) {
    const c = validate.checkEmail(mail);
    out.email.valid = c.ok;
    out.email.message = c.message;
    if (c.ok) {
      const hit = await findByEmail(db, mail);
      out.email.available = !hit;
      if (hit) out.email.message = validate.MSG.emailTaken;
    }
  }

  return out;
}

/**
 * 自助注册：默认学生角色，创建后可直接签发令牌实现「注册即登录」
 * @throws {1001} 字段校验不通过
 * @throws {3006} 用户名已存在
 * @throws {3007} 邮箱已注册
 */
async function registerAccount(db, payload) {
  await ensureSeed(db);
  const form = payload || {};

  const check = validate.checkForm({
    username: form.username,
    email: form.email,
    password: form.password,
    confirm: form.confirm === undefined || form.confirm === null ? undefined : form.confirm
  });
  if (!check.ok) throw bizError(1001, check.first);

  // 说明书 3.7.5 第 1 步：角色必须合法；缺省按学生处理
  const role = form.role === undefined || form.role === null || form.role === '' ? 1 : Number(form.role);
  if ([1, 2, 3].indexOf(role) < 0) throw bizError(1001, '角色非法');

  const username = validate.normalize(form.username);
  const email = validate.normalize(form.email);

  if (await findByAccountId(db, username)) throw bizError(3006, validate.MSG.usernameTaken);
  if (await findByEmail(db, email)) throw bizError(3007, validate.MSG.emailTaken);

  // 第 2 步：先校验绑定标识，再写用户记录，避免产生游离账号
  const binding = await resolveBinding(db, role, form.bindCode);

  const nickname = String(form.nickname || '').trim();
  const account = buildAccount({
    accountId: username,
    username,
    email,
    name: nickname || username,
    password: form.password,
    role,
    status: 1,
    source: 'register',
    tag: { 1: '自助注册 · 学生', 2: '自助注册 · 教师', 3: '自助注册 · 家长' }[role],
    level: role === 1 ? 1 : undefined,
    classId: binding.classId,
    parentId: binding.parentId,
    bindCode: role === 1 ? '' : String(form.bindCode || '').trim()
  });
  // 学生：StudentID 必须指向自己，否则所有新学生的答题/学习状态会落到演示学生身上
  if (role === 1) account.studentId = account.userId;
  // 家长：StudentID 指向绑定的孩子，家长视角据此只读孩子的数据
  if (role === 3) account.studentId = binding.parentId || '';

  let saved = null;
  try {
    saved = (await users.insert(db, account)) || account;
  } catch (e) {
    if (e && e.code === 1001) throw e;
    // 并发注册撞 UserID / 唯一键时，按用户名已存在处理
    throw bizError(3006, validate.MSG.usernameTaken);
  }

  // 第 3 步：教师注册后接管班级（说明书 3.7.5：UPDATE CLASS SET TeacherID）
  let teacherBound = false;
  if (role === 2) teacherBound = await bindClassTeacher(db, binding.classId, saved.userId);

  return Object.assign({}, saved, { teacherBound: teacherBound });
}

/**
 * 绑定微信：一个 openid 只允许绑定一个账号，冲突时先解绑原账号
 * @returns {{account:object, reboundFrom:string}}
 */
async function bindOpenid(db, accountOrId, openid) {
  if (!openid) throw bizError(1001, '未获取到微信身份');
  const target = typeof accountOrId === 'string' ? await findByAccountId(db, accountOrId) : accountOrId;
  if (!target) throw bizError(2001, '账号不存在');
  const occupied = await findByOpenid(db, openid);
  let reboundFrom = '';
  if (occupied && occupied.userId !== target.userId) {
    await patchAccount(db, occupied, { openid: '' });
    reboundFrom = occupied.accountId;
  }
  try {
    await patchAccount(db, target, { openid });
  } catch (e) {
    throw bizError(2001, '绑定失败，请稍后重试');
  }
  return { reboundFrom };
}

/** 退出登录：tokenVersion +1，使该账号已签发令牌全部失效 */
async function revoke(db, account) {
  const next = (account.tokenVersion || 0) + 1;
  await patchAccount(db, account, { tokenVersion: next });
  return next;
}

/** 登录页展示的测试账号（仅在示范模式下返回口令） */
function testAccounts(demoMode) {
  return SEED_ACCOUNTS.map((a) => ({
    accountId: a.accountId,
    name: a.name,
    role: a.role,
    tag: a.tag,
    status: a.status,
    password: demoMode === false ? '' : a.password
  }));
}

module.exports = {
  ROLE_RULES,
  canAccess,
  COLLECTION,
  TOKEN_TTL,
  REFRESH_TTL,
  TOKEN_TYPE,
  SEED_ACCOUNTS,
  ensureSeed,
  findByAccountId,
  findByOpenid,
  sanitize,
  hashPassword,
  verifyPassword,
  sign,
  issueTokens,
  refreshTokens,
  verifyToken,
  authenticate,
  loginWithPassword,
  loginWithOpenid,
  checkAvailability,
  registerAccount,
  bindOpenid,
  revoke,
  testAccounts,
  bizError
};
