const api = require('../../services/api');
const audio = require('../../utils/audio');
const levelUtil = require('../../utils/level');

const STATE_TEXT = { 0: '未学习', 1: '学习中', 2: '待复习', 3: '已掌握' };
const STATE_TAG = { 0: 'mute', 1: 'primary', 2: 'warn', 3: 'success' };
const ROOT_LABEL = { prefix: '前缀', root: '词根', suffix: '后缀' };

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
    unmastering: ''
  },

  onLoad(options) {
    const level = Number(options.level) || 0;
    const wordId = options.wordId || '';
    this.pendingWordId = wordId;
    this.setData({ activeLevel: level });
    this.loadLevels();
    this.loadWords(level, wordId);
  },

  onShow() {
    if (this._loadedOnce) {
      this.loadWords(this.data.activeLevel, '');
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

  loadWords(level, focusId) {
    // 已有列表时保留内容刷新，避免每次进入学词页都闪一下骨架屏
    this.setData({ loading: !this.data.list.length });
    api.listWords({ level, page: 1, size: 50 }).then((res) => {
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
        masteredTotal: res.data.masteredTotal || 0
      });
      if (list.length) {
        this.markStudy(list[index].id);
      }
    });
  },

  prepare(word) {
    const FREQ_LABEL = { high: '高频', mid: '中频', low: '低频' };
    const lower = word.en.toLowerCase();
    const pos = lower.indexOf(word.word.toLowerCase());
    const sentence = pos >= 0
      ? { before: word.en.slice(0, pos), hit: word.en.slice(pos, pos + word.word.length), after: word.en.slice(pos + word.word.length) }
      : { before: word.en, hit: '', after: '' };

    const roots = word.roots && word.roots.parts
      ? word.roots.parts.map((p) => ({ t: p.t, m: p.m, y: ROOT_LABEL[p.y] || '词根', type: p.y }))
      : [];

    return Object.assign({}, word, {
      sentence,
      rootParts: roots,
      rootLogic: word.roots ? word.roots.logic : '',
      stateText: word.stateText || STATE_TEXT[word.state] || '未学习',
      stateTag: STATE_TAG[word.state] || 'mute',
      reviewText: word.reviewText || '已复习 0/3',
      nextReviewText: word.nextReviewText || '—',
      due: !!word.due,
      freqLabel: FREQ_LABEL[word.freq] || '中频',
      diffScore: levelUtil.estimateDiff(word.word, word.freq),
      syllables: levelUtil.countSyllables(word.word),
      playing: false
    });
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
    this.setData({ masteredVisible: false, searchVisible: true });
  },

  /** 听力专练入口：与学词同一批词的听辨练习，不改掌握进度 */
  goListen() {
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
