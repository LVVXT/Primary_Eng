const api = require('../../services/api');
const session = require('../../services/session');
const validate = require('../../utils/validate');

/**
 * 注册页（P15）
 * 校验规则与云函数共用 utils/validate.js，页面只负责即时反馈；
 * 注册成功后服务端直接返回令牌，与登录返回结构一致，因此这里复用同一套会话写入逻辑。
 */
Page({
  data: {
    // 说明书 3.7：注册需选择角色并校验绑定标识
    roles: [
      { value: 1, label: '学生', hint: '填写班级邀请码，可留空先建立独立账号' },
      { value: 2, label: '教师', hint: '填写班级邀请码，注册后将接管该班级' },
      { value: 3, label: '家长', hint: '填写孩子的绑定码，注册后可查看孩子学情' }
    ],
    role: 1,
    demoCodes: { 1: 'A7K2P9QX', 2: 'A7K2P9QX', 3: 'STU-8821' },
    bindHint: '填写班级邀请码，可留空先建立独立账号',
    form: { username: '', email: '', password: '', confirm: '', bindCode: '' },
    errors: {},
    strength: { level: 0, label: '', percent: 0 },
    checking: { username: false, email: false },
    pwdVisible: false,
    agreed: true,
    loading: false,
    canSubmit: false,
    serverError: ''
  },

  /** 切换角色：绑定码的必填规则与提示随之变化 */
  pickRole(e) {
    const role = Number(e.currentTarget.dataset.value) || 1;
    const hit = this.data.roles.find((r) => r.value === role) || this.data.roles[0];
    this.setData({
      role,
      bindHint: hit.hint,
      'errors.bindCode': '',
      serverError: ''
    });
    this.updateCanSubmit();
  },

  /** 一键填入演示邀请码（说明书 3.7 的绑定校验需要有效码） */
  fillDemoCode() {
    const code = this.data.demoCodes[this.data.role] || '';
    this.setData({ 'form.bindCode': code, 'errors.bindCode': '' });
    this.updateCanSubmit();
  },

  onInput(e) {
    const field = e.currentTarget.dataset.field;
    const patch = {};
    patch['form.' + field] = e.detail.value;
    if (this.data.errors[field]) patch['errors.' + field] = '';
    if (this.data.serverError) patch.serverError = '';
    this.setData(patch);

    if (field === 'password') this.setData({ strength: validate.strength(e.detail.value) });
    this.updateCanSubmit();
  },

  updateCanSubmit() {
    const f = this.data.form;
    const needBind = this.data.role !== 1;
    const filled = !!(f.username.trim() && f.email.trim() && f.password && f.confirm
      && (!needBind || (f.bindCode || '').trim()));
    if (filled !== this.data.canSubmit) this.setData({ canSubmit: filled });
  },

  /** 单字段校验：返回是否通过 */
  validateField(field) {
    const f = this.data.form;
    let r = { ok: true, message: '' };
    if (field === 'username') r = validate.checkUsername(f.username);
    else if (field === 'email') r = validate.checkEmail(f.email);
    else if (field === 'password') r = validate.checkPassword(f.password, { username: f.username, email: f.email });
    else if (field === 'confirm') r = validate.checkConfirm(f.password, f.confirm);
    else if (field === 'bindCode') {
      const code = String(f.bindCode || '').trim();
      if (this.data.role !== 1 && !code) r = { ok: false, message: this.data.role === 2 ? '请填写班级邀请码' : '请填写孩子的绑定码' };
      else r = { ok: true, message: '' };
    }
    this.setData({ ['errors.' + field]: r.ok ? '' : r.message });
    return r.ok;
  },

  /** 失焦：先做格式校验，通过后再问服务端是否已被占用 */
  onBlur(e) {
    const field = e.currentTarget.dataset.field;
    if (!this.data.form[field]) return;
    if (!this.validateField(field)) return;
    if (field === 'username') this.checkUsername();
    if (field === 'email') this.checkEmail();
  },

  checkUsername() {
    const username = this.data.form.username.trim();
    if (!username) return;
    this.setData({ 'checking.username': true });
    api.checkAvailability({ username }).then((res) => {
      this.setData({ 'checking.username': false });
      if (res.code === 0 && res.data && res.data.username && !res.data.username.available) {
        this.setData({ 'errors.username': res.data.username.message || '该用户名已被占用' });
      }
    });
  },

  checkEmail() {
    const email = this.data.form.email.trim();
    if (!email) return;
    this.setData({ 'checking.email': true });
    api.checkAvailability({ email }).then((res) => {
      this.setData({ 'checking.email': false });
      if (res.code === 0 && res.data && res.data.email && !res.data.email.available) {
        this.setData({ 'errors.email': res.data.email.message || '该邮箱已注册' });
      }
    });
  },

  togglePwd() {
    this.setData({ pwdVisible: !this.data.pwdVisible });
  },

  toggleAgree() {
    this.setData({ agreed: !this.data.agreed, serverError: '' });
  },

  onSubmit() {
    if (this.data.loading) return;
    if (!this.data.canSubmit) {
      wx.showToast({ title: '请完整填写四项信息', icon: 'none' });
      return;
    }
    if (!this.data.agreed) {
      this.setData({ serverError: '请先阅读并同意告知书' });
      return;
    }
    const f = this.data.form;
    const check = validate.checkForm(f);
    if (!check.ok) {
      this.setData({ errors: check.errors, serverError: '' });
      wx.showToast({ title: check.first, icon: 'none' });
      return;
    }

    this.setData({ loading: true, errors: {}, serverError: '' });
    api.register({
      username: f.username.trim(),
      email: f.email.trim(),
      password: f.password,
      confirm: f.confirm,
      role: this.data.role,
      bindCode: String(f.bindCode || '').trim()
    }).then((res) => {
      this.setData({ loading: false });
      if (res.code !== 0) {
        this.handleError(res);
        return;
      }
      session.save(res.data);
      const app = getApp();
      app.setRole(res.data.role, res.data.user);
      wx.showToast({ title: '注册成功', icon: 'none' });
      wx.reLaunch({ url: res.data.route });
    });
  },

  /** 服务端错误回填到对应字段，避免只弹一个笼统提示 */
  handleError(res) {
    const msg = res.message || '注册失败，请稍后重试';
    if (res.code === 3006) {
      this.setData({ 'errors.username': msg });
      return;
    }
    if (res.code === 3007) {
      this.setData({ 'errors.email': msg });
      return;
    }
    if (res.code === 1002) {
      this.setData({ 'errors.bindCode': msg });
      return;
    }
    if (res.code === 1001) {
      this.setData({ serverError: msg });
      return;
    }
    this.setData({ serverError: msg });
  },

  goLogin() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.reLaunch({ url: '/pages/login/login' });
  }
});
