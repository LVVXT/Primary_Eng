Component({
  options: { multipleSlots: true },

  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '' },
    desc: { type: String, value: '' },
    height: { type: String, value: 'auto' }
  },

  methods: {
    onClose() {
      this.triggerEvent('close');
    },
    noop() {}
  }
});
