/**
 * services/api.js —— 业务接口层（对应 PRD 9.2 接口清单）
 *
 * 页面只依赖本文件。所有方法返回 Promise<{code,message,data}>，
 * code=0 成功，其余按 PRD 9.4 错误码处理。
 * 内部实现基于本地状态快照（utils/store），接真实后端时替换 services/request.js 即可。
 */

const { request, bizError } = require('./request');
const store = require('../utils/store');
const judgeUtil = require('../utils/judge');
const levelUtil = require('../utils/level');
const trainUtil = require('../utils/train');
const review = require('../utils/review');
const fmt = require('../utils/format');
const question = require('./question');
const users = require('../mock/users');
const { LEVELS, FREQ_LABEL } = require('../mock/words');
const { ABILITY_TEXT, FEATURE_FLAGS } = require('../mock/config');

const ROLE_LABEL = { 1: '学生', 2: '教师', 3: '家长' };
const ROUTE = { 1: '/pages/home/home', 2: '/pages/class/class', 3: '/pages/report/report' };
const PERMISSION = {
  1: ['word:read', 'quiz:write', 'wrong:read', 'train:read', 'report:read'],
  2: ['word:write', 'word:audit', 'config:write', 'class:read', 'report:read', 'report:export'],
  3: ['report:read:child']
};
const DAY = 86400000;

/* ============================ 内部工具 ============================ */

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function findWord(state, id) {
  return state.words.find((w) => w.id === id) || null;
}

function published(state) {
  return state.words.filter((w) => w.status === 1);
}

function levelTotal(state, cap) {
  return published(state).filter((w) => w.level <= cap).length;
}

function masteredCount(state, cap) {
  let n = 0;
  published(state).forEach((w) => {
    const st = state.wordStates[w.id];
    if (w.level <= cap && st && st.state === 3) n += 1;
  });
  return n;
}

function wrongUnmastered(state) {
  return state.wrongWords.filter((x) => !x.mastered);
}

function answersInRange(state, days) {
  const from = Date.now() - days * DAY;
  return state.answers.filter((a) => a.time >= from);
}

function rateOf(list) {
  if (!list.length) return 0;
  const ok = list.filter((a) => a.isCorrect).length;
  return ok / list.length;
}

function abilityOf(rate, progress, rules) {
  const cfg = rules.ability;
  if (rate >= cfg.A && progress >= rules.abilityProgress) return 'A';
  if (rate >= cfg.B) return 'B';
  if (rate >= cfg.C) return 'C';
  return 'D';
}

/** 连续学习天数：从今天（今天没有记录则从昨天）往前数，遇到空白日停止 */
function streakOf(state) {
  const days = {};
  state.answers.forEach((a) => {
    days[fmt.dateKey(a.time)] = true;
  });
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (!days[fmt.dateKey(cursor)]) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days[fmt.dateKey(cursor)]) return 0;
  }
  let n = 0;
  while (days[fmt.dateKey(cursor)]) {
    n += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}

/** 学生级别（家长视角取孩子级别） */
function studentLevel(state) {
  if (!state.user) return 1;
  if (state.user.role === 3) {
    return (state.savedStudent && state.savedStudent.level) || 3;
  }
  return state.user.level || 1;
}

/** 计算学生学情快照（PRD 6.7 口径） */
function buildStats(state) {
  const level = studentLevel(state);
  const mastered = masteredCount(state, level);
  const total = levelTotal(state, level);
  const progress = total ? Math.min(100, Math.round((mastered / total) * 1000) / 10) : 0;
  const list7 = answersInRange(state, 7);
  const rate = rateOf(list7);
  const wrongTotal = wrongUnmastered(state).length;
  const ability = abilityOf(rate, progress, state.rules);
  const warning = rate > 0 && rate < state.rules.warningRate ? 1 : 0;

  const now = Date.now();
  let reviewDue = 0;
  let reviewPending = 0;
  let newCount = 0;
  published(state).forEach((w) => {
    if (w.level > level) return;
    const st = stateOf(state, w.id, now);
    if (st.state === 2) {
      reviewPending += 1;
      if (review.isDue(st, now)) reviewDue += 1;
    } else if (st.state === 0 || st.state === 1) {
      newCount += 1;
    }
  });

  return {
    level,
    mastered,
    total,
    progress,
    wrongTotal,
    rate,
    sampleCount: list7.length,
    ability,
    abilityName: ABILITY_TEXT[ability].name,
    warning,
    suggestion: ABILITY_TEXT[ability].tip,
    reviewDue,
    reviewPending,
    newCount,
    streak: streakOf(state)
  };
}

/** 近 7 天正确率趋势 */
function buildTrend(state, days) {
  const seq = fmt.recentDays(days || 7);
  return seq.map((d) => {
    const list = state.answers.filter((a) => fmt.dateKey(a.time) === d.key);
    return { date: d.label, key: d.key, rate: list.length ? Math.round(rateOf(list) * 100) / 100 : 0, count: list.length };
  });
}

/** 下发给前端的题目必须剔除正确答案（PRD 9.2：题目集不含答案） */
function stripQuestions(list) {
  return list.map((q) => ({
    id: q.id,
    wordId: q.wordId,
    type: q.type,
    stage: q.stage || 0,
    stageLabel: q.stageLabel || '',
    typeLabel: q.typeLabel,
    typeTag: q.typeTag,
    stem: q.stem,
    word: q.word,
    phonetic: q.phonetic,
    hint: q.hint || '',
    posLabel: q.posLabel,
    cn: q.cn,
    audio: q.audio || '',
    options: (q.options || []).map((o) => ({ id: o.id, text: o.text, letter: o.letter }))
  }));
}

function logAnswer(state, session, q, isCorrect, duration) {
  state.answers.push({
    id: 'A' + Date.now() + Math.floor(Math.random() * 1000),
    userId: state.user.id,
    sessionId: session.id,
    questionId: q.id,
    wordId: q.wordId,
    type: q.type,
    isCorrect: isCorrect ? 1 : 0,
    time: Date.now(),
    duration: duration || 0,
    source: session.mode
  });
}

