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
const tts = require('../utils/tts');
const hashUtil = require('../utils/hash');
const levelUtil = require('../utils/level');
const trainUtil = require('../utils/train');
const review = require('../utils/review');
const fmt = require('../utils/format');
const question = require('./question');
const users = require('../mock/users');
const { LEVELS, FREQ_LABEL } = require('../mock/words');
const bank = require('../mock/bank');
const listen = require('../mock/listen');
const audioMap = require('../mock/audio-map');
const appConfig = require('./config');
const { ABILITY_TEXT, FEATURE_FLAGS } = require('../mock/config');

const ROLE_LABEL = { 1: '学生', 2: '教师', 3: '家长' };
const ROUTE = { 1: '/pages/home/home', 2: '/pages/class/class', 3: '/pages/report/report' };
const PERMISSION = {
  1: ['word:read', 'quiz:write', 'wrong:read', 'train:read'],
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

/* ---------------- 数据归属（数据隔离的唯一口径） ---------------- */

/**
 * 当前账号能读写哪些学习数据：
 *   学生 → 本人 UserID；家长 → 绑定的孩子；教师 → 无个人学习数据（空串）。
 * 云函数侧 server/repo.js#dataOwnerId 与本函数必须保持一致。
 */
function ownerId(state) {
  const u = state && state.user;
  if (!u) return '';
  if (u.role === 1) return u.id || '';
  if (u.role === 3) return u.childId || '';
  return '';
}

/* ---------------- 站内通知（说明书 6.5 Push / 7.5 Notify） ---------------- */

const NOTIFY_MAX = 30;

/**
 * 写一条站内通知
 * @param {object} state 状态快照
 * @param {{type:string,title:string,desc:string,to?:number,key?:string}} payload
 */
function pushNotification(state, payload) {
  const list = state.notifications || (state.notifications = []);
  const id = payload.key || ('N' + Date.now() + Math.floor(Math.random() * 100));
  const item = {
    id,
    type: payload.type || 'system',
    title: payload.title || '',
    desc: payload.desc || '',
    to: payload.to || 0,
    // user：只给某个学生/家长看的通知；空串表示该角色下所有人可见
    user: payload.user === undefined ? '' : payload.user,
    time: Date.now(),
    read: false
  };
  const hit = list.findIndex((n) => n.id === id);
  if (hit >= 0) list[hit] = Object.assign(list[hit], item, { read: list[hit].read });
  else list.unshift(item);
  if (list.length > NOTIFY_MAX) list.length = NOTIFY_MAX;
  return item;
}

/** 按「角色 + 归属人」过滤通知：to=0 表示所有角色可见，user 为空表示该角色下所有人可见 */
function notificationsOf(state, role) {
  const me = ownerId(state) || (state.user && state.user.id) || '';
  return (state.notifications || [])
    .filter((n) => !n.to || n.to === role)
    .filter((n) => !n.user || n.user === me)
    .slice()
    .sort((a, b) => (b.time || 0) - (a.time || 0));
}

/* ---------------- 审计日志（说明书 3.6(4) AuditLog.Write） ---------------- */

const AUDIT_MAX = 300;

function pushAudit(state, payload) {
  const list = state.auditLogs || (state.auditLogs = []);
  list.push({
    id: 'L' + Date.now() + Math.floor(Math.random() * 1000),
    userId: payload.userId || (state.user && state.user.id) || '',
    action: payload.action || '',
    detail: String(payload.detail || '').slice(0, 500),
    resultCode: payload.resultCode === undefined ? 0 : payload.resultCode,
    time: Date.now()
  });
  if (list.length > AUDIT_MAX) list.splice(0, list.length - AUDIT_MAX);
  return list[list.length - 1];
}

/* ---------------- 分页与参数校验（说明书 8.1 K4） ---------------- */

const PAGE_MAX_SIZE = 50;

/**
 * 统一分页参数：page ≥ 1，size ∈ [1, 50]
 * @throws {1001} 参数非法
 */
function pageParams(payload, defaultSize) {
  const p = payload || {};
  const page = p.page === undefined || p.page === null || p.page === '' ? 1 : Number(p.page);
  const size = p.size === undefined || p.size === null || p.size === '' ? (defaultSize || 20) : Number(p.size);
  if (!Number.isInteger(page) || page < 1) throw bizError(1001, 'page 必须是不小于 1 的整数');
  if (!Number.isInteger(size) || size < 1 || size > PAGE_MAX_SIZE) {
    throw bizError(1001, 'size 必须是 1～' + PAGE_MAX_SIZE + ' 的整数');
  }
  return { page, size };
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

/**
 * 能力等级：A 优秀 / B 良好 / C 合格 / D 待提升
 * 阈值来自 state.rules，但历史数据里的 CONFIG.Rules 可能是空的或缺字段
 * （早期版本 CONFIG 行缺失时被写成了 {}），这里必须带默认值兜底，
 * 否则 `rules.ability.A` 会抛 "Cannot read properties of undefined" 把整个首页打挂。
 */
function abilityOf(rate, progress, rules) {
  const r = rules || {};
  const cfg = r.ability || { A: 0.9, B: 0.75, C: 0.6 };
  const line = r.abilityProgress === undefined ? 0.8 : r.abilityProgress;
  if (rate >= (cfg.A === undefined ? 0.9 : cfg.A) && progress >= line) return 'A';
  if (rate >= (cfg.B === undefined ? 0.75 : cfg.B)) return 'B';
  if (rate >= (cfg.C === undefined ? 0.6 : cfg.C)) return 'C';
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
  if (state.user.role === 2) {
    // 本地演示：教师视角看班级时，级别取演示学生档案（云端由真实名册计算，不走这里）
    return (state.savedStudent && state.savedStudent.level) || 1;
  }
  if (state.user.role === 3) {
    // 家长视角：级别取绑定孩子的真实级别（云函数视图里由 USER 表带入）
    return state.user.childLevel || (state.savedStudent && state.savedStudent.level) || 1;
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
  // 有作答且正确率低于阈值即预警（全错时 rate=0 同样要预警，说明书 7.5）
  const warning = list7.length > 0 && rate < state.rules.warningRate ? 1 : 0;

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
    abilityName: (ABILITY_TEXT[ability] || ABILITY_TEXT.D).name,
    warning,
    suggestion: (ABILITY_TEXT[ability] || ABILITY_TEXT.D).tip,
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

/** 听音题的整段音源（对话里某一句失败时兜底重播用） */
/**
 * 固定录音的 fileID（见 mock/audio-map.js）
 *
 * 听力题的音源有两代：早期是「现场拼 TTS 地址」，v1.9.8 起优先用录好并上传到云存储的
 * 固定录音 —— 发音稳定、不依赖第三方 TTS 可用性。映射里没有这段（新题还没录）或
 * config.audioFixed=false 时返回空串，调用方自动回退 TTS。
 */
function fixedAudio(name) {
  // 本地演示模式没有云存储通道（audio.js 依赖 wx.cloud.downloadFile），直接用 TTS
  if (appConfig.audioFixed === false || appConfig.useCloud === false) return '';
  return audioMap.fileId(name);
}

function listenSrc(q) {
  const fixed = fixedAudio(q.subtype === 'dialog' ? q.id + '-all.mp3' : q.id + '.mp3');
  if (fixed) return fixed;
  const text = q.audioText || '';
  if (!text) return '';
  return q.listenKind === 'sentence' ? tts.sentenceUrl(text, 0) : tts.wordUrl(text);
}

/**
 * 下发给前端的题目必须剔除正确答案（PRD 9.2：题目集不含答案）
 *
 * v1.9.1 起额外下发 `fp`（答案指纹）：客户端据此**本地即时判题**，点击即出对错，
 * 不必等一次云函数往返。指纹是单向哈希，题目里仍然没有答案原文；
 * 但选项只有 4 个、理论上可逐个试算，因此它只用于 UI 预判，
 * 写库 / 掌握 / 升级 / 错题本一律以服务端 submitAnswer 的结果为准。
 */
function stripQuestions(list) {
  return list.map((q) => {
  // 例句只在两种选择题下发；中→英挖空、英→中保留原词并高亮
  const withEg = q.type === 1 || q.type === 4;
  const sp = withEg ? sentenceParts(q) : { before: '', hit: '', after: '', cn: '' };
  return {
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
    // 例句（中→英挖空、英→中高亮原词）：只在 1/4 题型下发，其它题型不带
    sentenceBefore: sp.before,
    sentenceHit: sp.hit,
    sentenceAfter: sp.after,
    sentenceCn: sp.cn,
    // 听力题（type 3）：只下发播放所需的朗读文本与题型信息，原文/解析答完再给
    subtype: q.subtype || '',
    subtypeLabel: q.subtypeLabel || '',
    listenKind: q.listenKind || '',
    level: q.level || 0,
    difficulty: q.difficulty || 0,
    difficultyLabel: q.difficultyLabel || '',
    // 对话录音：只下发每句的音源地址与说话人，不下发明文台词（原文在作答后回传）
    lines: (q.lines || []).map((l, i) => ({
      who: l.who || '',
      per: l.per || 0,
      // 优先固定录音（L052-1.mp3 …），没有才现场拼 TTS；两者元素形态一致，客户端无需区分
      src: fixedAudio(q.id + '-' + (i + 1) + '.mp3') || tts.sentenceUrl(l.text || '', l.per || 0)
    })),
    // 整段录音地址：某一句加载失败时兜底重播
    audioSrc: q.type === 3 ? listenSrc(q) : '',
    // 对话题不再下发明文；其它听音题仍带朗读文本（单词题需要它拼单词音源）
    audioText: q.subtype === 'dialog' ? '' : (q.audioText || ''),
    fp: hashUtil.fingerprintOf(q, judgeUtil.normalize),
    // 拼写题（type 2）的字母块：全部字母 + 乱序（v1.9.36）。其它题型为空数组。
    // 旧会话里的题没有 tiles 字段，这里按同样的规则补算，避免续做时没有字母块可用。
    tiles: q.type === 2
      ? (q.tiles && q.tiles.length ? q.tiles : question.spellTiles(q.word, q.id)).map((t) => ({ id: t.id, ch: t.ch }))
      : [],
    // 选项带 en / cn：客户端长按选项时在框内显示「另一面」（v1.9.23），空值表示该选项无提示
    options: (q.options || []).map((o) => ({
      id: o.id,
      text: o.text,
      letter: o.letter,
      en: o.en || '',
      cn: o.cn || ''
    }))
  };
  });
}

/**
 * 把例句拆成「目标词之前 / 目标词 / 之后」三段，供答题页高亮或挖空显示
 *
 * 中→英（type 1）必须挖空：例句里直接印出答案，题目就白做了；
 * 英→中（type 4）单词已在题面上，保留原词并高亮，读句子更有整体感。
 */
function sentenceParts(q) {
  const en = String(q.en || '');
  const word = String(q.word || '');
  if (!en) return { before: '', hit: '', after: '', cn: q.cnS || '' };
  const mask = q.type === 1;
  const idx = word ? en.toLowerCase().indexOf(word.toLowerCase()) : -1;
  if (idx < 0) {
    return { before: mask ? en.replace(/\b\w+\b/, '____') : en, hit: '', after: '', cn: q.cnS || '' };
  }
  return {
    before: en.slice(0, idx),
    hit: mask ? '____' : en.slice(idx, idx + word.length),
    after: en.slice(idx + word.length),
    cn: q.cnS || ''
  };
}

/** 答完后才回传的讲解信息（原文 / 译文 / 解析），避免答案随题目下发 */
function answerDetail(q) {
  return {
    script: q.script || '',
    cnScript: q.cnScript || '',
    explain: q.explain || '',
    // 对话录音的逐句对照（英文 + 中文）；其它题型为空数组
    lines: (q.scriptLines || []).map((l) => ({
      who: l.who || '',
      text: l.text || '',
      cn: l.cn || '',
      per: l.per || 0
    }))
  };
}

function logAnswer(state, session, q, isCorrect, duration, submitted) {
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
    submitted: submitted === undefined || submitted === null ? '' : String(submitted).slice(0, 200),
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

/** 错题主键：(用户, 词) → WW + 双段 base36 哈希（表约束 WrongID ≤ 20 字符） */
function wrongKey(userId, wordId) {
  const str = String(userId) + '|' + String(wordId);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c, 2654435761) >>> 0;
  }
  return 'WW' + h1.toString(36) + h2.toString(36).slice(0, 5);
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
    // 主键按 (用户, 词) 哈希派生，不用时间戳：云函数多实例的内存快照可能看不到另一个实例
    // 刚写的错题行，时间戳主键会让同一个词生成第二个 id，撞 uk_wrong_user_word 直接报错。
    id: wrongKey(state.user.id, wordId),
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

/**
 * 听力错题入错题本（v1.9.34）
 *
 * 听力题没有 wordId，过去答错什么都不记，错题本里看不到。这里用题目 id 派生一个
 * 「Q + 题号」的虚拟 WordID，并带上答案词 / 释义 / 题干快照：
 *   · 只写错题记录，不调用 review.markWrong —— 听力不改变单词复习与掌握状态；
 *   · 同一题重复答错只累加次数，不产生多条；
 *   · 展示时优先用答案词的英文 + 中文（能对上题库时），对不上就退回选项原文。
 */
function recordListenWrong(state, q) {
  if (!q || !q.id) return;
  const key = 'Q' + String(q.id);
  const now = Date.now();
  const exist = state.wrongWords.find((x) => x.wordId === key && x.userId === state.user.id);
  if (exist) {
    exist.wrongCount += 1;
    exist.lastWrongTime = now;
    exist.mastered = 0;
    return;
  }
  state.wrongWords.push({
    id: wrongKey(state.user.id, key),
    userId: state.user.id,
    wordId: key,
    type: q.type || 3,
    wrongCount: 1,
    firstWrongTime: now,
    lastWrongTime: now,
    mastered: 0,
    // 快照：错题本不依赖单词库也能展示这道听力题
    listen: true,
    word: q.answerWord || q.answerText || q.word || '听力题',
    cn: q.answerCn || '',
    level: q.level || 0,
    stem: q.stem || '',
    // 题型 key + 中文名：错题本二级筛选按 key 精确匹配，中文名用于展示（v1.9.35）
    subtype: q.subtype || '',
    subtypeLabel: q.subtypeLabel || ''
  });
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
  // 同模式只保留一个进行中的会话（新会话替换旧的）；其他模式的历史会话保留。
  // 分级测试例外：每个等级各自保留一个进行中的会话 —— 切到别的等级开测，
  // 不应该把原等级「继续上次测试」的进度冲掉（这是等级切换失效的根源之一）。
  state.sessions = state.sessions.filter((s) => s.mode !== mode || s.status !== 1
    || (mode === 'quiz' && s.level !== level));
  state.sessions.push(session);
  if (state.sessions.length > 12) {
    // 淘汰顺序：先清已结束的最旧会话，保证进行中的会话不会被挤出缓存
    state.sessions.sort((a, b) => ((a.status === 1 ? 1 : 0) - (b.status === 1 ? 1 : 0))
      || ((a.startTime || 0) - (b.startTime || 0)));
    while (state.sessions.length > 12) state.sessions.shift();
  }
  return session;
}

function activeSession(state, mode, level) {
  const limit = Date.now() - (state.rules.sessionHours || 24) * 3600000;
  const lv = Number(level) || 0;
  return state.sessions.find((s) => s.mode === mode && s.status === 1 && s.startTime >= limit
    && (!lv || s.level === lv) && hasQuestions(s)) || null;
}

/**
 * 会话是否还有题可做
 *
 * 「一键掌握」会把该词还没作答的题从会话里摘掉；当一轮的题被摘完（例如 10 个词全部掌握），
 * 会话就变成 0 题。这种会话即使状态还停在「进行中」也不能再续做 —— 首页若照常显示
 * 「继续上次测试」，点进去就是「已作答 0/0 题」的死路。
 */
function hasQuestions(session) {
  return !!(session && session.questions && session.questions.length);
}

/** 每个等级各自的进行中测试（首页按等级展示「继续上次测试」用） */
function pendingQuizzes(state) {
  const limit = Date.now() - (state.rules.sessionHours || 24) * 3600000;
  const map = {};
  state.sessions.forEach((s) => {
    if (s.mode !== 'quiz' || s.status !== 1 || s.startTime < limit || !hasQuestions(s)) return;
    const old = map[s.level];
    if (!old || s.startTime > old.startTime) map[s.level] = s;
  });
  return Object.keys(map).map((k) => map[k]).sort((a, b) => a.level - b.level);
}

/** 进行中测试的展示字段（首页卡片 / 首页数据共用一份口径） */
function quizBrief(session) {
  if (!session) return null;
  const att = session.attempts || {};
  return {
    sessionId: session.id,
    level: session.level,
    done: Object.keys(att).filter((k) => att[k].resolved).length,
    total: session.questions.length
  };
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

/**
 * 本次练习里「答对」的词（v1.9.29 结果页用）
 *
 * 口径与错题清单对称：只看这一轮**真正作答过**的题；同一个词只要有一题首次答错，
 * 就归到「答错」里，不再出现在答对清单；未作答的词两张清单都不出现。
 * @param {Array} questions 有效题（已排除掌握词）
 */
function sessionCorrectWords(state, session, questions) {
  const att = session.attempts || {};
  const list = questions || session.questions || [];
  const wrong = {};
  const seen = [];
  list.forEach((q) => {
    if (!q.wordId) return;
    const rec = att[q.id];
    if (!rec) return;
    if (seen.indexOf(q.wordId) < 0) seen.push(q.wordId);
    if (rec.firstTry === false) wrong[q.wordId] = true;
  });
  return seen.filter((id) => !wrong[id]).map((id) => {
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
    // 本地演示只有一份班级档案；班级名以 CLASS 为准，避免用户对象里写死
    const klass = (state.classes && state.classes[0]) || state.classInfo || null;
    state.classInfo = klass;
    state.user.className = klass ? klass.name : (Number(role) === 1 ? '未加入班级' : '尚未接管班级');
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

/** 登录页角色卡（P01）：只给角色展示信息，不下发任何测试凭据 */
function getRoleOptions() {
  return request(() => ({ roles: users.ROLE_OPTIONS }), { latency: false });
}

/* ---------------- 账号登录（线上形态，PRD F1.1） ----------------
 * 三个方法在云端模式下统一转发给云函数 pe-api：
 *   loginByPassword → 账号 + 口令校验，签发 7 天令牌
 *   loginByWx       → 用云函数上下文里的 openid 找已绑定账号
 *   bindWx          → 登录后把当前微信绑定到当前账号
 * 本地演示模式没有账号库，直接给出提示，避免出现「看似登录成功」的假象。
 */

function loginByPassword() {
  return request(() => {
    throw bizError(2001, '本地演示模式不支持账号登录，请使用绑定码登录');
  }, { latency: false });
}

function loginByWx() {
  return request(() => {
    throw bizError(2001, '本地演示模式不支持微信登录，请使用绑定码登录');
  }, { latency: false });
}

function bindWx() {
  return request(() => ({ wxBound: false }), { latency: false });
}

/**
 * 保存微信头像地址（PRD F1.1 头像显示）
 *
 * @param {{url:string}} payload
 *   url 支持 cloud://（云存储 fileID）、https://（外链）与 wxfile://（本地临时文件，仅演示可用）；
 *   传空串表示清除，回到「姓名首字」头像。
 * @returns {{avatarUrl:string, user:object}}
 *
 * 约定：只有**绑定过微信**的账号才允许设置微信头像；未绑定时服务端同样拒绝（1002），
 * 页面据此保持首字母头像不变。
 */
function saveAvatar(payload) {
  const raw = payload && payload.url;
  return request((state) => {
    if (!state.user) throw bizError(3001, '请先登录');
    const url = String(raw === undefined || raw === null ? '' : raw).trim();
    // 先校验格式（与绑定状态无关），再判断是否绑定微信，错误码才不会被「未绑定」掩盖
    const schemeOk = !url
      || url.indexOf('https://') === 0
      || url.indexOf('cloud://') === 0
      || url.indexOf('wxfile://') === 0;
    if (!schemeOk) throw bizError(1001, '头像地址格式不正确');
    if (url.length > 512) throw bizError(1001, '头像地址过长');
    // 未绑定微信只能用首字母头像：避免出现「头像来自微信、账号却没绑微信」的错位
    if (!state.user.wxBound) throw bizError(1002, '请先绑定微信，再使用微信头像');
    state.user.avatarUrl = url;
    store.save();
    return { avatarUrl: url, user: state.user };
  });
}

/** 注册（线上形态）：校验 → 建号 → 直接签发令牌，返回结构与登录一致 */
function register() {
  return request(() => {
    throw bizError(2001, '本地演示模式不支持注册，请使用云端模式');
  }, { latency: false });
}

/** 刷新访问令牌（线上由云函数分发；本地演示无令牌体系） */
function refreshToken() {
  return request(() => {
    throw bizError(2001, '本地演示模式无需刷新令牌');
  }, { latency: false });
}

/** 标记站内通知已读；不传 ids 表示全部已读 */
function markNotificationsRead(payload) {
  const ids = (payload && payload.ids) || null;
  return request((state) => {
    const me = ownerId(state) || state.user.id;
    let updated = 0;
    (state.notifications || []).forEach((n) => {
      if (ids && ids.indexOf(n.id) < 0) return;
      // 只标记「发给当前角色 + 当前归属人」的通知，不能把别人的消息置为已读
      if (n.to && n.to !== state.user.role) return;
      if (n.user && n.user !== me) return;
      if (!n.read) {
        n.read = true;
        updated += 1;
      }
    });
    store.save();
    return {
      updated,
      unread: notificationsOf(state, state.user.role).filter((n) => !n.read).length
    };
  });
}

/** 注册页查询用户名 / 邮箱是否可用 */
function checkAvailability() {
  return request(() => {
    throw bizError(2001, '本地演示模式不支持账号检查');
  }, { latency: false });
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

function getProfile() {
  return request((state) => {
    const stats = buildStats(state);
    return {
      user: Object.assign({}, state.user, { streak: stats.streak }),
      roleLabel: ROLE_LABEL[state.user.role],
      stats,
      wrongTotal: stats.wrongTotal,
      wordTotal: published(state).length,
      pendingWords: state.words.filter((w) => w.status === 0).length,
      classCount: state.classInfo ? state.classInfo.studentCount || 0 : 0,
      className: state.classInfo ? state.classInfo.name : '未加入班级',
      configVersion: state.config.version,
      levelCount: LEVELS.length,
      notifications: notificationsOf(state, state.user.role).slice(0, 10),
      unread: notificationsOf(state, state.user.role).filter((n) => !n.read).length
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

/**
 * 词表
 *
 * 传 ids 时只返回这些词（首页星云点词进学词页用）：不按级别取全量、不按掌握状态重排，
 * 顺序与传入一致 —— 否则「学词页只显示星云里的词」这条就守不住。
 *
 * v1.9.32：筛选（state / freq）已从本接口移除，改由 searchWords 只作用于查词结果；
 * 学词列表永远返回该级别（或 ids）的全量，不受查词浮层里的筛选影响。
 */
function listWords(payload) {
  // v1.9.32：状态 / 词频筛选已收口到查词浮层（searchWords），学词列表只按级别 / scope / ids 取数，
  // 不再接受筛选参数 —— 避免「查词筛选顺手把学词列表也筛了」。
  const { level, scope, ids } = payload || {};
  const wants = Array.isArray(ids) ? ids.map((x) => String(x)).filter(Boolean) : [];
  return request((state) => {
    const now = Date.now();
    const lv = Number(level) || state.user.level;
    const { page: p, size: s } = pageParams(payload, 20);

    let all;
    if (wants.length) {
      const map = {};
      published(state).forEach((w) => { map[w.id] = w; });
      all = wants.map((id) => map[id]).filter(Boolean);
    } else {
      all = published(state).filter((w) => w.level === lv);
    }

    if (scope === 'todo') all = all.filter((w) => stateOf(state, w.id, now).state !== 3);
    if (scope === 'mastered') all = all.filter((w) => stateOf(state, w.id, now).state === 3);

    // 排序：待学 → 待复习 → 已掌握（取消掌握的词会自动回到列表前部）
    // 指定 id 时保留传入顺序，不打乱星云的展示次序
    if (!wants.length) {
      all = all.slice().sort((a, b) => {
        const diff = stateOf(state, a.id, now).state - stateOf(state, b.id, now).state;
        if (diff !== 0) return diff;
        return a.id < b.id ? -1 : 1;
      });
    }

    const slice = all.slice((p - 1) * s, p * s);
    return {
      list: slice.map((w) => wordView(state, w, now)),
      total: all.length,
      page: p,
      size: s,
      level: wants.length ? 0 : lv,
      levelName: wants.length ? '单词星云' : ((LEVELS.find((x) => x.level === lv) || {}).title || ''),
      scoped: !!wants.length,
      // 与「已掌握」列表同口径：不再按当前级别截断，掌握过的都算
      masteredTotal: published(state).filter((w) => stateOf(state, w.id, now).state === 3).length
    };
  });
}

/**
 * 已掌握单词列表（P03 悬浮按钮）
 *
 * v1.9.26：不再按「学生当前级别」截断。分级测试允许考到「当前级别 + 1」，
 * 未完成测试里一键掌握的高等级词如果被 cap 过滤掉，就会出现「掌握了但列表里没有」，
 * 学生也无法在那里撤销。现在只要 state=3 就展示，level 参数仍可按级别筛选。
 */
function listMasteredWords(payload) {
  const lv = (payload && payload.level) || 0;
  return request((state) => {
    const now = Date.now();
    const list = published(state)
      .filter((w) => (!lv || w.level === Number(lv)))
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

/**
 * 一键掌握（PRD F3.2 v1.9.13）
 *
 * 把词直接标记为已掌握，并（可选）把本次会话里这个词**还没作答**的题移除：
 * 掌握之后没必要再测，移掉才能让「本次测试」的题量与结算口径保持一致；
 * 已作答的题保留，不影响正确率统计。
 */
function masterWord(payload) {
  const p = payload || {};
  return request((state) => {
    const w = findWord(state, p.wordId || p.id);
    if (!w) throw bizError(1002, '词汇不存在或已停用');
    const now = Date.now();
    const st = stateOf(state, w.id, now);
    if (st.state === 3) throw bizError(1001, '该词已是已掌握状态');

    review.markMastered(st, now);
    syncWrong(state, w.id, null, true);

    // 本次会话里这个词还没答的题：直接移除（不记为答错，也不记为跳过）
    let removed = 0;
    let session = null;
    if (p.sessionId) {
      const s = state.sessions.find((x) => x.id === p.sessionId);
      if (s && s.status === 1) {
        const keep = [];
        (s.questions || []).forEach((q) => {
          const answered = s.attempts && s.attempts[q.id];
          if (q.wordId === w.id && !answered) {
            removed += 1;
            return;
          }
          keep.push(q);
        });
        s.questions = keep;
        // 记下「本轮直接掌握」的词：结算时这些词的题整题排除（哪怕它已经作答过），
        // 与「靠复习节奏在答题中自然掌握」区分开 —— 后者仍要计入正确率。
        if (!s.masteredWordIds) s.masteredWordIds = {};
        s.masteredWordIds[w.id] = true;
        session = s;
      }
    }

    store.save();
    const out = {
      id: w.id,
      word: w.word,
      cn: w.cn,
      level: w.level,
      state: 3,
      stateText: '已掌握',
      masteredAt: st.masteredAt,
      removed,
      pendingNew: published(state).filter((x) => x.level <= studentLevel(state) && stateOf(state, x.id).state !== 3).length
    };
    if (session) {
      out.session = {
        sessionId: session.id,
        total: session.questions.length,
        questions: stripQuestions(session.questions),
        summary: sessionSummary(session)
      };
    }
    return out;
  });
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
    // 重新参与分级测试：把重置时间点记下来，之前的分级测试作答不再算「已练过」
    st.quizResetAt = Date.now();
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
/**
 * 查词（design.md 6.1）
 *
 * v1.9.32：状态 / 词频筛选只作用于**本次搜索结果**，不碰学词列表与预览词表。
 *   state = learn（未学习 + 学习中）/ review / mastered；freq = high / mid / low；
 *   非法值按「不筛选」处理。filterCounts / baseTotal 在筛选之前统计，
 *   所以胶囊上的数字始终是「这批结果里选它会有多少条」。
 */
function searchWords(payload) {
  const keyword = String((payload && payload.keyword) || '').trim();
  const rawState = payload && payload.state;
  const rawFreq = payload && payload.freq;
  const stateFilter = ['learn', 'review', 'mastered'].indexOf(rawState) >= 0 ? rawState : '';
  const freqFilter = ['high', 'mid', 'low'].indexOf(rawFreq) >= 0 ? rawFreq : '';
  const EMPTY = { all: 0, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 };
  return request((state) => {
    if (!keyword) {
      return {
        list: [],
        total: 0,
        baseTotal: 0,
        filterCounts: Object.assign({}, EMPTY),
        appliedFilters: { state: '', freq: '' },
        keyword: ''
      };
    }
    const now = Date.now();
    const cap = studentLevel(state);
    const kw = keyword.toLowerCase();
    const matched = published(state)
      .filter((w) => w.level <= cap + 1 && (w.word.toLowerCase().indexOf(kw) >= 0 || w.cn.indexOf(keyword) >= 0));

    // 计数口径：这批搜索结果在「筛选之前」的分布
    const counts = Object.assign({}, EMPTY, { all: matched.length });
    matched.forEach((w) => {
      const st = stateOf(state, w.id, now).state;
      if (st === 3) counts.mastered += 1;
      else if (st === 2) counts.review += 1;
      else counts.learn += 1;
      if (counts[w.freq] !== undefined) counts[w.freq] += 1;
    });

    let list = matched;
    if (stateFilter === 'learn') list = list.filter((w) => stateOf(state, w.id, now).state <= 1);
    if (stateFilter === 'review') list = list.filter((w) => stateOf(state, w.id, now).state === 2);
    if (stateFilter === 'mastered') list = list.filter((w) => stateOf(state, w.id, now).state === 3);
    if (freqFilter) list = list.filter((w) => w.freq === freqFilter);

    const total = list.length;
    return {
      // 列表最多展示 20 条，total 仍是筛选后的真实条数，供汇总行使用
      list: list.slice(0, 20).map((w) => {
        const st = stateOf(state, w.id, now);
        return {
          id: w.id,
          word: w.word,
          cn: w.cn,
          pos: w.pos,
          us: w.us,
          level: w.level,
          freq: w.freq,
          state: st.state,
          stateText: review.label(st, now).stateText
        };
      }),
      total,
      baseTotal: matched.length,
      filterCounts: counts,
      appliedFilters: { state: stateFilter, freq: freqFilter },
      keyword
    };
  }, { latency: false });
}

function getWordDetail(payload) {
  const id = payload && payload.id;
  return request((state) => {
    const w = findWord(state, id);
    if (!w) throw bizError(1002, '词汇不存在或已停用');
    const now = Date.now();
    const diff = levelUtil.estimateDiff(w.word, w.freq);
    // 与学词页同一套视图：状态文案、复习进度、下次复习时间都在 wordView 里，
    // 首页星云的单词卡直接用这份数据，保证与学词页看到的信息一致。
    return Object.assign(wordView(state, w, now), {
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

/* ============================ 分级测试：按组轮转 ============================ */

/**
 * 分级测试的作答历史：wordId → 最近一次被作答的时间
 *
 * 只看 source === 'quiz' 的记录。训练、复习、错题重练都不该影响分级测试的进度，
 * 否则学生在错题本里练了几个词，本级别的「下一组」就会莫名其妙跳过去。
 */
function quizHistory(state) {
  const map = {};
  (state.answers || []).forEach((a) => {
    if (!a || a.source !== 'quiz' || !a.wordId) return;
    const t = Number(a.time) || 0;
    // 撤销过掌握的词会记一个 quizResetAt：之前的作答不再算「已练过」，它就重新排队参与测试
    const resetAt = (state.wordStates[a.wordId] || {}).quizResetAt || 0;
    if (t <= resetAt) return;
    if (!map[a.wordId] || t > map[a.wordId]) map[a.wordId] = t;
  });
  return map;
}

/** 稳定序：级别 → 词 id。同一进度下必须组出同一批词，不能依赖数组插入顺序 */
function stableWords(list) {
  return list.slice().sort((a, b) => {
    if (a.level !== b.level) return a.level - b.level;
    return String(a.id) < String(b.id) ? -1 : (String(a.id) > String(b.id) ? 1 : 0);
  });
}

/**
 * 组卷排序：没作答过的排最前，作答过的按「最久没做」由远到近
 *
 * 这样每开一轮新测试，取的自然是「下一组没做过的词」；
 * 整个级别都做过一遍之后，自动退化成「最久没练的优先」的复习轮转，不会卡死也不会一直重复同一批。
 * 同一时刻并列时，未掌握的优先，再按稳定序，保证结果可复现。
 */
function quizOrder(list, hist, state) {
  const at = (w) => (hist[w.id] ? hist[w.id] : 0);
  return stableWords(list).sort((a, b) => {
    const ha = at(a);
    const hb = at(b);
    const fa = ha ? 1 : 0;
    const fb = hb ? 1 : 0;
    if (fa !== fb) return fa - fb;          // 从没做过 → 前排
    if (ha && hb && ha !== hb) return ha - hb; // 都做过 → 早做的先补
    const ma = (state.wordStates[a.id] || {}).state === 3 ? 1 : 0;
    const mb = (state.wordStates[b.id] || {}).state === 3 ? 1 : 0;
    return ma - mb;                         // 未掌握的优先
  });
}

/**
 * 本级进度：给页面说明「现在是第几组、还剩多少没做」
 *
 * 组号按「已作答词数 / 每组词数」递推，不按数组下标找 ——
 * 组卷时已掌握的词会被排到后面，用下标算会出现「明明做了 5 个却显示第 1 组」。
 */
function quizProgress(pool, hist, count) {
  const total = pool.length;
  const fresh = pool.filter((w) => !hist[w.id]).length;
  const answered = total - fresh;
  const per = count || 1;
  const groups = Math.max(1, Math.ceil(total / per));
  const group = Math.min(groups, Math.floor(answered / per) + 1);
  return {
    total,
    count: count || 0,
    answered,
    fresh,
    groups,
    group,
    // 本级为空时不算「练完一轮」，由 note 说明原因
    exhausted: total > 0 && fresh === 0
  };
}

function quizStart(payload) {
  return request((state) => {
    const cap = studentLevel(state);
    const asked = Number(payload && payload.level) || cap;
    // 分级测试测「选中的等级」，不再一律夹到学生当前级别。
    // 解锁范围仍是「当前级别 + 1」（与首页 locked 规则一致），越界的请求回落到当前级别，
    // 防止前端传个 6 就绕过锁定。
    const level = asked >= 1 && asked <= cap + 1 ? asked : cap;
    const count = Number(payload && payload.count) || state.rules.quizCount;
    const all = published(state);
    if (!all.length) throw bizError(1002, '题库不足，请联系老师');

    // 按「没作答过的优先 → 最久没作答的优先」组卷：每轮自然落到下一组词，
    // 整个级别练过一遍后自动轮转复习，不会每次都重复上一轮的同一批题。
    const hist = quizHistory(state);

    // 已掌握的词不再出现在分级测试里（一键掌握与按复习节奏掌握同等对待）
    const mastered = (w) => (state.wordStates[w.id] || {}).state === 3;
    const sameAll = all.filter((w) => w.level === level);
    const same = sameAll.filter((w) => !mastered(w));
    let picked = [];
    let note = '';
    const poolCount = same.length;

    // 只要本级还有没练过的词，本轮就只出新词（宁可这一轮短一点），
    // 不能为了凑满题量把刚做过的词再塞回来 —— 那正是「每次都考同一批」的来源。
    const freshInLevel = same.filter((w) => !hist[w.id]).length;
    const take = freshInLevel > 0 ? Math.min(count, freshInLevel) : count;

    if (same.length >= take) {
      picked = quizOrder(same, hist, state).slice(0, take);
    } else {
      // 本级词量不足时不直接报错：按级别由近到远补足（同级仍排最前）。
      // 线上老库曾只灌了 7 个种子词，学生恰好停在小词量级别时整条测试都进不去。
      const others = all
        .filter((w) => w.level !== level && !mastered(w))
        .sort((a, b) => Math.abs(a.level - level) - Math.abs(b.level - level) || a.level - b.level);
      if (same.length + others.length < count) throw bizError(1002, '题库不足，请联系老师');
      picked = quizOrder(same, hist, state).concat(quizOrder(others, hist, state)).slice(0, count);
      note = (sameAll.length && !same.length)
        ? '本级 ' + sameAll.length + ' 个词已全部掌握，本次用相邻级别出题'
        : '本级只有 ' + poolCount + ' 个词，已按就近级别补足';
    }

    // 题量按实际取到的词数算：尾部那一组可能不足 count 个（全级只剩 2 个新词就是 6 道题）
    // 干扰项必须来自「本级全量」而不是本轮 picked：只考 1 个词时也要凑满 4 个选项（v1.9.26）
    const distractorPool = sameAll.length >= 4 ? sameAll : all;
    const questions = question.buildSet(picked, picked.length, distractorPool);
    if (!questions.length) throw bizError(1002, '题库不足，请联系老师');
    const session = startSession(state, 'quiz', level, questions, { level });
    store.save();
    return {
      sessionId: session.id,
      total: questions.length,
      level,
      note,
      poolCount,
      // 本级进度：第几组 / 共几组、已作答多少词、还剩多少没做过
      progress: Object.assign(quizProgress(same, hist, count), { picked: picked.length }),
      questions: stripQuestions(questions)
    };
  });
}

/** 会话的逐题状态摘要（续做 / 跳过题目后重建流程都用它） */
function sessionSummary(session) {
  const attempts = (session && session.attempts) || {};
  const summary = {};
  Object.keys(attempts).forEach((qid) => {
    const rec = attempts[qid];
    summary[qid] = {
      resolved: !!rec.resolved,
      everWrong: !!rec.everWrong,
      remedialDone: !!rec.remedialDone
    };
  });
  return summary;
}

function quizResume(payload) {
  const level = Number(payload && payload.level) || 0;
  return request((state) => {
    // 只恢复「这个等级」的会话：切到 5 级再点继续，不能把 4 级的题带过来
    const session = activeSession(state, 'quiz', level);
    if (!session) {
      const other = activeSession(state, 'quiz');
      return { session: null, level, sessionLevel: other ? other.level : 0 };
    }
    const summary = sessionSummary(session);
    return {
      session: {
        sessionId: session.id,
        level: session.level,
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
      return Object.assign({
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
      }, answerDetail(q));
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
      // 听力题没有 wordId：只统计作答，不改动单词的复习/掌握状态（PRD F3.6）
      if (q.wordId) {
        // 本次练习里这个词已经错过（哪怕这一题是第一次答对），只记录练习、不推进复习
        reviewResult = applyCorrect(state, q.wordId, !session.wordWronged[q.wordId]);
      }
      if (inRemedial) rec.remedialDone = true;
      else rec.resolved = true;
    } else {
      rec.everWrong = true;
      if (q.wordId) {
        session.wordWronged[q.wordId] = true;
        if (firstAttempt) applyWrong(state, q.wordId, q.type);
      } else if (q.type === 3 && firstAttempt) {
        // 听力题：只入错题本，不改单词复习进度（v1.9.34）
        recordListenWrong(state, q);
      }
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
    if (firstAttempt) logAnswer(state, session, q, isCorrect, duration, answer);

    if (session.mode === 'train' && session.planId) {
      const plan = state.plans.find((p) => p.id === session.planId);
      if (plan && plan.status === 0) plan.status = 1;
    }
    store.save();

    return Object.assign({
      isCorrect,
      duplicated: false,
      firstAttempt,
      everWrong: !!rec.everWrong,
      attempt: rec.attempts,
      correctAnswer: q.answerText,
      correctOptionId: q.answer,
      wordId: q.wordId,
      review: reviewResult,
      card: isCorrect && q.wordId ? wordCardOf(state, q.wordId) : null
    }, isCorrect || rec.attempts >= 2 ? answerDetail(q) : { script: '', cnScript: '', explain: '', lines: [] });
  });
}

function finishSession(payload) {
  const sessionId = payload && payload.sessionId;
  return request((state) => {
    const session = state.sessions.find((s) => s.id === sessionId);
    if (!session) throw bizError(1002, '会话已失效');
    if (session.status !== 1) throw bizError(1002, '本次练习已结束，请勿重复提交');
    /**
     * 正确率口径（v1.9.28 重定）
     *
     * 分母 = 本轮仍然有效的题：**单词已掌握（state=3）的题整题排除**，不计入分母也不计入分子。
     *   · 测试中途「一键掌握」的词，未作答的题在 masterWord 里已被摘掉；
     *   · 已作答后才被掌握的词，题还留在会话里，如果照算就会让「已经掌握的词」继续拉低/抬高正确率；
     *   · 旧会话 / 多实例缓存不一致时，新测试也可能带上已掌握的词 —— 结算时统一按当前状态再筛一次。
     * 分子 = 这些有效题里「第一次作答就正确」的题数（补答、重练不计入）。
     */
    const now = Date.now();
    const directMastered = session.masteredWordIds || {};
    /**
     * 这一题要不要从正确率里排除：
     *   1. 本轮用「一键掌握」直接标掉的词（masterWord 记在 session.masteredWordIds）；
     *   2. 测试开始前就已经掌握的词（旧会话 / 缓存不一致时可能混进新测试）。
     * 注意：靠答题完成复习节奏、在测试过程中自然变成已掌握的词**不排除** ——
     * 那正是这次测试测出来的结果，排掉会把正确率算低。
     */
    const isExcludedQ = (q) => {
      if (!q || !q.wordId) return false;
      if (directMastered[q.wordId]) return true;
      const st = state.wordStates[q.wordId];
      return !!(st && st.state === 3 && st.masteredAt && st.masteredAt <= (session.startTime || 0));
    };
    const effective = session.questions.filter((q) => !isExcludedQ(q));
    const masteredSkipped = session.questions.length - effective.length;
    const total = effective.length;

    const attempts = session.attempts || {};
    const ids = effective.map((q) => q.id);
    const answeredCount = ids.filter((id) => attempts[id]).length;
    const correctCount = ids.filter((id) => attempts[id] && attempts[id].firstTry === true).length;
    const wrongQuestions = ids.filter((id) => attempts[id] && attempts[id].firstTry === false).length;
    const rate = total ? correctCount / total : 0;
    const wrongList = sessionWords(state, Object.assign({}, session, { questions: effective }));
    const correctList = sessionCorrectWords(state, session, effective);

    /**
     * 听力专练的「题」清单（v1.9.33）
     *
     * 听力题没有 wordId，用不了上面的单词清单；但完成页同样需要「答对 / 答错」两份清单，
     * 所以按题汇总题型、题干与正确答案，口径与单词清单一致：
     * 一题只要首次答错就进「答错」，作答过且首次答对才进「答对」，未作答两边都不出现。
     */
    const listenQuestions = effective.filter((q) => q.type === 3);
    const listenBrief = (q) => {
      const idx = (q.options || []).findIndex((o) => o.id === q.answer);
      return {
        id: q.id,
        subtype: q.subtype || '',
        subtypeLabel: q.subtypeLabel || '听音题',
        stageLabel: q.stageLabel || '',
        level: q.level || 0,
        difficultyLabel: q.difficultyLabel || '',
        stem: q.stem || '',
        // 与教师端听力题库同一套展示：题号 / 题干 / 朗读内容 / 级别 · 难度 · 答案
        audioText: q.audioText || '',
        answerText: q.answerText || '',
        answerLetter: idx >= 0 ? 'ABCD'.charAt(idx) : ''
      };
    };
    const listenWrongList = listenQuestions
      .filter((q) => attempts[q.id] && attempts[q.id].firstTry === false)
      .map(listenBrief);
    const listenCorrectList = listenQuestions
      .filter((q) => attempts[q.id] && attempts[q.id].firstTry === true)
      .map(listenBrief);
    session.status = 2;
    session.finishTime = Date.now();

    let oldLevel = state.user.level;
    let newLevel = oldLevel;
    let upgraded = false;

    if (session.mode === 'quiz') {
      // 通过本级测试解锁下一级。等级不再固定等于当前级别（可以选择已解锁的下一级来测），
      // 所以升级目标取「当前级别 + 1」与「本次测试等级」的较大值 ——
      // 测 3 级通过 → 4；测 4 级通过 → 4（已到），不会因为测了低级别反而卡住。
      if (rate >= state.rules.upgradeLine) {
        const target = Math.min(6, Math.max(oldLevel + 1, Number(session.level) || oldLevel));
        if (target > oldLevel) {
          newLevel = target;
          upgraded = true;
          state.user.level = newLevel;
        }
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
      wrongCount: wrongQuestions,
      answeredCount,
      // 因单词已掌握而排除的题数：结果页据此说明「这些题不计入正确率」
      masteredSkipped,
      incomplete: answeredCount < total,
      rate,
      durationSec: Math.max(1, Math.round((Date.now() - session.startTime) / 1000)),
      oldLevel,
      newLevel,
      upgraded,
      wrongList,
      // 结果页两个清单：答错的词 / 答对的词（听力题没有 wordId，两张清单都为空）
      correctList,
      // 听力专练完成页的两份清单：按「题」汇总（题型 / 题干 / 正确答案）
      listenWrongList,
      listenCorrectList,
      stats
    };
  });
}

/* ============================ F4 错题 ============================ */

/**
 * 错题列表
 *
 * v1.9.35 起支持二级筛选：
 *   types   —— 一次选多个题型（「翻译」= [1, 4]，中→英 + 英→中 合并成一个入口）
 *   subtype —— 听力子题型（word / meaning / …），只在 type=3 时有意义
 * 老记录没有存 subtype，用题型中文名反查兜底，避免历史错题被筛掉。
 */
function wrongList(payload) {
  const { mastered, type, types, subtype, wordId } = payload || {};
  return request((state) => {
    let list = state.wrongWords.slice();
    if (mastered === 0 || mastered === 1) list = list.filter((x) => x.mastered === mastered);
    const wantTypes = Array.isArray(types) && types.length
      ? types.map(Number).filter((x) => !!x)
      : (type ? [Number(type)] : []);
    if (wantTypes.length) list = list.filter((x) => wantTypes.indexOf(x.type) >= 0);

    const sub = String(subtype || '');
    if (sub) {
      const subLabel = question.listenSubtypeLabel(sub);
      list = list.filter((x) => (x.subtype ? x.subtype === sub : (!x.subtype && !!subLabel && x.subtypeLabel === subLabel)));
    }
    if (wordId) list = list.filter((x) => x.wordId === wordId);

    const items = list.map((x) => {
      const w = findWord(state, x.wordId);
      // 听力错题用题目快照展示：没有单词库条目，但答案词 / 释义 / 题干都在记录里（v1.9.34）
      const isListen = !w && !!x.listen;
      return {
        id: x.id,
        wordId: x.wordId,
        word: w ? w.word : (x.word || '—'),
        cn: w ? w.cn : (x.cn || ''),
        pos: w ? w.pos : '',
        us: w ? w.us : '',
        level: w ? w.level : (x.level || 0),
        audio: w ? w.audio : '',
        isListen,
        stem: isListen ? (x.stem || '') : '',
        subtype: isListen ? (x.subtype || '') : '',
        subtypeLabel: isListen ? (x.subtypeLabel || '') : '',
        retryable: !!w,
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
    // 可重练的只有「能对上单词库」的错题；听力错题只在列表里展示（v1.9.34）
    const retryable = items.filter((x) => x.retryable && !x.mastered).length;
    return {
      list: items,
      total,
      unmastered,
      retryable,
      masteredTotal: total - unmastered,
      // 听力二级筛选项：由内置听力题库提供，页面不写死（v1.9.35）
      listenSubtypes: question.listenSubtypes()
    };
  });
}

function retryWrong(payload) {
  return request((state) => {
    let ids = (payload && payload.wordIds) || [];
    if (!ids.length) {
      // 听力错题没有单词库条目，不参与「按词重练」的排序
      ids = trainUtil.rank(wrongUnmastered(state)
        .filter((x) => findWord(state, x.wordId))
        .map((x) => Object.assign({}, x, {
          lastWrongTime: x.lastWrongTime
        })), {
        wrongCoef: state.rules.trainWeight.wrong,
        decayCoef: state.rules.trainWeight.decay,
        decayDays: state.rules.decayDays,
        limit: state.rules.trainMax
      }).map((x) => x.wordId);
    }
    const words = ids.map((id) => findWord(state, id)).filter(Boolean);
    if (!words.length) {
      throw bizError(1002, ids.length ? '听力错题请在听力专练中继续巩固' : '暂无未掌握错题');
    }
    // 只重练 1~2 个错词时，选项也要凑满 4 个：干扰项从整库取
    const questions = question.buildForWords(words, published(state));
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

    const questions = question.buildForWords(words, published(state));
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
    // 说明书 6.5 第 5 步：方案生成后推送站内通知
    pushNotification(state, {
      key: 'NP' + plan.id,
      type: 'train',
      title: '今日训练已生成',
      desc: '为你准备了 ' + questions.length + ' 道针对性练习',
      to: 1,
      user: ownerId(state)
    });
    pushAudit(state, { action: 'PLAN', detail: plan.type + ' / ' + words.length + ' 词 / ' + questions.length + ' 题' });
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
    // 学情报告只对教师 / 家长开放（v1.9.29）：学生端不再提供入口，接口也直接拒绝
    const role = Number((payload && payload.role) || (state.user && state.user.role) || 0);
    if (role === 1) throw bizError(3002, '学情报告仅教师和家长可查看');
    const stats = buildStats(state);
    const list7 = answersInRange(state, state.rules.reportRange);
    if (!list7.length) throw bizError(1002, '本周还没有练习记录');
    const trend = buildTrend(state, state.rules.reportRange);
    // 报告归属：家长看的是孩子的数据，不能落在家长自己的 UserID 上
    const dataOwner = ownerId(state) || state.user.id;
    const studentName = state.user.role === 3 ? state.user.childName : state.user.name;

    // 按天落一份报告快照（REPORT 表，说明书 8-8；统计字段为只读快照）
    const endKey = fmt.dateKey(Date.now());
    const startKey = fmt.dateKey(Date.now() - (state.rules.reportRange - 1) * DAY);
    const reportId = 'R' + endKey.replace(/-/g, '') + String(dataOwner).slice(-4);
    const reports = state.reports || (state.reports = []);

    // 说明书 7.5 第 5 步：与上一份报告比较进度，下降也算预警（不只看绝对正确率）
    const prev = reports
      .filter((r) => r.userId === dataOwner && r.endDate < startKey)
      .sort((a, b) => (a.endDate < b.endDate ? 1 : -1))[0];
    const declining = !!(prev && stats.progress < prev.progress);
    const warned = (stats.sampleCount > 0 && stats.rate < state.rules.warningRate) || declining;
    const warning = warned ? 1 : 0;

    const snapshot = {
      id: reportId,
      userId: dataOwner,
      createTime: Date.now(),
      startDate: startKey,
      endDate: endKey,
      progress: stats.progress,
      masteredCount: stats.mastered,
      wrongTotal: stats.wrongTotal,
      abilityLevel: stats.ability,
      warning,
      level: stats.level,
      rate: Math.round(stats.rate * 10000) / 10000,
      sampleCount: stats.sampleCount
    };
    const hit = reports.findIndex((r) => r.id === reportId);
    if (hit >= 0) reports[hit] = snapshot;
    else reports.push(snapshot);

    // 预警时通知任课教师与家长（同一学生同一天只推一条，重复生成报告不叠加）
    if (warning) {
      const reason = declining
        ? '学习进度较上一周期下降'
        : '近 7 天正确率 ' + fmt.percent(stats.rate, 0);
      pushNotification(state, {
        key: 'NW' + endKey + dataOwner,
        type: 'warning',
        title: '学习预警：' + (studentName || ''),
        desc: reason + '，建议重点关注',
        to: 2
      });
      pushNotification(state, {
        key: 'NWP' + endKey + dataOwner,
        type: 'warning',
        title: '孩子学习预警',
        desc: reason + '，建议陪伴复习',
        to: 3,
        user: ownerId(state) || state.user.id
      });
    }

    pushAudit(state, {
      action: 'REPORT',
      detail: '进度 ' + stats.progress + '% / 正确率 ' + fmt.percent(stats.rate, 0) + (warning ? ' / 预警' : '')
    });
    store.save();

    return {
      userId: dataOwner,
      name: studentName,
      role,
      range: { start: fmt.dateKey(Date.now() - 6 * DAY), end: fmt.dateKey(Date.now()) },
      progress: stats.progress,
      masteredCount: stats.mastered,
      totalCount: stats.total,
      wrongTotal: stats.wrongTotal,
      abilityLevel: stats.ability,
      abilityName: stats.abilityName,
      warning,
      declining,
      prevProgress: prev ? prev.progress : null,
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

/**
 * 班级名册：云端由 store 按真实 USER/答题数据算好（state.classRoster），
 * 本地演示模式没有多用户，用当前学生档案的真实统计兜底。
 */
function rosterOf(state) {
  if (Array.isArray(state.classRoster)) return state.classRoster;
  if (!state.classInfo) return [];
  const stats = buildStats(state);
  const student = state.user && state.user.role === 1 ? state.user : (state.savedStudent || users.STUDENT);
  return [{
    id: ownerId(state) || student.id,
    name: student.name,
    level: stats.level,
    progress: Math.round(stats.progress),
    mastered: stats.mastered,
    wrong: stats.wrongTotal,
    ability: stats.ability,
    warning: stats.warning,
    rate: Math.round(stats.rate * 100) / 100,
    sampleCount: stats.sampleCount
  }];
}

/** 班级近 7 天趋势：云端取真实答题记录，本地用当前学生的答题记录兜底 */
function trendOf(state) {
  if (Array.isArray(state.classTrend)) return state.classTrend;
  return buildTrend(state, state.rules.reportRange).map((d) => ({ date: d.date, rate: d.rate }));
}

function classReport() {
  return request((state) => {
    const students = rosterOf(state);
    const info = state.classInfo;
    const n = students.length;
    const avgRate = n ? students.reduce((sum, s) => sum + (s.rate || 0), 0) / n : 0;
    const avgProgress = n ? students.reduce((sum, s) => sum + s.progress, 0) / n : 0;
    const warnings = students.filter((s) => s.warning).length;
    const levelDist = [1, 2, 3, 4, 5, 6].map((lv) => ({
      level: lv,
      count: students.filter((s) => s.level === lv).length
    }));
    return {
      // 教师尚未接管班级时也返回占位对象，页面据此展示引导文案
      classInfo: {
        id: info ? info.id : '',
        name: info ? info.name : '尚未接管班级',
        grade: info ? info.grade : '',
        teacherId: info ? info.teacherId : '',
        teacher: info ? info.teacher || '' : (state.user.name || ''),
        inviteCode: info ? info.inviteCode : '',
        studentCount: n
      },
      overview: {
        studentCount: n,
        sampleCount: n,
        avgRate,
        avgRateText: fmt.percent(avgRate, 0),
        avgProgress: Math.round(avgProgress),
        warnings,
        masteredTotal: students.reduce((sum, s) => sum + s.mastered, 0)
      },
      levelDist,
      trend: trendOf(state),
      students
    };
  });
}

function exportClass() {
  return request((state) => {
    const students = rosterOf(state);
    if (!students.length) throw bizError(1002, '班级里还没有学生，无法导出');
    const header = '姓名,级别,本级进度,掌握词数,未掌握错题,能力等级,预警';
    const rows = students.map((s) => [s.name, s.level, s.progress + '%', s.mastered, s.wrong, s.ability, s.warning ? '是' : '否'].join(','));
    const csv = [header].concat(rows).join('\n');
    const className = (state.classInfo && state.classInfo.name) || '未分班';
    return {
      fileName: className + '学情_' + fmt.dateKey(Date.now()) + '.csv',
      count: rows.length,
      csv,
      url: 'https://example.com/export/' + Date.now() + '?sign=mock24h',
      signed: true,
      expiresIn: '24 小时'
    };
  });
}

/* ============================ F2 词库管理 ============================ */

/* ============================ F2.1 内置题库 ============================ */

/**
 * 内置题库列表（教师端「内置题库」标签页）
 * 分组：一级按主题，二级按级别；每个词带 imported 标记，避免重复加入。
 * @param {{theme?:string, level?:number, keyword?:string, page?:number, size?:number}} payload
 */
function listBank(payload) {
  const p = payload || {};
  return request((state) => {
    const keyword = String(p.keyword || '').trim().toLowerCase();
    const theme = String(p.theme || '').trim();
    const level = p.level === undefined || p.level === '' || p.level === null ? 0 : Number(p.level);
    if (level && (level < 1 || level > 6)) throw bizError(1001, 'level 必须是 1～6');

    const own = {};
    state.words.forEach((w) => {
      own[String(w.word).toLowerCase()] = true;
    });

    let flat = bank.WORDS.map((w) => Object.assign({}, w, {
      imported: !!own[String(w.word).toLowerCase()],
      themeLabel: bank.themeLabel[w.theme] || '',
      freqLabel: FREQ_LABEL[w.freq] || '中频'
    }));

    // 主题 / 级别的计数互相排除「自身」筛选：
    //   选了 L2 时，主题胶囊显示「该主题下 L2 有几个词」，点进去不会得到空列表；
    //   同理选了主题后，级别胶囊显示的是该主题内的级别分布。
    const themeCount = {};
    const levelCount = {};
    flat.forEach((w) => {
      if (keyword && w.word.toLowerCase().indexOf(keyword) < 0 && w.cn.indexOf(keyword) < 0) return;
      if (!level || w.level === level) themeCount[w.theme] = (themeCount[w.theme] || 0) + 1;
      if (!theme || w.theme === theme) levelCount[w.level] = (levelCount[w.level] || 0) + 1;
    });
    const themeTotal = Object.keys(themeCount).reduce((sum, k) => sum + themeCount[k], 0);
    const levelTotal = Object.keys(levelCount).reduce((sum, k) => sum + levelCount[k], 0);

    if (theme) flat = flat.filter((w) => w.theme === theme);
    if (level) flat = flat.filter((w) => w.level === level);
    if (keyword) {
      flat = flat.filter((w) => w.word.toLowerCase().indexOf(keyword) >= 0 || w.cn.indexOf(keyword) >= 0);
    }

    // 固定 64 条的精选集，默认一次返回；显式传分页参数时按 K4 校验后切片
    const paged = p.page !== undefined || p.size !== undefined;
    const pg = paged ? pageParams(p, 50) : { page: 1, size: flat.length || 1 };
    const slice = paged ? flat.slice((pg.page - 1) * pg.size, pg.page * pg.size) : flat;

    const groups = bank.groupByTheme(slice).map((g) => ({
      key: g.key,
      label: g.label,
      desc: g.desc,
      icon: g.icon,
      count: g.count,
      importedCount: g.words.filter((w) => w.imported).length,
      words: g.words
    }));

    return {
      total: flat.length,
      importedTotal: flat.filter((w) => w.imported).length,
      freshTotal: flat.filter((w) => !w.imported).length,
      themes: bank.THEMES.map((t) => ({
        key: t.key,
        label: t.label,
        icon: t.icon,
        desc: t.desc,
        count: themeCount[t.key] || 0
      })),
      groups,
      levels: [1, 2, 3, 4, 5, 6].map((lv) => ({ level: lv, count: levelCount[lv] || 0 })),
      // 「全部」胶囊的计数：当前级别 / 关键词下的主题合计，以及当前主题 / 关键词下的级别合计
      themeTotal,
      levelTotal,
      page: pg.page,
      size: pg.size,
      hasMore: paged ? pg.page * pg.size < flat.length : false
    };
  });
}

/**
 * 批量加入班级词库（教师勾选后一键导入）
 * 规则：按单词小写去重；已存在的词跳过，不覆盖教师已维护的词条；导入即为已发布。
 * @param {{ids:string[]}} payload 题库词 id 列表
 * @throws {1001} 参数非法 / 未选词 / 超过 100 条
 */
function importBankWords(payload) {
  const ids = (payload && payload.ids) || [];
  return request((state) => {
    if (!Array.isArray(ids) || !ids.length) throw bizError(1001, '请先勾选要加入的单词');
    if (ids.length > 100) throw bizError(1001, '单次最多加入 100 个单词');

    const index = {};
    bank.WORDS.forEach((w) => {
      index[w.id] = w;
    });

    const own = {};
    state.words.forEach((w) => {
      own[String(w.word).toLowerCase()] = true;
    });

    const skipped = [];
    const failed = [];
    const added = [];
    const stamp = String(Date.now()).slice(-6);

    ids.forEach((id, i) => {
      const src = index[id];
      if (!src) {
        failed.push({ id, reason: '题库中不存在该词' });
        return;
      }
      const key = String(src.word).toLowerCase();
      if (own[key]) {
        skipped.push({ id, word: src.word, reason: '词库中已存在' });
        return;
      }

      const word = {
        id: 'W' + stamp + i,
        word: src.word,
        cn: src.cn,
        pos: src.pos,
        posLabel: src.posLabel,
        us: src.us,
        uk: src.uk,
        en: src.en,
        cnS: src.cnS,
        freq: src.freq,
        unit: src.unit,
        level: src.level,
        status: 1,
        roots: null,
        audio: '',
        createdAt: fmt.dateTime(Date.now()),
        submitter: state.user.name,
        source: 'bank',
        theme: src.theme
      };
      state.words.push(word);
      own[key] = true;
      added.push({ id: word.id, word: word.word, cn: word.cn, level: word.level });
    });

    if (added.length) {
      pushAudit(state, {
        action: 'BANK_IMPORT',
        detail: '内置题库导入 ' + added.length + ' 词（跳过 ' + skipped.length + '）'
      });
      store.save();
    }

    return {
      added: added.length,
      skipped: skipped.length,
      failed: failed.length,
      addedWords: added,
      skippedWords: skipped,
      failedItems: failed
    };
  });
}

/* ============================ F2.2 听力题库 ============================ */

/** 听力题库过滤参数归一化（题型 / 级别 / 难度 / 关键词），非法值抛 1001 */
function listenFilters(payload) {
  const p = payload || {};
  const subtype = String(p.subtype || '').trim();
  if (subtype && !listen.SUBTYPES.some((s) => s.key === subtype)) {
    throw bizError(1001, '题型不存在：' + subtype);
  }
  const rawLevel = p.level === undefined || p.level === null || p.level === '' ? 0 : Number(p.level);
  if (rawLevel && (!Number.isInteger(rawLevel) || rawLevel < 1 || rawLevel > 6)) {
    throw bizError(1001, 'level 必须是 1～6 的整数');
  }
  const rawDiff = p.difficulty === undefined || p.difficulty === null || p.difficulty === ''
    ? 0
    : Number(p.difficulty);
  if (rawDiff && [1, 2, 3].indexOf(rawDiff) < 0) {
    throw bizError(1001, 'difficulty 必须是 1～3 的整数');
  }
  return {
    subtype,
    level: rawLevel,
    difficulty: rawDiff,
    keyword: String(p.keyword || '').trim()
  };
}

/**
 * 题库试听用的音源：固定录音 fileID（对话题额外给逐句）
 *
 * 教师端题库要能直接试听，不能只显示文本 —— 与听力专练同一套录音，
 * 避免「题库里听的和学生练的不是一个声音」。映射缺失时给空串，页面退回 TTS。
 */
function listenItemAudio(item) {
  const isDialog = item.subtype === 'dialog';
  const audioSrc = fixedAudio(isDialog ? item.id + '-all.mp3' : item.id + '.mp3');
  const lines = isDialog
    ? question.dialogScript(item).map((l, i) => ({
        who: l.who,
        per: l.per,
        text: l.text,
        cn: l.cn,
        src: fixedAudio(item.id + '-' + (i + 1) + '.mp3')
      }))
    : [];
  return { audioSrc, lines };
}

/** 题库条目的展示形态：学生侧不含答案与解析，教师侧全量（PRD F2.2） */
function listenItemView(item, withAnswer) {
  const view = {
    id: item.id,
    subtype: item.subtype,
    subtypeLabel: item.subtypeLabel,
    kind: item.kind,
    level: item.level,
    difficulty: item.difficulty,
    difficultyLabel: item.difficultyLabel,
    theme: item.theme,
    themeLabel: item.themeLabel,
    audioText: item.audioText,
    stem: item.stem,
    word: item.word,
    phonetic: item.phonetic,
    options: item.options.map((o) => ({ letter: o.letter, text: o.text }))
  };
  if (withAnswer) {
    Object.assign(view, {
      answerText: item.answerText,
      answerLetter: item.answerLetter,
      script: item.script,
      cnScript: item.cnScript,
      explain: item.explain
    }, listenItemAudio(item));
  }
  return view;
}

/**
 * 听力题库列表（教师端「听力题库」标签页；学生端只取 meta 用作练习入口）
 * 分组：一级按题型（6 类），二级直接列题；另返回题型/难度/级别的题量用于筛选条。
 * @param {{subtype?:string, level?:number, difficulty?:number, keyword?:string, metaOnly?:boolean}} payload
 */
function listListenBank(payload) {
  const p = payload || {};
  return request((state) => {
    const f = listenFilters(p);
    const withAnswer = state.user.role === 2;

    const byLevel = listen.ITEMS
      .filter((x) => !f.level || x.level === f.level)
      .filter((x) => listen.match(x, f.keyword));

    const flat = byLevel
      .filter((x) => !f.subtype || x.subtype === f.subtype)
      .filter((x) => !f.difficulty || x.difficulty === f.difficulty);

    const groups = p.metaOnly ? [] : listen.SUBTYPES
      .map((s) => {
        const items = flat.filter((x) => x.subtype === s.key).map((x) => listenItemView(x, withAnswer));
        return {
          key: s.key,
          label: s.label,
          desc: s.desc,
          count: items.length,
          items
        };
      })
      .filter((g) => g.count > 0);

    return {
      level: f.level || studentLevel(state),
      total: listen.ITEMS.length,
      filtered: flat.length,
      subtypes: listen.SUBTYPES.map((s) => ({
        key: s.key,
        label: s.label,
        desc: s.desc,
        count: byLevel.filter((x) => x.subtype === s.key).length
      })),
      difficulties: [1, 2, 3].map((d) => ({
        value: d,
        label: listen.DIFFICULTY[d],
        count: byLevel.filter((x) => x.difficulty === d).length
      })),
      levels: [1, 2, 3, 4, 5, 6].map((lv) => ({
        level: lv,
        count: listen.ITEMS.filter((x) => x.level === lv).length
      })),
      groups,
      stats: listen.stats()
    };
  });
}

/**
 * 开始一次听力专练（PRD F3.6）
 * 抽题：本级 ±1 级优先 → 同题型 → 同难度；题量不足时逐级放宽，并在 note 里说明。
 * 已练过的题排到后面，避免连续两次练同一套。
 * @param {{count?:number, subtype?:string, difficulty?:number}} payload
 */
function listenStart(payload) {
  const p = payload || {};
  return request((state) => {
    const f = listenFilters(p);
    const count = p.count === undefined || p.count === null || p.count === ''
      ? 10
      : Number(p.count);
    if (!Number.isInteger(count) || count < 5 || count > 20) {
      throw bizError(1001, '一次听力专练 5～20 题');
    }

    const level = state.user.role === 2 ? 3 : studentLevel(state);
    const inLevel = (x) => x.level >= Math.max(1, level - 1) && x.level <= Math.min(6, level + 1);
    const bySub = (x) => !f.subtype || x.subtype === f.subtype;
    const byDiff = (x) => !f.difficulty || x.difficulty === f.difficulty;

    let note = '';
    let pool = listen.ITEMS.filter((x) => inLevel(x) && bySub(x) && byDiff(x));
    if (pool.length < count && f.subtype) {
      note = '本级同题型题量不足，已放宽难度与级别';
      pool = listen.ITEMS.filter((x) => bySub(x) && byDiff(x));
    }
    if (pool.length < count && f.difficulty) {
      note = '本级题量不足，已放宽难度条件';
      pool = listen.ITEMS.filter((x) => bySub(x));
    }
    if (pool.length < count) {
      note = note || '题库题量不足，已按级别就近抽取';
      pool = listen.ITEMS.slice();
    }
    if (!pool.length) throw bizError(1002, '听力题库暂无可用题目');

    const since = Date.now() - 7 * DAY;
    const seen = {};
    state.answers.forEach((a) => {
      if (a.time >= since && a.questionId) seen[a.questionId] = true;
    });
    const seed = Math.floor(Date.now() / DAY) + String(state.user.id || '').length;
    const weight = (x) => {
      let h = 0;
      const key = x.id + ':' + seed;
      for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) % 100000;
      return h;
    };
    const ordered = pool.slice().sort((a, b) => {
      const sa = seen[a.id] ? 1 : 0;
      const sb = seen[b.id] ? 1 : 0;
      if (sa !== sb) return sa - sb;
      const da = Math.abs(a.level - level);
      const db = Math.abs(b.level - level);
      if (da !== db) return da - db;
      if (a.difficulty !== b.difficulty) return a.difficulty - b.difficulty;
      return weight(a) - weight(b);
    });

    const take = Math.min(count, ordered.length);
    const picked = ordered.slice(0, take);
    const questions = question.buildListenSet(picked);
    const session = startSession(state, 'listen', level, questions, {
      level,
      subtype: f.subtype,
      difficulty: f.difficulty
    });
    store.save();
    return {
      sessionId: session.id,
      total: questions.length,
      level,
      subtype: f.subtype,
      difficulty: f.difficulty,
      subtypeLabel: f.subtype ? (listen.SUBTYPES.filter((s) => s.key === f.subtype)[0] || {}).label : '全部题型',
      difficultyLabel: f.difficulty ? listen.DIFFICULTY[f.difficulty] : '全部难度',
      note,
      questions: stripQuestions(questions)
    };
  });
}

/**
 * 教师端「我的词库」列表（v1.9.24 起支持级别筛选 + 字母排序）
 *
 * 筛选链：关键词 → 状态 → 级别；排序只认字母正序/倒序，其它值按原始顺序（新词在后）。
 * `levelCounts` 在「级别过滤之前」统计，于是每个级别胶囊显示的是「切过去会有多少词」，
 * 与关键词 / 状态联动；`levelTotal` 是当前关键词 + 状态下的总数。
 */
function listAllWords(payload) {
  const { keyword, level, status, sort } = payload || {};
  return request((state) => {
    let list = state.words.slice();
    if (keyword) {
      const k = String(keyword).toLowerCase();
      list = list.filter((w) => w.word.toLowerCase().indexOf(k) >= 0 || w.cn.indexOf(keyword) >= 0);
    }
    if (status !== '' && status !== undefined && status !== null && status !== -1) {
      list = list.filter((w) => w.status === Number(status));
    }

    // 级别计数要在级别过滤之前算，否则每个胶囊都只剩「当前级别」有数
    const levelTotal = list.length;
    const levelCounts = [1, 2, 3, 4, 5, 6].map((lv) => ({
      level: lv,
      count: list.filter((w) => w.level === lv).length
    }));

    if (level) list = list.filter((w) => w.level === Number(level));

    const dir = sort === 'alpha-asc' ? 1 : sort === 'alpha-desc' ? -1 : 0;
    if (dir) {
      list.sort((a, b) => {
        const x = String(a.word || '').toLowerCase();
        const y = String(b.word || '').toLowerCase();
        if (x === y) return 0;
        return (x < y ? -1 : 1) * dir;
      });
    }

    const STATUS_TEXT = { 0: '待审核', 1: '已发布', 2: '已驳回', 3: '已停用' };
    return {
      list: list.map((w) => Object.assign({}, w, {
        statusText: STATUS_TEXT[w.status],
        statusTag: w.status === 1 ? 'success' : w.status === 0 ? 'warn' : w.status === 2 ? 'danger' : 'mute',
        freqLabel: FREQ_LABEL[w.freq]
      })),
      total: list.length,
      levelTotal,
      levelCounts,
      sort: dir ? sort : '',
      pending: state.words.filter((w) => w.status === 0).length,
      published: state.words.filter((w) => w.status === 1).length
    };
  });
}

/**
 * 单词预览（学生端「学词」页左上角切换按钮进入，v1.9.30）
 *
 * 只读总览：全部**已发布**单词，可按关键词、级别筛选，按字母正 / 倒序排序。
 * 与教师端 listAllWords 的差别：不带审核状态（学生只看已发布）、每条带掌握状态与音标；
 * 级别计数同样在级别过滤之前统计 —— 切到 L3 之后仍能看到别的级别还有多少词。
 */
function previewWords(payload) {
  const { keyword, level, sort } = payload || {};
  const STATE_TAG = { 0: 'mute', 1: 'primary', 2: 'warn', 3: 'success' };
  return request((state) => {
    const now = Date.now();
    let list = published(state).slice();
    if (keyword) {
      const k = String(keyword).toLowerCase();
      list = list.filter((w) => String(w.word).toLowerCase().indexOf(k) >= 0
        || String(w.cn).indexOf(keyword) >= 0);
    }

    const levelTotal = list.length;
    const levelCounts = LEVELS.map((x) => ({
      level: x.level,
      count: list.filter((w) => w.level === x.level).length
    }));

    const lv = Number(level) || 0;
    if (lv) list = list.filter((w) => w.level === lv);

    const dir = sort === 'alpha-asc' ? 1 : sort === 'alpha-desc' ? -1 : 0;
    if (dir) {
      list.sort((a, b) => {
        const x = String(a.word || '').toLowerCase();
        const y = String(b.word || '').toLowerCase();
        if (x === y) return 0;
        return (x < y ? -1 : 1) * dir;
      });
    } else {
      // 默认顺序：级别升序 + 同级别按字母 —— 总览时先看低级别，词条顺序稳定可预期
      list.sort((a, b) => {
        if (a.level !== b.level) return a.level - b.level;
        const x = String(a.word || '').toLowerCase();
        const y = String(b.word || '').toLowerCase();
        if (x === y) return 0;
        return x < y ? -1 : 1;
      });
    }

    return {
      list: list.map((w) => {
        const st = stateOf(state, w.id, now);
        const info = review.label(st, now);
        return {
          id: w.id,
          word: w.word,
          cn: w.cn,
          pos: w.pos,
          posLabel: w.posLabel || '',
          us: w.us || '',
          unit: w.unit || '',
          level: w.level,
          freq: w.freq,
          freqLabel: FREQ_LABEL[w.freq] || '',
          state: st.state,
          stateText: info.stateText,
          stateTag: STATE_TAG[st.state] || 'mute'
        };
      }),
      total: list.length,
      levelTotal,
      levelCounts,
      level: lv,
      sort: dir ? sort : ''
    };
  });
}

function saveWord(payload) {
  return request((state) => {
    const p = payload || {};
    if (!p.word || !p.cn) throw bizError(1001, '单词与释义为必填项');
    // 说明书 4.5：^[A-Za-z][A-Za-z \-']{0,29}$ —— 必须以字母开头，不允许前导空格
    if (!/^[A-Za-z][A-Za-z \-']{0,29}$/.test(String(p.word).trim())) {
      throw bizError(1001, '单词须以字母开头，可含字母、空格、连字符与撇号，最长 30 个字符');
    }
    p.word = String(p.word).trim();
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
        // 说明书 4.5 第 5 步：驳回时通知提交人
        pushNotification(state, {
          key: 'NA' + w.id + '_' + Date.now(),
          type: 'audit',
          title: '词汇被驳回：' + w.word,
          desc: String(note).trim(),
          to: 2
        });
      }
      pushAudit(state, {
        action: action === 'pass' ? 'PUBLISH' : 'REJECT',
        detail: w.word + (action === 'reject' ? ' / ' + String(note).trim() : '')
      });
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

function getHome(payload) {
  return request((state) => {
    const stats = buildStats(state);
    const plan = state.plans.slice().sort((a, b) => b.createdAt - a.createdAt)[0];
    // 首页选中的等级（payload.level）：星云与「继续上次测试」都按这个等级取，
    // 不传时退回学生当前级别，保持原行为（首次进入 / 其他页面调用都走这条）
    const askLevel = Number(payload && payload.level) || 0;
    const viewLevel = askLevel > 0 && askLevel <= state.user.level + 1 ? askLevel : state.user.level;
    const quiz = activeSession(state, 'quiz', viewLevel);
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
    // 星云取词（design.md 4.10）：待复习优先 → 待学词补齐 → 本级其它词兜底，固定 10 个。
    // 以「当前选中等级」为准；该级词不足 10 个时才用相邻级别补齐，避免星云空着。
    const now = Date.now();
    const ownRows = published(state)
      .filter((w) => w.level === viewLevel)
      .map((w) => ({ w, st: stateOf(state, w.id, now) }));
    const reviewRows = ownRows
      .filter((r) => r.st.state === 2)
      .sort((a, b) => (a.st.nextReviewAt || 0) - (b.st.nextReviewAt || 0));
    const newRows = ownRows
      .filter((r) => r.st.state === 0 || r.st.state === 1)
      .sort((a, b) => (a.st.state - b.st.state)
        || ((a.st.lastStudyTime || 0) - (b.st.lastStudyTime || 0))
        || (a.w.id < b.w.id ? -1 : 1));
    const restRows = ownRows
      .filter((r) => r.st.state === 3)
      .sort((a, b) => (a.w.id < b.w.id ? -1 : 1));
    // 本级不足 10 个：用更低级别补齐（不越过选中等级，避免看到「更高级」的词）
    const fillRows = ownRows.length >= 10 ? [] : published(state)
      .filter((w) => w.level < viewLevel)
      .map((w) => ({ w, st: stateOf(state, w.id, now) }))
      .sort((a, b) => (b.w.level - a.w.level) || (a.st.state - b.st.state));
    const cloudWords = reviewRows.concat(newRows, restRows, fillRows).slice(0, 10).map((r) => ({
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
      cloudLevel: viewLevel,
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
      // quiz：选中等级的进行中测试；quizByLevel：各等级各自的进度（切等级时不串）
      quiz: quizBrief(quiz),
      quizByLevel: pendingQuizzes(state).map(quizBrief),
      notifications: notificationsOf(state, state.user.role),
      unread: notificationsOf(state, state.user.role).filter((n) => !n.read).length,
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

const api = {
  ROLE_LABEL,
  ROUTE,
  FEATURE_FLAGS,
  login,
  loginByPassword,
  loginByWx,
  bindWx,
  saveAvatar,
  register,
  checkAvailability,
  refreshToken,
  markNotificationsRead,
  getSessionInfo,
  getRoleOptions,
  logout,
  getProfile,
  getHome,
  getWordBooks,
  listWords,
  masterWord,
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
  previewWords,
  listBank,
  importBankWords,
  listListenBank,
  listenStart,
  saveWord,
  auditWord,
  listAudit,
  getGradeConfig,
  previewGrade,
  saveGradeConfig
};

/**
 * 运行形态切换（见 services/config.js）：
 *   - 小程序内且 useCloud=true → 所有业务方法改走云函数 pe-api；
 *   - 云函数内（无 wx 全局）或 useCloud=false → 保留本地实现。
 * 两条路径共用同一份业务代码，云端通过 scripts/sync-cloud.js 同步。
 */
// 云函数运行时即使存在全局 wx，也不能把业务代码再包一层云端调用（会自我递归）
const isCloudRuntime = typeof process !== 'undefined' && !!process.env
  && !!(process.env.SCF_NAMESPACE || process.env.TCB_ENV || process.env.SCF_FUNCTIONNAME);
const isMiniProgram = !isCloudRuntime
  && typeof wx !== 'undefined'
  && typeof wx.getSystemInfoSync === 'function';
if (isMiniProgram) {
  const config = require('./config');
  if (config.useCloud) {
    const cloudClient = require('./cloud');
    const session = require('./session');
    Object.keys(api).forEach((name) => {
      if (typeof api[name] !== 'function') return;
      const action = name === 'quizFinish' ? 'finishSession' : name;
      api[name] = (payload) => cloudClient.call(action, payload).then((res) => {
        // 退出登录成功即清掉本地令牌；失败保留，避免「服务端没注销、本地却已退出」
        if (action === 'logout' && res.code === 0) session.clear();
        return res;
      });
    });
    api.SWITCH_ROLE_ENABLED = false;
  }
}

module.exports = api;
