/**
 * server/repo.js —— 说明书 8 张表的分表持久化（USER 由 server/users.js 负责）
 *
 * 职责：
 *   1. 把内存业务状态（services/api.js 使用的快照）转换为说明书定义的表行，反之亦然；
 *   2. 冷启动时按集合分页加载并组装，热请求命中实例内缓存；
 *   3. 写回时做「行级差量」：只 upsert 变化的行、删除消失的行，避免每次全量覆盖；
 *   4. 写入前按说明书第 6 章做字段校验与唯一键检查，校验失败直接抛错，不写脏数据。
 */

const S = require('./schema');

/** 由 repo 管理的集合（USER 单独由 users.js 管理） */
const COLLECTIONS = Object.keys(S.TABLES)
  .map((k) => S.TABLES[k].collection)
  .filter((c) => c !== 'USER');

// 单页取 200 行（CloudBase 单次上限 1000）：词库 136 词、名册几十行都只需 1 次往返
const PAGE_SIZE = 200;
const MAX_ROWS = 5000;

function bizError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/* ============================== 状态 → 行 ============================== */

// 旧版快照的 classInfo 没有 teacherId，迁移时用演示教师兜底（新种子已带 TeacherID）
const FALLBACK_TEACHER_ID = 'U202609010002';

/** 会被当前账号「独占」的集合：按 UserID 过滤，删除也只在这些集合里发生 */
const OWNED_COLLECTIONS = ['ANSWER_RECORD', 'WRONG_WORD', 'TRAIN_PLAN', 'REPORT', 'USER_WORD_STATE', 'QUIZ_SESSION'];
/** 全局共享集合：所有账号读同一份 */
const SHARED_COLLECTIONS = ['WORD', 'CLASS', 'QUESTION', 'CONFIG', 'AUDIT_LOG'];

function classRows(state) {
  const list = (state.classes && state.classes.length)
    ? state.classes
    : (state.classInfo ? [state.classInfo] : []);
  return list.map((c) => ({
    _id: c.id,
    ClassID: c.id,
    ClassName: c.name,
    Grade: c.grade,
    TeacherID: c.teacherId || FALLBACK_TEACHER_ID,
    // 用固定时间戳，避免每次 toRows 都变化导致重复写
    CreateTime: S.toTime(c.createTime) || S.toTime(state.createdAt) || 1760000000000,
    InviteCode: c.inviteCode,
    Extra: { StudentCount: S.num(c.studentCount, 0) }
  }));
}

function wordRows(state) {
  return (state.words || []).map((w) => {
    const extra = {
      UKPhonetic: w.uk || '',
      ExampleCN: w.cnS || '',
      PosLabel: w.posLabel || '',
      Roots: w.roots || null,
      Audio: w.audio || '',
      Submitter: w.submitter || '',
      Auditor: w.auditor || '',
      StatusText: w.statusText || ''
    };
    return {
      _id: w.id,
      WordID: w.id,
      Word: w.word,
      Phonetic: w.us || '',
      Meaning: w.cn,
      PartOfSpeech: w.pos || '',
      Level: S.num(w.level, 1),
      Frequency: S.FREQ_TO_INT[w.freq] || 2,
      Example: w.en || '',
      Unit: w.unit || '',
      Status: S.num(w.status, 0),
      AuditNote: w.auditNote || '',
      CreateTime: S.toTime(w.createdAt) || Date.now(),
      Extra: extra
    };
  });
}

function questionRows(state) {
  const seen = new Map();
  // 词按 id 建索引：一题一次 find 会退化成 O(题数 × 词数)，答题提交时是主要 CPU 开销
  const wordById = {};
  (state.words || []).forEach((w) => {
    wordById[w.id] = w;
  });
  const push = (q, startTime) => {
    if (!q || !q.id || seen.has(q.id)) return;
    // 听力题（type 3）来自内置题库 mock/listen.js，不挂具体词条；
    // QUESTION.WordID 按说明书必填，因此这类题不投影到题目表（答题记录仍写 ANSWER_RECORD）
    if (S.num(q.type, 1) === 3 && !q.wordId) return;
    const word = wordById[q.wordId];
    seen.set(q.id, {
      _id: q.id,
      QuestionID: q.id,
      Type: S.num(q.type, 1),
      Content: q.stem || q.content || '',
      Options: q.options || null,
      Answer: q.answerText || (typeof q.answer === 'string' ? q.answer : ''),
      WordID: q.wordId || '',
      Difficulty: S.num(q.type, 1) === 3 ? S.num(q.difficulty, 1) : S.difficultyOf(word),
      CreateTime: S.toTime(startTime) || Date.now(),
      Extra: {
        RawAnswer: q.answer,
        Stage: q.stage || 0,
        StageLabel: q.stageLabel || '',
        TypeLabel: q.typeLabel || '',
        Subtype: q.subtype || '',
        DifficultyLabel: q.difficultyLabel || ''
      }
    });
  };
  (state.sessions || []).forEach((s) => (s.questions || []).forEach((q) => push(q, s.startTime)));
  (state.plans || []).forEach((p) => (p.questions || []).forEach((q) => push(q, p.createdAt)));
  return Array.from(seen.values());
}

