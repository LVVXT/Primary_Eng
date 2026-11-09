const api = require('../../services/api');

Page({
  data: {
    role: 2,
    loading: true,
    version: '',
    updatedAt: '',
    updatedBy: '',
    weights: { diff: 50, freq: 30, course: 20 },
    sum: 100,
    freqCoef: { high: 100, mid: 70, low: 40 },
    normalize: false,
    versions: [],
    previewWord: 'umbrella',
    previewFreq: 'mid',
    previewUnit: '四上 U3',
    preview: null,
    saving: false,
    dirty: false
  },

  onShow() {
    this.load();
  },

  load() {
    api.getGradeConfig().then((res) => {
      if (res.code !== 0) return;
      const c = res.data.config;
      this.setData({
        loading: false,
        version: c.version,
        updatedAt: c.updatedAt,
        updatedBy: c.updatedBy,
        weights: {
          diff: Math.round(c.weights.diff * 100),
          freq: Math.round(c.weights.freq * 100),
          course: Math.round(c.weights.course * 100)
        },
        sum: Math.round((c.weights.diff + c.weights.freq + c.weights.course) * 100),
        freqCoef: {
          high: Math.round(c.freqCoef.high * 100),
          mid: Math.round(c.freqCoef.mid * 100),
          low: Math.round(c.freqCoef.low * 100)
        },
        normalize: !!c.normalize,
        versions: res.data.versions,
        dirty: false
      });
      this.refreshPreview();
    });
  },

  onWeightChange(e) {
    const key = e.currentTarget.dataset.key;
    const val = Number(e.detail.value);
    const weights = Object.assign({}, this.data.weights, { [key]: val });
    this.setData({
      weights,
      sum: weights.diff + weights.freq + weights.course,
      dirty: true
    });
    this.refreshPreview();
  },

  onCoefChange(e) {
    const key = e.currentTarget.dataset.key;
    const val = Number(e.detail.value);
    const freqCoef = Object.assign({}, this.data.freqCoef, { [key]: val });
    this.setData({ freqCoef, dirty: true });
    this.refreshPreview();
  },

  onNormalizeChange(e) {
    this.setData({ normalize: e.detail.value, dirty: true });
    this.refreshPreview();
  },

  onPreviewInput(e) {
    this.setData({ previewWord: e.detail.value });
    if (this._t) clearTimeout(this._t);
    this._t = setTimeout(() => this.refreshPreview(), 250);
  },

  refreshPreview() {
    if (!this.data.previewWord) return;
    api.previewGrade({
      word: this.data.previewWord,
      freq: this.data.previewFreq,
      unit: this.data.previewUnit
    }).then((res) => {
      if (res.code !== 0) return;
      this.setData({ preview: res.data });
    });
  },

  save() {
    if (this.data.saving) return;
    if (this.data.sum !== 100) {
      wx.showToast({ title: '三项权重合计需为 100%', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '保存新版本',
      content: '参数调整仅对后续录入或重算的词生效，不追溯已发布词汇。确认保存？',
      success: (r) => {
        if (!r.confirm) return;
        this.setData({ saving: true });
        api.saveGradeConfig({
          weights: {
            diff: this.data.weights.diff / 100,
            freq: this.data.weights.freq / 100,
            course: this.data.weights.course / 100
          },
          freqCoef: {
            high: this.data.freqCoef.high / 100,
            mid: this.data.freqCoef.mid / 100,
            low: this.data.freqCoef.low / 100
          },
          normalize: this.data.normalize
        }).then((res) => {
          this.setData({ saving: false });
          if (res.code !== 0) {
            wx.showToast({ title: res.message, icon: 'none' });
            return;
          }
          wx.showToast({ title: '已保存为 ' + res.data.config.version, icon: 'none' });
          this.load();
        });
      }
    });
  }
});
