const store = require('./utils/store');
const system = require('./utils/system');
const config = require('./services/config');

App({
  globalData: {
    system: null,
    role: 0,
    user: null,
    remote: !!config.useCloud
  },

  onLaunch() {
    this.globalData.system = system.metrics();

    // 线上形态：先初始化云开发，业务数据全部走云函数 pe-api
    if (config.useCloud && wx.cloud) {
      try {
        wx.cloud.init({ env: config.envId, traceUser: true });
      } catch (e) {
        console.error('[cloud.init]', e && e.message);
      }
      return;
    }

    // 本地形态：从 storage 恢复
    const state = store.init();
    if (state.user) {
      this.globalData.role = state.user.role;
      this.globalData.user = state.user;
    }
  },

  /** 角色变化后同步全局态，供自定义 tabBar 使用 */
  setRole(role, user) {
    this.globalData.role = role;
    this.globalData.user = user;
  }
});
