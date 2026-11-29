/**
 * services/session.js —— 登录态存取
 *
 * 只保存「访问令牌 + 刷新令牌 + 账号摘要」，不保存密码与任何口令摘要。
 * 访问令牌 2 小时（说明书 3.1），刷新令牌 7 天；访问令牌过期时由
 * services/cloud.js 用刷新令牌静默续期，用户无感知。
 */

const KEY = 'pe_session_v1';

function read() {
  try {
    const raw = wx.getStorageSync(KEY);
    if (raw && typeof raw === 'object' && raw.token) return raw;
  } catch (e) {
    /* 读取失败按未登录处理 */
  }
  return null;
}

function save(payload) {
  const data = payload || {};
  const prev = read();
  const expiresIn = Number(data.expiresIn) || 0;
  const refreshExpiresIn = Number(data.refreshExpiresIn) || 0;
  const record = {
    token: data.token || '',
    expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : 0,
    // 续期时服务端可能只回 token，保留原有刷新令牌
    refreshToken: data.refreshToken || (prev && prev.refreshToken) || '',
    refreshExpiresAt: data.refreshToken
      ? (refreshExpiresIn ? Date.now() + refreshExpiresIn * 1000 : 0)
      : ((prev && prev.refreshExpiresAt) || 0),
    account: data.account || (prev && prev.account) || null,
    role: data.role || (prev && prev.role) || 0,
    savedAt: Date.now()
  };
  try {
    wx.setStorageSync(KEY, record);
  } catch (e) {
    /* 存储失败不阻断登录，但下次启动需要重新登录 */
  }
  return record;
}

/** 访问令牌；已过期返回空串，交由云适配层用刷新令牌续期 */
function getToken() {
  const s = read();
  if (!s) return '';
  if (s.expiresAt && s.expiresAt <= Date.now()) return '';
  return s.token;
}

/** 刷新令牌；已过期返回空串 */
function getRefreshToken() {
  const s = read();
  if (!s || !s.refreshToken) return '';
  if (s.refreshExpiresAt && s.refreshExpiresAt <= Date.now()) return '';
  return s.refreshToken;
}

function getAccount() {
  const s = read();
  return s ? s.account || null : null;
}

function get() {
  return read();
}

function isLoggedIn() {
  const s = read();
  return !!(s && s.token);
}

function clear() {
  try {
    wx.removeStorageSync(KEY);
  } catch (e) {
    /* 忽略 */
  }
}

module.exports = { KEY, get, getToken, getRefreshToken, getAccount, isLoggedIn, save, clear };
