const api = require('../../services/api');
const fmt = require('../../utils/format');
const audio = require('../../utils/audio');
const flowUtil = require('../../utils/quiz-flow');
const reviewUtil = require('../../utils/review');

const STAGE_WORD = { 1: '一', 2: '二', 3: '三' };

Page({
  data: {
    mode: 'plan',
    stage: 'intro',
    loading: true,
    plan: null,
    history: [],
    // 答题区
    q: null,
    result: null,
    locked: false,
    feedback: null,
    banner: '',
    cardVisible: false,
    cardWord: null,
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
    if (options.mode === 'retry') {
      this.setData({ mode: 'retry' });
      this.loadRetry();
    } else {
      this.loadPlan();
    }
  },

  onUnload() {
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
        banner: banner || ''
      },
      () => {
        if (banner) {
          if (this.bannerTimer) clearTimeout(this.bannerTimer);
          this.bannerTimer = setTimeout(() => this.setData({ banner: '' }), 1800);
        }
      }
    );
  },

  onAnswer(e) {
    const answer = e.detail && e.detail.answer;
    const q = this.data.q;
    if (!q || this.data.locked) return;

    this.setData({ locked: true });
    api.submitAnswer({
      sessionId: this.sessionId,
      questionId: q.id,
      answer,
      duration: 5,
      phase: this.data.phase
    }).then((res) => {
      if (res.code !== 0) {
        this.setData({ locked: false });
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const d = res.data;

      if (!d.isCorrect) {
        this.flow.markWrong(q.id);
        this.setData({
          result: { isCorrect: false, correctOptionId: d.correctOptionId, correctAnswer: d.correctAnswer },
          feedback: {
            ok: false,
            title: '再试一次',
            desc: d.attempt >= 2 ? '正确答案：' + d.correctAnswer : '答案不对，再想想'
          },
          progress: Math.round(((this.data.index + 1) / this.data.total) * 100)
        });
        if (this.unlockTimer) clearTimeout(this.unlockTimer);
        this.unlockTimer = setTimeout(() => {
          this.setData({ locked: false, result: null });
        }, 900);
        return;
      }

      this.setData({
        result: { isCorrect: true, correctOptionId: d.correctOptionId, correctAnswer: d.correctAnswer },
        feedback: {
          ok: true,
          title: d.firstAttempt ? '答对了' : '这次对了',
          desc: reviewUtil.correctDesc(d.review, d.everWrong)
        },
        progress: Math.round(((this.data.index + 1) / this.data.total) * 100)
      });

      const needCard = d.everWrong && this.flow.takeCard(q.id);
      if (needCard && d.card) {
        if (this.cardTimer) clearTimeout(this.cardTimer);
        this.cardTimer = setTimeout(() => {
          this.setData({ cardVisible: true, cardWord: d.card });
        }, 500);
        return;
      }
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.next(), 900);
    });
  },

  closeCard() {
    this.setData({ cardVisible: false, cardWord: null });
    this.next();
  },

  next() {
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

  finish() {
    this.clearTimers();
    api.finishSession({ sessionId: this.sessionId }).then((res) => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      this.setData({
        stage: 'done',
        done: Object.assign({}, res.data, {
          ratePercent: Math.round(res.data.rate * 100)
        })
      });
    });
  },

  onAudio() {
    const q = this.data.q;
    if (!q) return;
    audio.speak({ audio: q.audio, word: q.word }, {});
    if (!api.FEATURE_FLAGS.audioAvailable) {
      wx.showToast({ title: '演示环境：模拟发音', icon: 'none', duration: 1200 });
    }
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' });
  },

  again() {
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