/** 学习状态机 + 错题采集（PRD 6.2 / 6.5） */

/** 取（并补齐）某个词的学习状态 */
function stateOf(state, wordId, now) {
  const t = now || Date.now();
  let st = state.wordStates[wordId];
  if (!st) {
    st = review.create();
    state.wordStates[wordId] = st;
  }
  return review.normalize(st, t);
}

/** 错题本记录同步：掌握标记与词状态保持一致，避免两处口径冲突 */
function syncWrong(state, wordId, type, mastered) {
  const wrong = state.wrongWords.find((x) => x.wordId === wordId && x.userId === state.user.id);
  if (mastered) {
    if (wrong) {
      wrong.mastered = 1;
      wrong.lastRightTime = Date.now();
    }
    return;
  }
  if (wrong) {
    wrong.wrongCount += 1;
    wrong.lastWrongTime = Date.now();
    wrong.mastered = 0;
    wrong.type = wrong.type || type;
    return;
  }
  state.wrongWords.push({
    id: 'WW' + Date.now(),
    userId: state.user.id,
    wordId,
    type,
    wrongCount: 1,
    firstWrongTime: Date.now(),
    lastWrongTime: Date.now(),
    mastered: 0
  });
}

/**
 * 答对：完成首次学习，或按复习计划推进一次（design.md 5.5）
 * @param {boolean} allowAdvance 本次练习里该词答错过时传 false —— 只记录练习，不推进复习
 */
function applyCorrect(state, wordId, allowAdvance) {
  const now = Date.now();
  const st = stateOf(state, wordId, now);
  const r = review.markCorrect(st, now, allowAdvance);
  if (st.state === 3) syncWrong(state, wordId, null, true);
  return Object.assign({}, r, {
    state: st.state,
    reviewStage: st.reviewStage,
    nextReviewAt: st.nextReviewAt,
    nextReviewText: review.label(st, now).nextReviewText
  });
}

/** 答错：写错题本 + 复习进度清零 */
function applyWrong(state, wordId, type) {
  const now = Date.now();
  const st = stateOf(state, wordId, now);
  review.markWrong(st, now);
  syncWrong(state, wordId, type, false);
  return st;
}

function startSession(state, mode, level, questions, extra) {
  const session = Object.assign({
    id: 'S' + Date.now() + Math.floor(Math.random() * 100),
    userId: state.user.id,
    mode,
    level,
    questions,
    answers: [],
    attempts: {},
    correctCount: 0,
    firstCorrectCount: 0,
    status: 1,
    startTime: Date.now(),
    finishTime: null
  }, extra || {});
  state.sessions = state.sessions.filter((s) => s.mode !== mode || s.status !== 1);
  state.sessions.push(session);
  if (state.sessions.length > 12) state.sessions.shift();
  return session;
}

function activeSession(state, mode) {
  const limit = Date.now() - (state.rules.sessionHours || 24) * 3600000;
  return state.sessions.find((s) => s.mode === mode && s.status === 1 && s.startTime >= limit) || null;
}

/** 本次练习里「首次作答就错」的词（按题目顺序去重） */
function sessionWords(state, session) {
  const ids = [];
  const att = session.attempts || {};
  session.questions.forEach((q) => {
    const rec = att[q.id];
    if (rec && rec.firstTry === false && ids.indexOf(q.wordId) < 0) ids.push(q.wordId);
  });
  return ids.map((id) => {
    const w = findWord(state, id);
    return w ? {
      id: w.id,
      word: w.word,
      cn: w.cn,
      pos: w.pos,
      us: w.us,
      level: w.level
    } : null;
  }).filter(Boolean);
}

/** 单词卡数据（答错后补答正确时弹出用） */
function wordCardOf(state, wordId) {
  const w = findWord(state, wordId);
  if (!w) return null;
  return {
    id: w.id,
    word: w.word,
    cn: w.cn,
    pos: w.pos,
    posLabel: w.posLabel,
    us: w.us,
    uk: w.uk,
    en: w.en,
    cnS: w.cnS,
    level: w.level,
    roots: w.roots || null,
    audio: w.audio || ''
  };
}

/* ============================ F1 用户 ============================ */

function login(payload) {
  const { role, bindCode } = payload || {};
  return request((state) => {
    if (!role || !ROLE_LABEL[role]) throw bizError(1001, '请选择角色');
    const expect = users.BIND_CODES[role];
    const input = String(bindCode || '').trim().toUpperCase();
    if (input !== String(expect).toUpperCase()) {
      throw bizError(1002, '绑定码无效，请向老师确认');
    }
    state.role = Number(role);
    if (!state.user || state.user.role !== Number(role)) {
      const base = role === 1 ? (state.savedStudent || users.STUDENT) : role === 2 ? users.TEACHER : users.PARENT;
      state.user = Object.assign({}, base);
    }
    store.save();
    return {
      token: 'mock-token-' + Date.now(),
      expiresIn: 7200,
      role: Number(role),
      route: ROUTE[role],
      permissions: PERMISSION[role],
      user: state.user
    };
  });
}

function getSessionInfo() {
  return request((state) => ({
    role: state.user ? state.user.role : 0,
    user: state.user,
    route: state.user ? ROUTE[state.user.role] : ''
  }), { latency: false });
}

/** 登录页角色卡与演示码（P01） */
function getRoleOptions() {
  return request(() => ({
    roles: users.ROLE_OPTIONS,
    demoCodes: {
      1: users.BIND_CODES[1],
      2: users.BIND_CODES[2],
      3: users.BIND_CODES[3]
    }
  }), { latency: false });
}

function logout() {
  return request((state) => {
    if (state.user && state.user.role === 1) state.savedStudent = state.user;
    state.user = null;
    state.role = 0;
    store.save();
    return { ok: true };
  }, { latency: false });
}

/** 演示用：切换角色账号（真实环境角色不可自行修改，PRD F1.2） */
function switchRole(role) {
  return request((state) => {
    state.role = Number(role);
    const base = role === 1 ? (state.savedStudent || users.STUDENT) : role === 2 ? users.TEACHER : users.PARENT;
    if (state.user && state.user.role === 1) state.savedStudent = state.user;
    state.user = Object.assign({}, base);
    store.save();
    return { role: Number(role), route: ROUTE[role], user: state.user };
  });
}

