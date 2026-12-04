/**
 * components/answer-panel —— 答题区（题干 / 选项 / 拼写输入）
 * 由页面传入判题结果，组件只负责渲染与收集作答，答错可重复作答。
 *
 * v1.9.23 新增「长按看提示」：按住某个选项 260ms，在该选项框内部把文字换成
 * 它的另一面（英文选项 → 中文释义、中文选项 → 英文单词），松手原样恢复。
 *   · 不跳转、不弹窗，提示就长在选项框里；
 *   · 用自己的定时器而不是原生 longpress（原生要 350ms，按住没反馈像卡住）；
 *   · 长按后紧跟的那次 tap 会被吞掉，避免「想看提示却顺手选了答案」；
 *   · 选项本身没有可对照内容（如听力题里的数字选项）时不拦截触摸，点击照常。
 */

const HINT_DELAY = 260;
const MOVE_TOLERANCE = 12; // px，手指挪动超过这个距离就不再算「长按」
const CJK = /[\u4e00-\u9fa5]/;

/** 选项的「另一面」：中文选项给英文、英文选项给中文；取不到就留空（前端不响应长按） */
function decorate(options) {
  return (options || []).map((o) => {
    const text = String(o.text || '');
    const isCn = CJK.test(text);
    const raw = isCn ? (o.en || '') : (o.cn || '');
    const hint = raw && raw !== text ? raw : '';
    return {
      id: o.id,
      text: o.text,
      letter: o.letter,
      hint,
      // 中文提示字号可以小一点，英文提示保持可读
      hintIsCn: !isCn
    };
  });
}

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
    letters: [],
    // 选项（带长按提示文案）与当前正在展示提示的选项 id
    opts: [],
    hintId: '',
    hasHint: false
  },

  observers: {
    question(q) {
      this._resetPress();
      const opts = decorate(q && q.options);
      this.setData({
        selected: '',
        text: '',
        letters: [],
        hintId: '',
        opts,
        hasHint: opts.some((o) => !!o.hint)
      });
    },
    result(r) {
      this.setData({ letters: (r && r.letters) || [] });
    }
  },

  attached() {
    // 首次挂载时 question 已传入：observers 在个别基础库上不保证初始化即触发，
    // 这里兜一次，避免「选项渲染不出来 / 长按没反应」
    this._resetPress();
    const opts = decorate(this.data.question && this.data.question.options);
    this.setData({ opts, hasHint: opts.some((o) => !!o.hint) });
  },

  detached() {
    this._resetPress();
  },

  methods: {
    pick(e) {
      // 长按松手后系统仍会补一次 tap：这一次不当作选择
      if (this._suppressTap) {
        this._suppressTap = false;
        return;
      }
      if (this.data.locked) return;
      const id = e.currentTarget.dataset.id;
      this.setData({ selected: id });
      this.triggerEvent('answer', { answer: id, kind: 'option' });
    },

    /* —— 长按看提示（选项框内部替换文字，松手恢复） —— */

    onPressStart(e) {
      const id = e.currentTarget.dataset.id;
      this._suppressTap = false;
      this._cancelTimer();
      const face = this._faceOf(id);
      if (!face) return;
      const t = (e.touches && e.touches[0]) || {};
      this._pressId = id;
      this._hinted = false;
      this._startX = t.clientX || 0;
      this._startY = t.clientY || 0;
      this._pressTimer = setTimeout(() => {
        this._pressTimer = null;
        if (this._pressId !== id) return;
        this._hinted = true;
        this.setData({ hintId: id });
        // 轻震一下，按住即有反馈（旧基础库不支持时静默失败）
        try {
          wx.vibrateShort({ type: 'light', fail() {} });
        } catch (err) {
          /* 忽略：震动只是锦上添花 */
        }
      }, HINT_DELAY);
    },

    onPressMove(e) {
      if (!this._pressTimer) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      if (Math.abs((t.clientX || 0) - this._startX) > MOVE_TOLERANCE
        || Math.abs((t.clientY || 0) - this._startY) > MOVE_TOLERANCE) {
        // 手指在滑动（列表滚动），不是长按：撤掉计时器，别在滚动中途闪提示
        this._cancelTimer();
        this._pressId = '';
      }
    },

    onPressEnd() {
      const hinted = this._hinted;
      this._cancelTimer();
      this._pressId = '';
      this._hinted = false;
      if (this.data.hintId) this.setData({ hintId: '' });
      if (hinted) this._suppressTap = true;
    },

    _faceOf(id) {
      const list = this.data.opts || [];
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].id === id) return list[i].hint ? list[i] : null;
      }
      return null;
    },

    _cancelTimer() {
      if (this._pressTimer) {
        clearTimeout(this._pressTimer);
        this._pressTimer = null;
      }
    },

    _resetPress() {
      this._cancelTimer();
      this._pressId = '';
      this._hinted = false;
      this._suppressTap = false;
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