function answerRows(state) {
  return (state.answers || []).map((a) => ({
    _id: a.id,
    RecordID: a.id,
    UserID: a.userId,
    QuestionID: a.questionId,
    SubmittedAnswer: a.submitted === undefined || a.submitted === null ? '' : String(a.submitted),
    IsCorrect: a.isCorrect ? 1 : 0,
    AnswerTime: S.toTime(a.time) || Date.now(),
    Duration: Math.min(3600, Math.max(0, S.num(a.duration, 0))),
    SessionID: a.sessionId || '',
    Extra: { WordID: a.wordId || '', Type: S.num(a.type, 1), Source: a.source || '' }
  }));
}

function wrongRows(state) {
  return (state.wrongWords || []).map((x) => ({
    _id: x.id,
    WrongID: x.id,
    UserID: x.userId,
    WordID: x.wordId,
    WrongCount: Math.max(1, S.num(x.wrongCount, 1)),
    LastWrongTime: S.toTime(x.lastWrongTime),
    FirstWrongTime: S.toTime(x.firstWrongTime),
    Mastered: x.mastered ? 1 : 0,
    Extra: {
      Type: S.num(x.type, 1),
      LastRightTime: S.toTime(x.lastRightTime),
      // 听力错题的题目快照（v1.9.34）：WordID 是「Q + 题号」，单词库里没有对应词
      Listen: x.listen ? 1 : 0,
      Word: x.word || '',
      CN: x.cn || '',
      Level: S.num(x.level, 0),
      Stem: x.stem || '',
      Subtype: x.subtypeLabel || '',
      // 题型 key（word / meaning / …）：错题本二级筛选要按它精确匹配（v1.9.35）
      SubtypeKey: x.subtype || ''
    }
  }));
}

function planRows(state) {
  return (state.plans || []).map((p) => ({
    _id: p.id,
    PlanID: p.id,
    UserID: p.userId,
    CreateTime: S.toTime(p.createdAt) || Date.now(),
    TrainType: S.TRAIN_TYPE[p.type] || 1,
    QuestionList: p.questions || [],
    Status: S.num(p.status, 0),
    FinishTime: S.toTime(p.finishedAt),
    Extra: {
      TypeLabel: p.typeLabel || S.TRAIN_TYPE_LABEL[S.TRAIN_TYPE[p.type] || 1],
      WordIDs: p.wordIds || [],
      Rate: p.rate === null || p.rate === undefined ? null : S.round2(p.rate * 100) / 100,
      EstimatedMin: S.num(p.estimatedMin, 0)
    }
  }));
}

function reportRows(state) {
  return (state.reports || []).map((r) => ({
    _id: r.id,
    ReportID: r.id,
    UserID: r.userId,
    CreateTime: S.toTime(r.createTime) || Date.now(),
    StartDate: r.startDate,
    EndDate: r.endDate,
    Progress: S.round2(r.progress),
    MasteredCount: S.num(r.masteredCount, 0),
    WrongTotal: S.num(r.wrongTotal, 0),
    AbilityLevel: r.abilityLevel,
    Warning: r.warning ? 1 : 0,
    Extra: { Level: S.num(r.level, 0), Rate: r.rate === undefined ? null : r.rate, SampleCount: S.num(r.sampleCount, 0) }
  }));
}

/**
 * 学习数据的归属人：学生本人；家长为其绑定的孩子；教师没有个人学习数据。
 * 该函数是「数据隔离」的唯一口径，写库与统计都必须走它。
 */
function dataOwnerId(state) {
  const u = state && state.user;
  if (!u) return '';
  if (u.role === 1) return u.id || '';
  if (u.role === 3) return u.childId || '';
  return '';
}

function stateRows(state) {
  const out = [];
  const map = state.wordStates || {};
  // 学习状态恒属于「学生」：教师/家长视角切换时不能把状态改成自己的 UserID
  const studentId = dataOwnerId(state) || (state.savedStudent && state.savedStudent.id) || 'U202610130001';
  Object.keys(map).forEach((wordId) => {
    const st = map[wordId] || {};
    const userId = st.userId || studentId;
    out.push({
      _id: userId + ':' + wordId,
      StateID: userId + ':' + wordId,
      UserID: userId,
      WordID: wordId,
      State: S.num(st.state, 0),
      LearnedAt: S.toTime(st.learnedAt),
      ReviewStage: S.num(st.reviewStage, 0),
      ReviewCount: S.num(st.reviewCount, 0),
      NextReviewAt: S.toTime(st.nextReviewAt),
      MasteredAt: S.toTime(st.masteredAt),
      StudyCount: S.num(st.studyCount, 0),
      LastStudyTime: S.toTime(st.lastStudyTime),
      // 一键掌握撤销后的「重新参与测试」时间点：早于它的分级测试作答不再算作已完成
      Extra: { QuizResetAt: S.toTime(st.quizResetAt) || 0 }
    });
  });
  return out;
}

