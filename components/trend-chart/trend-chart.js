/**
 * components/trend-chart —— 近 7 天正确率趋势（纯 CSS 柱状图）
 * 不使用 canvas：避免原生组件在 scroll-view 内滚动时漂浮覆盖内容（design.md 4.9）。
 */
Component({
  properties: {
    points: { type: Array, value: [] },
    height: { type: Number, value: 150 }
  },

  data: {
    bars: []
  },

  observers: {
    points(list) {
      this.build(list || []);
    }
  },

  lifetimes: {
    attached() {
      this.build(this.data.points || []);
    }
  },

  methods: {
    build(list) {
      const bars = list.map((p) => {
        const rate = Math.max(0, Math.min(1, Number(p.rate) || 0));
        const value = Math.round(rate * 100);
        return {
          label: p.date || p.label || '',
          value,
          pct: value > 0 ? Math.max(6, value) : 2,
          empty: value === 0
        };
      });
      this.setData({ bars });
    }
  }
});
