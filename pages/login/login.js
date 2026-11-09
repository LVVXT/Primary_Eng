const api = require('../../services/api');
const system = require('../../utils/system');

const CODE_LABEL = { 1: '班级邀请码', 2: '教师码', 3: '学生绑定码' };
const CODE_PLACEHOLDER = { 1: '请输入 8 位班级邀请码', 2: '请输入教师码', 3: '请输入学生绑定码' };

Page({
  data: {
    topPad: 80,
    roles: [],
    role: 1,
    currentRole: {},
    codeLabel: CODE_LABEL[1],
    codePlaceholder: CODE_PLACEHOLDER[1],
    bindCode: '',
    demoCodes: {},
    loading: false,
    agreed: true
  },

  onLoad() {
    const m = system.metrics();
    this.setData({ topPad: m.statusBarHeight + 48 });
    api.getRoleOptions().then((res) => {
      if (res.code !== 0) return;
      this.setData({
        roles: res.data.roles,
        demoCodes: res.data.demoCodes,
        currentRole: res.data.roles[0]
      });
    });
    api.getSessionInfo().then((res) => {
      if (res.code === 0 && res.data.user && res.data.route) {
        wx.reLaunch({ url: res.data.route });
      }
    });
  },

  onPickRole(e) {
    const role = Number(e.currentTarget.dataset.role);
    const current = this.data.roles.find((r) => r.role === role) || {};
    this.setData({
      role,
      currentRole: current,
      codeLabel: CODE_LABEL[role],
      codePlaceholder: CODE_PLACEHOLDER[role],
      bindCode: ''
    });
  },

  onInput(e) {
    this.setData({ bindCode: e.detail.value });
  },

  fillDemo() {
    this.setData({ bindCode: this.data.demoCodes[this.data.role] || '' });
  },

  toggleAgree() {
    this.setData({ agreed: !this.data.agreed });
  },

  onLogin() {
    if (this.data.loading) return;
    if (!this.data.agreed) {
      wx.showToast({ title: '请先阅读并同意告知书', icon: 'none' });
      return;
    }
    if (!this.data.bindCode) {
      wx.showToast({ title: '请填写' + this.data.codeLabel, icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    api.login({ role: this.data.role, bindCode: this.data.bindCode }).then((res) => {
      this.setData({ loading: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const app = getApp();
      app.setRole(res.data.role, res.data.user);
      wx.reLaunch({ url: res.data.route });
    });
  }
});
