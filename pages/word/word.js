const api = require('../../services/api');
const audio = require('../../utils/audio');
const fav = require('../../utils/fav');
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
    // 查词浮层内的筛选（v1.9.32）：只作用于本次搜索结果，与学词列表 / 预览词表完全独立
    filterState: '',
    filterFreq: '',
    filterCounts: { all: 0, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 },
    stateChips: [],
    freqChips: [],
    resultTotal: 0,
    resultBaseTotal: 0,
    masteredVisible: false,
    mastered: [],
    masteredTotal: 0,
    masteredLoading: false,
    unmastering: '',
    // 星云点词进来时：只展示星云里的这些词，隐藏级别切换/搜索/已掌握入口
    cloudMode: false,
    cloudTotal: 0,
    // 收藏模式（v1.9.47）：与星云模式同样是「子集」形态，只是子集来自本地收藏
    favMode: false,
    scopedTag: '单词星云',
    // 就地预览态（v1.9.31）：不跳页，把卡片区换成词表，导航 / 级别条 / 底栏都保留
    previewMode: false,
    previewLevel: 0,
    previewList: [],
    previewTotal: 0,
    previewAllTotal: 0,
    previewLoading: false
  },

  onLoad(options) {
    const level = Number(options.level) || 0;
    const wordId = options.wordId || '';
    // 首页星云点词会带 ids：只展示这些词，不再按级别取全量
    const raw = options.ids ? decodeURIComponent(options.ids) : '';
    let ids = raw.split(',').map((x) => x.trim()).filter(Boolean);
    // 收藏入口（首页星云旁）：子集来自本地收藏，而不是星云里的词
    const favMode = options.fav === '1';
    this.favMode = favMode;
    if (favMode) ids = fav.list();
    this.cloudIds = ids;
    this.pendingWordId = wordId;
    this.setData({
      activeLevel: level,
      favMode,
      scopedTag: favMode ? '我的收藏' : '单词星云',
      cloudMode: favMode || ids.length > 0
    });
    if (!ids.length && !favMode) this.loadLevels();
    if (favMode && !ids.length) {
      this.setData({ loading: false, empty: true, list: [], total: 0, cloudTotal: 0 });
      return;
    }
    this.loadWords(level, wordId, ids);
  },

  onShow() {
    // 回到前台重取时必须继续带 ids，否则会退回「整级全量」
    if (this._loadedOnce) {
      if (this.favMode) this.cloudIds = fav.list();
      this.loadWords(this.data.activeLevel, '', this.cloudIds);
    }
    this._loadedOnce = true;
  },

  /**
   * 切换预览态（标题旁按钮，v1.9.31）
   *
   * 就地切换，不跳页：导航、级别条、搜索 / 听力、底栏全部留在原位，
   * 只把中间的卡片区换成词表 —— 退出后仍停在此前那张卡上，上下文不丢。
   */
  togglePreview() {
    if (this.data.previewMode) {
      this.setData({ previewMode: false });
      return;
    }
    this.closeSheets();
    audio.stop();
    // 默认沿用当前级别（星云模式下也用当前级别），进入后再点「全部」看整库
    const level = this.data.activeLevel || 0;
    this.setData({
      previewMode: true,
      previewLevel: level,
      previewLoading: !this.data.previewList.length
    }, () => this.loadPreview());
  },

  loadPreview() {
    api.previewWords({ level: this.data.previewLevel }).then((res) => {
      if (res.code !== 0) {
        this.setData({ previewLoading: false });
        return;
      }
      this.setData({
        previewList: res.data.list,
        previewTotal: res.data.total,
        // levelTotal 是「级别过滤前」的总数，用来给「全部」胶囊显示整库词量
        previewAllTotal: res.data.levelTotal,
        previewLoading: false
      });
    });
  },

  /** 级别胶囊：预览态切词表级别，卡片态切学习级别 */
  onLevelTap(e) {
    if (this.data.previewMode) {
      this.pickPreviewLevel(e);
      return;
    }
    this.switchLevel(e);
  },

  pickPreviewLevel(e) {
    const level = Number(e.currentTarget.dataset.level) || 0;
    if (level === this.data.previewLevel) return;
    this.setData({
      previewLevel: level,
      previewLoading: !this.data.previewList.length
    }, () => this.loadPreview());
  },

  /**
   * 预览态点词：退出预览并定位到该词
   *
   * 若该词不在当前级别（或星云子集里），按它自己的级别重新取列表，
   * 保证「点哪个词就看到哪个词」。
   */
  pickPreviewWord(e) {
    const id = e.currentTarget.dataset.id;
    const level = Number(e.currentTarget.dataset.level) || this.data.activeLevel;
    if (!id) return;
    this.cloudIds = [];
    this.setData({ previewMode: false, cloudMode: false }, () => {
      if (!this.data.levels.length) this.loadLevels();
      this.loadWords(level, id, []);
    });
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
    // 收藏夹空了：不发请求，直接空态（否则 listWords 会按级别拉全量）
    if (this.favMode && !scoped.length) {
      this.setData({ loading: false, empty: true, list: [], total: 0, cloudTotal: 0 });
      return;
    }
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
        cloudMode: !!res.data.scoped || !!this.favMode,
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
    return Object.assign(wordView.prepare(word) || {}, {
      playing: false,
      fav: fav.has(word.id)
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

  /**
   * 收藏 / 取消收藏（v1.9.47 起真正落本地，不再只是演示 toast）
   *
   * 在「我的收藏」里取消收藏时，这张卡会立刻从列表消失 —— 否则用户取消完还看到它，
   * 会以为没生效。移出后修正 index，保证左右滑动仍然落在合法的卡片上。
   */
  addFav(e) {
    const idx = e.currentTarget.dataset.index;
    const item = this.data.list[idx];
    if (!item) return;
    const now = fav.toggle(item.id);
    wx.showToast({ title: now ? '已收藏' : '已取消收藏', icon: 'none' });

    if (this.data.favMode && !now) {
      const list = this.data.list.slice();
      list.splice(idx, 1);
      this.cloudIds = list.map((w) => w.id);
      const index = Math.max(0, Math.min(this.data.index > idx ? this.data.index - 1 : this.data.index, list.length - 1));
      this.setData({
        list,
        index,
        total: list.length,
        cloudTotal: list.length,
        empty: !list.length
      });
      return;
    }

    this.setData({ ['list[' + idx + '].fav']: now });
  },

  /** 收藏夹为空时的出口：回普通学词 */
  exitFav() {
    wx.redirectTo({ url: '/pages/word/word' });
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
    // 预览是整库视角，星云模式下也允许查词；卡片态仍按星云子集限制
    if (this.data.cloudMode && !this.data.previewMode) {
      wx.showToast({ title: '当前只显示星云里的词', icon: 'none' });
      return;
    }
    // 每次打开都是全新的一次查词：筛选只活在浮层内部，关掉即清空
    this.resetSearchState();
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
    this.resetSearchState();
  },

  /** 清空查词浮层的一切状态（关键词、结果、筛选）；不影响学词列表与预览 */
  resetSearchState() {
    if (this._searchTimer) clearTimeout(this._searchTimer);
    const counts = { all: 0, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 };
    this.setData({
      keyword: '',
      results: [],
      searching: false,
      filterState: '',
      filterFreq: '',
      filterCounts: counts,
      stateChips: buildStateChips(counts),
      freqChips: buildFreqChips(counts),
      resultTotal: 0,
      resultBaseTotal: 0
    });
  },

  resetSearchFilters() {
    const counts = { all: 0, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 };
    this.setData({
      filterState: '',
      filterFreq: '',
      filterCounts: counts,
      stateChips: buildStateChips(counts),
      freqChips: buildFreqChips(counts)
    });
  },

  onSearchInput(e) {
    const keyword = e.detail.value;
    this.setData({ keyword });
    if (this._searchTimer) clearTimeout(this._searchTimer);
    if (!keyword.trim()) {
      // 关键词清空 = 没有「结果」可筛，筛选条件一并复位，避免下次输入时静默生效
      this.resetSearchFilters();
      this.setData({ results: [], searching: false, resultTotal: 0, resultBaseTotal: 0 });
      return;
    }
    this.setData({ searching: true });
    this._searchTimer = setTimeout(() => this.runSearch(), 250);
  },

  /**
   * 执行查词：把浮层内的状态 / 词频条件一起带给接口。
   *
   * 关键点：只更新浮层自己的结果与计数，绝不调用 loadWords ——
   * 学词列表、预览词表、级别筛选都不参与，也不会被改写。
   */
  runSearch() {
    const keyword = String(this.data.keyword || '').trim();
    if (!keyword) return;
    api.searchWords({
      keyword,
      state: this.data.filterState,
      freq: this.data.filterFreq
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ searching: false });
        return;
      }
      const d = res.data;
      const counts = d.filterCounts || { all: 0, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 };
      this.setData({
        results: d.list,
        resultTotal: d.total,
        resultBaseTotal: d.baseTotal,
        filterCounts: counts,
        stateChips: buildStateChips(counts),
        freqChips: buildFreqChips(counts),
        searching: false
      });
    });
  },

  clearSearch() {
    this.resetSearchFilters();
    this.setData({ keyword: '', results: [], searching: false, resultTotal: 0, resultBaseTotal: 0 });
  },

  /* —— 浮层内筛选：只重查「这一次搜索」的结果，面板不关、外部列表不动 —— */
  pickFilterState(e) {
    const key = e.currentTarget.dataset.key || '';
    const next = key === this.data.filterState ? '' : key;
    if (next === this.data.filterState) return;
    this.setData({ filterState: next }, () => this.runSearch());
  },

  pickFilterFreq(e) {
    const key = e.currentTarget.dataset.key || '';
    const next = key === this.data.filterFreq ? '' : key;
    if (next === this.data.filterFreq) return;
    this.setData({ filterFreq: next }, () => this.runSearch());
  },

  clearFilters() {
    if (!this.data.filterState && !this.data.filterFreq) return;
    this.setData({ filterState: '', filterFreq: '' }, () => this.runSearch());
  },

  pickResult(e) {
    const id = e.currentTarget.dataset.id;
    const level = Number(e.currentTarget.dataset.level);
    const fromPreview = this.data.previewMode;
    this.setData({ searchVisible: false, previewMode: false });
    if (fromPreview) {
      // 预览里查词：可能是星云模式进来的，先退出子集，再按词所在级别定位
      this.cloudIds = [];
      this.setData({ cloudMode: false }, () => {
        if (!this.data.levels.length) this.loadLevels();
        this.loadWords(level, id, []);
      });
      return;
    }
    if (level === this.data.activeLevel) {
      const idx = this.data.list.findIndex((w) => w.id === id);
      if (idx >= 0) {
        this.setData({ index: idx });
        this.markStudy(id);
        return;
      }
    }
    // 结果可能来自别的级别：按该词级别重取并定位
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
    this.setData({ masteredVisible: false, previewMode: false });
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
      confirmColor: '#B4453A',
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
