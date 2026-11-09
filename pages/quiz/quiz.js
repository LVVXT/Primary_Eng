const api = require('../../services/api');
const audio = require('../../utils/audio');
const flowUtil = require('../../utils/quiz-flow');
const reviewUtil = require('../../utils/review');

const STAGE_WORD = { 1: '一', 2: '二', 3: '三' };

Page({
  data: {
    level: 3,
    sessionId: '',
    q: null,
    result: null,
    locked: false,
    stage: 1,
    phase: 'main',
    index: 0,
    total: 0,
    progress: 0,
    feedback: null,
    banner: '',
    cardVisible: false,
    cardWord: null,
    loading: true,
    errorMsg: ''
  },

  onLoad(options) {
    const level = Number(options.level) || 3;
    this.setData({ level });
    if (options.resume) {
      this.resume(level);
    } else {
      this.start(level);
    }
    try {
      wx.enableAlertBeforeUnload({ message: '退出后本次练习作废，需要重新开始' });
    } catch (e) {
      /* 低版本基础库忽略 */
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

  start(level) {
    api.quizStart({ level, count: 10 }).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false, errorMsg: res.message });
        return;
      }
      this.setup(res.data.sessionId, res.data.questions, null);
    });
  },

  resume(level) {
    api.quizResume().then((res) => {
      const session = res.code === 0 && res.data.session;
      if (!session) {
        this.start(level);
        return;
      }
      this.setup(session.sessionId, session.questions, session.summary);
    });
  },

  setup(sessionId, questions, summary) {
    this.sessionId = sessionId;
    this.flow = flowUtil.createFlow(questions);
    if (summary) this.flow.restore(summary);
    this.setData({ loading: false, sessionId });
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
        stage: info.stage,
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
        // 停留本题：清除错误高亮并解锁，等待重新作答
        if (this.unlockTimer) clearTimeout(this.unlockTimer);
        this.unlockTimer = setTimeout(() => {
          this.setData({ locked: false, result: null });
        }, 900);
        return;
      }

      // 答对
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
    api.quizFinish({ sessionId: this.sessionId }).then((res) => {
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      try {
        wx.setStorageSync('pe_last_result', res.data);
      } catch (e) {
        /* 忽略 */
      }
      wx.redirectTo({ url: '/pages/result/result' });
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

  onBack() {
    wx.showModal({
      title: '退出练习',
      content: '退出后本次练习进度作废，需要从第一阶段重新开始',
      confirmText: '退出',
      cancelText: '继续',
      success: (r) => {
        if (r.confirm) wx.navigateBack();
      }
    });
  }
});
