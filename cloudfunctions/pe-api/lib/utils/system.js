/**
 * utils/system.js —— 设备信息与布局尺寸（自定义导航栏使用）
 */

let cache = null;

function metrics() {
  if (cache) return cache;
  let info = {};
  try {
    info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  } catch (e) {
    info = { statusBarHeight: 20, windowWidth: 375, windowHeight: 667, screenHeight: 667 };
  }
  const statusBarHeight = info.statusBarHeight || 20;
  let navBarHeight = 44;
  try {
    const menu = wx.getMenuButtonBoundingClientRect();
    if (menu && menu.top) {
      navBarHeight = (menu.top - statusBarHeight) * 2 + menu.height;
    }
  } catch (e) {
    navBarHeight = 44;
  }
  const safeBottom = info.safeArea && info.screenHeight
    ? Math.max(0, info.screenHeight - info.safeArea.bottom)
    : 0;

  cache = {
    statusBarHeight: Math.round(statusBarHeight),
    navBarHeight: Math.round(navBarHeight),
    windowWidth: info.windowWidth || 375,
    windowHeight: info.windowHeight || 667,
    safeBottom: Math.round(safeBottom)
  };
  return cache;
}

module.exports = { metrics };
