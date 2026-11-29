/**
 * server/users.js —— USER 表读写（说明书 8-1）
 *
 * 账号对象（业务层使用）与 USER 行（落库）之间的唯一转换点：
 *   account.userId    ↔ USER.UserID（主键）
 *   account.username  ↔ USER.Username（扩展列，登录名）
 *   account.email     ↔ USER.Email（扩展列）
 *   account.hash      ↔ USER.Password（PBKDF2-SHA256 摘要，64 位十六进制）
 *   account.salt      ↔ USER.Extra.Salt
 *   account.openid    ↔ USER.OpenId
 *   其余扩展字段收在 USER.Extra，避免污染说明书字段。
 */

const S = require('./schema');

const COLLECTION = 'USER';
const USER_ID_PREFIX = 'U';

function num(v, dft) {
  return S.num(v, dft);
}

/** USER 行 → 账号对象 */
function rowToAccount(row) {
  if (!row) return null;
  const ex = row.Extra || {};
  return {
    accountId: row.Username || row.UserID,
    userId: row.UserID,
    username: row.Username || row.UserID,
    email: row.Email || '',
    name: row.Name,
    avatar: ex.Avatar || '',
    // 微信头像（已绑定微信并同步过才有值）；与首字母头像 avatar 分开存
    avatarUrl: ex.AvatarUrl || '',
    role: row.Role,
    bindCode: ex.BindCode || '',
    studentId: ex.StudentID || '',
    classId: row.ClassID || '',
    parentId: row.ParentID || '',
    status: row.Status,
    tag: ex.Tag || '',
    source: ex.Source || 'seed',
    salt: ex.Salt || '',
    hash: row.Password || '',
    tokenVersion: num(ex.TokenVersion, 0),
    openid: row.OpenId || '',
    level: ex.Level === undefined ? undefined : num(ex.Level, 1),
    createdAt: row.CreateTime,
    lastLoginAt: ex.LastLoginAt || null
  };
}

/** 账号对象 → USER 行（prev 用于保留未在账号对象上的字段） */
function accountToRow(account, prev) {
  const old = (prev && prev.Extra) || {};
  const prevRow = prev || {};
  const extra = {
    Salt: account.salt || old.Salt || '',
    TokenVersion: account.tokenVersion === undefined ? num(old.TokenVersion, 0) : num(account.tokenVersion, 0),
    Avatar: account.avatar || old.Avatar || '',
    AvatarUrl: account.avatarUrl === undefined ? (old.AvatarUrl || '') : (account.avatarUrl || ''),
    BindCode: account.bindCode !== undefined ? account.bindCode : old.BindCode || '',
    StudentID: account.studentId !== undefined ? account.studentId : old.StudentID || '',
    Level: account.level === undefined ? (old.Level === undefined ? undefined : old.Level) : num(account.level, 1),
    Tag: account.tag !== undefined ? account.tag : old.Tag || '',
    Source: account.source || old.Source || 'seed',
    LastLoginAt: account.lastLoginAt === undefined ? old.LastLoginAt || null : account.lastLoginAt
  };
  if (extra.Level === undefined) delete extra.Level;

  return {
    _id: account.userId,
    UserID: account.userId,
    Name: account.name,
    Role: account.role,
    Phone: account.phone || prevRow.Phone || '',
    PhoneEnc: prevRow.PhoneEnc || '',
    Password: account.hash || prevRow.Password || '',
    ClassID: account.classId !== undefined ? account.classId : prevRow.ClassID || '',
    ParentID: account.parentId !== undefined ? account.parentId : prevRow.ParentID || '',
    CreateTime: account.createdAt || prevRow.CreateTime || Date.now(),
    Status: account.status === 0 ? 0 : 1,
    ConsentTime: prevRow.ConsentTime || account.createdAt || Date.now(),
    Username: account.username || account.accountId,
    Email: account.email || '',
    OpenId: account.openid || '',
    Extra: extra
  };
}

function makeUserId() {
  const rand = Math.floor(Math.random() * 1000);
  return USER_ID_PREFIX + Date.now() + (rand < 10 ? '00' + rand : rand < 100 ? '0' + rand : rand);
}

/* ------------------------------ 查询 ------------------------------ */

async function findByUserId(db, userId) {
  const id = String(userId || '').trim();
  if (!id) return null;
  try {
    const res = await db.collection(COLLECTION).doc(id).get();
    return rowToAccount(res && res.data);
  } catch (e) {
    return null;
  }
}

async function findOne(db, field, value) {
  const v = String(value || '').trim();
  if (!v) return null;
  try {
    const res = await db.collection(COLLECTION).where({ [field]: v }).limit(1).get();
    const list = (res && res.data) || [];
    return rowToAccount(list[0]);
  } catch (e) {
    return null;
  }
}