function getProfile() {
  return request((state) => {
    const stats = buildStats(state);
    return {
      user: state.user,
      roleLabel: ROLE_LABEL[state.user.role],
      stats,
      wrongTotal: stats.wrongTotal,
      wordTotal: published(state).length,
      pendingWords: state.words.filter((w) => w.status === 0).length,
      classCount: state.classInfo.studentCount,
      configVersion: state.config.version,
      levelCount: LEVELS.length
    };
  });
}

/* ============================ F3 词汇学习 ============================ */

function getWordBooks() {
  return request((state) => {
    const cap = state.user.level;
    return LEVELS.map((b) => {
      const total = published(state).filter((w) => w.level === b.level).length;
      const mastered = published(state).filter((w) => w.level === b.level && state.wordStates[w.id] && state.wordStates[w.id].state === 3).length;
      return Object.assign({}, b, {
        total,
        mastered,
        progress: total ? Math.round((mastered / total) * 100) : 0,
        locked: b.level > cap + 1,
        current: b.level === cap
      });
    });
  });
}

/** 下发到前端的词汇视图：带掌握状态与复习进度（design.md 5.5） */
function wordView(state, w, now) {
  const t = now || Date.now();
  const st = stateOf(state, w.id, t);
  const info = review.label(st, t);
  return Object.assign({}, w, {
    state: st.state,
    isMastered: st.state === 3,
    stateText: info.stateText,
    due: info.due,
    reviewStage: info.reviewStage,
    remainReviews: info.remainReviews,
    reviewText: info.reviewText,
    nextReviewText: info.nextReviewText,
    nextReviewAt: st.nextReviewAt,
    learnedAt: st.learnedAt,
    masteredAt: st.masteredAt
  });
}

function listWords(payload) {
  const { level, page, size, scope } = payload || {};
  return request((state) => {
    const now = Date.now();
    const lv = Number(level) || state.user.level;
    const p = Number(page) || 1;
    const s = Number(size) || 20;
    let all = published(state).filter((w) => w.level === lv);
    if (scope === 'todo') all = all.filter((w) => stateOf(state, w.id, now).state !== 3);
    if (scope === 'mastered') all = all.filter((w) => stateOf(state, w.id, now).state === 3);
    // 排序：待学 → 待复习 → 已掌握（取消掌握的词会自动回到列表前部）
    all = all.slice().sort((a, b) => {
      const diff = stateOf(state, a.id, now).state - stateOf(state, b.id, now).state;
      if (diff !== 0) return diff;
      return a.id < b.id ? -1 : 1;
    });
    const slice = all.slice((p - 1) * s, p * s);
    const cap = studentLevel(state);
    return {
      list: slice.map((w) => wordView(state, w, now)),
      total: all.length,
      page: p,
      size: s,
      level: lv,
      levelName: (LEVELS.find((x) => x.level === lv) || {}).title || '',
      masteredTotal: published(state).filter((w) => w.level <= cap && stateOf(state, w.id, now).state === 3).length
    };
  });
}

/** 已掌握单词列表（P03 悬浮按钮） */
function listMasteredWords(payload) {
  const lv = (payload && payload.level) || 0;
  return request((state) => {
    const now = Date.now();
    const cap = studentLevel(state);
    const list = published(state)
      .filter((w) => w.level <= cap && (!lv || w.level === Number(lv)))
      .filter((w) => stateOf(state, w.id, now).state === 3)
      .map((w) => {
        const view = wordView(state, w, now);
        return {
          id: view.id,
          word: view.word,
          cn: view.cn,
          pos: view.pos,
          posLabel: view.posLabel,
          us: view.us,
          level: view.level,
          masteredAt: view.masteredAt,
          masteredText: view.masteredAt ? fmt.timeAgo(view.masteredAt) : '—'
        };
      })
      .sort((a, b) => (a.level - b.level) || ((b.masteredAt || 0) - (a.masteredAt || 0)));
    return { list, total: list.length, level: Number(lv) || 0 };
  }, { latency: false });
}

/** 取消掌握：该词重新回到待学习列表（state = 0） */
function unmasterWord(payload) {
  const id = payload && payload.id;
  return request((state) => {
    const w = findWord(state, id);
    if (!w) throw bizError(1002, '词汇不存在或已停用');
    const st = stateOf(state, id, Date.now());
    if (st.state !== 3) throw bizError(1001, '该词还不是已掌握状态');
    review.reset(st);
    const wrong = state.wrongWords.find((x) => x.wordId === id && x.userId === state.user.id);
    if (wrong) wrong.mastered = 0;
    store.save();
    return {
      id,
      state: 0,
      stateText: '未学习',
      word: w.word,
      cn: w.cn,
      level: w.level,
      pendingNew: published(state).filter((x) => x.level <= studentLevel(state) && stateOf(state, x.id).state !== 3).length
    };
  });
}

/** 查词（design.md 6.1）：按单词或中文释义模糊搜索，仅返回已发布且已解锁级别 */
function searchWords(payload) {
  const keyword = String((payload && payload.keyword) || '').trim();
  return request((state) => {
    if (!keyword) return { list: [], total: 0, keyword: '' };
    const cap = studentLevel(state);
    const kw = keyword.toLowerCase();
    const list = published(state)
      .filter((w) => w.level <= cap + 1 && (w.word.toLowerCase().indexOf(kw) >= 0 || w.cn.indexOf(keyword) >= 0))
      .slice(0, 20)
      .map((w) => {
        const st = stateOf(state, w.id, Date.now());
        return {
          id: w.id,
          word: w.word,
          cn: w.cn,
          pos: w.pos,
          us: w.us,
          level: w.level,
          state: st.state,
          stateText: review.label(st, Date.now()).stateText
        };
      });
    return { list, total: list.length, keyword };
  }, { latency: false });
}