/**
 * QUIZ_SESSION 行 → 会话对象（fromRows 与「跨实例读回」共用）
 * @param {object} s 表行
 */
function sessionFromRow(s) {
  return {
    id: s.SessionID,
    userId: s.UserID,
    mode: s.Mode,
    level: s.Level,
    questions: s.Questions || [],
    answers: s.Answers || [],
    attempts: s.Attempts || {},
    wordWronged: s.WordWronged || {},
    correctCount: s.CorrectCount,
    firstCorrectCount: s.FirstCorrectCount,
    status: s.Status,
    startTime: s.StartTime,
    finishTime: s.FinishTime,
    planId: s.PlanID || '',
    rate: s.Extra ? s.Extra.Rate : null,
    newLevel: s.Extra ? s.Extra.NewLevel : null,
    // 本轮「一键掌握」直接标掉的词（v1.9.28）：结算时整题排除，必须跨请求保留
    masteredWordIds: (s.Extra && Array.isArray(s.Extra.MasteredWordIds) ? s.Extra.MasteredWordIds : [])
      .reduce((m, id) => { m[id] = true; return m; }, {})
  };
}

function sessionRows(state) {
  return (state.sessions || []).map((s) => ({
    _id: s.id,
    SessionID: s.id,
    UserID: s.userId,
    Mode: s.mode || 'quiz',
    Level: S.num(s.level, 1),
    Status: S.num(s.status, 1),
    StartTime: S.toTime(s.startTime) || Date.now(),
    FinishTime: S.toTime(s.finishTime),
    Questions: s.questions || [],
    Answers: s.answers || [],
    Attempts: s.attempts || {},
    WordWronged: s.wordWronged || {},
    CorrectCount: S.num(s.correctCount, 0),
    FirstCorrectCount: S.num(s.firstCorrectCount, 0),
    PlanID: s.planId || '',
    Extra: {
      Rate: s.rate === undefined ? null : s.rate,
      NewLevel: s.newLevel === undefined ? null : s.newLevel,
      MasteredWordIds: Object.keys(s.masteredWordIds || {})
    }
  }));
}

function auditRows(state) {
  return (state.auditLogs || []).map((a) => ({
    _id: a.id,
    AuditID: a.id,
    UserID: a.userId || '',
    Action: a.action || '',
    Detail: a.detail || '',
    ResultCode: S.num(a.resultCode, 0),
    CreateTime: S.toTime(a.time) || 1760000000000
  }));
}

function configRows(state) {
  return [{
    _id: 'main',
    ConfigID: 'main',
    GradeConfig: state.config || {},
    Rules: state.rules || {},
    Versions: state.versions || [],
    Notifications: state.notifications || [],
    UpdateTime: S.toTime(state.updatedAt) || S.toTime(state.createdAt) || 1760000000000
  }];
}

/** 组装所有集合的行 */
function toRows(state) {
  return {
    CLASS: classRows(state),
    WORD: wordRows(state),
    QUESTION: questionRows(state),
    ANSWER_RECORD: answerRows(state),
    WRONG_WORD: wrongRows(state),
    TRAIN_PLAN: planRows(state),
    REPORT: reportRows(state),
    USER_WORD_STATE: stateRows(state),
    QUIZ_SESSION: sessionRows(state),
    CONFIG: configRows(state),
    AUDIT_LOG: auditRows(state)
  };
}

/* ============================== 行 → 状态 ============================== */

/**
 * 合并业务阈值默认值：CONFIG.Rules 为空或缺字段时补齐（数据自愈与 fromRows 共用）
 * @param {object} raw 数据库里的 Rules
 */
function normalizeRules(raw) {
  const base = raw && typeof raw === 'object' ? raw : {};
  const out = Object.assign({}, S.RULE_DEFAULTS, base);
  out.ability = Object.assign({}, S.RULE_DEFAULTS.ability, base.ability || {});
  return out;
}

/** Rules 是否缺字段（缺则说明需要写回数据库自愈） */
function rulesIncomplete(raw) {
  const base = raw && typeof raw === 'object' ? raw : {};
  const keys = Object.keys(S.RULE_DEFAULTS);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (base[k] === undefined) return true;
    if (k === 'ability') {
      const a = Object.keys(S.RULE_DEFAULTS.ability);
      for (let j = 0; j < a.length; j += 1) {
        if (!raw.ability || raw.ability[a[j]] === undefined) return true;
      }
    }
  }
  return false;
}

