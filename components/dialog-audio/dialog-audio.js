/**
 * components/dialog-audio —— 对话录音卡（听力专练里的「听对话」专用）
 *
 * 呈现：
 *   · 顶部：对话录音标识 + 句数 + 说话人顺序（A→B→A）+ 语速；
 *   · 中部：播放/暂停按钮 + 「正在播放 / 第 N 句」+ 逐句轨道（点轨道跳到该句）；
 *   · 答后：原文对照（A/B 头像 + 英文 + 中文），点任意一句从该句重听；
 *   · 底部：从头重播 / 失败重试。
 *
 * 组件只负责展示与抛事件，播放状态全部由页面持有：
 *   bind:play / bind:pause / bind:resume / bind:restart / bind:seek / bind:rate
 */
Component({
  properties: {
    // 播放分段：[{ who:'A', per:0, src:'https://…' }]（不含明文台词）
    lines: { type: Array, value: [] },
    // 答后对照：[{ who:'A', text:'…', cn:'…' }]；未作答时为空数组
    script: { type: Array, value: [] },
    // idle 待播 / loading 加载中 / playing 播放中 / paused 已暂停
    state: { type: String, value: 'idle' },
    // 当前播到第几句（0 起，-1 表示还没开始）
    lineIndex: { type: Number, value: -1 },
    playCount: { type: Number, value: 0 },
    rate: { type: Number, value: 1 },
    error: { type: String, value: '' }
  },

  data: {
    showCn: true,
    seq: ''
  },

  observers: {
    lines(list) {
      this.setData({ seq: (list || []).map((l) => l.who || '').filter(Boolean).join('→') });
    },
    script(list) {
      // 换题 / 收起原文时恢复「显示中文」，避免上一题的选择带到下一题
      if (!list || !list.length) this.setData({ showCn: true });
    }
  },

  methods: {
    /** 主按钮：播放 / 暂停 / 继续 */
    onMain() {
      const s = this.data.state;
      if (s === 'playing') {
        this.triggerEvent('pause');
        return;
      }
      if (s === 'paused') {
        this.triggerEvent('resume');
        return;
      }
      this.triggerEvent('play');
    },

    onRestart() {
      this.triggerEvent('restart');
    },

    /** 语速在 1.0x / 0.8x 之间切换 */
    onRate() {
      this.triggerEvent('rate', { rate: this.data.rate < 1 ? 1 : 0.8 });
    },

    /** 点轨道或原文某句：从该句开始播 */
    onPick(e) {
      const index = Number(e.currentTarget.dataset.index);
      if (!(index >= 0)) return;
      this.triggerEvent('seek', { index });
    },

    onToggleCn() {
      this.setData({ showCn: !this.data.showCn });
    }
  }
});
