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
    isTeacher: false,
    // 学生端不再提供学情报告（v1.9.29）：误入时显示无权限说明，不渲染报告
    forbidden: false
  },

  onShow() {
    this.load();
  },

  load() {
    // 已有数据时不再闪骨架屏，直接后台刷新（返回页面更顺滑）
    this.setData({ loading: !this.data.report, error: '' });
    api.getReport({}).then((res) => {
      if (res.code !== 0) {
        // 3002：学生端无权查看（入口已移除，这里兜底旧链接 / 旧版本缓存）
        this.setData({
          loading: false,
          error: res.message,
          forbidden: res.code === 3002
        });
        return;
      }
      const d = res.data;
      this.setData({
        loading: false,
        role: d.role,
        isParent: d.role === 3,
        isTeacher: d.role === 2,
        forbidden: false,
        report: d,
        abilityClass: ABILITY_CLASS[d.abilityLevel] || 'is-b',
        trend: d.trend
      });
      const app = getApp();
      app.globalData.role = d.role;
    });
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' });
  }
});