function fromRows(rows) {
  const state = {};
  const pick = (name) => rows[name] || [];
  state.user = null;
  state.savedStudent = null;

  state.classes = pick('CLASS').map((cls) => ({
    id: cls.ClassID,
    name: cls.ClassName,
    grade: cls.Grade,
    teacherId: cls.TeacherID || '',
    inviteCode: cls.InviteCode,
    studentCount: S.num(cls.Extra && cls.Extra.StudentCount, 0),
    createTime: cls.CreateTime
  }));
  // 兼容旧代码：默认取第一个班；真实请求会由 store.bind 覆盖为「当前账号所在班」
  state.classInfo = state.classes[0] || null;

  state.words = pick('WORD').map((w) => {
    const ex = w.Extra || {};
    return {
      id: w.WordID,
      word: w.Word,
      cn: w.Meaning,
      pos: w.PartOfSpeech,
      posLabel: ex.PosLabel || '',
      us: w.Phonetic,
      uk: ex.UKPhonetic || w.Phonetic,
      en: w.Example,
      cnS: ex.ExampleCN || '',
      freq: S.INT_TO_FREQ[w.Frequency] || 'mid',
      unit: w.Unit,
      level: w.Level,
      status: w.Status,
      auditNote: w.AuditNote || '',
      roots: ex.Roots || null,
      audio: ex.Audio || '',
      createdAt: fmtTime(w.CreateTime),
      submitter: ex.Submitter || '',
      auditor: ex.Auditor || ''
    };
  });

  state.wordStates = {};
  pick('USER_WORD_STATE').forEach((r) => {
    state.wordStates[r.WordID] = {
      state: r.State,
      learnedAt: r.LearnedAt,
      reviewStage: r.ReviewStage,
      reviewCount: r.ReviewCount,
      nextReviewAt: r.NextReviewAt,
      masteredAt: r.MasteredAt,
      studyCount: r.StudyCount,
      lastStudyTime: r.LastStudyTime,
      quizResetAt: (r.Extra && r.Extra.QuizResetAt) || null
    };
  });

  state.answers = pick('ANSWER_RECORD').map((a) => {
    const ex = a.Extra || {};
    return {
      id: a.RecordID,
      userId: a.UserID,
      sessionId: a.SessionID || '',
      questionId: a.QuestionID,
      wordId: ex.WordID || '',
      type: S.num(ex.Type, 1),
      isCorrect: a.IsCorrect,
      time: a.AnswerTime,
      duration: a.Duration,
      submitted: a.SubmittedAnswer,
      source: ex.Source || ''
    };
  });

  state.wrongWords = pick('WRONG_WORD').map((x) => {
    const ex = x.Extra || {};
    return {
      id: x.WrongID,
      userId: x.UserID,
      wordId: x.WordID,
      type: S.num(ex.Type, 1),
      wrongCount: x.WrongCount,
      firstWrongTime: x.FirstWrongTime,
      lastWrongTime: x.LastWrongTime,
      mastered: x.Mastered,
      lastRightTime: ex.LastRightTime || null,
      listen: !!ex.Listen,
      word: ex.Word || '',
      cn: ex.CN || '',
      level: S.num(ex.Level, 0),
      stem: ex.Stem || '',
      subtype: ex.SubtypeKey || '',
      subtypeLabel: ex.Subtype || ''
    };
  });

  state.plans = pick('TRAIN_PLAN').map((p) => {
    const ex = p.Extra || {};
    const type = p.TrainType === 2 ? 'level' : 'wrong';
    return {
      id: p.PlanID,
      userId: p.UserID,
      type,
      typeLabel: ex.TypeLabel || S.TRAIN_TYPE_LABEL[p.TrainType] || '错题巩固',
      wordIds: ex.WordIDs || [],
      questions: p.QuestionList || [],
      status: p.Status,
      rate: ex.Rate === undefined ? null : ex.Rate,
      createdAt: p.CreateTime,
      finishedAt: p.FinishTime,
      estimatedMin: S.num(ex.EstimatedMin, 0)
    };
  });

  state.reports = pick('REPORT').map((r) => ({
    id: r.ReportID,
    userId: r.UserID,
    createTime: r.CreateTime,
    startDate: r.StartDate,
    endDate: r.EndDate,
    progress: r.Progress,
    masteredCount: r.MasteredCount,
    wrongTotal: r.WrongTotal,
    abilityLevel: r.AbilityLevel,
    warning: r.Warning,
    level: S.num(r.Extra && r.Extra.Level, 0),
    rate: r.Extra ? r.Extra.Rate : null,
    sampleCount: S.num(r.Extra && r.Extra.SampleCount, 0)
  }));

  state.sessions = pick('QUIZ_SESSION').map(sessionFromRow);

  const cfg = pick('CONFIG')[0];
  state.config = cfg ? cfg.GradeConfig : {};
  // 规则必须补全默认值：历史数据里 Rules 可能是空对象或缺字段，
  // 直接读 rules.ability.A 会抛 "Cannot read properties of undefined"。
  state.rules = normalizeRules(cfg && cfg.Rules);
  state.versions = cfg ? cfg.Versions : [];
  state.notifications = cfg ? cfg.Notifications : [];

  state.auditLogs = pick('AUDIT_LOG')
    .map((r) => ({
      id: r.AuditID,
      userId: r.UserID || '',
      action: r.Action || '',
      detail: r.Detail || '',
      resultCode: S.num(r.ResultCode, 0),
      time: r.CreateTime
    }))
    .sort((a, b) => (a.time || 0) - (b.time || 0));

  // 题目表不直接回填（题目以会话快照为准），但保留计数供自检
  state.questionCount = pick('QUESTION').length;
  return state;
}

