const api = require('../../services/api');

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

Page({
  data: {
    role: 2,
    filters: STATUS_FILTERS,
    statusKey: '-1',
    keyword: '',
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
    importResult: null
  },

  onShow() {
    this.load();
  },

  load() {
    this.setData({ loading: true });
    api.listAllWords({
      keyword: this.data.keyword,
      status: Number(this.data.statusKey)
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      this.setData({
        list: res.data.list,
        total: res.data.total,
        pending: res.data.pending,
        published: res.data.published,
        loading: false
      });
    });
  },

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
