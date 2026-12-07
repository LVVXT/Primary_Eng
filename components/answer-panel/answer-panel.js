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
 *
 * v1.9.36 拼写题改为「字母块」作答：不再拉起系统键盘，字母块由服务端按单词字母乱序下发，
 * 点一下填入答题槽、退格撤回；答错后字母块自动复位，可以重拼。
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
    audioError: { type: String, value: '' },
    // 对话录音：当前播到第几句（0 起，-1 表示未开始）与语速（1 / 0.8）
    lineIndex: { type: Number, value: -1 },
    audioRate: { type: Number, value: 1 }
  },

  data: {
    selected: '',
    // 拼写题：已选字母拼出的文本（提交给页面的值）
    text: '',
    // 拼写题：字母块（used 表示已用掉）、答题槽内容、已选字母块 id 顺序
    tiles: [],
    slots: [],
    picked: [],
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
      const spell = this._spellOf(q);
      this.setData({
        selected: '',
        text: '',
        letters: [],
        hintId: '',
        opts,
        hasHint: opts.some((o) => !!o.hint),
        tiles: spell.tiles,
        slots: spell.slots,
        picked: []
      });
    },
    result(r) {
      // 答错后页面会清空 result 让重答：字母块同时复位，否则残局没法重拼
      if (!r) {
        const spell = this._spellOf(this.data.question);
        this.setData({ letters: [], tiles: spell.tiles, slots: spell.slots, picked: [], text: '' });
        return;
      }
      this.setData({ letters: r.letters || [] });
    }
  },

  attached() {
    // 首次挂载时 question 已传入：observers 在个别基础库上不保证初始化即触发，
    // 这里兜一次，避免「选项渲染不出来 / 长按没反应」
    this._resetPress();
    const opts = decorate(this.data.question && this.data.question.options);
    const spell = this._spellOf(this.data.question);
    this.setData({
      opts,
      hasHint: opts.some((o) => !!o.hint),
      tiles: spell.tiles,
      slots: spell.slots
    });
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

    /** 拼写题的字母块与空槽（非拼写题返回空，模板不会渲染） */
    _spellOf(q) {
      if (!q || q.type !== 2) return { tiles: [], slots: [] };
      const tiles = (q.tiles || []).map((t) => ({ id: t.id, ch: t.ch, used: false }));
      // slots 用对象（带序号）而不是纯字符串：wx:key 需要唯一键，重复字母用 *this 会冲突
      return { tiles, slots: tiles.map((t, i) => ({ i, ch: '' })) };
    },

    /** 点字母块：按点击顺序填进下一个空格；已用过 / 已锁定的块不响应 */
    pickTile(e) {
      if (this.data.locked) return;
      const id = e.currentTarget.dataset.id;
      const tiles = this.data.tiles || [];
      const idx = tiles.findIndex((t) => t.id === id);
      if (idx < 0 || tiles[idx].used) return;
      const picked = (this.data.picked || []).slice();
      if (picked.length >= tiles.length) return;
      picked.push(id);
      const slots = (this.data.slots || []).map((x) => Object.assign({}, x));
      slots[picked.length - 1].ch = tiles[idx].ch;
      const next = tiles.slice();
      next[idx] = Object.assign({}, tiles[idx], { used: true });
      this.setData({
        tiles: next,
        slots,
        picked,
        text: picked.map((pid) => (next.filter((t) => t.id === pid)[0] || {}).ch || '').join('')
      });
    },

    /** 退格：撤回最后一个字母，对应字母块恢复可用 */
    backspace() {
      if (this.data.locked) return;
      const picked = (this.data.picked || []).slice();
      if (!picked.length) return;
      const id = picked.pop();
      const tiles = (this.data.tiles || []).map((t) => (t.id === id ? Object.assign({}, t, { used: false }) : t));
      const slots = (this.data.slots || []).map((x) => Object.assign({}, x));
      slots[picked.length].ch = '';
      this.setData({
        tiles,
        slots,
        picked,
        text: picked.map((pid) => (tiles.filter((t) => t.id === pid)[0] || {}).ch || '').join('')
      });
    },

    submitSpell() {
      if (this.data.locked) return;
      const val = (this.data.text || '').trim();
      if (!val) {
        wx.showToast({ title: '先点字母拼出单词', icon: 'none' });
        return;
      }
      this.triggerEvent('answer', { answer: val, kind: 'spell' });
    },

    playAudio() {
      // 播放状态由页面驱动（audioState），组件只负责抛出点击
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