function fmtTime(ts) {
  const d = new Date(S.num(ts, Date.now()));
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/* ====================== 按账号隔离（数据隔离的唯一入口） ====================== */

/**
 * 把全量行切成「当前账号可见」的一份：
 *   · 私有集合（答题 / 错题 / 方案 / 报告 / 学习状态 / 会话）只保留归属人的行；
 *   · 共享集合（词库 / 班级 / 题目 / 配置 / 审计）原样保留；
 *   · USER 行只保留本人（家长额外保留孩子），避免把别人的账号带进内存快照。
 * @param {object} rows 全量行
 * @param {{role:number,userId:string,studentId:string}} account 账号
 */
function scopeRows(rows, account) {
  const acc = account || {};
  const owned = {};
  if (acc.role === 1 && acc.userId) owned[acc.userId] = true;
  if (acc.role === 3 && acc.studentId) owned[acc.studentId] = true;

  const out = {};
  OWNED_COLLECTIONS.forEach((name) => {
    out[name] = (rows[name] || []).filter((r) => owned[r.UserID]);
  });
  SHARED_COLLECTIONS.forEach((name) => {
    out[name] = (rows[name] || []).slice();
  });
  out.USER = (rows.USER || []).filter((u) => owned[u.UserID]);
  return out;
}

/** USER 行 → 名册/账号摘要（只暴露展示需要的字段） */
function mapUserRow(row) {
  const ex = row.Extra || {};
  return {
    UserID: row.UserID,
    Name: row.Name,
    Role: row.Role,
    ClassID: row.ClassID || '',
    ParentID: row.ParentID || '',
    Status: S.num(row.Status, 1),
    Username: row.Username || '',
    Avatar: ex.Avatar || '',
    // 微信头像（已绑定并同步过才有）
    AvatarUrl: ex.AvatarUrl || '',
    BindCode: ex.BindCode || '',
    Level: ex.Level === undefined ? 1 : S.num(ex.Level, 1),
    CreateTime: row.CreateTime
  };
}

/** 按 SessionID 读会话行（答题提交时校验「会话是否真的存在」） */
async function readSessionById(db, sessionId) {
  const id = String(sessionId || '').trim();
  if (!id) return null;
  try {
    const res = await db.collection('QUIZ_SESSION').doc(id).get();
    return (res && res.data) || null;
  } catch (e) {
    return null;
  }
}

/** 读某个学生的会话行（续考 / 继续训练用） */
async function readSessionsByUser(db, userId, limit) {
  const id = String(userId || '').trim();
  if (!id) return [];
  try {
    const res = await db.collection('QUIZ_SESSION').where({ UserID: id }).limit(limit || 20).get();
    return ((res && res.data) || []).filter((r) => r.UserID === id);
  } catch (e) {
    return [];
  }
}

/** 读 USER 表（分页），供班级名册与家长-孩子关联使用 */
async function readUsers(db) {
  const rows = await readAll(db, 'USER');
  return rows.map(mapUserRow);
}

/** 读 CLASS 表 */
async function readClasses(db) {
  const rows = await readAll(db, 'CLASS');
  return rows.map((c) => ({
    id: c.ClassID,
    name: c.ClassName,
    grade: c.Grade,
    teacherId: c.TeacherID || '',
    inviteCode: c.InviteCode,
    studentCount: S.num(c.Extra && c.Extra.StudentCount, 0),
    createTime: c.CreateTime
  }));
}

function abilityOf(rate, progress, rules) {
  const cfg = (rules && rules.ability) || { A: 0.9, B: 0.75, C: 0.6 };
  const line = (rules && rules.abilityProgress) || 0.8;
  if (rate >= cfg.A && progress >= line) return 'A';
  if (rate >= cfg.B) return 'B';
  if (rate >= cfg.C) return 'C';
  return 'D';
}

function classStudentRows(rows, classId) {
  if (!classId) return [];
  return (rows.USER || []).filter((u) => u.Role === 1 && u.ClassID === classId && u.Status !== 0);
}

/**
 * 班级学生明细：全部由真实表数据计算（不再使用写死的示例名册）
 * level 取 USER.Extra.Level；progress/mastered 取 USER_WORD_STATE；
 * wrong 取未掌握错题；rate 取近 7 天 ANSWER_RECORD；warning 与学生端同口径。
 */
function classRoster(rows, classId) {
  const students = classStudentRows(rows, classId);
  if (!students.length) return [];
  const words = (rows.WORD || []).filter((w) => w.Status === 1);
  const levelOf = {};
  const totalByLevel = {};
  words.forEach((w) => {
    levelOf[w.WordID] = S.num(w.Level, 1);
    totalByLevel[w.Level] = (totalByLevel[w.Level] || 0) + 1;
  });
  const cfgRow = (rows.CONFIG || [])[0] || {};
  const rules = cfgRow.Rules || {};
  const warnRate = rules.warningRate === undefined ? 0.6 : rules.warningRate;
  const since = Date.now() - 7 * 86400000;

  return students.map((u) => {
    const lv = Math.max(1, Math.min(6, S.num(u.Level, 1)));
    let total = 0;
    Object.keys(totalByLevel).forEach((k) => {
      if (Number(k) <= lv) total += totalByLevel[k];
    });
    const states = (rows.USER_WORD_STATE || []).filter((st) => st.UserID === u.UserID);
    const mastered = states.filter((st) => Number(st.State) === 3 && (levelOf[st.WordID] || 1) <= lv).length;
    const recent = (rows.ANSWER_RECORD || []).filter((a) => a.UserID === u.UserID && S.num(a.AnswerTime, 0) >= since);
    const rate = recent.length ? recent.filter((a) => Number(a.IsCorrect) === 1).length / recent.length : 0;
    const progress = total ? Math.min(100, Math.round((mastered / total) * 100)) : 0;
    const wrong = (rows.WRONG_WORD || []).filter((w) => w.UserID === u.UserID && Number(w.Mastered) !== 1).length;
    return {
      id: u.UserID,
      name: u.Name,
      level: lv,
      progress,
      mastered,
      wrong,
      ability: abilityOf(rate, progress, rules),
      warning: recent.length > 0 && rate < warnRate ? 1 : 0,
      rate: Math.round(rate * 100) / 100,
      sampleCount: recent.length,
      avatar: u.Avatar || String(u.Name || '').slice(0, 1)
    };
  }).sort((a, b) => (b.warning - a.warning) || (a.progress - b.progress));
}

/** 班级近 7 天平均正确率（无作答的日期记 0，日期标签 MM-DD） */
function classTrend(rows, classId) {
  const students = classStudentRows(rows, classId);
  const ids = {};
  students.forEach((u) => {
    ids[u.UserID] = true;
  });
  const answers = (rows.ANSWER_RECORD || []).filter((a) => ids[a.UserID]);
  const out = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86400000);
    d.setHours(0, 0, 0, 0);
    const start = d.getTime();
    const end = start + 86400000;
    const list = answers.filter((a) => S.num(a.AnswerTime, 0) >= start && S.num(a.AnswerTime, 0) < end);
    const rate = list.length ? list.filter((a) => Number(a.IsCorrect) === 1).length / list.length : 0;
    const p = (n) => (n < 10 ? '0' + n : String(n));
    out.push({ date: p(d.getMonth() + 1) + '-' + p(d.getDate()), rate: Math.round(rate * 100) / 100 });
  }
  return out;
}

