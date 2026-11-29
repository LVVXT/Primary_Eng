const api = require('../../services/api');

const ABILITY_TAG = { A: 'success', B: 'primary', C: 'warn', D: 'danger' };

Page({
  data: {
    role: 2,
    loading: true,
    report: null,
    students: [],
    sortKey: 'warning',
    exporting: false
  },

  onShow() {
    this.load();
  },

  load() {
    api.classReport().then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      const d = res.data;
      const maxCount = d.levelDist.reduce((m, x) => Math.max(m, x.count), 1);
      // 不改接口返回对象（只读缓存会复用同一份数据），生成新的视图对象
      const report = Object.assign({}, d, {
        levelDist: d.levelDist.map((x) => Object.assign({}, x, {
          pct: Math.round((x.count / maxCount) * 100)
        }))
      });
      this.setData({
        loading: false,
        report,
        students: this.sortList(d.students, this.data.sortKey)
      });
    });
  },

  sortList(list, key) {
    const arr = list.slice();
    arr.forEach((s) => {
      s.abilityTag = ABILITY_TAG[s.ability] || 'mute';
      s.rateText = Math.round((s.rate || 0) * 100) + '%';
    });
    if (key === 'progress') {
      arr.sort((a, b) => a.progress - b.progress);
    } else if (key === 'wrong') {
      arr.sort((a, b) => b.wrong - a.wrong);
    } else {
      arr.sort((a, b) => (b.warning - a.warning) || (a.progress - b.progress));
    }
    return arr;
  },

  pickSort(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ sortKey: key, students: this.sortList(this.data.students, key) });
  },

  copyCode() {
    const code = this.data.report ? this.data.report.classInfo.inviteCode : '';
    if (!code) {
      wx.showToast({ title: '尚未接管班级，没有邀请码', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: code,
      success: () => wx.showToast({ title: '邀请码已复制', icon: 'none' })
    });
  },

  exportData() {
    if (this.data.exporting) return;
    this.setData({ exporting: true });
    api.exportClass().then((res) => {
      this.setData({ exporting: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.setClipboardData({
        data: res.data.csv,
        success: () => {
          wx.showModal({
            title: '已生成 ' + res.data.fileName,
            content: '共 ' + res.data.count + ' 名学生，字段与页面一致。演示环境已将 CSV 内容复制到剪贴板，真实环境返回 ' + res.data.expiresIn + ' 签名下载地址。',
            showCancel: false,
            confirmText: '好'
          });
        }
      });
    });
  }
});