function findByUsername(db, username) {
  return findOne(db, 'Username', username);
}

function findByEmail(db, email) {
  return findOne(db, 'Email', email);
}

function findByOpenid(db, openid) {
  return findOne(db, 'OpenId', openid);
}

/**
 * 按绑定码查学生（家长注册时用；BindCode 在 Extra 里，取角色为学生的行在内存里比对）
 * @param {object} db 数据库
 * @param {string} code 学生绑定码
 */
async function findByBindCode(db, code) {
  const key = String(code || '').trim().toUpperCase();
  if (!key) return null;
  try {
    const res = await db.collection(COLLECTION).where({ Role: 1 }).limit(100).get();
    const list = (res && res.data) || [];
    const hit = list.find((row) => String((row.Extra || {}).BindCode || '').toUpperCase() === key);
    return hit ? rowToAccount(hit) : null;
  } catch (e) {
    return null;
  }
}

/** 登录标识：用户名 → 邮箱 → UserID（兼容旧令牌里的账号名） */
async function findByLogin(db, input) {
  const key = String(input || '').trim();
  if (!key) return null;
  const byName = await findByUsername(db, key);
  if (byName) return byName;
  const byMail = await findByEmail(db, key);
  if (byMail) return byMail;
  return findByUserId(db, key);
}

async function count(db) {
  try {
    const res = await db.collection(COLLECTION).count();
    return (res && res.total) || 0;
  } catch (e) {
    return 0;
  }
}

/* ------------------------------ 写入 ------------------------------ */

async function ensureCollection(db) {
  if (typeof db.createCollection !== 'function') return;
  try {
    await db.createCollection(COLLECTION);
  } catch (e) {
    /* 已存在 */
  }
}

async function insert(db, account) {
  const row = accountToRow(account);
  const check = S.validateRow('USER', row);
  if (!check.ok) {
    const err = new Error('用户数据校验失败：' + check.errors.join('；'));
    err.code = 1001;
    throw err;
  }
  try {
    await db.collection(COLLECTION).add({ data: row });
  } catch (e) {
    const err = new Error(e && e.message ? e.message : '用户写入失败');
    err.code = 2001;
    throw err;
  }
  return rowToAccount(row);
}

/** 保存整行（先读后写，保证 Extra 不丢字段） */
async function save(db, account) {
  let prev = null;
  try {
    const res = await db.collection(COLLECTION).doc(account.userId).get();
    prev = (res && res.data) || null;
  } catch (e) {
    prev = null;
  }
  const row = accountToRow(account, prev);
  const check = S.validateRow('USER', row);
  if (!check.ok) {
    const err = new Error('用户数据校验失败：' + check.errors.join('；'));
    err.code = 1001;
    throw err;
  }
  const patch = Object.assign({}, row);
  delete patch._id;
  if (prev) {
    await db.collection(COLLECTION).doc(account.userId).update({ data: patch });
  } else {
    try {
      await db.collection(COLLECTION).add({ data: row });
    } catch (e) {
      await db.collection(COLLECTION).doc(account.userId).update({ data: patch });
    }
  }
  return rowToAccount(row);
}

/** 更新学生当前级别（quizFinish 升级后调用） */
async function updateLevel(db, userId, level) {
  if (!userId) return false;
  try {
    await db.collection(COLLECTION).doc(userId).update({ data: { 'Extra.Level': num(level, 1) } });
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * 只更新头像地址（USER.Extra.AvatarUrl），其余字段原样保留
 * @param {object} db 数据库
 * @param {string} userId 用户 ID
 * @param {string} url 头像地址（cloud:// 文件 ID 或 https 链接；空串表示清空，回退首字母头像）
 */
async function updateAvatar(db, userId, url) {
  const id = String(userId || '').trim();
  if (!id) {
    const err = new Error('缺少用户标识');
    err.code = 1001;
    throw err;
  }
  const res = await db.collection(COLLECTION).doc(id).get();
  const row = res && res.data;
  if (!row) {
    const err = new Error('账号不存在');
    err.code = 1002;
    throw err;
  }
  const extra = Object.assign({}, row.Extra || {}, { AvatarUrl: String(url || '') });
  await db.collection(COLLECTION).doc(id).update({ data: { Extra: extra } });
  return extra.AvatarUrl;
}

module.exports = {
  updateAvatar,
  COLLECTION,
  makeUserId,
  rowToAccount,
  accountToRow,
  findByUserId,
  findByUsername,
  findByEmail,
  findByOpenid,
  findByBindCode,
  findByLogin,
  count,
  ensureCollection,
  insert,
  save,
  updateLevel
};
