/**
 * utils/store.js —— 本地状态容器（模拟数据库）
 *
 * 职责边界：
 *   store 只负责「读 / 写 / 持久化」，不含任何业务规则；
 *   业务规则全部在 services/api.js，页面只调用 api。
 */

const { createSeed } = require('../mock/seed');

const KEY = 'pe_state_v4';
let state = null;

function init() {
  if (state) return state;
  try {
    const cached = wx.getStorageSync(KEY);
    if (cached && cached.schema === 4) {
      state = cached;
      return state;
    }
  } catch (e) {
    /* 读取失败则重建 */
  }
  state = createSeed();
  persist();
  return state;
}

function persist() {
  try {
    wx.setStorageSync(KEY, state);
  } catch (e) {
    /* 存储失败不阻断业务 */
  }
}

function get() {
  return init();
}

function save() {
  persist();
  return state;
}

function reset() {
  state = createSeed();
  persist();
  return state;
}

module.exports = { init, get, save, reset, KEY };