function getWordDetail(payload) {
  const id = payload && payload.id;
  return request((state) => {
    const w = findWord(state, id);
    if (!w) throw bizError(1002, '词汇不存在或已停用');
    const st = state.wordStates[w.id] || { state: 0 };
    const diff = levelUtil.estimateDiff(w.word, w.freq);
    return Object.assign({}, w, {
      state: st.state,
      diffScore: diff,
      freqLabel: FREQ_LABEL[w.freq],
      syllables: levelUtil.countSyllables(w.word)
    });
  });
}

/** 标记为「学习中」（PRD 6.2：首次进入 P03 看到该词） */
function touchWord(payload) {
  const id = payload && payload.id;
  return request((state) => {
    const st = state.wordStates[id];
    if (st && st.state === 0) {
      st.state = 1;
      st.studyCount = 1;
      st.lastStudyTime = Date.now();
      store.save();
    }
    return { id, state: st ? st.state : 0 };
  }, { latency: false });
}

/* ============================ F3.2 分级测试 ============================ */

function quizStart(payload) {
  return request((state) => {
    const asked = Number(payload && payload.level) || state.user.level;
    // 分级测试只测当前级别（PRD 6.4：按学生当前级别抽题）
    const level = Math.min(asked, studentLevel(state));
    const count = Number(payload && payload.count) || state.rules.quizCount;
    const pool = published(state).filter((w) => w.level === level);
    if (pool.length < count) throw bizError(1002, '题库不足，请联系老师');

    const unmastered = pool.filter((w) => (state.wordStates[w.id] || {}).state !== 3);
    const mastered = pool.filter((w) => (state.wordStates[w.id] || {}).state === 3);
    const picked = unmastered.concat(mastered).slice(0, count);
    const questions = question.buildSet(picked, count);
    if (!questions.length) throw bizError(1002, '题库不足，请联系老师');
    const session = startSession(state, 'quiz', level, questions, { level });
    store.save();
    return { sessionId: session.id, total: questions.length, level, questions: stripQuestions(questions) };
  });
}

function quizResume() {
  return request((state) => {
    const session = activeSession(state, 'quiz');
    if (!session) return { session: null };
    const attempts = session.attempts || {};
    const summary = {};
    Object.keys(attempts).forEach((qid) => {
      const rec = attempts[qid];
      summary[qid] = {
        resolved: !!rec.resolved,
        everWrong: !!rec.everWrong,
        remedialDone: !!rec.remedialDone
      };
    });
    return {
      session: {
        sessionId: session.id,
        total: session.questions.length,
        questions: stripQuestions(session.questions),
        summary
      }
    };
  });
}

/**
 * 提交一次作答（可重复提交，直到答对）
 * @param {{sessionId,questionId,answer,duration,phase}} payload phase: main | remedial
 */
function submitAnswer(payload) {
  const { sessionId, questionId, answer, duration, phase } = payload || {};
  return request((state) => {
    const session = state.sessions.find((s) => s.id === sessionId);
    if (!session) throw bizError(1002, '会话已失效，请重新开始');
    if (session.status !== 1) throw bizError(1002, '本次练习已结束，请重新开始');
    const q = session.questions.find((x) => x.id === questionId);
    if (!q) throw bizError(1001, '题目不存在');

    if (!session.attempts) session.attempts = {};
    if (!session.answers) session.answers = [];
    if (!session.wordWronged) session.wordWronged = {};

    let rec = session.attempts[questionId];
    if (!rec) {
      rec = { attempts: 0, firstTry: null, everWrong: false, resolved: false, remedialDone: false };
      session.attempts[questionId] = rec;
    }

    const inRemedial = phase === 'remedial';
    // 正式轮已答对，或重练轮已完成过，重复提交直接返回首次结果
    if (rec.resolved && (!inRemedial || rec.remedialDone)) {
      return {
        isCorrect: true,
        duplicated: true,
        firstAttempt: false,
        everWrong: !!rec.everWrong,
        attempt: rec.attempts,
        correctAnswer: q.answerText,
        correctOptionId: q.answer,
        wordId: q.wordId,
        review: null,
        card: null
      };
    }

    rec.attempts += 1;
    const isCorrect = judgeUtil.judge(q, answer);
    const firstAttempt = rec.attempts === 1;
    if (firstAttempt) rec.firstTry = isCorrect;

    let reviewResult = null;
    if (isCorrect) {
      if (firstAttempt) {
        session.firstCorrectCount = (session.firstCorrectCount || 0) + 1;
        session.correctCount = (session.correctCount || 0) + 1;
      }
      // 本次练习里这个词已经错过（哪怕这一题是第一次答对），只记录练习、不推进复习
      reviewResult = applyCorrect(state, q.wordId, !session.wordWronged[q.wordId]);
      if (inRemedial) rec.remedialDone = true;
      else rec.resolved = true;
    } else {
      rec.everWrong = true;
      session.wordWronged[q.wordId] = true;
      if (firstAttempt) applyWrong(state, q.wordId, q.type);
    }

    session.answers.push({
      questionId,
      answer,
      isCorrect: isCorrect ? 1 : 0,
      phase: inRemedial ? 'remedial' : 'main',
      duration: duration || 0,
      time: Date.now()
    });
    // 学习报告只统计「首次作答」，补答不重复计入
    if (firstAttempt) logAnswer(state, session, q, isCorrect, duration);

    if (session.mode === 'train' && session.planId) {
      const plan = state.plans.find((p) => p.id === session.planId);
      if (plan && plan.status === 0) plan.status = 1;
    }
    store.save();

    return {
      isCorrect,
      duplicated: false,
      firstAttempt,
      everWrong: !!rec.everWrong,
      attempt: rec.attempts,
      correctAnswer: q.answerText,
      correctOptionId: q.answer,
      wordId: q.wordId,
      review: reviewResult,
      card: isCorrect ? wordCardOf(state, q.wordId) : null
    };
  });
}

