const TABS = {
  1: [
    { key: 'home', label: '首页', icon: 'home', url: '/pages/home/home' },
    { key: 'word', label: '学词', icon: 'book', url: '/pages/word/word' },
    { key: 'wrong', label: '错题本', icon: 'wrong', url: '/pages/wrong/wrong' },
    { key: 'report', label: '报告', icon: 'chart', url: '/pages/report/report' }
  ],
  2: [
    { key: 'class', label: '班级', icon: 'chart', url: '/pages/class/class' },
    { key: 'library', label: '词库', icon: 'book', url: '/pages/library/library' },
    { key: 'config', label: '配置', icon: 'sliders', url: '/pages/config/config' },
    { key: 'mine', label: '我的', icon: 'user', url: '/pages/mine/mine' }
  ],
  3: [
    { key: 'report', label: '孩子报告', icon: 'chart', url: '/pages/report/report' },
    { key: 'mine', label: '我的', icon: 'user', url: '/pages/mine/mine' }
  ]
};

Component({
  properties: {
    role: { type: Number, value: 1 },
    active: { type: String, value: 'home' }
  },

  data: {
    tabs: TABS[1],
    safeBottom: 0
  },

  observers: {
    role(val) {
      this.setData({ tabs: TABS[val] || TABS[1] });
    }
  },

  lifetimes: {
    attached() {
      const role = this.data.role || 1;
      this.setData({ tabs: TABS[role] || TABS[1] });
    }
  },

  methods: {
    onTap(e) {
      const key = e.currentTarget.dataset.key;
      const url = e.currentTarget.dataset.url;
      if (key === this.data.active) return;
      // 根页面之间直接 redirectTo：不销毁整个页面栈，比 reLaunch 少一次全量重建；
      // 若当前不在栈底（例如从首页 navigateTo 到「我的」），仍用 reLaunch 保证栈干净。
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      if (pages.length <= 1 && typeof wx.redirectTo === 'function') {
        wx.redirectTo({ url, fail: () => wx.reLaunch({ url }) });
        return;
      }
      wx.reLaunch({ url });
    }
  }
});
