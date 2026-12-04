const api = require('../../services/api');
const audio = require('../../utils/audio');

const STATUS_FILTERS = [
  { key: '-1', label: '全部' },
  { key: '0', label: '待审核' },
  { key: '1', label: '已发布' },
  { key: '2', label: '已驳回' }
];

const POS_OPTIONS = ['n.', 'v.', 'adj.', 'adv.'];
const FREQ_OPTIONS = [
  { key: 'high', label: '高频' },
  { key: 'mid', label: '中频' },
  { key: 'low', label: '低频' }
];

const MAX_SELECT = 100;

Page({
  data: {
    role: 2,
    tab: 'mine',
    filters: STATUS_FILTERS,
    statusKey: '-1',
    keyword: '',
    // 级别筛选（0 = 全部）与字母排序（'' 原始顺序 / alpha-asc / alpha-desc）
    levelKey: 0,
    levelOptions: [],
    levelTotal: 0,
    sort: '',
    list: [],
    total: 0,
    pending: 0,
    published: 0,
    loading: true,
    posOptions: POS_OPTIONS,
    freqOptions: FREQ_OPTIONS,
    formVisible: false,
    detailVisible: false,
    detail: null,
    saving: false,
    form: {
      word: '',
      cn: '',
      pos: 'n.',
      posIndex: 0,
      us: '',
      uk: '',
      en: '',
      cnS: '',
      unit: '四上 U1',
      freq: 'mid',
      freqIndex: 1
    },
    preview: null,
    importVisible: false,
    importText: '',
    importing: false,
    importResult: null,

    // —— 内置题库（mock/bank.js）——
    bankLoading: false,
    bankLoaded: false,
    bankKeyword: '',
    bankTheme: '',
    bankLevel: 0,
    bankGroups: [],
    bankThemes: [],
    bankLevels: [],
    bankTotal: 0,
    bankImported: 0,
    bankFresh: 0,
    bankPercent: 0,
    // 「全部」胶囊的计数（与另一维筛选联动，见 services/api.js#listBank）
    bankThemeTotal: 0,
    bankLevelTotal: 0,
    maxSelect: MAX_SELECT,
    selectedCount: 0,
    adding: false,
    addResult: null,

    // —— 听力题库（mock/listen.js）——
    listenLoaded: false,
    listenLoading: false,
    listenSubtype: '',
    listenDifficulty: 0,
    listenGroups: [],
    listenSubtypes: [],
    listenDifficulties: [],
    listenTotal: 0,
    listenFiltered: 0,
    listenDetail: null,
    listenDetailVisible: false,
    // 试听状态：正在播/正在加载的题目 id，以及对话当前句下标
    listenPlaying: '',
    listenLoadingId: '',
    listenLine: -1
  },

  onLoad() {
    // 勾选态放实例上，避免 setData 维护大量 key
    this._sel = {};
  },

  onShow() {
    this.load();
    if (this.data.tab === 'bank') this.loadBank();
    if (this.data.tab === 'listen') this.loadListen();
  },

  onHide() {
    this.stopListen();
  },

  onUnload() {
    this.stopListen();
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.tab) return;
    this.stopListen();
    this.setData({ tab }, () => {
      if (tab === 'bank' && !this.data.bankLoaded) this.loadBank();
      if (tab === 'listen' && !this.data.listenLoaded) this.loadListen();
    });
  },

  load() {
    this.setData({ loading: !this.data.list.length });
    api.listAllWords({
      keyword: this.data.keyword,
      status: Number(this.data.statusKey),
      level: this.data.levelKey,
      sort: this.data.sort
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      const d = res.data;
      this.setData({
        list: d.list,
        total: d.total,
        // 级别胶囊的计数与「全部」总数都由服务端按当前关键词 + 状态算好，前端不再二次过滤
        levelOptions: d.levelCounts || [],
        levelTotal: d.levelTotal === undefined ? d.total : d.levelTotal,
        sort: d.sort || '',
        pending: d.pending,
        published: d.published,
        loading: false
      });
    });
  },

  /** 级别筛选：点同一级别再点一次 = 回到全部 */
  pickMineLevel(e) {
    const level = Number(e.currentTarget.dataset.level) || 0;
    const next = level === this.data.levelKey ? 0 : level;
    if (next === this.data.levelKey) return;
    this.setData({ levelKey: next }, () => this.load());
  },

  /** 字母排序：点已选方向再点一次 = 恢复默认顺序 */
  pickMineSort(e) {
    const key = e.currentTarget.dataset.sort || '';
    const next = key === this.data.sort ? '' : key;
    if (next === this.data.sort) return;
    this.setData({ sort: next }, () => this.load());
  },

  /* ============================ 内置题库 ============================ */

  loadBank() {
    this.setData({ bankLoading: !this.data.bankGroups.length });
    api.listBank({
      theme: this.data.bankTheme,
      level: this.data.bankLevel,
      keyword: this.data.bankKeyword
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ bankLoading: false });
        wx.showToast({ title: res.message || '题库加载失败', icon: 'none' });
        return;
      }
      const d = res.data;
      this.setData({
        bankGroups: this.decorate(d.groups),
        bankThemes: d.themes,
        bankLevels: d.levels,
        bankTotal: d.total,
        bankImported: d.importedTotal,
        bankFresh: d.freshTotal,
        bankPercent: d.total ? Math.round((d.importedTotal / d.total) * 100) : 0,
        bankThemeTotal: d.themeTotal,
        bankLevelTotal: d.levelTotal,
        bankLoading: false,
        bankLoaded: true,
        selectedCount: this.selectedIds().length
      });
    });
  },

  /**
   * 把实例上的勾选态回填到分组数据，同时算出每组的「可选数 / 已选数 / 是否全选」，
   * 供分组头的「全选本组」直接用（不用在 WXML 里做数组计算）。
   */
  decorate(groups) {
    return (groups || []).map((g) => {
      let selCount = 0;
      let pickable = 0;
      const words = g.words.map((w) => {
        // 已在词库的词不参与勾选，也不计入「全选」的判断
        if (w.imported) return Object.assign({}, w, { selected: false });
        pickable += 1;
        const selected = !!this._sel[w.id];
        if (selected) selCount += 1;
        return Object.assign({}, w, { selected });
      });
      return Object.assign({}, g, {
        words,
        pickable,
        selCount,
        allSelected: pickable > 0 && selCount === pickable
      });
    });
  },

  selectedIds() {
    return Object.keys(this._sel || {}).filter((k) => this._sel[k]);
  },

  onBankKeyword(e) {
    this.setData({ bankKeyword: e.detail.value });
    if (this._bankTimer) clearTimeout(this._bankTimer);
    this._bankTimer = setTimeout(() => this.loadBank(), 300);
  },

  /** 清空搜索词并立刻重查（不用等 300ms 防抖） */
  clearBankKeyword() {
    if (this._bankTimer) clearTimeout(this._bankTimer);
    this.setData({ bankKeyword: '' }, () => this.loadBank());
  },

  pickTheme(e) {
    const theme = e.currentTarget.dataset.theme || '';
    this.setData({ bankTheme: theme === this.data.bankTheme ? '' : theme }, () => this.loadBank());
  },

  pickLevel(e) {
    const level = Number(e.currentTarget.dataset.level) || 0;
    this.setData({ bankLevel: level === this.data.bankLevel ? 0 : level }, () => this.loadBank());
  },

  /** 勾选 / 取消勾选：已加入词库的词不可选 */
  toggleWord(e) {
    const { id, imported } = e.currentTarget.dataset;
    if (imported) {
      wx.showToast({ title: '该词已在词库中', icon: 'none' });
      return;
    }
    const next = !this._sel[id];
    if (next && this.selectedIds().length >= MAX_SELECT) {
      wx.showToast({ title: '单次最多选择 ' + MAX_SELECT + ' 个', icon: 'none' });
      return;
    }
    if (next) this._sel[id] = true;
    else delete this._sel[id];
    this.setData({
      bankGroups: this.decorate(this.data.bankGroups),
      selectedCount: this.selectedIds().length,
      addResult: null
    });
  },

  /**
   * 分组头的「全选 / 取消」：未全选时补齐本组，已全选时整组取消。
   * 受单次 100 条上限约束，超出部分不勾选并提示。
   */
  selectGroup(e) {
    const gi = Number(e.currentTarget.dataset.gi) || 0;
    const g = this.data.bankGroups[gi];
    if (!g || !g.pickable) return;

    if (g.allSelected) {
      g.words.forEach((w) => {
        if (!w.imported) delete this._sel[w.id];
      });
      this.setData({
        bankGroups: this.decorate(this.data.bankGroups),
        selectedCount: this.selectedIds().length,
        addResult: null
      });
      return;
    }

    const limit = MAX_SELECT - this.selectedIds().length;
    let added = 0;
    let clipped = false;
    g.words.forEach((w) => {
      if (w.imported || this._sel[w.id]) return;
      if (added >= limit) {
        clipped = true;
        return;
      }
      this._sel[w.id] = true;
      added += 1;
    });
    this.setData({
      bankGroups: this.decorate(this.data.bankGroups),
      selectedCount: this.selectedIds().length,
      addResult: null
    });
    if (clipped) wx.showToast({ title: '单次最多选择 ' + MAX_SELECT + ' 个', icon: 'none' });
  },

  /** 全选当前筛选下「尚未加入」的词，受 100 条上限约束 */
  selectAll() {
    const limit = MAX_SELECT - this.selectedIds().length;
    if (limit <= 0) {
      wx.showToast({ title: '已选满 ' + MAX_SELECT + ' 个', icon: 'none' });
      return;
    }
    let added = 0;
    let clipped = false;
    this.data.bankGroups.forEach((g) => {
      g.words.forEach((w) => {
        if (w.imported || this._sel[w.id]) return;
        if (added >= limit) {
          clipped = true;
          return;
        }
        this._sel[w.id] = true;
        added += 1;
      });
    });
    this.setData({
      bankGroups: this.decorate(this.data.bankGroups),
      selectedCount: this.selectedIds().length,
      addResult: null
    });
    if (clipped) wx.showToast({ title: '单次最多选择 ' + MAX_SELECT + ' 个', icon: 'none' });
  },

  clearSelection() {
    if (!this.selectedIds().length) return;
    this._sel = {};
    this.setData({
      bankGroups: this.decorate(this.data.bankGroups),
      selectedCount: 0,
      addResult: null
    });
  },

  /** 一键加入学生练习词库 */
  addSelected() {
    if (this.data.adding) return;
    const ids = this.selectedIds();
    if (!ids.length) {
      wx.showToast({ title: '请先勾选单词', icon: 'none' });
      return;
    }
    this.setData({ adding: true });
    api.importBankWords({ ids }).then((res) => {
      this.setData({ adding: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '加入失败', icon: 'none' });
        return;
      }
      const d = res.data;
      const levels = {};
      d.addedWords.forEach((w) => {
        levels[w.level] = (levels[w.level] || 0) + 1;
      });
      const levelText = Object.keys(levels)
        .sort()
        .map((lv) => lv + ' 级 ' + levels[lv] + ' 个')
        .join('、');
      this._sel = {};
      this.setData({
        addResult: {
          added: d.added,
          skipped: d.skipped,
          failed: d.failed,
          levelText
        }
      });
      this.loadBank();
      this.load();
      wx.showToast({ title: '已加入 ' + d.added + ' 个单词', icon: 'none' });
    });
  },

  /* ============================ 听力题库 ============================ */

  loadListen() {
    this.setData({ listenLoading: true });
    api.listListenBank({
      subtype: this.data.listenSubtype,
      difficulty: this.data.listenDifficulty
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ listenLoading: false });
        wx.showToast({ title: res.message || '听力题库加载失败', icon: 'none' });
        return;
      }
      const d = res.data;
      this.setData({
        listenGroups: d.groups,
        listenSubtypes: d.subtypes,
        listenDifficulties: d.difficulties,
        listenTotal: d.total,
        listenFiltered: d.filtered,
        listenLoading: false,
        listenLoaded: true
      });
    });
  },

  pickListenSubtype(e) {
    const key = e.currentTarget.dataset.key || '';
    this.setData({ listenSubtype: key === this.data.listenSubtype ? '' : key }, () => this.loadListen());
  },

  pickListenDifficulty(e) {
    const v = Number(e.currentTarget.dataset.value) || 0;
    this.setData({ listenDifficulty: v === this.data.listenDifficulty ? 0 : v }, () => this.loadListen());
  },

  openListenDetail(e) {
    this.stopListen();
    this.setData({ listenDetail: e.currentTarget.dataset.item, listenDetailVisible: true });
  },

  closeListenDetail() {
    this.stopListen();
    this.setData({ listenDetailVisible: false });
  },

  /** 列表里的试听按钮：同一题再点即停 */
  playListen(e) {
    const item = e.currentTarget.dataset.item;
    if (!item) return;
    if (this.data.listenPlaying === item.id) {
      this.stopListen();
      return;
    }
    this.stopListen();
    this.speakListen(item, 0);
  },

  /** 详情里的「播放整段录音」 */
  playListenDetail() {
    const item = this.data.listenDetail;
    if (!item) return;
    if (this.data.listenPlaying === item.id) {
      this.stopListen();
      return;
    }
    this.stopListen();
    this.speakListen(item, 0);
  },

  /** 点详情里的某一句：正在播就从该句继续，没在播就从该句开始 */
  playListenLine(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const item = this.data.listenDetail;
    if (!item || !item.lines || !item.lines.length) return;
    if (this.data.listenPlaying === item.id && this._seq && this._seq.alive()) {
      this._seq.seek(idx);
      this.setData({ listenLine: idx });
      return;
    }
    this.stopListen();
    this.speakListen(item, idx);
  },

  /**
   * 试听：与听力专练共用同一套固定录音
   *   对话题 → speakLines（A/B 不同音色、支持从某句开始）
   *   其它题 → 整段固定录音（没有则回退 TTS）
   */
  speakListen(item, startAt) {
    const id = item.id;
    const from = Number(startAt) || 0;
    const handlers = {
      onLoading: () => this.setData({ listenLoadingId: id }),
      onStart: () => this.setData({ listenLoadingId: '', listenPlaying: id }),
      onEnd: () => this.setData({ listenPlaying: '', listenLoadingId: '', listenLine: -1 }),
      onError: (msg, code) => {
        this.setData({ listenPlaying: '', listenLoadingId: '', listenLine: -1 });
        wx.showToast({
          title: code === 'empty' ? '这道题还没有录音' : msg + '，请检查网络后重试',
          icon: 'none'
        });
      }
    };

    if (item.subtype === 'dialog' && item.lines && item.lines.length) {
      this.setData({ listenLine: from, listenLoadingId: id, listenPlaying: '' });
      this._seq = audio.speakLines(item.lines, Object.assign({}, handlers, {
        onLine: (i) => this.setData({ listenLine: i })
      }), { startAt: from, fallbackSrc: item.audioSrc || '' });
      return;
    }

    this._seq = null;
    this.setData({ listenLine: -1, listenLoadingId: id, listenPlaying: '' });
    audio.speak({
      audio: item.audioSrc || '',
      text: item.audioText,
      kind: item.kind === 'sentence' ? 'sentence' : 'word'
    }, handlers);
  },

  /** 停止试听并复位状态（离开页面 / 切页签 / 换题都调用） */
  stopListen() {
    audio.stop();
    this._seq = null;
    if (!this.data.listenPlaying && !this.data.listenLoadingId && this.data.listenLine < 0) return;
    this.setData({ listenPlaying: '', listenLoadingId: '', listenLine: -1 });
  },

  /* ============================ 我的词库 ============================ */

  onKeyword(e) {
    this.setData({ keyword: e.detail.value });
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => this.load(), 300);
  },

  pickStatus(e) {
    this.setData({ statusKey: e.currentTarget.dataset.key }, () => this.load());
  },

  openDetail(e) {
    this.setData({ detail: e.currentTarget.dataset.item, detailVisible: true });
  },

  closeDetail() {
    this.setData({ detailVisible: false });
  },

  openForm() {
    this.setData({ formVisible: true });
    this.refreshPreview();
  },

  closeForm() {
    this.setData({ formVisible: false });
  },

  onFormInput(e) {
    const field = e.currentTarget.dataset.field;
    const form = Object.assign({}, this.data.form, { [field]: e.detail.value });
    this.setData({ form });
    if (field === 'word' || field === 'unit' || field === 'freq') {
      this.refreshPreview();
    }
  },

  onPosChange(e) {
    const idx = Number(e.detail.value);
    this.setData({
      'form.posIndex': idx,
      'form.pos': POS_OPTIONS[idx]
    });
  },

  onFreqChange(e) {
    const idx = Number(e.detail.value);
    this.setData({
      'form.freqIndex': idx,
      'form.freq': FREQ_OPTIONS[idx].key
    });
    this.refreshPreview();
  },

  refreshPreview() {
    const form = this.data.form;
    if (!form.word) {
      this.setData({ preview: null });
      return;
    }
    api.previewGrade({ word: form.word, freq: form.freq, unit: form.unit }).then((res) => {
      if (res.code !== 0) return;
      this.setData({ preview: res.data });
    });
  },

  saveWord() {
    if (this.data.saving) return;
    const form = this.data.form;
    if (!form.word || !form.cn) {
      wx.showToast({ title: '单词与释义为必填项', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    api.saveWord(form).then((res) => {
      this.setData({ saving: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({
        formVisible: false,
        form: {
          word: '',
          cn: '',
          pos: 'n.',
          posIndex: 0,
          us: '',
          uk: '',
          en: '',
          cnS: '',
          unit: '四上 U1',
          freq: 'mid',
          freqIndex: 1
        },
        preview: null
      });
      wx.showToast({ title: '已提交，建议 ' + res.data.suggested.level + ' 级', icon: 'none' });
      this.load();
    });
  },

  goAudit() {
    wx.navigateTo({ url: '/pages/audit/audit' });
  },

  openImport() {
    this.setData({ importVisible: true, importText: '', importResult: null });
  },

  closeImport() {
    this.setData({ importVisible: false });
  },

  onImportInput(e) {
    this.setData({ importText: e.detail.value });
  },

  fillImportDemo() {
    this.setData({
      importText: 'watermelon,西瓜,n.,mid,四上 U2\nbutterfly,蝴蝶,n.,mid,四上 U2'
    });
  },

  doImport() {
    if (this.data.importing) return;
    const lines = this.data.importText
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => !!s);
    if (!lines.length) {
      wx.showToast({ title: '请粘贴 CSV 内容', icon: 'none' });
      return;
    }
    if (lines.length > 200) {
      wx.showToast({ title: '单次最多导入 200 条', icon: 'none' });
      return;
    }
    this.setData({ importing: true, importResult: null });
    let ok = 0;
    const failed = [];
    let chain = Promise.resolve();
    lines.forEach((line, idx) => {
      chain = chain.then(() => {
        const cols = line.split(/[,\t]/).map((s) => s.trim());
        if (cols.length < 2) {
          failed.push({ line: idx + 1, reason: '缺少单词或释义' });
          return null;
        }
        return api.saveWord({
          word: cols[0],
          cn: cols[1],
          pos: cols[2] || 'n.',
          freq: cols[3] || 'mid',
          unit: cols[4] || '四上 U1'
        }).then((res) => {
          if (res.code === 0) ok += 1;
          else failed.push({ line: idx + 1, reason: res.message });
        });
      });
    });
    chain.then(() => {
      this.setData({
        importing: false,
        importResult: { total: lines.length, success: ok, failed }
      });
      this.load();
    });
  }
});