function finishSession(payload) {
  const sessionId = payload && payload.sessionId;
  return request((state) => {
    const session = state.sessions.find((s) => s.id === sessionId);
    if (!session) throw bizError(1002, '会话已失效');
    if (session.status !== 1) throw bizError(1002, '本次练习已结束，请勿重复提交');
    const total = session.questions.length;
    // 正确率口径：一次作答即正确的题数 / 总题数（补答、重练不计入）
    const correctCount = session.firstCorrectCount || 0;
    const rate = total ? correctCount / total : 0;
    const wrongList = sessionWords(state, session);
    session.status = 2;
    session.finishTime = Date.now();

    let oldLevel = state.user.level;
    let newLevel = oldLevel;
    let upgraded = false;

    if (session.mode === 'quiz') {
      if (rate >= state.rules.upgradeLine && oldLevel < 6) {
        newLevel = oldLevel + 1;
        upgraded = true;
        state.user.level = newLevel;
      }
    }
    if (session.mode === 'train' && session.planId) {
      const plan = state.plans.find((p) => p.id === session.planId);
      if (plan) {
        plan.status = 2;
        plan.rate = Math.round(rate * 1000) / 1000;
        plan.finishedAt = Date.now();
      }
    }
    store.save();
    const stats = buildStats(state);
    return {
      sessionId,
      mode: session.mode,
      total,
      correctCount,
      wrongCount: total - correctCount,
      rate,
      durationSec: Math.max(1, Math.round((Date.now() - session.startTime) / 1000)),
      oldLevel,
      newLevel,
      upgraded,
      wrongList,
      stats
    };
  });
}

/* ============================ F4 错题 ============================ */

function wrongList(payload) {
  const { mastered, type, wordId } = payload || {};
  return request((state) => {
    let list = state.wrongWords.slice();
    if (mastered === 0 || mastered === 1) list = list.filter((x) => x.mastered === mastered);
    if (type) list = list.filter((x) => x.type === Number(type));
    if (wordId) list = list.filter((x) => x.wordId === wordId);

    const items = list.map((x) => {
      const w = findWord(state, x.wordId);
      return {
        id: x.id,
        wordId: x.wordId,
        word: w ? w.word : '—',
        cn: w ? w.cn : '',
        pos: w ? w.pos : '',
        us: w ? w.us : '',
        level: w ? w.level : 0,
        audio: w ? w.audio : '',
        type: x.type,
        typeLabel: question.TYPE_LABEL[x.type] || '选择',
        typeTag: question.TYPE_TAG[x.type] || 'choice',
        wrongCount: x.wrongCount,
        lastWrongTime: x.lastWrongTime,
        lastWrongText: fmt.timeAgo(x.lastWrongTime),
        mastered: x.mastered,
        weight: trainUtil.weightOf(x, {
          wrongCoef: state.rules.trainWeight.wrong,
          decayCoef: state.rules.trainWeight.decay,
          decayDays: state.rules.decayDays
        })
      };
    }).sort((a, b) => {
      if (a.mastered !== b.mastered) return a.mastered - b.mastered;
      return b.wrongCount - a.wrongCount;
    });

    const unmastered = state.wrongWords.filter((x) => !x.mastered).length;
    const total = state.wrongWords.length;
    return { list: items, total, unmastered, masteredTotal: total - unmastered };
  });
}

function retryWrong(payload) {
  return request((state) => {
    let ids = (payload && payload.wordIds) || [];
    if (!ids.length) {
      ids = trainUtil.rank(wrongUnmastered(state).map((x) => Object.assign({}, x, {
        lastWrongTime: x.lastWrongTime
      })), {
        wrongCoef: state.rules.trainWeight.wrong,
        decayCoef: state.rules.trainWeight.decay,
        decayDays: state.rules.decayDays,
        limit: state.rules.trainMax
      }).map((x) => x.wordId);
    }
    const words = ids.map((id) => findWord(state, id)).filter(Boolean);
    if (!words.length) throw bizError(1002, '暂无未掌握错题');
    const questions = question.buildForWords(words, 1);
    const session = startSession(state, 'retry', state.user.level, questions, { wordIds: ids });
    store.save();
    return { sessionId: session.id, total: questions.length, questions: stripQuestions(questions), wordCount: words.length };
  });
}

/* ============================ F5 训练 ============================ */

function getTrainState() {
  return request((state) => {
    const plans = state.plans.slice().sort((a, b) => b.createdAt - a.createdAt);
    const plan = plans[0];
    const session = activeSession(state, 'train');
    return {
      plan: plan ? {
        id: plan.id,
        userId: plan.userId,
        type: plan.type,
        typeLabel: plan.typeLabel,
        wordIds: plan.wordIds,
        status: plan.status,
        rate: plan.rate,
        createdAt: plan.createdAt,
        finishedAt: plan.finishedAt,
        estimatedMin: plan.estimatedMin,
        questionCount: plan.questions.length,
        wordCount: plan.wordIds.length,
        stageCount: 3,
        createdAtText: fmt.timeAgo(plan.createdAt),
        words: plan.wordIds.map((id) => {
          const w = findWord(state, id);
          return w ? { id: w.id, word: w.word, cn: w.cn } : null;
        }).filter(Boolean)
      } : null,
      inProgress: session ? {
        sessionId: session.id,
        done: session.answers.length,
        total: session.questions.length
      } : null,
      history: plans.slice(0, 5).map((p) => ({
        id: p.id,
        typeLabel: p.typeLabel,
        questionCount: p.questions.length,
        status: p.status,
        rate: p.rate,
        createdAtText: fmt.timeAgo(p.createdAt)
      }))
    };
  });
}

