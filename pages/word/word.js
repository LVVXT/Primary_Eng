const api = require('../../services/api');
const audio = require('../../utils/audio');
const levelUtil = require('../../utils/level');
// 与首页星云的单词卡共用同一份视图计算，避免两边信息不一致
const wordView = require('../../utils/word-view');

Page({
  data: {
    role: 1,
    levels: [],
    activeLevel: 0,
    list: [],
    index: 0,
    total: 0,
    playing: false,
    loading: true,
    empty: false,
    searchVisible: false,
    keyword: '',
    results: [],
    searching: false,
    masteredVisible: false,
    mastered: [],
    masteredTotal: 0,
    masteredLoading: false,
    unmastering: '',
    // 星云点词进来时：只展示星云里的这些词，隐藏级别切换/搜索/已掌握入口
    cloudMode: false,
    cloudTotal: 0
  },

  onLoad(options) {
    const level = Number(options.level) || 0;
    const wordId = options.wordId || '';
    // 首页星云点词会带 ids：只展示这些词，不再按级别取全量
    const raw = options.ids ? decodeURIComponent(options.ids) : '';
    const ids = raw.split(',').map((x) => x.trim()).filter(Boolean);
    this.cloudIds = ids;
    this.pendingWordId = wordId;
    this.setData({ activeLevel: level, cloudMode: ids.length > 0 });
    if (!ids.length) this.loadLevels();
    this.loadWords(level, wordId, ids);
  },

  onShow() {
    // 回到前台重取时必须继续带 ids，否则会退回「整级全量」
    if (this._loadedOnce) {
      this.loadWords(this.data.activeLevel, '', this.cloudIds);
    }
    this._loadedOnce = true;
  },

  loadLevels() {
    api.getWordBooks().then((res) => {
      if (res.code !== 0) return;
      const levels = res.data.map((b) => ({
        level: b.level,
        label: b.level < 10 ? '0' + b.level : '' + b.level,
        locked: b.locked,
        current: b.current
      }));
      this.setData({ levels });
    });
  },

  loadWords(level, focusId, ids) {
    const scoped = Array.isArray(ids) ? ids : (this.cloudIds || []);
    // 已有列表时保留内容刷新，避免每次进入学词页都闪一下骨架屏
    this.setData({ loading: !this.data.list.length });
    const params = { level, page: 1, size: 50 };
    if (scoped.length) params.ids = scoped;
    api.listWords(params).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false, empty: true, list: [] });
        return;
      }
      const list = res.data.list.map((w) => this.prepare(w));
      let index = 0;
      if (focusId) {
        const found = list.findIndex((w) => w.id === focusId);
        index = found >= 0 ? found : 0;
      }
      this.setData({
        list,
        index,
        total: res.data.total,
        activeLevel: level,
        loading: false,
        empty: !list.length,
        cloudMode: !!res.data.scoped,
        cloudTotal: res.data.total,
        masteredTotal: res.data.masteredTotal || 0
      });
      if (list.length) {
        this.markStudy(list[index].id);
      }
    });
  },

  prepare(word) {
    // 字段计算统一在 utils/word-view（星云卡片用同一份，保证信息一致）
    return Object.assign(wordView.prepare(word) || {}, { playing: false });
  },

  markStudy(id) {
    api.touchWord({ id }).catch(() => {});
  },

  onSwiperChange(e) {
    const index = e.detail.current;
    this.setData({ index });
    const item = this.data.list[index];
    if (item) this.markStudy(item.id);
  },

  onPrev() {
    if (this.data.index <= 0) {
      wx.showToast({ title: '已是第一个词', icon: 'none' });
      return;
    }
    this.setData({ index: this.data.index - 1 });
  },

  onNext() {
    if (this.data.index >= this.data.list.length - 1) {
      wx.showToast({ title: '已是本组最后一个词', icon: 'none' });
      return;
    }
    this.setData({ index: this.data.index + 1 });
  },

  switchLevel(e) {
    if (this.data.cloudMode) {
      wx.showToast({ title: '当前只显示星云里的词', icon: 'none' });
      return;
    }
    const level = Number(e.currentTarget.dataset.level);
    if (level === this.data.activeLevel) return;
    const target = this.data.levels.find((x) => x.level === level);
    if (target && target.locked) {
      wx.showToast({ title: '通过本级测试后可解锁', icon: 'none' });
      return;
    }
    this.loadWords(level, '');
  },

  playWord(e) {
    const word = this.data.list[this.data.index];
    if (!word) return;
    const idx = this.data.index;
    audio.speak({ audio: word.audio, word: word.word }, {
      onStart: () => this.setData({ ['list[' + idx + '].playing']: true }),
      onEnd: () => this.setData({ ['list[' + idx + '].playing']: false }),
      onError: (msg, code) => {
        this.setData({ ['list[' + idx + '].playing']: false });
        wx.showToast({
          title: code === 'empty' ? '暂未接入发音，已模拟播放' : msg + '，请检查网络后重试',
          icon: 'none'
        });
      }
    });
  },

  onHide() {
    audio.stop();
  },

  playPhonetic(e) {
    this.playWord(e);
  },

  addFav(e) {
    const idx = e.currentTarget.dataset.index;
    const item = this.data.list[idx];
    if (!item) return;
    wx.showToast({ title: item.fav ? '已取消收藏' : '已收藏（演示）', icon: 'none' });
    this.setData({ ['list[' + idx + '].fav']: !item.fav });
  },

  /**
   * 同一时刻只允许一个弹层打开。
   * 两个 sheet 叠在一起时（面板都是 bottom-sheet），上面那层会把下面那层的内容
   * 从边缘「漏」出来挤成一团，因此这里做强互斥。
   */
  closeSheets() {
    if (this.data.searchVisible || this.data.masteredVisible) {
      this.setData({ searchVisible: false, masteredVisible: false });
    }
  },

  /* —— 查词（design.md 6.1）—— */
  openSearch() {
    if (this.data.cloudMode) {
      wx.showToast({ title: '当前只显示星云里的词', icon: 'none' });
      return;
    }
    this.setData({ masteredVisible: false, searchVisible: true });
  },

  /** 听力专练入口：与学词同一批词的听辨练习，不改掌握进度 */
  goListen() {
    if (this.data.cloudMode) {
      wx.showToast({ title: '当前只显示星云里的词', icon: 'none' });
      return;
    }
    this.closeSheets();
    wx.navigateTo({ url: '/pages/train/train?mode=listen' });
  },

  closeSearch() {
    this.setData({ searchVisible: false });
  },

  onSearchInput(e) {
    const keyword = e.detail.value;
    this.setData({ keyword });
    if (this._searchTimer) clearTimeout(this._searchTimer);
    if (!keyword.trim()) {
      this.setData({ results: [], searching: false });
      return;
    }
    this.setData({ searching: true });
    this._searchTimer = setTimeout(() => {
      api.searchWords({ keyword }).then((res) => {
        if (res.code !== 0) {
          this.setData({ searching: false });
          return;
        }
        this.setData({ results: res.data.list, searching: false });
      });
    }, 250);
  },

  clearSearch() {
    this.setData({ keyword: '', results: [], searching: false });
  },

  pickResult(e) {
    const id = e.currentTarget.dataset.id;
    const level = Number(e.currentTarget.dataset.level);
    this.setData({ searchVisible: false });
    if (level === this.data.activeLevel) {
      const idx = this.data.list.findIndex((w) => w.id === id);
      if (idx >= 0) {
        this.setData({ index: idx });
        this.markStudy(id);
        return;
      }
    }
    this.loadWords(level, id);
  },

  /* —— 已掌握列表（design.md 5.5：掌握只能由复习节奏产生，可手动取消）—— */
  openMastered() {
    if (this.data.cloudMode) {
      wx.showToast({ title: '当前只显示星云里的词', icon: 'none' });
      return;
    }
    this.setData({ searchVisible: false, masteredVisible: true, masteredLoading: true });
    this.loadMastered();
  },

  loadMastered() {
    api.listMasteredWords().then((res) => {
      if (res.code !== 0) {
        this.setData({ masteredLoading: false });
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({
        mastered: res.data.list,
        masteredTotal: res.data.total,
        masteredLoading: false
      });
    });
  },

  closeMastered() {
    this.setData({ masteredVisible: false });
  },

  pickMastered(e) {
    const id = e.currentTarget.dataset.id;
    const level = Number(e.currentTarget.dataset.level);
    this.setData({ masteredVisible: false });
    if (level === this.data.activeLevel) {
      const idx = this.data.list.findIndex((w) => w.id === id);
      if (idx >= 0) {
        this.setData({ index: idx });
        return;
      }
    }
    this.loadWords(level, id);
  },

  unmaster(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.unmastering) return;
    wx.showModal({
      title: '取消掌握',
      content: '取消后该词会重新加入待学习列表，需要重新完成 3 次复习才会再次标记为已掌握。',
      confirmText: '取消掌握',
      confirmColor: '#F5544B',
      success: (r) => {
        if (!r.confirm) return;
        this.setData({ unmastering: id });
        api.unmasterWord({ id }).then((res) => {
          this.setData({ unmastering: '' });
          if (res.code !== 0) {
            wx.showToast({ title: res.message, icon: 'none' });
            return;
          }
          wx.showToast({ title: '已移回待学习', icon: 'none' });
          this.loadMastered();
          const cur = this.data.list[this.data.index];
          this.loadWords(this.data.activeLevel, cur ? cur.id : '');
        });
      }
    });
  }
});
