const api = require('../../services/api');

const ABILITY_CLASS = { A: 'is-a', B: 'is-b', C: 'is-c', D: 'is-d' };

Page({
  data: {
    role: 1,
    loading: true,
    error: '',
    report: null,
    abilityClass: 'is-b',
    trend: [],
    isParent: false,
    isStudent: true
  },

  onShow() {
    this.load();
  },

  load() {
    // 已有数据时不再闪骨架屏，直接后台刷新（返回页面更顺滑）
    this.setData({ loading: !this.data.report, error: '' });
    api.getReport({}).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false, error: res.message });
        return;
      }
      const d = res.data;
      this.setData({
        loading: false,
        role: d.role,
        isParent: d.role === 3,
        isStudent: d.role === 1,
        report: d,
        abilityClass: ABILITY_CLASS[d.abilityLevel] || 'is-b',
        trend: d.trend
      });
      const app = getApp();
      app.globalData.role = d.role;
    });
  }
});
