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
      audio.speak({ audio: w.audio, word: w.word }, {});
    }
  }
});
