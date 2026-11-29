/**
 * server/logger.js —— 日志与脱敏（说明书 10.2）
 *
 * 三类日志：
 *   访问日志 ACCESS  —— 每次请求的 action、角色、用户、耗时、结果码
 *   业务日志 BUSINESS —— 登录、发布、生成方案、生成报告等关键动作（同步落 AUDIT_LOG）
 *   错误日志 ERROR    —— 异常堆栈，附 action 与用户
 *
 * 脱敏规则（说明书 10.2）：
 *   令牌只保留后 6 位；邮箱保留首字符与域名；手机号保留前 3 后 4；口令永不记录。
 */

const AUDIT_MAX = 300;

/** 令牌脱敏：只留后 6 位 */
function maskToken(token) {
  const s = String(token || '');
  if (!s) return '';
  if (s.length <= 6) return '******';
  return '******' + s.slice(-6);
}

/** 邮箱脱敏：a***@example.com */
function maskEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 0) return s ? '***' : '';
  return s.slice(0, 1) + '***' + s.slice(at);
}

/** 手机号脱敏：138****5678 */
function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length < 7) return s ? '***' : '';
  return s.slice(0, 3) + '****' + s.slice(-4);
}

/** 去掉明细里可能出现的口令 / 令牌字段 */
function scrub(detail) {
  if (!detail) return '';
  let s = typeof detail === 'string' ? detail : JSON.stringify(detail);
  s = s.replace(/("?(password|passwd|pwd|token|refreshToken|hash|salt)"?\s*[:=]\s*)("?[^",}]*"?)/gi, '$1"***"');
  return s.slice(0, 500);
}

function emit(level, event, fields) {
  const line = Object.assign({ ts: new Date().toISOString(), level, event }, fields || {});
  const text = JSON.stringify(line);
  if (level === 'ERROR') console.error(text);
  else console.log(text);
  return line;
}

/** 访问日志 */
function access(payload) {
  const p = payload || {};
  return emit('ACCESS', 'request', {
    action: p.action || '',
    role: p.role || 0,
    userId: p.userId || '',
    code: p.code === undefined ? null : p.code,
    ms: p.ms === undefined ? null : p.ms,
    requestId: p.requestId || '',
    token: maskToken(p.token)
  });
}

/** 业务日志 */
function business(action, detail, extra) {
  return emit('BUSINESS', action, Object.assign({ detail: scrub(detail) }, extra || {}));
}

/** 错误日志 */
function error(action, err, extra) {
  return emit('ERROR', action, Object.assign({
    message: (err && err.message) || String(err || ''),
    code: (err && err.code) || 2001,
    stack: (err && err.stack) ? String(err.stack).split('\n').slice(0, 6).join(' | ') : ''
  }, extra || {}));
}

/**
 * 写审计日志到业务快照（由 store.flush 落到 AUDIT_LOG 表）
 * @param {object} state 业务状态
 * @param {{userId?:string, action:string, detail?:string, resultCode?:number}} entry
 */
function audit(state, entry) {
  if (!state) return null;
  const list = state.auditLogs || (state.auditLogs = []);
  const item = {
    id: 'L' + Date.now() + Math.floor(Math.random() * 1000),
    userId: entry.userId || (state.user && state.user.id) || '',
    action: entry.action || '',
    detail: scrub(entry.detail || ''),
    resultCode: entry.resultCode === undefined ? 0 : entry.resultCode,
    time: Date.now()
  };
  list.push(item);
  if (list.length > AUDIT_MAX) list.splice(0, list.length - AUDIT_MAX);
  business(entry.action, entry.detail, { userId: item.userId });
  return item;
}

module.exports = { maskToken, maskEmail, maskPhone, scrub, access, business, error, audit };