function generatePlan() {
  return request((state) => {
    const candidates = wrongUnmastered(state).map((x) => Object.assign({}, x, {
      word: findWord(state, x.wordId)
    })).filter((x) => x.word);

    let type = 'wrong';
    let typeLabel = '错题巩固';
    let words = [];

    if (candidates.length) {
      words = trainUtil.rank(candidates, {
        wrongCoef: state.rules.trainWeight.wrong,
        decayCoef: state.rules.trainWeight.decay,
        decayDays: state.rules.decayDays,
        limit: state.rules.trainMax
      }).map((x) => x.word);
    } else {
      // 降级：错题集为空 → 分级巩固（PRD 6.6）
      type = 'level';
      typeLabel = '分级巩固';
      words = published(state)
        .filter((w) => w.level === state.user.level && (state.wordStates[w.id] || {}).state !== 3)
        .slice(0, state.rules.trainMax);
      if (words.length < 5) {
        words = published(state).filter((w) => w.level === state.user.level).slice(0, state.rules.trainMax);
      }
      if (!words.length) throw bizError(1002, '本级词库还在准备中');
    }

    const questions = question.buildForWords(words, 1);
    const plan = {
      id: 'P' + Date.now(),
      userId: state.user.id,
      type,
      typeLabel,
      wordIds: words.map((w) => w.id),
      questions,
      status: 0,
      rate: null,
      createdAt: Date.now(),
      finishedAt: null,
      estimatedMin: Math.max(5, Math.round(questions.length * 0.55))
    };
    state.plans.push(plan);
    store.save();
    return { plan: Object.assign({}, plan, { questionCount: questions.length }), regenerated: true };
  });
}

function trainStart(payload) {
  const planId = payload && payload.planId;
  return request((state) => {
    const plan = state.plans.find((p) => p.id === planId);
    if (!plan) throw bizError(1002, '训练方案不存在');
    const existing = activeSession(state, 'train');
    if (existing && existing.planId === planId) {
      return { sessionId: existing.id, total: existing.questions.length, questions: stripQuestions(existing.questions), resumed: true };
    }
    const session = startSession(state, 'train', state.user.level, plan.questions, { planId });
    store.save();
    return { sessionId: session.id, total: session.questions.length, questions: stripQuestions(session.questions), resumed: false };
  });
}

/* ============================ F6 报告 ============================ */

function getReport(payload) {
  return request((state) => {
    const stats = buildStats(state);
    const list7 = answersInRange(state, state.rules.reportRange);
    if (!list7.length) throw bizError(1002, '本周还没有练习记录');
    const trend = buildTrend(state, state.rules.reportRange);
    const role = (payload && payload.role) || state.user.role;
    return {
      userId: state.user.id,
      name: state.user.role === 3 ? state.user.childName : state.user.name,
      role,
      range: { start: fmt.dateKey(Date.now() - 6 * DAY), end: fmt.dateKey(Date.now()) },
      progress: stats.progress,
      masteredCount: stats.mastered,
      totalCount: stats.total,
      wrongTotal: stats.wrongTotal,
      abilityLevel: stats.ability,
      abilityName: stats.abilityName,
      warning: stats.warning,
      rate: stats.rate,
      rateText: fmt.percent(stats.rate, 0),
      suggestion: stats.suggestion,
      trend,
      trendMax: 1,
      level: stats.level,
      sampleCount: stats.sampleCount,
      canTrain: role === 1,
      updatedAt: fmt.dateKey(Date.now())
    };
  });
}

function classReport() {
  return request((state) => {
    const stats = buildStats(state);
    const me = Object.assign({}, users.CLASS_STUDENTS.find((s) => s.name === state.user.name) || {}, {
      name: state.user.name,
      level: stats.level,
      progress: Math.round(stats.progress),
      mastered: stats.mastered,
      wrong: stats.wrongTotal,
      ability: stats.ability,
      warning: stats.warning,
      rate: Math.round(stats.rate * 100) / 100
    });
    const students = users.CLASS_STUDENTS.map((s) => (s.name === state.user.name ? me : Object.assign({}, s)));
    const avgRate = students.reduce((sum, s) => sum + (s.rate || 0), 0) / students.length;
    const avgProgress = students.reduce((sum, s) => sum + s.progress, 0) / students.length;
    const warnings = students.filter((s) => s.warning).length;
    const levelDist = [1, 2, 3, 4, 5, 6].map((lv) => ({
      level: lv,
      count: students.filter((s) => s.level === lv).length
    }));
    return {
      classInfo: state.classInfo,
      overview: {
        studentCount: state.classInfo.studentCount,
        sampleCount: students.length,
        avgRate,
        avgRateText: fmt.percent(avgRate, 0),
        avgProgress: Math.round(avgProgress),
        warnings,
        masteredTotal: students.reduce((sum, s) => sum + s.mastered, 0)
      },
      levelDist,
      trend: users.CLASS_TREND,
      students
    };
  });
}

function exportClass() {
  return request((state) => {
    const stats = buildStats(state);
    const header = '姓名,级别,本级进度,掌握词数,未掌握错题,能力等级,预警';
    const rows = users.CLASS_STUDENTS.map((s) => {
      const row = s.name === state.user.name
        ? [s.name, stats.level, Math.round(stats.progress) + '%', stats.mastered, stats.wrongTotal, stats.ability, stats.warning ? '是' : '否']
        : [s.name, s.level, s.progress + '%', s.mastered, s.wrong, s.ability, s.warning ? '是' : '否'];
      return row.join(',');
    });
    const csv = [header].concat(rows).join('\n');
    return {
      fileName: '三2班学情_' + fmt.dateKey(Date.now()) + '.csv',
      count: rows.length,
      csv,
      url: 'https://example.com/export/' + Date.now() + '?sign=mock24h',
      signed: true,
      expiresIn: '24 小时'
    };
  });
}

/* ============================ F2 词库管理 ============================ */

function listAllWords(payload) {
  const { keyword, level, status } = payload || {};
  return request((state) => {
    let list = state.words.slice();
    if (keyword) {
      const k = String(keyword).toLowerCase();
      list = list.filter((w) => w.word.toLowerCase().indexOf(k) >= 0 || w.cn.indexOf(keyword) >= 0);
    }
    if (level) list = list.filter((w) => w.level === Number(level));
    if (status !== '' && status !== undefined && status !== null && status !== -1) {
      list = list.filter((w) => w.status === Number(status));
    }
    const STATUS_TEXT = { 0: '待审核', 1: '已发布', 2: '已驳回', 3: '已停用' };
    return {
      list: list.map((w) => Object.assign({}, w, {
        statusText: STATUS_TEXT[w.status],
        statusTag: w.status === 1 ? 'success' : w.status === 0 ? 'warn' : w.status === 2 ? 'danger' : 'mute',
        freqLabel: FREQ_LABEL[w.freq]
      })),
      total: list.length,
      pending: state.words.filter((w) => w.status === 0).length,
      published: state.words.filter((w) => w.status === 1).length
    };
  });
}

