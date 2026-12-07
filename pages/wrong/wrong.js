const api = require('../../services/api');
const audio = require('../../utils/audio');

const MASTER_FILTERS = [
  { key: 'all', label: '全部' },
  { key: '0', label: '未掌握' },
  { key: '1', label: '已掌握' }
];

const TYPE_FILTERS = [
  { key: '', label: '全部题型' },
  { key: '1', label: '选择' },
  { key: '4', label: '英译中' },
  { key: '2', label: '拼写' },
  { key: '3', label: '听音' }
];

Page({
  data: {
    role: 1,
    masterFilters: MASTER_FILTERS,
    typeFilters: TYPE_FILTERS,
    masterKey: '0',
    typeKey: '',
    list: [],
    total: 0,
    unmastered: 0,
    retryable: 0,
    masteredTotal: 0,
    loading: true,
    detail: null,
    detailVisible: false,
    retrying: false
  },

  onShow() {
    const app = getApp();
    if (app.globalData.role) this.setData({ role: app.globalData.role });
    this.load();
  },

  load() {
    this.setData({ loading: true });
    const params = {};
    if (this.data.masterKey !== 'all') params.mastered = Number(this.data.masterKey);
    if (this.data.typeKey) params.type = Number(this.data.typeKey);

    api.wrongList(params).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({
        list: res.data.list,
        total: res.data.total,
        unmastered: res.data.unmastered,
        retryable: res.data.retryable === undefined ? res.data.unmastered : res.data.retryable,
        masteredTotal: res.data.masteredTotal,
        loading: false
      });
    });
  },

  pickMaster(e) {
    this.setData({ masterKey: e.currentTarget.dataset.key }, () => this.load());
  },

  pickType(e) {
    this.setData({ typeKey: e.currentTarget.dataset.key }, () => this.load());
  },

  openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const detail = this.data.list.find((x) => x.id === id);
    if (!detail) return;
    this.setData({ detail, detailVisible: true });
  },

  closeDetail() {
    this.setData({ detailVisible: false });
  },

  playDetail() {
    if (!this.data.detail) return;
    audio.speak({ audio: this.data.detail.audio, word: this.data.detail.word }, {
      onError: (msg, code) => {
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

  startRetry() {
    if (this.data.retrying) return;
    if (!this.data.retryable) {
      // 听力错题没有单词库条目，只能回听力专练巩固
      wx.showToast({
        title: this.data.unmastered ? '听力错题请在听力专练中继续巩固' : '暂无未掌握错题',
        icon: 'none'
      });
      return;
    }
    this.setData({ retrying: true });
    api.retryWrong({}).then((res) => {
      this.setData({ retrying: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      try {
        wx.setStorageSync('pe_practice', {
          mode: 'retry',
          sessionId: res.data.sessionId,
          questions: res.data.questions,
          total: res.data.total
        });
      } catch (e) {
        /* 忽略 */
      }
      wx.navigateTo({ url: '/pages/train/train?mode=retry' });
    });
  }
});
