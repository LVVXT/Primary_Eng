/**
 * components/answer-panel —— 答题区（题干 / 选项 / 拼写输入）
 * 由页面传入判题结果，组件只负责渲染与收集作答，答错可重复作答。
 */
Component({
  properties: {
    question: { type: Object, value: null },
    result: { type: Object, value: null },
    locked: { type: Boolean, value: false },
    // 听音题播放状态：idle 待播 / loading 正在加载 / playing 正在播放 / paused 已暂停
    audioState: { type: String, value: 'idle' },
    playCount: { type: Number, value: 0 },
    audioError: { type: String, value: '' },
    // 对话录音：当前播到第几句（0 起，-1 表示未开始）与语速（1 / 0.8）
    lineIndex: { type: Number, value: -1 },
    audioRate: { type: Number, value: 1 }
  },

  data: {
    selected: '',
    text: '',
    letters: []
  },

  observers: {
    question(q) {
      this.setData({ selected: '', text: '', letters: [] });
    },
    result(r) {
      this.setData({ letters: (r && r.letters) || [] });
    }
  },

  methods: {
    pick(e) {
      if (this.data.locked) return;
      const id = e.currentTarget.dataset.id;
      this.setData({ selected: id });
      this.triggerEvent('answer', { answer: id, kind: 'option' });
    },

    onInput(e) {
      this.setData({ text: e.detail.value });
    },

    submitSpell() {
      if (this.data.locked) return;
      const val = (this.data.text || '').trim();
      if (!val) {
        wx.showToast({ title: '请先拼写单词', icon: 'none' });
        return;
      }
      this.triggerEvent('answer', { answer: val, kind: 'spell' });
    },

    playAudio() {
      // 播放状态由页面驱动（audioState / playCount），组件只负责抛出点击
      this.triggerEvent('playaudio');
    },

    /* —— 对话录音：原样转发给页面，播放状态与队列都由页面持有 —— */
    onDialogPlay() {
      this.triggerEvent('dialogplay');
    },

    onDialogPause() {
      this.triggerEvent('dialogpause');
    },

    onDialogResume() {
      this.triggerEvent('dialogresume');
    },

    onDialogRestart() {
      this.triggerEvent('dialogrestart');
    },

    onDialogSeek(e) {
      this.triggerEvent('dialogseek', { index: (e.detail && e.detail.index) || 0 });
    },

    onDialogRate(e) {
      this.triggerEvent('dialograte', { rate: (e.detail && e.detail.rate) || 1 });
    }
  }
});
