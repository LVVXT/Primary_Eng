const api = require('../../services/api');
const audio = require('../../utils/audio');
const levelUtil = require('../../utils/level');
// 与首页星云的单词卡共用同一份视图计算，避免两边信息不一致
const wordView = require('../../utils/word-view');

/** 筛选胶囊：计数由接口回填，胶囊文案与 listWords 的分档一一对应 */
function buildStateChips(counts) {
  const c = counts || {};
  return [
    { key: '', label: '全部', count: c.all || 0 },
    { key: 'learn', label: '待学习', count: c.learn || 0 },
    { key: 'review', label: '待复习', count: c.review || 0 },
    { key: 'mastered', label: '已掌握', count: c.mastered || 0 }
  ];
}

function buildFreqChips(counts) {
  const c = counts || {};
  return [
    { key: '', label: '全部', count: c.all || 0 },
    { key: 'high', label: '高频', count: c.high || 0 },
    { key: 'mid', label: '中频', count: c.mid || 0 },
    { key: 'low', label: '低频', count: c.low || 0 }
  ];
}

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
    // 搜索浮层内的筛选（v1.9.25）：状态 learn/review/mastered、词频 high/mid/low，空串 = 全部
    filterState: '',
    filterFreq: '',
    filterCounts: { all: 0, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 },
    stateChips: [],
    freqChips: [],
    baseTotal: 0,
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
    // 从「单词预览」点词回来：定位到选中的那个词（预览页把选择放在 globalData 里）
    const app = typeof getApp === 'function' ? getApp() : null;
    const pick = app && app.globalData ? app.globalData.previewPick : null;
    if (pick && pick.id) {
      app.globalData.previewPick = null;
      this._loadedOnce = true;
      const level = Number(pick.level) || this.data.activeLevel;
      // 星云模式下列表只有星云里的词，选中的词未必在其中 —— 退出星云模式再按级别定位
      this.cloudIds = [];
      if (!this.data.levels.length) this.loadLevels();
      this.setData({ cloudMode: false }, () => this.loadWords(level, pick.id, []));
      return;
    }
    // 回到前台重取时必须继续带 ids，否则会退回「整级全量」
    if (this._loadedOnce) {
      this.loadWords(this.data.activeLevel, '', this.cloudIds);
    }
    this._loadedOnce = true;
  },

  /** 打开「单词预览」（标题旁按钮）：只读总览全部已发布单词 */
  goPreview() {
    this.closeSheets();
    audio.stop();
    wx.navigateTo({ url: '/pages/preview/preview' });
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
    if (this.data.filterState) params.state = this.data.filterState;
    if (this.data.filterFreq) params.freq = this.data.filterFreq;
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
      const counts = res.data.filterCounts || this.data.filterCounts;
      this.setData({
        list,
        index,
        total: res.data.total,
        activeLevel: level,
        loading: false,
        empty: !list.length,
        cloudMode: !!res.data.scoped,
        cloudTotal: res.data.total,
        masteredTotal: res.data.masteredTotal || 0,
        filterCounts: counts,
        baseTotal: res.data.baseTotal === undefined ? res.data.total : res.data.baseTotal,
        stateChips: buildStateChips(counts),
        freqChips: buildFreqChips(counts)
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

  /* —— 筛选（与查词同一个浮层）：点选即重拉学词列表，面板保持打开 —— */
  pickFilterState(e) {
    const key = e.currentTarget.dataset.key || '';
    const next = key === this.data.filterState ? '' : key;
    if (next === this.data.filterState) return;
    this.setData({ filterState: next }, () => this.loadWords(this.data.activeLevel, ''));
  },

  pickFilterFreq(e) {
    const key = e.currentTarget.dataset.key || '';
    const next = key === this.data.filterFreq ? '' : key;
    if (next === this.data.filterFreq) return;
    this.setData({ filterFreq: next }, () => this.loadWords(this.data.activeLevel, ''));
  },

  clearFilters() {
    if (!this.data.filterState && !this.data.filterFreq) return;
    this.setData({ filterState: '', filterFreq: '' }, () => this.loadWords(this.data.activeLevel, ''));
  },

  /** 空态里的「调整筛选」：重新打开同一个浮层 */
  openFilter() {
    this.setData({ masteredVisible: false, searchVisible: true, keyword: '', results: [] });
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
    // 搜索命中但当前筛选把它挡在外面：先清筛选再定位，保证「点结果一定跳到该词」
    this.setData({ filterState: '', filterFreq: '' }, () => this.loadWords(level, id));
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
