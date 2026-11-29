const audio = require('../../utils/audio');
const wordView = require('../../utils/word-view');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    word: { type: Object, value: null },
    // 文案可配：答错后的卡片与「首页星云点词」的卡片场景不同
    title: { type: String, value: '单词卡' },
    desc: { type: String, value: '这个词刚才答错过，看一眼再继续' },
    tip: { type: String, value: '答错过的词会自动进入错题本，可在底部「错题本」继续巩固' },
    footText: { type: String, value: '记住了，继续' }
  },

  data: {
    model: null
  },

  observers: {
    // 与学词页共用同一套字段计算（例句拆分、词根标签、复习进度、难度分…）
    word(v) {
      this.setData({ model: v ? wordView.prepare(v) : null });
    }
  },

  methods: {
    onClose() {
      this.triggerEvent('close');
    },
    play() {
      const w = this.data.model || this.data.word;
      if (!w) return;
      audio.speak({ audio: w.audio, word: w.word }, {
        onError: (msg, code) => {
          wx.showToast({
            title: code === 'empty' ? '暂未接入发音，已模拟播放' : msg + '，请检查网络后重试',
            icon: 'none'
          });
        }
      });
    }
  }
});
