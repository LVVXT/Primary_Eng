const system = require('../../utils/system');

Component({
  options: { multipleSlots: true },

  properties: {
    title: { type: String, value: '' },
    showBack: { type: Boolean, value: false },
    transparent: { type: Boolean, value: false },
    preventBack: { type: Boolean, value: false }
  },

  data: {
    statusBarHeight: 20,
    navBarHeight: 44
  },

  lifetimes: {
    attached() {
      const m = system.metrics();
      this.setData({
        statusBarHeight: m.statusBarHeight,
        navBarHeight: m.navBarHeight
      });
    }
  },

  methods: {
    onBack() {
      this.triggerEvent('back');
      if (this.data.preventBack) return;
      const pages = getCurrentPages();
      if (pages.length > 1) {
        wx.navigateBack();
      } else {
        wx.reLaunch({ url: '/pages/home/home' });
      }
    }
  }
});
