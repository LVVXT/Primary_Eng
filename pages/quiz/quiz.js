const api = require('../../services/api');
const audio = require('../../utils/audio');
const flowUtil = require('../../utils/quiz-flow');
const reviewUtil = require('../../utils/review');
const judgeUtil = require('../../utils/judge');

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
    errorMsg: '',
    errorHint: '网络波动时可以直接重试，题库不足请联系老师'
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
    this._destroyed = true;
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
        this.setData({
          loading: false,
          errorMsg: res.message,
          errorHint: res.code === 2001 ? '网络异常，点「重试」重新开始本次测试' : '题库不足时请联系老师补充后重试'
        });
        return;
      }
      this.setup(res.data.sessionId, res.data.questions, null);
    });
  },

  /** 组卷失败（多为网络波动）时直接重试，不必退回首页 */
  retryStart() {
    this.setData({ loading: true, errorMsg: '' });
    this.start(this.data.level);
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
    // 换题时清掉上一题的「已请求继续」意图，避免误跳
    this._advanceRequested = false;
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

    // ① 本地即时判题：点击当帧就出对错（指纹随题目下发），不等云函数往返
    const local = judgeUtil.localJudge(q, answer);
    this._verdictAt = Date.now();
    this.setData({ locked: true });
    if (local) this.renderVerdict(q, local);

    // ② 后台提交确认：写库、复习进度、正确答案与解析一律以服务端为准
    this.send({
      sessionId: this.sessionId,
      questionId: q.id,
      answer,
      duration: 5,
      phase: this.data.phase
    }, q, local, false);
  },

  /**
   * 提交本题作答。网络抖动静默重试一次（成绩不丢），仍失败才提示重答。
   * @param {object} payload 提交参数
   * @param {object} q 题目
   * @param {object|null} local 本地判定结果
   * @param {boolean} retried 是否已重试过
   */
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
        if (res.code === 1002 && /会话/.test(res.message || '')) {
          this.recoverSession();
          return;
        }
        wx.showToast({ title: '本题未记录，请再答一次（' + res.message + '）', icon: 'none' });
        return;
      }
      this.settle(q, res.data, local);
    });
  },

  /** 本地判定后立刻渲染（0 ms，不等网络）；desc / 解析等回包再补 */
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

  /** 服务端结果回来：补齐解析 / 单词卡，并安排「停留本题」或「进入下一题」 */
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
      // 停留本题：清除错误高亮并解锁，等待重新作答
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
    // 听力题答对后要读原文与解析，不自动跳题，等学生点「继续」
    this._readyNext = q.id;
    if (this._advanceRequested) {
      this._advanceRequested = false;
      this.next();
      return;
    }
    if (q.type === 3) return;
    if (this.timer) clearTimeout(this.timer);
    // 阅读时间从「点击那一刻」算，网络慢不再额外等一轮
    const wait = Math.max(0, 520 - (Date.now() - (this._verdictAt || Date.now())));
    this.timer = setTimeout(() => this.next(), wait);
  },

  /**
   * 会话失效自愈：先尝试把同一条会话从服务端恢复（多实例/重部署后内存里可能没有），
   * 恢复不了再引导重开，避免学生卡在「会话已失效」的死循环里。
   */
  recoverSession() {
    if (this._recovering) return;
    this._recovering = true;
    api.quizResume().then((res) => {
      this._recovering = false;
      const session = res.code === 0 && res.data.session;
      if (session && session.sessionId === this.sessionId) {
        this.flow = flowUtil.createFlow(session.questions);
        this.flow.restore(session.summary);
        this.render('已恢复本次练习，继续作答');
        wx.showToast({ title: '已恢复练习', icon: 'none' });
        return;
      }
      this.setData({ locked: false });
      wx.showModal({
        title: '练习已失效',
        content: '服务器上这次练习已结束，需要重新开始一套新题。',
        confirmText: '重新开始',
        cancelText: '回首页',
        success: (r) => {
          if (r.confirm) wx.redirectTo({ url: '/pages/quiz/quiz?level=' + this.data.level });
          else wx.reLaunch({ url: '/pages/home/home' });
        }
      });
    });
  },

  /** 点反馈条「继续」立即进入下一题（听力题唯一的前进方式） */
  advanceNow() {
    const q = this.data.q;
    if (!q) return;
    if (this._readyNext !== q.id) {
      // 还在等回包：记下意图，settle 一回来立刻跳，不用再点一次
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

  finish() {
    this.clearTimers();
    // 最后一题答完立刻给「结算中」遮罩：跳到结果页前不再让页面看起来卡住
    wx.showLoading({ title: '正在结算', mask: true });
    api.quizFinish({ sessionId: this.sessionId }).then((res) => {
      wx.hideLoading();
      if (res.code !== 0) {
        if (res.code === 1002 && /结束|会话/.test(res.message || '')) {
          wx.showToast({ title: '本次练习已结束', icon: 'none' });
          setTimeout(() => wx.reLaunch({ url: '/pages/home/home' }), 800);
          return;
        }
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
    const payload = q.type === 3
      ? { text: q.audioText, kind: q.listenKind === 'sentence' ? 'sentence' : 'word' }
      : { audio: q.audio, word: q.word };
    audio.speak(payload, {
      onError: (msg, code) => {
        wx.showToast({
          title: code === 'empty' ? '暂未接入发音，已模拟播放' : msg + '，请检查网络后重试',
          icon: 'none'
        });
      }
    });
  },

  onHide() {
    audio.stop();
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