/* ============================== I/O ============================== */

async function ensureCollections(db) {
  if (typeof db.createCollection !== 'function') return;
  for (let i = 0; i < COLLECTIONS.length; i += 1) {
    try {
      await db.createCollection(COLLECTIONS[i]);
    } catch (e) {
      /* 已存在 */
    }
  }
}

/** 分页读全表 */
async function readAll(db, name) {
  const out = [];
  let skip = 0;
  for (;;) {
    let res;
    try {
      res = await db.collection(name).orderBy('_id', 'asc').skip(skip).limit(PAGE_SIZE).get();
    } catch (e) {
      return out; // 集合不存在视为空表
    }
    const list = (res && res.data) || [];
    out.push.apply(out, list);
    if (list.length < PAGE_SIZE) break;
    skip += PAGE_SIZE;
    if (skip >= MAX_ROWS) break;
  }
  return out;
}

/** 按用户读逐词状态（分页；多实例下用它拿最新的掌握状态） */
async function readWordStatesByUser(db, userId) {
  const id = String(userId || '').trim();
  if (!id) return [];
  const out = [];
  let skip = 0;
  for (;;) {
    let res;
    try {
      res = await db.collection('USER_WORD_STATE').where({ UserID: id }).skip(skip).limit(PAGE_SIZE).get();
    } catch (e) {
      return out;
    }
    const list = (res && res.data) || [];
    out.push.apply(out, list);
    if (list.length < PAGE_SIZE) break;
    skip += PAGE_SIZE;
    if (skip >= MAX_ROWS) break;
  }
  return out;
}

