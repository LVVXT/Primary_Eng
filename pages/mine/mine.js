const api = require('../../services/api');
const config = require('../../services/config');
const session = require('../../services/session');
const fmt = require('../../utils/format');
const avatarUtil = require('../../utils/avatar');

Page({
  data: {
    cloud: !!config.useCloud,
    role: 1,
    user: {},
    roleLabel: '',
    stats: {},
    statItems: [],
    badge: '',
    groups: [],
    account: null,
    // 微信头像加载失败 → 回退首字母头像；同步中 → 按钮显示「同步中…」
    avatarBroken: false,
    avatarSaving: false,
    notifications: [],
    unread: 0,
    switchVisible: false,
    roles: [
      { role: 1, name: '学生', desc: '林小满 · 三（2）班', icon: 'book' },
      { role: 2, name: '教师', desc: '王雅静 · 三（2）班', icon: 'chart' },
      { role: 3, name: '家长', desc: '林女士 · 林小满家长', icon: 'user' }
    ]
  },

  onShow() {
    this.load();
    this.loadAccount();
  },

  load() {
    api.getProfile().then((res) => {
      if (res.code !== 0) return;
      const d = res.data;
      const changedAvatar = (this.data.user && this.data.user.avatarUrl) !== d.user.avatarUrl;
      this.setData({
        role: d.user.role,
        user: d.user,
        // 头像地址变了就重新尝试加载（例如刚同步完微信头像）
        avatarBroken: changedAvatar ? false : this.data.avatarBroken,
        roleLabel: d.roleLabel,
        stats: d.stats,
        statItems: this.buildStats(d),
        badge: d.user.role === 2 ? '教师' : 'L' + d.stats.level,
        groups: this.buildGroups(d),
        notifications: (d.notifications || []).map((n) => Object.assign({}, n, {
          timeText: fmt.timeAgo(n.time)
        })),
        unread: d.unread || 0
      });
    });
  },

  /** 线上形态带账号信息；本地演示没有账号，读不到就保持隐藏 */
  loadAccount() {
    if (!this.data.cloud) return;
    const cached = session.getAccount();
    if (cached) this.setData({ account: cached });
    api.getSessionInfo().then((res) => {
      if (res.code === 0 && res.data && res.data.account) {
        this.setData({ account: res.data.account });
      }
    });
  },

  buildStats(d) {
    const role = d.user.role;
    if (role === 2) {
      return [
        { num: d.classCount, label: '班级人数' },
        { num: d.wordTotal, label: '词库词量' },
        { num: d.pendingWords, label: '待审词汇' }
      ];
    }
    if (role === 3) {
      return [
        { num: d.stats.level, label: '孩子级别' },
        { num: d.stats.mastered, label: '已掌握词' },
        { num: d.stats.wrongTotal, label: '未掌握错题' }
      ];
    }
    return [
      { num: d.stats.level, label: '当前级别' },
      { num: d.user.streak || 0, label: '连续天数' },
      { num: d.stats.mastered, label: '已掌握词' }
    ];
  },

  /** 单入口原则：个人中心只放设置项；线上形态不再提供「切换角色」（要用对应账号登录） */
  buildGroups(d) {
    const items = [
      { key: 'privacy', icon: 'lock', label: '儿童个人信息保护', value: '已授权' }
    ];
    if (!this.data.cloud) {
      items.push({ key: 'switch', icon: 'user', label: '切换角色（演示）', value: d.roleLabel });
    }
    items.push({ key: 'reset', icon: 'trash', label: '重置演示数据', value: '' });
    return [{ title: '设置', items }];
  },

  onAction(e) {
    const key = e.currentTarget.dataset.key;
    if (key === 'privacy') {
      wx.showModal({
        title: '儿童个人信息保护',
        content: '本产品仅在监护人同意后收集学习数据，不采集精确定位、通讯录与相册，不设公开排行榜。',
        showCancel: false,
        confirmText: '我知道了'
      });
      return;
    }
    if (key === 'switch') {
      this.setData({ switchVisible: true });
      return;
    }
    if (key === 'reset') {
      wx.showModal({
        title: '重置演示数据',
        content: '将清空学习记录并恢复到初始状态（登录账号不受影响），是否继续？',
        success: (r) => {
          if (!r.confirm) return;
          api.resetDemo().then(() => {
            wx.showToast({ title: '已重置', icon: 'none' });
            this.load();
          });
        }
      });
    }
  },

  /** 微信头像加载失败（链接失效 / 网络异常）：本页回退首字母头像，不显示破图 */
  onAvatarError() {
    this.setData({ avatarBroken: true });
  },

  /**
   * 选择并保存微信头像（open-type="chooseAvatar" 的回调）
   * 拿到的是临时文件：先上传云存储换成 fileID，再写账号；失败退化为临时路径预览。
   */
  onChooseAvatar(e) {
    const tempPath = e.detail && e.detail.avatarUrl;
    if (!tempPath) return;
    if (this.data.avatarSaving) return;
    const user = this.data.user || {};
    if (!user.wxBound) {
      wx.showToast({ title: '请先绑定微信', icon: 'none' });
      return;
    }
    this.setData({ avatarSaving: true });
    avatarUtil.saveWechatAvatar(tempPath, user.id).then((res) => {
      this.setData({ avatarSaving: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '头像保存失败', icon: 'none' });
        return;
      }
      const url = (res.data && res.data.avatarUrl) || tempPath;
      this.setData({ 'user.avatarUrl': url, avatarBroken: false });
      wx.showToast({ title: '头像已更新', icon: 'none' });
    });
  },

  /** 绑定微信：绑定后可用「微信一键登录」，免输账号密码 */
  onBindWx() {
    if (!this.data.cloud) return;
    wx.showModal({
      title: '绑定微信',
      content: '绑定后可用微信一键登录当前账号。同一个微信只能绑定一个账号。',
      success: (r) => {
        if (!r.confirm) return;
        api.bindWx().then((res) => {
          if (res.code !== 0) {
            wx.showToast({ title: res.message || '绑定失败', icon: 'none' });
            return;
          }
          const account = res.data && res.data.account ? res.data.account : this.data.account;
          if (account) this.setData({ account });
          // 绑定后 user.wxBound 会变 true，重新拉一次资料，「微信头像」入口才会出现
          this.load();
          wx.showToast({ title: '已绑定', icon: 'none' });
        });
      }
    });
  },

  /** 站内通知一键已读（说明书 7.5 / 6.5 的 Push 落地） */
  markAllRead() {
    if (!this.data.unread) return;
    api.markNotificationsRead({}).then((res) => {
      if (res.code !== 0) return;
      this.setData({
        notifications: this.data.notifications.map((n) => Object.assign({}, n, { read: true })),
        unread: res.data.unread || 0
      });
    });
  },

  closeSwitch() {
    this.setData({ switchVisible: false });
  },

  pickRole(e) {
    const role = Number(e.currentTarget.dataset.role);
    this.setData({ switchVisible: false });
    api.switchRole(role).then((res) => {
      if (res.code !== 0) return;
      const app = getApp();
      app.setRole(res.data.role, res.data.user);
      wx.reLaunch({ url: res.data.route });
    });
  },

  onLogout() {
    wx.showModal({
      title: '退出登录',
      content: this.data.cloud ? '退出后该令牌立即失效，可用账号密码或微信重新登录。' : '退出后需重新输入绑定码。',
      success: (r) => {
        if (!r.confirm) return;
        api.logout().then(() => {
          session.clear();
          wx.reLaunch({ url: '/pages/login/login' });
        });
      }
    });
  }
});
