const api = require('../../services/api');
const fmt = require('../../utils/format');
const audio = require('../../utils/audio');
const flowUtil = require('../../utils/quiz-flow');
const reviewUtil = require('../../utils/review');
const judgeUtil = require('../../utils/judge');

const STAGE_WORD = { 1: '一', 2: '二', 3: '三' };

Page({
  data: {
    mode: 'plan',
    stage: 'intro',
    loading: true,
    plan: null,
    history: [],
    // 听力专练（mode = listen）
    listenMeta: null,
    listenSubtype: '',
    listenDifficulty: 0,
    listenCount: 10,
    listenLoading: false,
    // 答题区
    q: null,
    result: null,
    locked: false,
    feedback: null,
    banner: '',
    cardVisible: false,
    cardWord: null,
    // 听音题播放状态（传给答题组件渲染「加载中 / 正在播放」）
    audioState: 'idle',
    audioError: '',
    // 对话录音：当前播到第几句（0 起，-1 未开始）、语速（1 / 0.8）
    lineIndex: -1,
    audioRate: 1,
    stageNo: 1,
    phase: 'main',
    index: 0,
    total: 0,
    progress: 0,
    // 结束态
    done: null,
    generating: false
  },

  onLoad(options) {
    if (options.mode === 'listen') {
      this.setData({ mode: 'listen', loading: false });
      this.loadListenMeta();
      return;
    }
    if (options.mode === 'retry') {
      this.setData({ mode: 'retry' });
      this.loadRetry();
    } else {
      this.loadPlan();
    }
  },

  onUnload() {
    this._destroyed = true;
    this.clearTimers();
  },

  clearTimers() {
    if (this.timer) clearTimeout(this.timer);
    if (this.unlockTimer) clearTimeout(this.unlockTimer);
    if (this.cardTimer) clearTimeout(this.cardTimer);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
  },

  loadPlan() {
    api.getTrainState().then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        return;
      }
      this.setData({
        loading: false,
        plan: res.data.plan,
        history: res.data.history || []
      });
    });
  },

  /* ============================ 听力专练 ============================ */

  /** 只取题库元信息（题量 / 题型 / 难度），不拉题目内容 */
  loadListenMeta() {
    api.listListenBank({ metaOnly: true }).then((res) => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '听力题库加载失败', icon: 'none' });
        return;
      }
      const d = res.data;
      this.setData({
        listenMeta: d,
        listenCount: Math.min(10, d.filtered || 10)
      });
    });
  },

  pickListenSubtype(e) {
    const key = e.currentTarget.dataset.key || '';
    this.setData({ listenSubtype: key === this.data.listenSubtype ? '' : key });
  },

  pickListenDifficulty(e) {
    const v = Number(e.currentTarget.dataset.value) || 0;
    this.setData({ listenDifficulty: v === this.data.listenDifficulty ? 0 : v });
  },

  startListen() {
    if (this.data.listenLoading) return;
    this.setData({ listenLoading: true });
    api.listenStart({
      count: Number(this.data.listenCount) || 10,
      subtype: this.data.listenSubtype,
      difficulty: this.data.listenDifficulty
    }).then((res) => {
      this.setData({ listenLoading: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message || '听力练习创建失败', icon: 'none' });
        return;
      }
      this.setup(res.data.sessionId, res.data.questions);
      // 放宽说明放在答题页顶部 banner，避免一进作答页就丢失
      if (res.data.note) {
        this.setData({ banner: res.data.note });
        if (this.bannerTimer) clearTimeout(this.bannerTimer);
        this.bannerTimer = setTimeout(() => this.setData({ banner: '' }), 2800);
      }
    });
  },

  loadRetry() {
    let practice = null;
    try {
      practice = wx.getStorageSync('pe_practice');
    } catch (e) {
      practice = null;
    }
    if (!practice || !practice.questions || !practice.questions.length) {
      wx.showToast({ title: '重练会话已失效', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 800);
      return;
    }
    this.setup(practice.sessionId, practice.questions);
  },

  regenerate() {
    if (this.data.generating) return;
    this.setData({ generating: true });
    api.generatePlan().then((res) => {
      this.setData({ generating: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      wx.showToast({ title: '已重新生成', icon: 'none' });
      this.loadPlan();
    });
  },

  onStart() {
    if (this.data.mode === 'listen') {
      this.startListen();
      return;
    }
    this.start();
  },

  start() {
    if (this.data.mode === 'retry') return;
    if (!this.data.plan) {
      wx.showToast({ title: '暂无训练方案', icon: 'none' });
      return;
    }
    api.trainStart({ planId: this.data.plan.id }).then((res) => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setup(res.data.sessionId, res.data.questions);
    });
  },

  setup(sessionId, questions) {
    this.sessionId = sessionId;
    this.flow = flowUtil.createFlow(questions);
    this.setData({ stage: 'running' });
    this.render();
  },

  render(banner) {
    // 换题时清掉上一题的「已请求继续」意图，避免误跳
    this._advanceRequested = false;
    const info = this.flow.info();
    if (info.done) {
      this.finish();
      return;
    }
    this.setData(
      {
        q: info.question,
        result: null,
        locked: false,
        stageNo: info.stage,
        phase: info.phase,
        index: info.index,
        total: info.total,
        progress: Math.round((info.index / info.total) * 100),
        feedback: null,
        banner: banner || '',
        // 换题即复位播放状态：不要带着上一题的「正在播放」进新题
        audioState: 'idle',
        audioError: '',
        lineIndex: -1
      },
      () => {
        if (banner) {
          if (this.bannerTimer) clearTimeout(this.bannerTimer);
          this.bannerTimer = setTimeout(() => this.setData({ banner: '' }), 1800);
        }
        // 拼写题要「听发音再拼」：进题自动播一遍（与测试页同一套处理）
        this.autoPlaySpell();
      }
    );
    // 听音题进题即预取录音：第一次点击就不用等下载
    audio.preloadQuestion(info.question);
  },

  onAnswer(e) {
    const answer = e.detail && e.detail.answer;
    const q = this.data.q;
    if (!q || this.data.locked) return;

    // 本地即时判题：点击当帧出对错，服务端只负责记录与复习推进
    const local = judgeUtil.localJudge(q, answer);
    this._verdictAt = Date.now();
    this.setData({ locked: true });
    if (local) this.renderVerdict(q, local);

    this.send({
      sessionId: this.sessionId,
      questionId: q.id,
      answer,
      duration: 5,
      phase: this.data.phase
    }, q, local, false);
  },

  /** 提交本题作答；网络抖动静默重试一次，仍失败才提示重答 */
  send(payload, q, local, retried) {
    api.submitAnswer(payload).then((res) => {
      if (this._destroyed) return;
      if (res.code !== 0) {
        if (res.code === 2001 && !retried) {
          setTimeout(() => {
            if (!this._destroyed) this.send(payload, q, local, true);
          }, 350);
          return;
        }
        this.setData({ locked: false, result: null });
        if (res.code === 1002 && /会话/.test(res.message || '') && !this._invalidModal) {
          this._invalidModal = true;
          wx.showModal({
            title: '练习已失效',
            content: '服务器上这次练习已结束，需要重新开始。',
            confirmText: '重新开始',
            cancelText: '返回',
            success: (r) => {
              this._invalidModal = false;
              if (r.confirm) {
                wx.redirectTo({ url: this.data.mode === 'listen' ? '/pages/train/train?mode=listen' : '/pages/train/train' });
              } else {
                wx.navigateBack();
              }
            },
            fail: () => {
              this._invalidModal = false;
            }
          });
          return;
        }
        wx.showToast({ title: '本题未记录，请再答一次（' + res.message + '）', icon: 'none' });
        return;
      }
      this.settle(q, res.data, local);
    });
  },

  /** 本地判定后立刻渲染（0 ms） */
  renderVerdict(q, local) {
    const progress = Math.round(((this.data.index + 1) / this.data.total) * 100);
    if (!local.isCorrect) {
      this.flow.markWrong(q.id);
      this.setData({
        result: { isCorrect: false, correctOptionId: local.correctOptionId, correctAnswer: local.correctAnswer },
        feedback: { ok: false, title: '再试一次', desc: '答案不对，再想想', syncing: true },
        progress
      });
      // 解锁计时从「点击那一刻」开始，网络慢也不会多等一轮
      if (this.unlockTimer) clearTimeout(this.unlockTimer);
      this.unlockTimer = setTimeout(() => {
        this.setData({ locked: false, result: null });
      }, 700);
      return;
    }
    this.setData({
      result: { isCorrect: true, correctOptionId: local.correctOptionId, correctAnswer: local.correctAnswer },
      feedback: { ok: true, title: '答对了', desc: '', syncing: true },
      progress
    });
  },

  /** 服务端结果回来：补齐解析 / 单词卡并安排下一步 */
  settle(q, d, local) {
    const detail = { script: d.script || '', cnScript: d.cnScript || '', explain: d.explain || '' };
    const progress = Math.round(((this.data.index + 1) / this.data.total) * 100);

    if (!d.isCorrect) {
      if (local) {
        // 本地已渲染红标并开始计时：只补服务端文案，避免重复渲染与二次等待
        if (this.data.result) {
          this.setData({
            feedback: {
              ok: false,
              title: '再试一次',
              desc: d.attempt >= 2 ? '正确答案：' + d.correctAnswer : '答案不对，再想想',
              syncing: false
            }
          });
        }
        return;
      }
      this.flow.markWrong(q.id);
      this.setData({
        result: Object.assign({ isCorrect: false, correctOptionId: d.correctOptionId, correctAnswer: d.correctAnswer }, detail),
        feedback: {
          ok: false,
          title: '再试一次',
          desc: d.attempt >= 2 ? '正确答案：' + d.correctAnswer : '答案不对，再想想',
          syncing: false
        },
        progress
      });
      if (this.unlockTimer) clearTimeout(this.unlockTimer);
      this.unlockTimer = setTimeout(() => {
        this.setData({ locked: false, result: null });
      }, 700);
      return;
    }

    // 极端情况下本地判错、服务端判对：以服务端为准，并撤掉「停留本题」的解锁计时
    if (this.unlockTimer) clearTimeout(this.unlockTimer);
    this.setData({
      result: Object.assign({ isCorrect: true, correctOptionId: d.correctOptionId, correctAnswer: d.correctAnswer }, detail),
      feedback: {
        ok: true,
        title: d.firstAttempt ? '答对了' : '这次对了',
        desc: reviewUtil.correctDesc(d.review, d.everWrong),
        syncing: false
      },
      progress
    });

    const needCard = d.everWrong && this.flow.takeCard(q.id);
    if (needCard && d.card) {
      if (this.cardTimer) clearTimeout(this.cardTimer);
      this.cardTimer = setTimeout(() => {
        this.setData({ cardVisible: true, cardWord: d.card });
      }, 300);
      return;
    }
    // 听力题答对后停留，等学生读完原文/解析再点「下一题」
    this._readyNext = q.id;
    if (this._advanceRequested) {
      this._advanceRequested = false;
      this.next();
      return;
    }
    if (q.type === 3) return;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.max(0, 520 - (Date.now() - (this._verdictAt || Date.now())));
    this.timer = setTimeout(() => this.next(), wait);
  },

  /** 点反馈条「继续」立即进入下一题（听力题唯一的前进方式） */
  advanceNow() {
    const q = this.data.q;
    if (!q) return;
    if (this._readyNext !== q.id) {
      if (this.data.feedback && this.data.feedback.ok) this._advanceRequested = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.next();
  },

  closeCard() {
    this.setData({ cardVisible: false, cardWord: null });
    this.next();
  },

  next() {
    this._readyNext = '';
    const r = this.flow.advance();
    if (r.type === 'done') {
      this.finish();
      return;
    }
    if (r.type === 'remedial') {
      this.render('本阶段有 ' + r.count + ' 道错题，重练一遍');
      return;
    }
    if (r.type === 'stage') {
      const info = r.info;
      const short = info.question && info.question.stageLabel ? info.question.stageLabel.split(' · ')[1] : '';
      this.render('进入第' + STAGE_WORD[info.stage] + '阶段 · ' + short);
      return;
    }
    this.render();
  },

  /**
   * 结算（v1.9.33 与测试页对齐）
   *
   * 三件事：`_finishing` 防重入（连点「查看结果」不会重复结算）、失败复位（否则遮罩与
   * 按钮会永远卡住）、网络异常也要收尾。听力专练额外带上「答对 / 答错题」清单。
   */
  finish() {
    if (this._finishing) return;
    this._finishing = true;
    this.clearTimers();
    // 最后一题答完立刻给「结算中」遮罩，进入结果态前不出现空等
    wx.showLoading({ title: '正在结算', mask: true });
    api.finishSession({ sessionId: this.sessionId }).then((res) => {
      wx.hideLoading();
      if (res.code !== 0) {
        this._finishing = false;
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({
        stage: 'done',
        done: Object.assign({}, res.data, {
          ratePercent: Math.round(res.data.rate * 100),
          // 老会话可能没有这两份清单，兜底成空数组，模板里直接取 length 不会报错
          listenWrongList: res.data.listenWrongList || [],
          listenCorrectList: res.data.listenCorrectList || []
        })
      });
    }).catch(() => {
      this._finishing = false;
      wx.hideLoading();
      wx.showToast({ title: '结算失败，请检查网络后重试', icon: 'none' });
    });
  },

  /**
   * 开始 / 重新开始对话录音
   * @param {number} from 从第几句开始（0 起）；越界会被 speakLines 收敛
   */
  startDialog(from) {
    const q = this.data.q;
    if (!q || !q.lines || !q.lines.length) return;
    const index = Math.max(0, Math.min(Number(from) || 0, q.lines.length - 1));
    const handlers = {
      onLoading: () => this.setData({ audioState: 'loading', audioError: '' }),
      onStart: () => this.setData({ audioState: 'playing' }),
      // 每句开始时高亮轨道与原文对照行
      onLine: (i) => {
        if (!this._destroyed) this.setData({ lineIndex: i });
      },
      onPause: () => this.setData({ audioState: 'paused' }),
      onResume: () => this.setData({ audioState: 'playing' }),
      // 播完复位到「未开始」，下次点播放从头听（否则会只重播最后一句）
      onEnd: () => this.setData({
        audioState: 'idle',
        lineIndex: -1,
      }),
      onError: (msg, code) => {
        this.setData({
          audioState: 'idle',
          audioError: code === 'empty' ? '暂未接入录音' : '录音加载失败'
        });
        if (code !== 'empty') {
          wx.showToast({ title: msg + '，请检查网络后重试', icon: 'none' });
        }
      }
    };
    this.setData({ lineIndex: index, audioError: '' });
    this._seq = audio.speakLines(q.lines, handlers, {
      startAt: index,
      rate: this.data.audioRate,
      // 某一句彻底失败时用整段录音兜底（对话题不再下发明文，只能退回整段音源）
      fallbackSrc: q.audioSrc || '',
      fallbackText: q.audioText || ''
    });
  },

  /** 播放键：未开始从头播，暂停中继续；加载中忽略重复点击 */
  onDialogPlay() {
    if (this.data.audioState === 'loading') return;
    if (this.data.audioState === 'paused' && this._seq && this._seq.resume()) return;
    this.startDialog(this.data.lineIndex >= 0 ? this.data.lineIndex : 0);
  },

  onDialogPause() {
    if (this._seq) this._seq.pause();
  },

  onDialogResume() {
    if (this._seq && this._seq.resume()) return;
    this.startDialog(this.data.lineIndex >= 0 ? this.data.lineIndex : 0);
  },

  onDialogRestart() {
    this.startDialog(0);
  },

  /** 点轨道 / 原文某句：从该句开始播（暂停中也可以直接跳） */
  onDialogSeek(e) {
    const index = Number(e.detail && e.detail.index) || 0;
    if (this._seq && this._seq.seek(index)) {
      this.setData({ lineIndex: index, audioState: 'playing' });
      return;
    }
    this.startDialog(index);
  },

  /** 语速切换：1.0x ↔ 0.8x，正在播放时立即生效 */
  onDialogRate(e) {
    const rate = Number(e.detail && e.detail.rate) || 1;
    this.setData({ audioRate: rate });
    if (this._seq) this._seq.setRate(rate);
  },

  onAudio() {
    const q = this.data.q;
    if (!q) return;

    // 对话录音：走带控制的分段播放（组件里的播放键只负责抛事件，这里统一处理）
    if (q.type === 3 && q.subtype === 'dialog' && q.lines && q.lines.length) {
      this.startDialog(this.data.lineIndex >= 0 ? this.data.lineIndex : 0);
      return;
    }

    // 其它听音题：整段播放；播放状态回写给答题组件
    if (q.type === 3) {
      const handlers = {
        onLoading: () => this.setData({ audioState: 'loading', audioError: '' }),
        onStart: () => this.setData({ audioState: 'playing' }),
        onEnd: () => this.setData({ audioState: 'idle' }),
        onError: (msg, code) => {
          this.setData({
            audioState: 'idle',
            audioError: code === 'empty' ? '暂未接入录音' : '录音加载失败'
          });
          if (code !== 'empty') {
            wx.showToast({ title: msg + '，请检查网络后重试', icon: 'none' });
          }
        }
      };
      if (q.lines && q.lines.length > 1) {
        audio.speakLines(q.lines, handlers, { fallbackText: q.audioText });
      } else {
        audio.speak({
          audio: q.audioSrc || '',
          text: q.audioText,
          kind: q.listenKind === 'sentence' ? 'sentence' : 'word'
        }, handlers);
      }
      return;
    }

    // 拼写 / 选择题：单词发音，状态回写给答题组件的喇叭（v1.9.36）
    this.playWordAudio(false);
  },

  /** 播放当前单词发音；auto=true 时不弹错误提示（进题自动播，不打扰） */
  playWordAudio(auto) {
    const q = this.data.q;
    if (!q) return;
    this.setData({ audioState: 'loading' });
    audio.speak({ audio: q.audio, word: q.word }, {
      onStart: () => this.setData({ audioState: 'playing' }),
      onEnd: () => this.setData({ audioState: 'idle' }),
      onError: (msg, code) => {
        this.setData({ audioState: 'idle' });
        if (auto) return;
        wx.showToast({
          title: code === 'empty' ? '暂未接入发音，已模拟播放' : msg + '，请检查网络后重试',
          icon: 'none'
        });
      }
    });
  },

  /** 拼写题进题自动播一遍（同一题只播一次，切题 / 离开会取消） */
  autoPlaySpell() {
    const q = this.data.q;
    if (!q || q.type !== 2 || this._hidden) return;
    if (this._autoSpellKey === q.id) return;
    this._autoSpellKey = q.id;
    if (this.spellTimer) clearTimeout(this.spellTimer);
    this.spellTimer = setTimeout(() => {
      this.spellTimer = null;
      const cur = this.data.q;
      if (!cur || cur.id !== q.id || this._hidden) return;
      this.playWordAudio(true);
    }, 240);
  },

  onHide() {
    this._hidden = true;
    if (this.spellTimer) {
      clearTimeout(this.spellTimer);
      this.spellTimer = null;
    }
    audio.stop();
    // 离开页面时把播放态复位，回来不会停在「正在播放」或某一句的中间
    if (this._seq) this._seq = null;
    if (this.data.audioState !== 'idle' || this.data.lineIndex !== -1) {
      this.setData({ audioState: 'idle', lineIndex: -1 });
    }
  },

  onShow() {
    this._hidden = false;
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' });
  },

  again() {
    if (this.data.mode === 'listen') {
      this.setData({ stage: 'intro', done: null });
      this.startListen();
      return;
    }
    if (this.data.mode === 'retry') {
      api.retryWrong({}).then((res) => {
        if (res.code !== 0) {
          wx.showToast({ title: res.message, icon: 'none' });
          return;
        }
        try {
          wx.setStorageSync('pe_practice', {
            mode: 'retry',
            sessionId: res.data.sessionId,
            questions: res.data.questions,
            total: res.data.total
          });
        } catch (e) {
          /* 忽略 */
        }
        this.setData({ stage: 'running', done: null });
        this.setup(res.data.sessionId, res.data.questions);
      });
      return;
    }
    wx.redirectTo({ url: '/pages/train/train' });
  },

  onBack() {
    if (this.data.stage === 'running') {
      wx.showModal({
        title: '退出训练',
        content: '退出后本次训练进度作废，需要重新开始',
        confirmText: '退出',
        cancelText: '继续',
        success: (r) => {
          if (r.confirm) wx.navigateBack();
        }
      });
      return;
    }
    wx.navigateBack();
  }
});
