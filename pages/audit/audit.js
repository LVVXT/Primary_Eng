const api = require('../../services/api');

Page({
  data: {
    list: [],
    total: 0,
    rejected: 0,
    loading: true,
    expanded: '',
    processing: false,
    rejectVisible: false,
    rejectTarget: null,
    note: ''
  },

  onShow() {
    this.load();
  },

  load() {
    this.setData({ loading: !this.data.list.length });
    api.listAudit().then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      this.setData({
        list: res.data.list,
        total: res.data.total,
        rejected: res.data.rejected,
        loading: false
      });
    });
  },

  toggle(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ expanded: this.data.expanded === id ? '' : id });
  },

  pass(e) {
    const id = e.currentTarget.dataset.id;
    this.doAudit({ id, action: 'pass' });
  },

  passAll() {
    if (!this.data.list.length) return;
    wx.showModal({
      title: '批量通过',
      content: '将 ' + this.data.list.length + ' 个待审词汇全部发布，学生端立即可见。',
      success: (r) => {
        if (!r.confirm) return;
        this.doAudit({ ids: this.data.list.map((x) => x.id), action: 'pass' });
      }
    });
  },

  openReject(e) {
    const id = e.currentTarget.dataset.id;
    const target = this.data.list.find((x) => x.id === id);
    this.setData({ rejectVisible: true, rejectTarget: target, note: '' });
  },

  closeReject() {
    this.setData({ rejectVisible: false });
  },

  onNote(e) {
    this.setData({ note: e.detail.value });
  },

  confirmReject() {
    if (!this.data.note.trim()) {
      wx.showToast({ title: '驳回必须填写原因', icon: 'none' });
      return;
    }
    const target = this.data.rejectTarget;
    this.setData({ rejectVisible: false });
    this.doAudit({ id: target.id, action: 'reject', note: this.data.note });
  },

  doAudit(payload) {
    if (this.data.processing) return;
    this.setData({ processing: true });
    api.auditWord(payload).then((res) => {
      this.setData({ processing: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({
        title: payload.action === 'pass' ? '已发布 ' + res.data.count + ' 个词' : '已驳回',
        icon: 'none'
      });
      this.load();
    });
  }
});
