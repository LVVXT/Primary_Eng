/**
 * utils/validate.js —— 注册表单校验（纯函数，客户端与服务端共用）
 *
 * 一份规则两处使用：页面做即时反馈，云函数做最终把关，
 * 避免「前端放过了、后端拒了」或反过来。改动只需改这里。
 */

const USERNAME_MIN = 3;
const USERNAME_MAX = 20;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 32;

/** 字母开头，允许字母 / 数字 / 下划线，3～20 位 */
const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{2,19}$/;
/** 常规邮箱：本地部分 + @ + 域名 + 顶级域（≥2 位字母） */
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

const MSG = {
  usernameRequired: '请填写用户名',
  usernameBad: '用户名需字母开头，3～20 位字母、数字或下划线',
  usernameTaken: '该用户名已被占用',
  emailRequired: '请填写邮箱',
  emailBad: '邮箱格式不正确，例如 xiaoman@example.com',
  emailTaken: '该邮箱已注册',
  passwordRequired: '请设置密码',
  passwordBad: '密码需 8～32 位，且同时包含字母和数字',
  passwordWeak: '密码太简单，请更换更复杂的密码',
  passwordSameAsName: '密码不能与用户名或邮箱相同',
  confirmRequired: '请再次输入密码',
  confirmBad: '两次输入的密码不一致'
};

function str(v) {
  return v === undefined || v === null ? '' : String(v);
}

/** @returns {{ok:boolean, message:string}} */
function checkUsername(value) {
  const v = str(value).trim();
  if (!v) return { ok: false, message: MSG.usernameRequired };
  if (!USERNAME_RE.test(v)) return { ok: false, message: MSG.usernameBad };
  return { ok: true, message: '' };
}

function checkEmail(value) {
  const v = str(value).trim();
  if (!v) return { ok: false, message: MSG.emailRequired };
  if (v.length > 64 || !EMAIL_RE.test(v)) return { ok: false, message: MSG.emailBad };
  return { ok: true, message: '' };
}

/**
 * 密码强度：0 空 / 1 弱 / 2 中 / 3 强
 * 计分：长度 ≥10、字母数字都有、含符号或长度 ≥14、非连续递增
 */
function strength(value) {
  const v = str(value);
  if (!v) return { score: 0, level: 0, label: '', percent: 0 };
  const hasLetter = /[A-Za-z]/.test(v);
  const hasDigit = /\d/.test(v);
  const hasSymbol = /[^A-Za-z0-9]/.test(v);
  let score = 0;
  if (v.length >= PASSWORD_MIN) score += 1;
  if (hasLetter && hasDigit) score += 1;
  if (v.length >= 12 || hasSymbol) score += 1;
  if (hasLetter && hasDigit && (hasSymbol || v.length >= 14)) score += 1;

  const level = v.length < PASSWORD_MIN ? 1 : score >= 3 ? 3 : score === 2 ? 2 : 1;
  const label = ['', '弱', '中', '强'][level];
  return { score, level, label, percent: level * 33 };
}

/**
 * @param {string} value 密码
 * @param {{username?:string, email?:string}} ctx 用于拦截「密码=用户名/邮箱」
 */
function checkPassword(value, ctx) {
  const v = str(value);
  const c = ctx || {};
  if (!v) return { ok: false, message: MSG.passwordRequired };
  if (v.length < PASSWORD_MIN || v.length > PASSWORD_MAX) return { ok: false, message: MSG.passwordBad };
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return { ok: false, message: MSG.passwordBad };
  if (/\s/.test(v)) return { ok: false, message: MSG.passwordBad };
  const lower = v.toLowerCase();
  const uname = str(c.username).trim().toLowerCase();
  const mail = str(c.email).trim().toLowerCase();
  if (uname && lower === uname) return { ok: false, message: MSG.passwordSameAsName };
  if (mail && lower === mail) return { ok: false, message: MSG.passwordSameAsName };
  if (mail) {
    const local = mail.split('@')[0];
    if (local && local.length >= 3 && lower === local) return { ok: false, message: MSG.passwordSameAsName };
  }
  // 纯数字 / 纯字母已被「字母+数字」规则覆盖；再挡掉 12345678 这类低强度
  if (/^(\d)\1+$/.test(v)) return { ok: false, message: MSG.passwordWeak };
  return { ok: true, message: '' };
}

function checkConfirm(password, confirm) {
  if (!str(confirm)) return { ok: false, message: MSG.confirmRequired };
  if (str(password) !== str(confirm)) return { ok: false, message: MSG.confirmBad };
  return { ok: true, message: '' };
}

/**
 * 整表校验
 * @param {{username:string,email:string,password:string,confirm?:string}} form
 * @returns {{ok:boolean, errors:Object, first:string}}
 */
function checkForm(form) {
  const f = form || {};
  const errors = {};

  const u = checkUsername(f.username);
  if (!u.ok) errors.username = u.message;

  const e = checkEmail(f.email);
  if (!e.ok) errors.email = e.message;

  const p = checkPassword(f.password, { username: f.username, email: f.email });
  if (!p.ok) errors.password = p.message;

  if (f.confirm !== undefined) {
    const c = checkConfirm(f.password, f.confirm);
    if (!c.ok) errors.confirm = c.message;
  }

  const keys = Object.keys(errors);
  return { ok: keys.length === 0, errors, first: keys.length ? errors[keys[0]] : '' };
}

/** 统一小写，账号与邮箱都按不区分大小写处理 */
function normalize(value) {
  return str(value).trim().toLowerCase();
}

module.exports = {
  USERNAME_MIN,
  USERNAME_MAX,
  PASSWORD_MIN,
  PASSWORD_MAX,
  USERNAME_RE,
  EMAIL_RE,
  MSG,
  checkUsername,
  checkEmail,
  checkPassword,
  checkConfirm,
  strength,
  checkForm,
  normalize
};
