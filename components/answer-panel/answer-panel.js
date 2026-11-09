/**
 * components/answer-panel —— 答题区（题干 / 选项 / 拼写输入）
 * 由页面传入判题结果，组件只负责渲染与收集作答，答错可重复作答。
 */
Component({
  properties: {
    question: { type: Object, value: null },
    result: { type: Object, value: null },
    locked: { type: Boolean, value: false }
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
      this.triggerEvent('playaudio');
    }
  }
});
