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
    // 中→英 / 英→中：单词发音状态（idle / loading / playing），驱动单词旁小喇叭
    wordAudio: 'idle',
    // 一键掌握：当前这道题的词是否正在提交（同一个词防连点；不同词可并发）
    mastering: false,
    // 掌握确认层：用页面内弹层，不依赖 wx.showModal
    masterSheet: false,
    masterWord: '',
    // 确认层打开时锁定的词：确认动作只作用于这个词，不会被后来的换题带跑
    masterWordId: '',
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
    audio.stop();
    if (this.data.mastering) this.setData({ mastering: false });
    if (this.data.masterSheet) this.setData({ masterSheet: false });
    this._masteringIds = {};
    this._masterQueue = [];
    this._finishPending = false;
  },

  clearTimers() {
    if (this.timer) clearTimeout(this.timer);
    if (this.unlockTimer) clearTimeout(this.unlockTimer);
    if (this.cardTimer) clearTimeout(this.cardTimer);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (this.autoAudioTimer) {
      clearTimeout(this.autoAudioTimer);
      this.autoAudioTimer = null;
    }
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
      this.setup(res.data.sessionId, res.data.questions, null, res.data.note, res.data.progress);
    });
  },

  /** 组卷失败（多为网络波动）时直接重试，不必退回首页 */
  retryStart() {
    this.setData({ loading: true, errorMsg: '' });
    this.start(this.data.level);
  },

  resume(level) {
    // 带上等级：只恢复这个等级的会话。以前不传等级，切到 5 级点「继续」
    // 拿到的是 4 级的题，表现就是「永远停在上一级」。
    api.quizResume({ level }).then((res) => {
      const session = res.code === 0 && res.data.session;
      if (!session || (session.level && session.level !== level)) {
        this.start(level);
        return;
      }
      this.setup(session.sessionId, session.questions, session.summary);
    });
  },

  setup(sessionId, questions, summary, note, progress) {
    this.sessionId = sessionId;
    this.flow = flowUtil.createFlow(questions);
    if (summary) this.flow.restore(summary);
    this.setData({ loading: false, sessionId });
    // 开考横幅：先说明补足原因，其次说明这是本级别的第几组
    this.render(this.startTip(note, progress));
  },

  /**
   * 开考时的一句提示（1.8s 后自动消失）
   *
   * 每轮都从「没作答过的下一组」出题，学生需要知道自己现在在第几组，
   * 否则容易以为「又出了同一套题」。第一组不提示，避免打扰。
   */
  startTip(note, p) {
    if (note) return note;
    if (!p || !p.total || !p.count || p.total < p.count) return '';
    if (p.exhausted) return '本级 ' + p.total + ' 个词都练过一遍，本次按最久没练的优先复习';
    // 尾部一组：本级只剩几个没练过，本轮就只出这几个（题量会少一些）
    if (p.picked && p.picked < p.count) {
      return '本级还剩 ' + p.fresh + ' 个没练过的词，本次先测这 ' + p.fresh + ' 个';
    }
    if (p.group > 1) {
      return '第 ' + p.group + ' 组（共 ' + p.groups + ' 组）· 本级已完成 ' + p.answered + ' 个词';
    }
    return '';
  },

  render(banner) {
    const info = this.flow.info();
    // 换题时清掉上一题的「已请求继续」意图与遗留计时，避免误跳
    this._advanceRequested = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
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
        // 换题一律先停掉上一题的发音（拼写 / 听音题也要停，否则尾音会串进新题），
        // 再按题型决定要不要自动播一遍
        this.stopWordAudio();
        this.autoPlayWord();
        this.syncMasteringState();
      }
    );
  },

  /** 按钮的「处理中」只跟当前题对应：换到下一个词后立刻恢复可点 */
  syncMasteringState() {
    const q = this.data.q;
    const busy = !!(q && q.wordId && this._masteringIds && this._masteringIds[q.wordId]);
    if (this.data.mastering !== busy) this.setData({ mastering: busy });
  },

  /**
   * 进题自动播放单词发音（type 1 中→英、type 4 英→中、type 2 拼写）
   *
   * 拼写题从 v1.9.36 起改为「听发音 + 点字母块」，所以进题也要自动播一遍；
   * 三个约束不变：
   *   1. 同一题只自动播一次（按题号记），答完重渲染不会又响一遍；
   *   2. 切题立刻停掉上一条，再延迟一小会儿播新的，避免和入场动画 / 上一题抢音频焦点；
   *   3. 页面隐藏、离开、结算时取消延迟任务，不会在后台突然出声。
   */
  autoPlayWord() {
    const q = this.data.q;
    if (!q || (q.type !== 1 && q.type !== 4 && q.type !== 2)) return;
    if (this._hidden || this._destroyed) return;
    if (this._autoAudioKey === q.id) return;
    this._autoAudioKey = q.id;

    this.stopWordAudio();
    if (this.autoAudioTimer) clearTimeout(this.autoAudioTimer);
    this.autoAudioTimer = setTimeout(() => {
      this.autoAudioTimer = null;
      const cur = this.data.q;
      if (!cur || cur.id !== q.id || this._hidden || this._destroyed) return;
      this.playWordAudio(true);
    }, 240);
  },

  /**
   * 播单词发音
   * @param {boolean} auto 自动播放：失败不弹提示，避免每道题都打扰
   */
  playWordAudio(auto) {
    const q = this.data.q;
    if (!q) return;
    this.setData({ wordAudio: 'loading' });
    audio.speak({ audio: q.audio, word: q.word }, {
      onStart: () => this.setData({ wordAudio: 'playing' }),
      onEnd: () => this.setData({ wordAudio: 'idle' }),
      onError: (msg, code) => {
        this.setData({ wordAudio: 'idle' });
        if (auto) return;
        wx.showToast({
          title: code === 'empty' ? '暂未接入发音，已模拟播放' : msg + '，请检查网络后重试',
          icon: 'none'
        });
      }
    });
  },

  /**
   * 一键掌握当前词
   *
   * 二次确认必须讲清三件事：本次还没答的题会跳过、后续测试不再出现、可在已掌握列表撤销。
   * 掌握是不可自动回滚的动作，不能一键直达。
   */
  onMaster() {
    const q = this.data.q;
    if (!q) return;
    // 注意：这里不看 mastering —— 一旦它因为异常卡在 true，看它就会变成「点了没反应」。
    // 重复提交由 confirmMaster 拦。
    if (!q.wordId) {
      wx.showToast({ title: '这道题没有单词可掌握', icon: 'none' });
      return;
    }
    if (this._masteringIds && this._masteringIds[q.wordId]) {
      wx.showToast({ title: '这个词正在处理中', icon: 'none' });
      return;
    }
    // 留给真机调试：只要这条日志出现，就说明点击确实到达了处理函数
    console.log('[master] tap', q.id, q.wordId);
    // 用页面内弹层而不是 wx.showModal：系统弹窗在某些环境下静默失败时，
    // 用户看到的就是「点了没反应」，而且没有任何报错可查。
    this.setData({
      masterSheet: true,
      masterWord: q.word || q.cn || '这个词',
      masterWordId: q.wordId
    });
  },

  closeMasterSheet() {
    if (this.data.masterSheet) this.setData({ masterSheet: false });
  },

  /** 弹层内容区的空点击：只为 catchtap 阻止冒泡到遮罩，不做事 */
  noop() {},

  confirmMaster() {
    // 用「打开确认层时锁定的词」，而不是此刻的 this.data.q：
    // 连点确认 / 确认期间自动跳题时，不会把下一个词也一起掌握
    const wordId = this.data.masterWordId;
    if (!wordId) return;
    // 只拦「同一个词」的重复提交：以前这里用全局 mastering，前一个词的请求还没回来时，
    // 第二个词的确认会被直接吞掉（确认层已关，看起来就是点了没反应）。
    if (this._masteringIds && this._masteringIds[wordId]) {
      wx.showToast({ title: '这个词正在处理中', icon: 'none' });
      return;
    }
    this.setData({ masterSheet: false });
    this.doMaster(wordId, this.data.masterWord);
  },

  /**
   * 真正执行掌握（v1.9.26 重做并发）
   *
   * 三件事：
   *   1. 先本地把这个词的所有题摘掉并渲染下一题 —— 点下去立刻有反馈，
   *      也不会再出现「已点掌握却还在做这个词」；
   *   2. 同一个词只允许一个请求，不同词允许并发（最多 3 个在飞，其余排队）；
   *   3. 失败时撤销本地掌握并和服务端重新对一次，避免两边题目不一致。
   */
  doMaster(wordId, label) {
    if (!wordId) return;
    this._masteringIds = this._masteringIds || {};
    this._masteredWords = this._masteredWords || {};
    if (this._masteringIds[wordId]) return;

    this._masteringIds[wordId] = true;
    // 先记成「已掌握」：之后任何一次服务端同步都按这个集合过滤，旧回包带不回来
    this._masteredWords[wordId] = true;
    this.stopWordAudio();

    // 先入队并把请求发出去，再本地摘题 —— 顺序反过来的话，最后一题被摘掉时
    // render() 会立刻触发结算，而这条掌握请求还没发，两边并发写同一条会话
    const name = label || '这个词';
    this._masterQueue = this._masterQueue || [];
    this._masterQueue.push({ wordId, label: name, sessionId: this.sessionId });
    this._pumpMasterQueue();

    // 本地立即摘题 + 渲染，不等网络
    const r = this.flow.removeWord(wordId);
    this.render('已掌握「' + name + '」' + (r.removed ? '，跳过 ' + r.removed + ' 道题' : ''));
  },

  /** 并发上限 3：连点多个词时都能立刻排上队，又不至于把云函数打满 */
  _pumpMasterQueue() {
    const MAX = 3;
    if (typeof this._masterRunning !== 'number') this._masterRunning = 0;
    while (this._masterRunning < MAX && this._masterQueue && this._masterQueue.length) {
      const job = this._masterQueue.shift();
      this._masterRunning += 1;
      this._sendMaster(job);
    }
  },

  _sendMaster(job) {
    api.masterWord({ wordId: job.wordId, sessionId: job.sessionId }).then((res) => {
      this._masterRunning -= 1;
      if (this._masteringIds) delete this._masteringIds[job.wordId];
      if (this._destroyed) return;
      if (res.code !== 0) {
        this._revertMaster(job, res.message);
        return;
      }
      this.syncMasteringState();
      this._pumpMasterQueue();
      this._maybeFinish();
    }).catch(() => {
      this._masterRunning -= 1;
      if (this._masteringIds) delete this._masteringIds[job.wordId];
      if (this._destroyed) return;
      this._revertMaster(job, '标记失败，请检查网络后重试');
    });
  },

  /**
   * 题目已经做完、且所有掌握请求都落库后，才真正结算。
   *
   * 为什么必须等：`finishSession` 与 `masterWord` 都会写同一条会话记录，
   * 两边并发时后到的 `masterWord` 会把 `status=2` 覆盖回 `1`，
   * 于是会话「0 题却仍在进行中」—— 首页就出现「继续上次测试 0/0 题」。
   */
  _maybeFinish() {
    if (!this._finishPending || this._finishing) return;
    if (this._masterRunning > 0 || (this._masterQueue && this._masterQueue.length)) return;
    if (!this.flow || !this.flow.info().done) {
      this._finishPending = false;
      return;
    }
    this._finishPending = false;
    this.finish();
  },

  /** 掌握失败：撤销本地的「已掌握」，并从服务端把被摘掉的题同步回来 */
  _revertMaster(job, message) {
    if (this._masteredWords) delete this._masteredWords[job.wordId];
    // 题目会被同步回来，本轮并没有真的结束，取消待结算
    this._finishPending = false;
    wx.showToast({ title: message || '标记失败，请重试', icon: 'none' });
    this.syncMasteringState();
    this.resyncSession();
    this._pumpMasterQueue();
  },

  /** 与服务端对一次题（掌握失败后恢复题目用）；已掌握的词一律过滤掉 */
  resyncSession() {
    if (this._resyncing) {
      // 已有一次同步在飞：记一笔，回来后再补一次（连续失败时不会漏掉最后一个词）
      this._resyncPending = true;
      return;
    }
    this._resyncing = true;
    const done = () => {
      this._resyncing = false;
      if (this._resyncPending) {
        this._resyncPending = false;
        this.resyncSession();
      }
    };
    api.quizResume({ level: this.data.level }).then((res) => {
      const s = res.code === 0 && res.data.session;
      if (s && s.sessionId === this.sessionId) {
        const mastered = this._masteredWords || {};
        const rest = (s.questions || []).filter((q) => !mastered[q.wordId]);
        this.flow = flowUtil.createFlow(rest);
        this.flow.restore(s.summary);
        this._answerSeq = 0;
        this._advancedSeq = 0;
        this.render('已恢复刚才的练习');
      }
      done();
    }).catch(() => {
      done();
    });
  },

  /** 停止单词发音并复位按钮状态（切题 / 离开页面都调用） */
  stopWordAudio() {
    audio.stop();
    if (this.data.wordAudio !== 'idle') this.setData({ wordAudio: 'idle' });
  },

  onAnswer(e) {
    const answer = e.detail && e.detail.answer;
    const q = this.data.q;
    if (!q || this.data.locked) return;

    // 每答一次打一个序号：一题只允许推进一次（见 next 的幂等保护）
    this._answerSeq = (this._answerSeq || 0) + 1;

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
    // 同样按当前等级恢复，避免自愈时把别的等级的会话重建进来
    api.quizResume({ level: this.data.level }).then((res) => {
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

  /**
   * 推进到下一题
   *
   * 必须幂等：自动跳题（settle 里的 520ms 计时）与用户点「继续」可能同时到达，
   * 或会话自愈后旧计时晚一步触发 —— 一旦推进两次，中间那道题就被跳过、
   * 从未作答，却会在结算时被算成「答错」（30 - 一次答对 = 13 的假错题）。
   */
  next() {
    const seq = this._answerSeq || 0;
    if (this._advancedSeq === seq) return;
    this._advancedSeq = seq;

    this._readyNext = '';
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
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
    if (this._finishing) return;
    // 还有掌握请求在飞：等它们落库再结算（见 _maybeFinish 的说明），
    // 否则两条写请求会互相覆盖会话状态。
    if (this._masterRunning > 0 || (this._masterQueue && this._masterQueue.length)) {
      this._finishPending = true;
      return;
    }
    this._finishing = true;
    this.clearTimers();
    // 最后一题答完立刻给「结算中」遮罩：跳到结果页前不再让页面看起来卡住
    wx.showLoading({ title: '正在结算', mask: true });
    api.quizFinish({ sessionId: this.sessionId }).then((res) => {
      wx.hideLoading();
      if (res.code !== 0) {
        this._finishing = false;
        if (res.code === 1002 && /结束|会话/.test(res.message || '')) {
          wx.showToast({ title: '本次练习已结束', icon: 'none' });
          setTimeout(() => wx.reLaunch({ url: '/pages/home/home' }), 800);
          return;
        }
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      // 全部题目都被「一键掌握」摘掉：会话已正常结束，但没有可结算的题，
      // 结果页只会提示「结果已失效」，所以这里直接告知并回首页。
      if (!res.data.total) {
        wx.showModal({
          title: '本轮已全部掌握',
          content: '这轮单词都已标记为已掌握，本轮测试结束。',
          showCancel: false,
          confirmText: '回首页',
          success: () => wx.reLaunch({ url: '/pages/home/home' })
        });
        return;
      }
      try {
        wx.setStorageSync('pe_last_result', res.data);
      } catch (e) {
        /* 忽略 */
      }
      wx.redirectTo({ url: '/pages/result/result' });
    }).catch(() => {
      this._finishing = false;
      wx.hideLoading();
      wx.showToast({ title: '结算失败，请检查网络后重试', icon: 'none' });
    });
  },

  onAudio() {
    const q = this.data.q;
    if (!q) return;
    // 中→英 / 英→中 / 拼写：手动点单词旁的喇叭重听，自动播放失败也不拦
    if (q.type === 1 || q.type === 4 || q.type === 2) {
      this.playWordAudio(false);
      return;
    }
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
    this._hidden = true;
    if (this.autoAudioTimer) {
      clearTimeout(this.autoAudioTimer);
      this.autoAudioTimer = null;
    }
    this.stopWordAudio();
  },

  onShow() {
    this._hidden = false;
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
