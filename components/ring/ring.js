/**
 * components/ring —— 环形进度（纯 CSS）
 * 说明：改用 conic-gradient + 镂空圆，避免 canvas 原生组件在 scroll-view 内滚动时漂浮、
 * 覆盖相邻内容（design.md 4.9）。
 */
Component({
  properties: {
    value: { type: Number, value: 0 },
    size: { type: Number, value: 260 },
    stroke: { type: Number, value: 16 },
    color: { type: String, value: '#C96442' },
    trackColor: { type: String, value: 'rgba(201,100,66,0.10)' },
    holeColor: { type: String, value: '#FFFFFF' }
  },

  data: {
    pct: 0,
    hole: 228,
    arcStyle: ''
  },

  observers: {
    'value, size, stroke, color, trackColor': function () {
      this.refresh();
    }
  },

  lifetimes: {
    attached() {
      this.refresh();
    }
  },

  methods: {
    refresh() {
      const size = Number(this.data.size) || 260;
      const stroke = Number(this.data.stroke) || 16;
      const v = Math.max(0, Math.min(100, Number(this.data.value) || 0));
      const pct = Math.round(v * 10) / 10;
      this.setData({
        pct,
        hole: Math.max(0, size - stroke * 2),
        arcStyle: 'background: conic-gradient(' + this.data.color + ' 0% ' + pct + '%, ' + this.data.trackColor + ' ' + pct + '% 100%);'
      });
    }
  }
});
