Page({
  data: {
    ready: false,
    total: 0,
    answered: 0,
    incomplete: false,
    durationText: '0 分',
    oldLevel: 1,
    newLevel: 1,
    upgraded: false,
    // 两个清单：答错的词 / 答对的词（v1.9.29 起不再展示正确率）
    wrongList: [],
    correctList: [],
    wrongWords: 0,
    correctWords: 0,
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
    const mins = Math.max(1, Math.round((result.durationSec || 0) / 60));
    // 作答数必须用真实值：`answeredCount || total` 会把 0 题显示成「3 / 3」
    const answered = result.answeredCount || 0;
    const wrongList = result.wrongList || [];
    const correctList = result.correctList || [];
    this.setData({
      ready: true,
      total: result.total,
      answered,
      incomplete: !!result.incomplete,
      // 已掌握的词已从清单里排除，这里给一句说明（0 时不显示）
      masteredSkipped: result.masteredSkipped || 0,
      noAnswer: answered === 0,
      durationText: mins + ' 分',
      oldLevel: result.oldLevel,
      newLevel: result.newLevel,
      upgraded: !!result.upgraded,
      wrongList,
      correctList,
      wrongWords: wrongList.length,
      correctWords: correctList.length,
      title: result.upgraded ? '升级成功' : '本轮结果',
      desc: result.upgraded
        ? '已通过本级测试，进入 ' + result.newLevel + ' 级'
        : '看看下面的单词清单，把不会的再过一遍'
    });
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' });
  }
});
