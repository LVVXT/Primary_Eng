const api = require('../../services/api');

/**
 * 单词预览（v1.9.30）
 *
 * 从「学词」页标题旁的切换按钮进入，用教师端词库同一套列表形态总览全部已发布单词：
 * 搜索 → 级别胶囊 → 字母排序 → 词条列表。只读，不改任何词条或学习状态。
 * 点某个词回到学词页并定位到它（把选择放在 globalData 里，navigateBack 带回上一页）。
 */
Page({
  data: {
    keyword: '',
    // 级别筛选（0 = 全部）与字母排序（'' 原始顺序 / alpha-asc / alpha-desc）
    levelKey: 0,
    levelOptions: [],
    levelTotal: 0,
    sort: '',
    list: [],
    total: 0,
    loading: true
  },

  onLoad() {
    this.load();
  },

  onUnload() {
    if (this._timer) clearTimeout(this._timer);
  },

  load() {
    this.setData({ loading: !this.data.list.length });
    api.previewWords({
      keyword: this.data.keyword,
      level: this.data.levelKey,
      sort: this.data.sort
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      this.setData({
        list: res.data.list,
        total: res.data.total,
        levelTotal: res.data.levelTotal,
        levelOptions: res.data.levelCounts,
        sort: res.data.sort,
        loading: false
      });
    });
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value });
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => this.load(), 300);
  },

  clearKeyword() {
    if (this._timer) clearTimeout(this._timer);
    this.setData({ keyword: '' }, () => this.load());
  },

  /** 点同一级别再点一次 = 回到全部（与教师词库一致） */
  pickLevel(e) {
    const level = Number(e.currentTarget.dataset.level) || 0;
    const next = level === this.data.levelKey ? 0 : level;
    if (next === this.data.levelKey) return;
    this.setData({ levelKey: next }, () => this.load());
  },

  /** 点已选方向再点一次 = 恢复默认顺序 */
  pickSort(e) {
    const key = e.currentTarget.dataset.sort || '';
    const next = key === this.data.sort ? '' : key;
    if (next === this.data.sort) return;
    this.setData({ sort: next }, () => this.load());
  },

  resetFilter() {
    this.setData({ keyword: '', levelKey: 0 }, () => this.load());
  },

  /**
   * 点单词回到学词页定位到它。
   *
   * 预览页是从学词页 navigateTo 过来的，正常用 navigateBack 把选中的词交给上一页
   * （放 globalData，避免 navigateBack 无法传参）；若被直接打开（页面栈只有自己），
   * 退化成 reLaunch 并带上查询参数。
   */
  pickWord(e) {
    const id = e.currentTarget.dataset.id;
    const level = Number(e.currentTarget.dataset.level) || 0;
    if (!id) return;
    const app = getApp();
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    if (pages.length > 1) {
      if (app && app.globalData) app.globalData.previewPick = { id, level };
      wx.navigateBack();
      return;
    }
    wx.reLaunch({ url: '/pages/word/word?level=' + level + '&wordId=' + id });
  }
});
