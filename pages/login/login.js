const api = require('../../services/api');
const config = require('../../services/config');
const session = require('../../services/session');
const system = require('../../utils/system');

const CODE_LABEL = { 1: '班级邀请码', 2: '教师码', 3: '学生绑定码' };
const CODE_PLACEHOLDER = { 1: '请输入 8 位班级邀请码', 2: '请输入教师码', 3: '请输入学生绑定码' };

Page({
  data: {
    topPad: 80,
    cloud: !!config.useCloud,
    loading: false,
    agreed: true,
    errMsg: '',

    // 账号登录（线上形态）
    accountId: '',
    password: '',
    pwdVisible: false,
    testAccounts: [],
    testVisible: false,

    // 绑定码登录（本地演示形态）
    roles: [],
    role: 1,
    currentRole: {},
    codeLabel: CODE_LABEL[1],
    codePlaceholder: CODE_PLACEHOLDER[1],
    bindCode: '',
    demoCodes: {}
  },

  onLoad(options) {
    const m = system.metrics();
    this.setData({ topPad: m.statusBarHeight + 48 });

    if (options && options.reason) {
      this.setData({ errMsg: decodeURIComponent(options.reason) });
    }

    // 已登录直接进目标页（令牌失效时接口会返回 role=0，停在本页）
    api.getSessionInfo().then((res) => {
      if (res.code === 0 && res.data && res.data.user && res.data.route) {
        const app = getApp();
        app.setRole(res.data.role, res.data.user);
        wx.reLaunch({ url: res.data.route });
      }
    });

    api.getRoleOptions().then((res) => {
      if (res.code !== 0) return;
      const d = res.data;
      this.setData({
        roles: d.roles || [],
        demoCodes: d.demoCodes || {},
        testAccounts: d.testAccounts || [],
        currentRole: (d.roles || [])[0] || {}
      });
    });
  },

  /* ---------------- 账号密码登录 ---------------- */

  onAccountInput(e) {
    this.setData({ accountId: e.detail.value, errMsg: '' });
  },

  onPwdInput(e) {
    this.setData({ password: e.detail.value, errMsg: '' });
  },

  togglePwd() {
    this.setData({ pwdVisible: !this.data.pwdVisible });
  },

  toggleTest() {
    this.setData({ testVisible: !this.data.testVisible });
  },

  fillAccount(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const item = this.data.testAccounts[idx];
    if (!item) return;
    this.setData({
      accountId: item.accountId,
      password: item.password || '',
      errMsg: ''
    });
  },

  onLogin() {
    if (this.data.loading) return;
    if (!this.data.agreed) {
      this.setData({ errMsg: '请先阅读并同意告知书' });
      return;
    }
    const accountId = String(this.data.accountId || '').trim();
    const password = String(this.data.password || '');
    if (!accountId) {
      this.setData({ errMsg: '请填写账号' });
      return;
    }
    if (!password) {
      this.setData({ errMsg: '请填写密码' });
      return;
    }
    this.setData({ loading: true, errMsg: '' });
    api.loginByPassword({ accountId, password }).then((res) => {
      this.setData({ loading: false });
      if (res.code !== 0) {
        this.setData({ errMsg: res.message || '登录失败' });
        return;
      }
      this.enter(res.data);
    });
  },

  /* ---------------- 微信一键登录 ---------------- */

  onWxLogin() {
    if (this.data.loading) return;
    if (!this.data.agreed) {
      this.setData({ errMsg: '请先阅读并同意告知书' });
      return;
    }
    this.setData({ loading: true, errMsg: '' });
    api.loginByWx().then((res) => {
      this.setData({ loading: false });
      if (res.code !== 0) {
        this.setData({
          errMsg: res.code === 3005
            ? '这个微信还没绑定账号：先用账号密码登录，再到「我的」里绑定微信'
            : res.message || '微信登录失败'
        });
        return;
      }
      this.enter(res.data);
    });
  },

  /** 登录成功：写会话 → 同步全局角色 → 按服务端 route 跳转 */
  enter(data) {
    session.save(data);
    const app = getApp();
    app.setRole(data.role, data.user);
    wx.reLaunch({ url: data.route });
  },

  /* ---------------- 本地演示形态（绑定码） ---------------- */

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

  onCodeInput(e) {
    this.setData({ bindCode: e.detail.value });
  },

  fillDemo() {
    this.setData({ bindCode: this.data.demoCodes[this.data.role] || '' });
  },

  onLocalLogin() {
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
  },

  toggleAgree() {
    this.setData({ agreed: !this.data.agreed });
  },

  goRegister() {
    wx.navigateTo({ url: '/pages/register/register' });
  }
});
