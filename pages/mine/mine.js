const api = require('../../services/api');

Page({
  data: {
    role: 1,
    user: {},
    roleLabel: '',
    stats: {},
    statItems: [],
    badge: '',
    groups: [],
    switchVisible: false,
    roles: [
      { role: 1, name: '学生', desc: '林小满 · 三（2）班', icon: 'book' },
      { role: 2, name: '教师', desc: '王雅静 · 三（2）班', icon: 'chart' },
      { role: 3, name: '家长', desc: '林女士 · 林小满家长', icon: 'user' }
    ]
  },

  onShow() {
    this.load();
  },

  load() {
    api.getProfile().then((res) => {
      if (res.code !== 0) return;
      const d = res.data;
      this.setData({
        role: d.user.role,
        user: d.user,
        roleLabel: d.roleLabel,
        stats: d.stats,
        statItems: this.buildStats(d),
        badge: d.user.role === 2 ? '教师' : 'L' + d.stats.level,
        groups: this.buildGroups(d)
      });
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

  /** 单入口原则：个人中心只放设置项，不再重复列页面入口（design.md 5.1） */
  buildGroups(d) {
    return [
      {
        title: '设置',
        items: [
          { key: 'privacy', icon: 'lock', label: '儿童个人信息保护', value: '已授权' },
          { key: 'switch', icon: 'user', label: '切换角色（演示）', value: d.roleLabel },
          { key: 'reset', icon: 'trash', label: '重置演示数据', value: '' }
        ]
      }
    ];
  },

  onAction(e) {
    const key = e.currentTarget.dataset.key;
    if (key === 'privacy') {
      wx.showModal({
        title: '儿童个人信息保护',
        content: '本产品仅在监护人同意后收集学习数据，不采集精确定位、通讯录与相册，不设公开排行榜。演示环境数据仅保存在本机。',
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
        content: '将清空本地学习记录并恢复到初始状态，是否继续？',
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
      content: '退出后需重新输入绑定码',
      success: (r) => {
        if (!r.confirm) return;
        api.logout().then(() => {
          wx.reLaunch({ url: '/pages/login/login' });
        });
      }
    });
  }
});
