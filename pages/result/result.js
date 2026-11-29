const fmt = require('../../utils/format');

Page({
  data: {
    ready: false,
    rate: 0,
    correctCount: 0,
    wrongCount: 0,
    total: 0,
    answered: 0,
    incomplete: false,
    durationText: '0 分',
    oldLevel: 1,
    newLevel: 1,
    upgraded: false,
    wrongList: [],
    title: '',
    desc: ''
  },

  onLoad() {
    let result = null;
    try {
      result = wx.getStorageSync('pe_last_result');
    } catch (e) {
      result = null;
    }
    if (!result || !result.total) {
      wx.showToast({ title: '结果已失效', icon: 'none' });
      setTimeout(() => wx.reLaunch({ url: '/pages/home/home' }), 800);
      return;
    }
    const rate = result.rate || 0;
    const mins = Math.max(1, Math.round((result.durationSec || 0) / 60));
    this.setData({
      ready: true,
      rate: Math.round(rate * 100),
      correctCount: result.correctCount,
      wrongCount: result.wrongCount,
      total: result.total,
      answered: result.answeredCount || result.total,
      incomplete: !!result.incomplete,
      durationText: mins + ' 分',
      oldLevel: result.oldLevel,
      newLevel: result.newLevel,
      upgraded: !!result.upgraded,
      wrongList: result.wrongList || [],
      title: result.upgraded ? '升级成功' : '再练一练，下次就能升',
      desc: result.upgraded
        ? '已达 80% 升级线，进入 ' + result.newLevel + ' 级'
        : '正确率 ' + fmt.percent(rate, 0) + '，达到 80% 即可升级'
    });
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' });
  }
});