async function readTables(db) {
  const rows = {};
  await Promise.all(COLLECTIONS.map(async (name) => {
    rows[name] = await readAll(db, name);
  }));
  return rows;
}

function stripId(row) {
  const out = Object.assign({}, row);
  delete out._id;
  return out;
}

/**
 * 带业务唯一索引的表：主键冲突时按这些字段合并，而不是报错
 *
 * store 的 rowsAll 是「冷启动读一次、之后只合并本实例写回」的快照，
 * 多实例并行时，A 实例刚插入的错题行在 B 实例的内存里并不存在 → B 会为同一个词再生成一个主键，
 * 撞上 uk_wrong_user_word 直接把整次作答打成 2001。错题本必须按 (用户, 词) 合并。
 */
const DEDUPE_KEYS = {
  WRONG_WORD: ['UserID', 'WordID'],
  USER_WORD_STATE: ['UserID', 'WordID']
};

/** 唯一索引冲突 → 找到库里那一行并更新，返回它的真实主键（找不到返回空串） */
async function mergeByUniqueKeys(db, name, keys, row) {
  const where = {};
  keys.forEach((k) => { where[k] = row[k]; });
  try {
    const res = await db.collection(name).where(where).limit(1).get();
    const exists = (res && res.data && res.data[0]) || null;
    if (!exists) return '';
    const next = stripId(row);
    // 计数取较大值：冲突的那行可能已被另一个实例累加过，不能被本次覆盖回 1
    if (next.WrongCount !== undefined && exists.WrongCount !== undefined) {
      next.WrongCount = Math.max(Number(exists.WrongCount) || 1, Number(next.WrongCount) || 1);
    }
    await db.collection(name).doc(exists._id).update({ data: next });
    row._id = exists._id;
    if (row.WrongID) row.WrongID = exists._id;
    if (row.StateID) row.StateID = exists._id;
    return exists._id;
  } catch (e) {
    return '';
  }
}

async function upsert(db, name, row) {
  const id = row._id;
  const data = stripId(row);
  try {
    // set 在 CloudBase 中是 upsert 语义：不存在则新建
    await db.collection(name).doc(id).set({ data });
    return id;
  } catch (e) {
    const keys = DEDUPE_KEYS[name];
    if (keys) {
      const real = await mergeByUniqueKeys(db, name, keys, row);
      if (real) return real;
    }
    try {
      await db.collection(name).add({ data: Object.assign({ _id: id }, data) });
      return id;
    } catch (e2) {
      throw bizError(2001, name + ' 写入失败：' + (e2.message || ''));
    }
  }
}

async function remove(db, name, id) {
  try {
    await db.collection(name).doc(id).remove();
  } catch (e) {
    /* 已不存在 */
  }
}

/** 并发限流：把「N 行串行写」压成「N/8 轮并发写」，避免逐个等数据库往返 */
function pool(items, limit, worker) {
  const size = Math.min(limit || 8, items.length);
  if (!size) return Promise.resolve();
  let cursor = 0;
  const run = async () => {
    while (cursor < items.length) {
      const i = cursor;
      cursor += 1;
      await worker(items[i], i);
    }
  };
  const list = [];
  for (let i = 0; i < size; i += 1) list.push(run());
  return Promise.all(list);
}

/**
 * 行级差量写：新增/修改 upsert，消失的删除
 *
 * 性能：行与行之间互不依赖，按集合并行 + 集合内 8 路并发写。
 * 答题提交只改 2~4 行，旧实现是逐个 await（4 次往返），现在压到 1 轮。
 *
 * @param {{deleteAllow?:string[]}} opts 只允许在这些集合里删除（按账号隔离时，
 *   私有集合才允许删行，共享集合与其他账号的行不能被本次请求误删）
 */
async function writeDiff(db, baseline, next, opts) {
  const options = opts || {};
  const deleteAllow = options.deleteAllow || null;
  const names = Object.keys(next);

  const task = async (name) => {
    const before = new Map((baseline[name] || []).map((r) => [r._id, r]));
    const after = new Map((next[name] || []).map((r) => [r._id, r]));

    const changed = [];
    after.forEach((row) => {
      const old = before.get(row._id);
      if (!old || JSON.stringify(stripId(old)) !== JSON.stringify(stripId(row))) changed.push(row);
    });

    const removed = [];
    const canDelete = !deleteAllow || deleteAllow.indexOf(name) >= 0;
    if (canDelete) {
      before.forEach((row, id) => {
        if (!after.has(id)) removed.push(id);
      });
    }
    if (!changed.length && !removed.length) return;

    await pool(changed, 8, (row) => upsert(db, name, row));
    await pool(removed, 8, (id) => remove(db, name, id));
    console.log('[repo] ' + name + ' 写入 ' + changed.length + ' 行，删除 ' + removed.length + ' 行');
  };

  await Promise.all(names.map((name) => task(name)));
}

