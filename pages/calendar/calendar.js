const api = require('../../services/api');

Page({
  data: {
    loading: true,
    year: 0,
    month: 0,
    monthLabel: '',
    weekday: ['日', '一', '二', '三', '四', '五', '六'],
    weeks: [],
    overview: { streak: 0, studyDays: 0, answers: 0 },
    canPrev: true,
    canNext: false
  },

  onLoad() {
    this.load(0, 0);
  },

  load(year, month) {
    this.setData({ loading: true });
    api.getCalendar({ year, month }).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const d = res.data;
      this.setData({
        loading: false,
        year: d.year,
        month: d.month,
        monthLabel: d.monthLabel,
        weekday: d.weekday,
        weeks: d.weeks.map((days, i) => ({ key: 'w' + i, days })),
        overview: {
          streak: d.streak,
          studyDays: d.studyDays,
          answers: d.totalAnswers
        },
        canPrev: d.canPrev,
        canNext: d.canNext
      });
    });
  },

  prevMonth() {
    if (!this.data.canPrev) return;
    let month = this.data.month - 1;
    let year = this.data.year;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    this.load(year, month);
  },

  nextMonth() {
    if (!this.data.canNext) return;
    let month = this.data.month + 1;
    let year = this.data.year;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    this.load(year, month);
  },

  onDayTap(e) {
    const ds = e.currentTarget.dataset;
    const truthy = (v) => v === true || v === 'true';
    if (!truthy(ds.inmonth)) return;
    if (truthy(ds.future)) {
      wx.showToast({ title: '还没到这一天', icon: 'none' });
      return;
    }
    if (!truthy(ds.studied)) {
      wx.showToast({ title: '这天还没有学习记录', icon: 'none' });
      return;
    }
    wx.showToast({ title: ds.key + ' 完成 ' + ds.count + ' 题', icon: 'none' });
  }
});
