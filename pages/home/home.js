const api = require('../../services/api');
const system = require('../../utils/system');
const globeUtil = require('../../utils/globe');

Page({
  data: {
    role: 1,
    topPad: 44,
    headRight: 110,
    loading: true,
    user: {},
    stats: {},
    books: [],
    currentBook: {},
    activeLevel: 0,
    cloudWords: [],
    cloudTip: '',
    plan: null,
    quiz: null,
    streak: 0,
    // 微信头像加载失败时回退为首字母头像（避免出现空白的圆圈）
    avatarBroken: false,
    // 首页数据加载失败：显示错误卡 + 重试，而不是留一个空壳页面
    error: '',
    globeHeight: 420,
    // 星云点词弹出的单词卡（不跳学词页）
    wordVisible: false,
    wordData: null,
    wordLoading: false
  },

  onLoad() {
    const m = system.metrics();
    // 顶部行避让微信胶囊（design.md 5.2）
    let headRight = 110;
    try {
      const rect = wx.getMenuButtonBoundingClientRect();
      if (rect && rect.left) headRight = Math.round(m.windowWidth - rect.left + 8);
    } catch (e) {
      headRight = 110;
    }
    // 先给一个按屏高估算的高度，保证首帧画布就不是 0（后续再按实际区域校正）
    const guessPx = Math.round(m.windowHeight * 0.42);
    const guessRpx = Math.max(280, Math.round((guessPx * 750) / m.windowWidth));
    this.setData({ topPad: m.statusBarHeight + 6, headRight, globeHeight: guessRpx });
  },

  onReady() {
    this.measureGlobe();
    this.initGlobe();
  },

  onShow() {
    this.load();
    if (this.globe) this.globe.start();
  },

  onHide() {
    if (this.globe) this.globe.stop();
    if (this.data.wordVisible) this.setData({ wordVisible: false });
  },

  onUnload() {
    if (this.globe) this.globe.stop();
    this.globe = null;
  },

  /** 用实际 flex 区域校正画布高度（估算值与真实值可能差几十 rpx） */
  measureGlobe() {
    const query = wx.createSelectorQuery();
    query.select('.globe-wrap').boundingClientRect();
    query.exec((res) => {
      const rect = res && res[0];
      if (!rect || !rect.height || rect.height < 80) return;
      const m = system.metrics();
      const rpx = Math.round((rect.height * 750) / m.windowWidth);
      if (Math.abs(rpx - this.data.globeHeight) > 4) {
        this.setData({ globeHeight: rpx }, () => this.rebuildGlobe());
      }
    });
  },

  /**
   * 画布直接挂在页面上（不经过自定义组件宿主），高度由 globeHeight 显式给出，
   * 因此一定能拿到非零尺寸；尺寸仍为 0 时按 120ms 重试，最多 6 次。
   */
  initGlobe(attempt) {
    const tryCount = attempt || 0;
    const query = wx.createSelectorQuery();
    query.select('#globe').fields({ node: true, size: true });
    query.exec((res) => {
      const item = res && res[0];
      const usable = item && item.node && item.width > 8 && item.height > 8;
      if (!usable) {
        if (tryCount < 6) {
          setTimeout(() => this.initGlobe(tryCount + 1), 120);
        }
        return;
      }
      let dpr = 2;
      try {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        dpr = info.pixelRatio || 2;
      } catch (e) {
        dpr = 2;
      }
      if (this.globe) this.globe.stop();
      this.globe = globeUtil.createGlobe({
        canvas: item.node,
        width: item.width,
        height: item.height,
        dpr,
        words: this.data.cloudWords,
        onSelect: (id) => this.openWord(id)
      });
      this.globe.start();
    });
  },

  rebuildGlobe() {
    this.initGlobe(0);
  },

  /**
   * 点击星云上的单词：不跳学词页，直接弹单词卡
   *
   * 卡片数据取自 getWordDetail（已带 wordView 的状态/复习字段），
   * 再交给 word-card 用 utils/word-view 补算例句与词根 —— 与学词页同一套视图。
   */
  openWord(id) {
    if (!id || this.data.wordLoading) return;
    this.setData({ wordLoading: true });
    api.getWordDetail({ id }).then((res) => {
      this.setData({ wordLoading: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '单词加载失败', icon: 'none' });
        return;
      }
      this.setData({ wordVisible: true, wordData: res.data });
      // 卡片打开期间暂停星云：避免 canvas 盖住卡片（见 home.wxss .is-masked）
      if (this.globe) this.globe.stop();
    }).catch(() => {
      this.setData({ wordLoading: false });
      wx.showToast({ title: '单词加载失败，请检查网络后重试', icon: 'none' });
    });
  },

  /** 关闭单词卡（遮罩 / 关闭按钮 / 底部按钮都走这里） */
  closeWordCard() {
    if (!this.data.wordVisible) return;
    this.setData({ wordVisible: false });
    // 卡片关闭后恢复星云旋转
    if (this.globe) this.globe.start();
  },

  onGlobeTouchStart(e) {
    if (this.globe) this.globe.onTouchStart(e);
  },

  onGlobeTouchMove(e) {
    if (this.globe) this.globe.onTouchMove(e);
  },

  onGlobeTouchEnd(e) {
    if (this.globe) this.globe.onTouchEnd(e);
  },

  load() {
    api.getHome().then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false, error: res.message || '数据加载失败，请稍后重试' });
        return;
      }
      const d = res.data;
      const changedAvatar = (this.data.user && this.data.user.avatarUrl) !== d.user.avatarUrl;
      this.setData({
        loading: false,
        error: '',
        role: d.user.role,
        user: d.user,
        // 头像地址变了（例如刚同步微信头像）就重新尝试加载
        avatarBroken: changedAvatar ? false : this.data.avatarBroken,
        stats: d.stats,
        books: d.books.map((b) => Object.assign({}, b, {
          label: b.level < 10 ? '0' + b.level : String(b.level)
        })),
        currentBook: d.currentBook,
        activeLevel: d.currentBook ? d.currentBook.level : d.user.level,
        cloudWords: d.cloudWords,
        cloudTip: d.cloudTip || '',
        plan: d.plan,
        quiz: d.quiz,
        streak: d.streak || 0
      });
      const app = getApp();
      app.setRole(d.user.role, d.user);
      const after = () => {
        this.measureGlobe();
        // 星云词没变就不重新布点，避免每次回首页都重排一次
        const key = d.cloudWords.map((w) => w.id).join(',');
        if (this.globe && key === this._globeKey) return;
        this._globeKey = key;
        if (this.globe) this.globe.mount(d.cloudWords);
        else this.initGlobe(0);
      };
      if (wx.nextTick) wx.nextTick(after);
      else setTimeout(after, 50);
    });
  },

  /** 加载失败后重试（不整页重进，直接重新拉数据） */
  retryLoad() {
    this.setData({ loading: true, error: '' });
    this.load();
  },

  /** 微信头像加载失败（链接过期 / 网络问题）：本页直接回退首字母头像，不显示破图 */
  onAvatarError() {
    this.setData({ avatarBroken: true });
  },

  onTapLevel(e) {
    const level = Number(e.currentTarget.dataset.level);
    const book = this.data.books.find((b) => b.level === level);
    if (!book) return;
    if (book.locked) {
      wx.showToast({ title: '通过本级测试后可解锁', icon: 'none' });
      return;
    }
    this.setData({ activeLevel: level, currentBook: book });
  },

  goQuiz() {
    const level = this.data.stats.level;
    if (this.data.quiz) {
      wx.showModal({
        title: '继续上次测试',
        content: '已作答 ' + this.data.quiz.done + '/' + this.data.quiz.total + ' 题，是否继续？',
        confirmText: '继续',
        cancelText: '重新开始',
        success: (r) => {
          if (r.confirm) {
            wx.navigateTo({ url: '/pages/quiz/quiz?resume=1&level=' + level });
          } else if (r.cancel) {
            wx.navigateTo({ url: '/pages/quiz/quiz?level=' + level });
          }
        }
      });
      return;
    }
    wx.navigateTo({ url: '/pages/quiz/quiz?level=' + level });
  },

  goTrain() {
    wx.navigateTo({ url: '/pages/train/train' });
  },

  goMine() {
    wx.navigateTo({ url: '/pages/mine/mine' });
  },

  goCalendar() {
    wx.navigateTo({ url: '/pages/calendar/calendar' });
  },

  goTask() {
    if (this.data.plan && this.data.plan.status !== 2) {
      this.goTrain();
    } else {
      wx.showToast({ title: '今日任务已完成', icon: 'none' });
    }
  }
});