function saveWord(payload) {
  return request((state) => {
    const p = payload || {};
    if (!p.word || !p.cn) throw bizError(1001, '单词与释义为必填项');
    if (!/^[a-zA-Z\s\-']{1,30}$/.test(p.word)) throw bizError(1001, '单词仅允许字母、空格、连字符与撇号，且不超过 30 个字符');
    const dup = state.words.find((w) => w.word.toLowerCase() === p.word.toLowerCase());
    if (dup) throw bizError(1002, '该词汇已存在，请转入修改');

    const suggested = levelUtil.suggestLevel(p.word, p.freq || 'mid', p.unit || '四上 U1', state.config);
    const word = {
      id: 'W' + Date.now().toString().slice(-5),
      word: p.word,
      cn: p.cn,
      pos: p.pos || 'n.',
      posLabel: ({ 'n.': '名词', 'v.': '动词', 'adj.': '形容词', 'adv.': '副词' })[p.pos || 'n.'] || '名词',
      us: p.us || '',
      uk: p.uk || '',
      en: p.en || '',
      cnS: p.cnS || '',
      freq: p.freq || 'mid',
      unit: p.unit || '四上 U1',
      level: suggested.level,
      status: 0,
      roots: null,
      audio: '',
      createdAt: fmt.dateTime(Date.now()),
      submitter: state.user.name
    };
    state.words.push(word);
    store.save();
    return { word, suggested: { level: suggested.level, score: suggested.score }, status: 0, statusText: '待审核' };
  });
}

function auditWord(payload) {
  const { id, action, note, ids } = payload || {};
  return request((state) => {
    const targets = ids && ids.length ? ids : [id];
    if (action === 'reject' && !String(note || '').trim()) {
      throw bizError(1001, '驳回必须填写原因');
    }
    let count = 0;
    targets.forEach((wid) => {
      const w = state.words.find((x) => x.id === wid);
      if (!w) return;
      w.status = action === 'pass' ? 1 : 2;
      if (action === 'reject') {
        w.auditNote = String(note).trim();
        w.auditor = state.user.name;
      }
      count += 1;
    });
    store.save();
    return { count, action, status: action === 'pass' ? 1 : 2 };
  });
}

function listAudit() {
  return request((state) => {
    const pending = state.words.filter((w) => w.status === 0);
    return {
      list: pending.map((w) => {
        const s = levelUtil.suggestLevel(w.word, w.freq, w.unit, state.config);
        return Object.assign({}, w, {
          suggestedLevel: s.level,
          score: s.score,
          freqLabel: FREQ_LABEL[w.freq],
          submittedText: fmt.timeAgo(w.createdAt)
        });
      }),
      total: pending.length,
      rejected: state.words.filter((w) => w.status === 2).length
    };
  });
}

/* ============================ F2.2 分级配置 ============================ */

function getGradeConfig() {
  return request((state) => ({
    config: state.config,
    versions: state.versions,
    freqCoef: state.config.freqCoef
  }));
}

function previewGrade(payload) {
  const p = payload || {};
  return request((state) => {
    const diff = levelUtil.estimateDiff(p.word || 'apple', p.freq || 'mid');
    const courseRank = levelUtil.estimateCourseRank(p.unit || '四上 U1');
    const result = levelUtil.computeGrade({
      diffScore: diff,
      freq: p.freq || 'mid',
      courseRank
    }, state.config);
    return Object.assign({}, result, { diffScore: diff, courseRank });
  });
}

function saveGradeConfig(payload) {
  return request((state) => {
    const cfg = payload || {};
    const w = cfg.weights || {};
    const sum = Number(w.diff) + Number(w.freq) + Number(w.course);
    if (Math.abs(sum - 1) > 0.001) throw bizError(1001, '三项权重合计必须为 1，当前为 ' + sum.toFixed(2));
    const next = {
      version: 'v' + (parseFloat(String(state.config.version).replace('v', '')) + 0.1).toFixed(1),
      updatedAt: fmt.dateTime(Date.now()),
      updatedBy: state.user.name,
      weights: { diff: Number(w.diff), freq: Number(w.freq), course: Number(w.course) },
      freqCoef: Object.assign({}, state.config.freqCoef, cfg.freqCoef || {}),
      normalize: !!cfg.normalize,
      scoreRange: Object.assign({}, state.config.scoreRange, cfg.scoreRange || {}),
      courseMap: state.config.courseMap,
      levelRange: state.config.levelRange
    };
    state.config = next;
    state.versions.unshift({
      version: next.version,
      at: next.updatedAt,
      by: next.updatedBy,
      note: '权重 ' + next.weights.diff + ' / ' + next.weights.freq + ' / ' + next.weights.course + (next.normalize ? '，启用归一化' : '')
    });
    state.versions = state.versions.slice(0, 5);
    store.save();
    return { config: state.config, versions: state.versions };
  });
}

/* ============================ 其他 ============================ */

function getHome() {
  return request((state) => {
    const stats = buildStats(state);
    const plan = state.plans.slice().sort((a, b) => b.createdAt - a.createdAt)[0];
    const quiz = activeSession(state, 'quiz');
    const books = LEVELS.map((b) => {
      const all = published(state).filter((w) => w.level === b.level);
      const done = all.filter((w) => (state.wordStates[w.id] || {}).state === 3).length;
      return Object.assign({}, b, {
        total: all.length,
        mastered: done,
        progress: all.length ? Math.round((done / all.length) * 100) : 0,
        locked: b.level > state.user.level + 1
      });
    });
    const currentBook = books.find((b) => b.level === state.user.level) || books[0];
    // 星云取词（design.md 4.10）：待复习优先 → 待学词补齐 → 本级其它词兜底，固定 10 个
    const now = Date.now();
    const cap = state.user.level;
    const rows = published(state)
      .filter((w) => w.level <= cap)
      .map((w) => ({ w, st: stateOf(state, w.id, now) }));
    const reviewRows = rows
      .filter((r) => r.st.state === 2)
      .sort((a, b) => (a.st.nextReviewAt || 0) - (b.st.nextReviewAt || 0));
    const newRows = rows
      .filter((r) => r.st.state === 0 || r.st.state === 1)
      .sort((a, b) => (a.st.state - b.st.state)
        || ((a.st.lastStudyTime || 0) - (b.st.lastStudyTime || 0))
        || (a.w.level - b.w.level));
    const restRows = rows
      .filter((r) => r.st.state === 3)
      .sort((a, b) => a.w.level - b.w.level);
    const cloudWords = reviewRows.concat(newRows, restRows).slice(0, 10).map((r) => ({
      id: r.w.id,
      word: r.w.word,
      level: r.w.level,
      kind: r.st.state === 2 ? 'review' : r.st.state === 3 ? 'mastered' : 'new',
      primary: r.st.state === 2,
      state: r.st.state,
      reviewStage: r.st.reviewStage || 0
    }));

    return {
      user: state.user,
      stats,
      streak: stats.streak,
      books,
      currentBook,
      cloudWords,
      cloudTip: reviewRows.length
        ? '待复习 ' + reviewRows.length + ' 个 · 先复习再学新词'
        : '今日待学 ' + Math.min(10, newRows.length) + ' 个',
      plan: plan ? {
        id: plan.id,
        typeLabel: plan.typeLabel,
        count: plan.questions.length,
        status: plan.status,
        estimatedMin: plan.estimatedMin || 10
      } : null,
      quiz: quiz ? {
        sessionId: quiz.id,
        done: Object.keys(quiz.attempts || {}).filter((k) => quiz.attempts[k].resolved).length,
        total: quiz.questions.length
      } : null,
      notifications: state.notifications || [],
      unread: (state.notifications || []).filter((n) => !n.read).length,
      config: { normalize: state.config.normalize }
    };
  });
}

/** 学习日历（P13）：按月返回每天的答题情况 + 连续学习天数 */
function getCalendar(payload) {
  const p = payload || {};
  return request((state) => {
    const today = new Date();
    const curY = today.getFullYear();
    const curM = today.getMonth() + 1;
    let y = Number(p.year) || curY;
    let m = Number(p.month) || curM;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    if (m > 12) {
      m = 1;
      y += 1;
    }
    // 不允许翻到未来月份
    if (y > curY || (y === curY && m > curM)) {
      y = curY;
      m = curM;
    }

    const map = {};
    state.answers.forEach((a) => {
      const key = fmt.dateKey(a.time);
      const cell = map[key] || (map[key] = { count: 0, correct: 0 });
      cell.count += 1;
      if (a.isCorrect) cell.correct += 1;
    });

    const daysInMonth = new Date(y, m, 0).getDate();
    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
    const cells = [];
    for (let i = 0; i < totalCells; i += 1) {
      const dayNum = i - firstWeekday + 1;
      const inMonth = dayNum >= 1 && dayNum <= daysInMonth;
      const d = new Date(y, m - 1, dayNum);
      const key = fmt.dateKey(d);
      const hit = map[key];
      cells.push({
        key,
        inMonth,
        label: inMonth ? String(dayNum) : '',
        day: inMonth ? dayNum : 0,
        studied: !!(inMonth && hit && hit.count),
        count: inMonth && hit ? hit.count : 0,
        correct: inMonth && hit ? hit.correct : 0,
        isToday: key === fmt.dateKey(today),
        future: d.getTime() > today.getTime()
      });
    }
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

    const prefix = y + '-' + fmt.pad2(m);
    let studyDays = 0;
    let monthAnswers = 0;
    Object.keys(map).forEach((key) => {
      if (key.indexOf(prefix) !== 0) return;
      studyDays += 1;
      monthAnswers += map[key].count;
    });

    return {
      year: y,
      month: m,
      monthLabel: y + ' 年 ' + m + ' 月',
      weekday: ['日', '一', '二', '三', '四', '五', '六'],
      weeks,
      studyDays,
      totalAnswers: monthAnswers,
      streak: streakOf(state),
      today: fmt.dateKey(today),
      canPrev: true,
      canNext: !(y === curY && m === curM),
      isCurrentMonth: y === curY && m === curM
    };
  });
}

function resetDemo() {
  store.reset();
  return Promise.resolve({ code: 0, message: 'ok', data: { ok: true } });
}

const api = {
  ROLE_LABEL,
  ROUTE,
  FEATURE_FLAGS,
  login,
  getSessionInfo,
  getRoleOptions,
  logout,
  switchRole,
  getProfile,
  getHome,
  getWordBooks,
  listWords,
  listMasteredWords,
  unmasterWord,
  searchWords,
  getWordDetail,
  touchWord,
  getCalendar,
  quizStart,
  quizResume,
  submitAnswer,
  quizFinish: finishSession,
  finishSession,
  wrongList,
  retryWrong,
  getTrainState,
  generatePlan,
  trainStart,
  getReport,
  classReport,
  exportClass,
  listAllWords,
  saveWord,
  auditWord,
  listAudit,
  getGradeConfig,
  previewGrade,
  saveGradeConfig,
  resetDemo
};

/**
 * 运行形态切换（见 services/config.js）：
 *   - 小程序内且 useCloud=true → 所有业务方法改走云函数 pe-api；
 *   - 云函数内（无 wx 全局）或 useCloud=false → 保留本地实现。
 * 两条路径共用同一份业务代码，云端通过 scripts/sync-cloud.js 同步。
 */
const isMiniProgram = typeof wx !== 'undefined' && typeof wx.getSystemInfoSync === 'function';
if (isMiniProgram) {
  const config = require('./config');
  if (config.useCloud) {
    const cloudClient = require('./cloud');
    Object.keys(api).forEach((name) => {
      if (typeof api[name] !== 'function') return;
      const action = name === 'quizFinish' ? 'finishSession' : name;
      api[name] = (payload) => cloudClient.call(action, payload);
    });
  }
}

module.exports = api;
