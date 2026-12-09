/**
 * utils/fav.js —— 收藏单词（本地持久化）
 *
 * 收藏是「个人标记」，不参与复习调度，也不需要进云端表：存本机即可，
 * 换设备后重新收藏。数据结构就一个 id 数组，最近收藏的排前面。
 *
 * 说明：小程序本地缓存按「设备 + 小程序」隔离，不区分账号。
 * 同一台设备上切换演示账号会看到同一份收藏，这在演示环境里可接受（PRD 已知限制）。
 */

const KEY = 'pe_fav_v1';

function read() {
  try {
    const raw = wx.getStorageSync(KEY);
    if (!Array.isArray(raw)) return [];
    return raw.map((x) => String(x)).filter(Boolean);
  } catch (e) {
    return [];
  }
}

function write(ids) {
  try {
    wx.setStorageSync(KEY, ids);
  } catch (e) {
    /* 存储写失败不影响当前操作，下次进入会读回旧值 */
  }
}

/** 全部收藏 id（最近的在前） */
function list() {
  return read();
}

function has(id) {
  if (!id) return false;
  return read().indexOf(String(id)) >= 0;
}

/**
 * 切换收藏状态
 * @returns {boolean} 切换后是否为「已收藏」
 */
function toggle(id) {
  const key = String(id);
  const ids = read();
  const i = ids.indexOf(key);
  if (i >= 0) {
    ids.splice(i, 1);
    write(ids);
    return false;
  }
  ids.unshift(key);
  write(ids);
  return true;
}

function count() {
  return read().length;
}

module.exports = { list, has, toggle, count, KEY };
