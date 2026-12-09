const api = require('../../services/api');
const system = require('../../utils/system');
const globeUtil = require('../../utils/globe');
const fav = require('../../utils/fav');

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
    cloudLevel: 0,
    plan: null,
    quiz: null,
    // 各等级各自的进行中测试（切等级时按钮跟着变，而不是永远显示上次那条）
    quizByLevel: [],
    // 用户手动选中的等级：回到首页 / 重新拉数据时沿用，不被「学生当前级别」覆盖
    selectedLevel: 0,
    streak: 0,
    // 微信头像加载失败时回退为首字母头像（避免出现空白的圆圈）
    avatarBroken: false,
    // 首页数据加载失败：显示错误卡 + 重试，而不是留一个空壳页面
    error: '',
    // 收藏入口的数量角标（本地收藏，进入页面 / 回到前台时刷新）
    favCount: 0,
    globeHeight: 420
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
    this.refreshFav();
    if (this.globe) this.globe.start();
  },

  /** 收藏数：从本地读，收藏夹里的增减在返回首页时立刻反映到角标 */
  refreshFav() {
    const n = fav.count();
    if (n !== this.data.favCount) this.setData({ favCount: n });
  },

  /** 星云旁的收藏入口：进学词页的收藏模式（复用同一套卡片） */
  goFav() {
    wx.navigateTo({ url: '/pages/word/word?fav=1' });
  },

  onHide() {
    if (this.globe) this.globe.stop();
  },

  onUnload() {
    if (this.globe) this.globe.stop();
    this.globe = null;
  },

  /** 用实际 flex 区域校正画布高度（估算值与真实值可能差几十 rpx）
   *  v1.9.48：量的是画布容器 .globe-stage（星云区里多了一行标题，量外层会把标题高度也算进去） */
  measureGlobe() {
    const query = wx.createSelectorQuery();
    query.select('.globe-stage').boundingClientRect();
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
      // 右侧悬浮收藏入口占掉 104rpx：球心左移同样宽度，词不会钻到入口下面
      const insetRight = Math.round((104 * system.metrics().windowWidth) / 750);
      this.globe = globeUtil.createGlobe({
        canvas: item.node,
        width: item.width,
        height: item.height,
        dpr,
        insetRight,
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
   * 点击星云上的单词：跳学词页，并且**只带星云里的这些词**
   *
   * 把 cloudWords 的 id 一起传过去，学词页据此按 id 取词（listWords 的 ids 参数），
   * 不再按级别拉全量 —— 否则用户能左右滑到星云之外的词。
   */
  openWord(id) {
    if (!id) return;
    const ids = (this.data.cloudWords || []).map((w) => w.id);
    const url = '/pages/word/word?level=' + this.data.activeLevel
      + '&wordId=' + encodeURIComponent(id)
      + (ids.length ? '&ids=' + encodeURIComponent(ids.join(',')) : '');
    wx.navigateTo({ url });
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
    const lv = Number(this.data.selectedLevel) || 0;
    api.getHome(lv ? { level: lv } : {}).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false, error: res.message || '数据加载失败，请稍后重试' });
        return;
      }
      const d = res.data;
      const changedAvatar = (this.data.user && this.data.user.avatarUrl) !== d.user.avatarUrl;
      // 选中等级优先（用户手动切过就沿用），否则用学生当前级别
      const keepLevel = Number(this.data.selectedLevel) || 0;
      const activeLevel = keepLevel || (d.currentBook ? d.currentBook.level : d.user.level);
      const activeBook = (d.books || []).filter((b) => b.level === activeLevel)[0] || d.currentBook;
      const activeQuiz = (d.quizByLevel || []).filter((q) => q.level === activeLevel)[0] || null;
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
        currentBook: activeBook,
        activeLevel,
        selectedLevel: activeLevel,
        cloudWords: d.cloudWords,
        cloudTip: d.cloudTip || '',
        cloudLevel: d.cloudLevel || activeLevel,
        plan: d.plan,
        quiz: activeQuiz,
        quizByLevel: d.quizByLevel || [],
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

  /** 取某个等级的进行中测试（首页按钮状态用） */
  pickQuiz(level) {
    const list = this.data.quizByLevel || [];
    return list.filter((q) => q.level === level)[0] || null;
  },

  /**
   * 切换等级后重新取该等级的星云词
   *
   * 星云展示的是「当前选中等级」的词：不重新取的话，切到 4 级还挂着 3 级的词，
   * 点进去学的是别的等级内容。只更新星云相关字段，不动进度/任务卡，避免整页闪。
   */
  loadCloud(level) {
    api.getHome({ level }).then((res) => {
      if (res.code !== 0) return;
      const d = res.data;
      if (this.data.activeLevel !== level) return; // 期间又切了别的等级，丢弃旧结果
      this.setData({ cloudWords: d.cloudWords || [], cloudTip: d.cloudTip || '', cloudLevel: d.cloudLevel || level });
      if (this.globe) {
        this._globeKey = (d.cloudWords || []).map((w) => w.id).join(',');
        this.globe.mount(d.cloudWords || []);
      }
    });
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
    if (level === this.data.activeLevel) return;
    // 切等级：卡片、按钮文案（有无该等级的进行中测试）、星云词一起跟着换
    this.setData({
      activeLevel: level,
      selectedLevel: level,
      currentBook: book,
      quiz: this.pickQuiz(level)
    });
    this.loadCloud(level);
  },

  goQuiz() {
    // 必须用「选中等级」：原来取 stats.level（学生当前级别），切到别的等级也只会进上次那个级别
    const level = Number(this.data.activeLevel) || Number(this.data.stats.level) || 3;
    const pending = this.pickQuiz(level);
    if (pending) {
      wx.showModal({
        title: '继续上次测试',
        content: level + ' 级已作答 ' + pending.done + '/' + pending.total + ' 题，是否继续？',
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