/**
 * 批量 upsert 单表（种子 / 迁移 / 数据自愈用）
 *
 * 必须并发：串行写 70 多行会撞上云函数超时，写一半就断，
 * 表现为「自愈每次只补进去十几条」。
 */
async function writeRows(db, name, rows) {
  const list = rows || [];
  if (!list.length) return 0;
  await pool(list, 8, (row) => upsert(db, name, row));
  return list.length;
}

/**
 * 批量写入但逐行容错：某一行违反唯一索引 / 校验失败时跳过它，继续写其余的。
 * 用于数据自愈 —— 自愈本身绝不能把业务请求打挂。
 * @returns {{ok:number, failed:Array<{row:object, error:string}>}}
 */
async function writeRowsSafe(db, name, rows) {
  const list = rows || [];
  const failed = [];
  let ok = 0;
  await pool(list, 8, async (row) => {
    try {
      await upsert(db, name, row);
      ok += 1;
    } catch (e) {
      failed.push({ row, error: (e && e.message) || String(e) });
    }
  });
  return { ok, failed };
}

/** 写全量（种子 / 迁移用） */
async function writeAll(db, rows) {
  const names = Object.keys(rows);
  for (let i = 0; i < names.length; i += 1) {
    await writeRows(db, names[i], rows[names[i]]);
  }
}

/** 清空所有表（重置用） */
async function clearAll(db) {
  for (let i = 0; i < COLLECTIONS.length; i += 1) {
    const name = COLLECTIONS[i];
    const rows = await readAll(db, name);
    for (let j = 0; j < rows.length; j += 1) {
      await remove(db, name, rows[j]._id);
    }
  }
}

/** 写入前校验：字段约束 + 唯一键，失败抛 1001 */
function validateAll(rows) {
  Object.keys(rows).forEach((name) => {
    const list = rows[name] || [];
    const v = S.validateRows(name, list);
    if (!v.ok) {
      throw bizError(1001, '数据校验失败：' + v.errors.join('；'));
    }
    const u = S.checkUnique(name, list);
    if (!u.ok) {
      throw bizError(1001, '唯一性校验失败：' + u.errors.join('；'));
    }
  });
  return true;
}

/* ============================== 初始化 ============================== */

async function counts(db) {
  const out = {};
  await Promise.all(COLLECTIONS.map(async (name) => {
    try {
      const res = await db.collection(name).count();
      out[name] = (res && res.total) || 0;
    } catch (e) {
      out[name] = 0;
    }
  }));
  return out;
}

/**
 * 首次启动：优先从旧版快照 pe_state 迁移，其次写种子
 * @returns {{rows:object, state:object, source:'legacy'|'seed'|'existing'}}
 */
async function init(db, seedFactory) {
  // 冷启动关键路径：先并行读表（10 次查询并发），只有全空才建表 + 灌种子。
  // 旧实现每次都先 createCollection×10 + count×10 再读表，冷启动多出两轮往返。
  const rows = await readTables(db);
  const empty = COLLECTIONS.every((name) => !(rows[name] && rows[name].length));

  if (!empty) {
    return { rows, state: fromRows(rows), source: 'existing' };
  }

  await ensureCollections(db);

  let state = null;
  let source = 'seed';
  try {
    const legacy = await db.collection('pe_state').doc('main').get();
    const doc = legacy && legacy.data;
    if (doc && (doc.schema === 4 || doc.schema === 5)) {
      state = Object.assign({}, doc);
      delete state._id;
      // schema 4 的旧快照只有单个 classInfo，迁移成 classes 数组
      if (!state.classes || !state.classes.length) {
        state.classes = state.classInfo ? [Object.assign({}, state.classInfo)] : [];
      }
      state.schema = 5;
      source = 'legacy';
    }
  } catch (e) {
    /* 无旧快照 */
  }

  if (!state) state = seedFactory();
  if (!state.reports) state.reports = [];

  const seedRows = toRows(state);
  validateAll(seedRows);
  await writeAll(db, seedRows);
  return { rows: seedRows, state, source };
}

async function reset(db, seedFactory) {
  await clearAll(db);
  const state = seedFactory();
  const rows = toRows(state);
  validateAll(rows);
  await writeAll(db, rows);
  return { rows, state };
}

module.exports = {
  COLLECTIONS,
  normalizeRules,
  rulesIncomplete,
  OWNED_COLLECTIONS,
  SHARED_COLLECTIONS,
  toRows,
  fromRows,
  readAll,
  readTables,
  readUsers,
  readClasses,
  readSessionById,
  readSessionsByUser,
  readWordStatesByUser,
  sessionFromRow,
  scopeRows,
  classRoster,
  classTrend,
  dataOwnerId,
  writeDiff,
  writeRows,
  writeRowsSafe,
  writeAll,
  clearAll,
  init,
  reset,
  validateAll,
  ensureCollections,
  counts
};
