const audio = require('../../utils/audio');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    word: { type: Object, value: null }
  },

  methods: {
    onClose() {
      this.triggerEvent('close');
    },
    play() {
      const w = this.data.word;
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
