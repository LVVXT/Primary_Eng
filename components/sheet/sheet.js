/**
 * components/sheet/sheet.js —— 底部弹层
 *
 * 除了标题/描述/高度，这里统一兜住一个容易踩的坑：
 * **同一时刻只允许一个 sheet 打开**。
 * 两个 bottom-sheet 叠在一起时，上面那层的面板会把下面那层的内容从边缘漏出来，
 * 看起来「挤成一团」。因此任一 sheet 打开时，会自动给同页其他已打开的 sheet 发 close 事件。
 */

const instances = [];

Component({
  options: { multipleSlots: true },

  properties: {
    visible: {
      type: Boolean,
      value: false,
      observer(val) {
        if (val) this.claimExclusive();
      }
    },
    title: { type: String, value: '' },
    desc: { type: String, value: '' },
    height: { type: String, value: 'auto' }
  },

  lifetimes: {
    attached() {
      instances.push(this);
    },
    detached() {
      const i = instances.indexOf(this);
      if (i >= 0) instances.splice(i, 1);
    }
  },

  methods: {
    /** 自己打开时，关掉同页其他已经打开的弹层（由页面把对应 visible 置回 false） */
    claimExclusive() {
      instances.forEach((inst) => {
        if (inst !== this && inst.data && inst.data.visible) {
          inst.triggerEvent('close');
        }
      });
    },

    onClose() {
      this.triggerEvent('close');
    },

    noop() {}
  }
});
