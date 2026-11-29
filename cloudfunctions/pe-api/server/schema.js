/**
 * server/schema.js —— 数据库设计说明书的代码化定义
 *
 * 依据《第四小组数据库设计说明书》（2026-10，v1.0）第 5、6、8 章：
 *   · 8 张核心表：USER / CLASS / WORD / QUESTION / ANSWER_RECORD / WRONG_WORD / TRAIN_PLAN / REPORT
 *   · 13 个索引（含主键、唯一索引、联合索引）
 *   · 字段级完整性约束（CHECK / NOT NULL / 唯一）与枚举取值
 *
 * 说明：
 *   1. CloudBase 无 DDL，表以集合实现、字段名与说明书一致；datetime 统一存毫秒时间戳，
 *      date 存 'YYYY-MM-DD' 字符串，decimal(5,2) 存保留两位的 number。
 *   2. 说明书未覆盖、但现有功能必需的运行时状态，另设 3 张扩展表
 *      （USER_WORD_STATE / QUIZ_SESSION / CONFIG），在 docs/db-mapping.md 中逐字段说明。
 *   3. 本文件只描述结构与转换，不做 I/O；读写见 server/repo.js 与 server/users.js。
 */

/* ------------------------------ 表结构定义 ------------------------------ */

const TABLES = {
  USER: {
    collection: 'USER',
    pk: 'UserID',
    note: '用户表（说明书 8-1）。登录凭据与档案同表，Password 存 PBKDF2 摘要',
    fields: [
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'Name', type: 'string', required: true, maxLength: 20 },
      { name: 'Role', type: 'int', required: true, oneOf: [1, 2, 3], default: 1 },
      { name: 'Phone', type: 'string', maxLength: 11, default: '' },
      { name: 'PhoneEnc', type: 'string', maxLength: 128, default: '' },
      { name: 'Password', type: 'string', maxLength: 64, default: '' },
      { name: 'ClassID', type: 'string', maxLength: 20, default: '' },
      { name: 'ParentID', type: 'string', maxLength: 20, default: '' },
      { name: 'CreateTime', type: 'datetime', required: true },
      { name: 'Status', type: 'int', required: true, oneOf: [0, 1], default: 1 },
      { name: 'ConsentTime', type: 'datetime', default: null },
      // —— 扩展列（说明书未列，登录/展示所需，见 db-mapping.md）——
      { name: 'Username', type: 'string', required: true, maxLength: 20 },
      { name: 'Email', type: 'string', maxLength: 64, default: '' },
      { name: 'OpenId', type: 'string', maxLength: 64, default: '' },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  CLASS: {
    collection: 'CLASS',
    pk: 'ClassID',
    note: '班级表（说明书 8-2）',
    fields: [
      { name: 'ClassID', type: 'string', required: true, maxLength: 20 },
      { name: 'ClassName', type: 'string', required: true, maxLength: 30 },
      { name: 'Grade', type: 'string', required: true, maxLength: 10 },
      { name: 'TeacherID', type: 'string', required: true, maxLength: 20 },
      { name: 'CreateTime', type: 'datetime', required: true },
      { name: 'InviteCode', type: 'string', required: true, maxLength: 8 },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  WORD: {
    collection: 'WORD',
    pk: 'WordID',
    note: '词汇表（说明书 8-3）',
    fields: [
      { name: 'WordID', type: 'string', required: true, maxLength: 20 },
      { name: 'Word', type: 'string', required: true, maxLength: 30 },
      { name: 'Phonetic', type: 'string', maxLength: 50, default: '' },
      { name: 'Meaning', type: 'string', required: true, maxLength: 200 },
      { name: 'PartOfSpeech', type: 'string', maxLength: 20, default: '' },
      { name: 'Level', type: 'int', required: true, min: 1, max: 6 },
      { name: 'Frequency', type: 'int', required: true, min: 1, max: 3, default: 2 },
      { name: 'Example', type: 'string', maxLength: 200, default: '' },
      { name: 'Unit', type: 'string', maxLength: 20, default: '' },
      { name: 'Status', type: 'int', required: true, oneOf: [0, 1, 2, 3], default: 0 },
      { name: 'AuditNote', type: 'string', maxLength: 200, default: '' },
      { name: 'CreateTime', type: 'datetime', required: true },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  QUESTION: {
    collection: 'QUESTION',
    pk: 'QuestionID',
    note: '题目表（说明书 8-4）。Type 扩展取值 4=英译中（说明书只列 1/2/3）',
    fields: [
      { name: 'QuestionID', type: 'string', required: true, maxLength: 20 },
      { name: 'Type', type: 'int', required: true, oneOf: [1, 2, 3, 4] },
      { name: 'Content', type: 'string', required: true, maxLength: 500 },
      { name: 'Options', type: 'json', default: null },
      { name: 'Answer', type: 'string', required: true, maxLength: 200 },
      { name: 'WordID', type: 'string', required: true, maxLength: 20 },
      { name: 'Difficulty', type: 'int', required: true, min: 1, max: 5 },
      { name: 'CreateTime', type: 'datetime', required: true },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  ANSWER_RECORD: {
    collection: 'ANSWER_RECORD',
    pk: 'RecordID',
    note: '答题记录表（说明书 8-5）',
    fields: [
      { name: 'RecordID', type: 'string', required: true, maxLength: 20 },
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'QuestionID', type: 'string', required: true, maxLength: 20 },
      { name: 'SubmittedAnswer', type: 'string', required: true, allowEmpty: true, maxLength: 200 },
      { name: 'IsCorrect', type: 'int', required: true, oneOf: [0, 1] },
      { name: 'AnswerTime', type: 'datetime', required: true },
      { name: 'Duration', type: 'int', required: true, min: 0, max: 3600 },
      { name: 'SessionID', type: 'string', maxLength: 20, default: '' },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  WRONG_WORD: {
    collection: 'WRONG_WORD',
    pk: 'WrongID',
    note: '错题表（说明书 8-6）',
    fields: [
      { name: 'WrongID', type: 'string', required: true, maxLength: 20 },
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'WordID', type: 'string', required: true, maxLength: 20 },
      { name: 'WrongCount', type: 'int', required: true, min: 1 },
      { name: 'LastWrongTime', type: 'datetime', default: null },
      { name: 'FirstWrongTime', type: 'datetime', default: null },
      { name: 'Mastered', type: 'int', required: true, oneOf: [0, 1], default: 0 },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  TRAIN_PLAN: {
    collection: 'TRAIN_PLAN',
    pk: 'PlanID',
    note: '训练方案表（说明书 8-7）。QuestionList 为 JSON 快照（反规范化，说明书 4-1）',
    fields: [
      { name: 'PlanID', type: 'string', required: true, maxLength: 20 },
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'CreateTime', type: 'datetime', required: true },
      { name: 'TrainType', type: 'int', required: true, oneOf: [1, 2], default: 1 },
      { name: 'QuestionList', type: 'json', required: true, default: [] },
      { name: 'Status', type: 'int', required: true, oneOf: [0, 1, 2], default: 0 },
      { name: 'FinishTime', type: 'datetime', default: null },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  REPORT: {
    collection: 'REPORT',
    pk: 'ReportID',
    note: '学情报告表（说明书 8-8）。统计字段为只读快照（反规范化，说明书 4-1）',
    fields: [
      { name: 'ReportID', type: 'string', required: true, maxLength: 20 },
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'CreateTime', type: 'datetime', required: true },
      { name: 'StartDate', type: 'string', required: true, maxLength: 10 },
      { name: 'EndDate', type: 'string', required: true, maxLength: 10 },
      { name: 'Progress', type: 'decimal', required: true, min: 0, max: 100 },
      { name: 'MasteredCount', type: 'int', required: true, min: 0, default: 0 },
      { name: 'WrongTotal', type: 'int', required: true, min: 0, default: 0 },
      { name: 'AbilityLevel', type: 'string', required: true, oneOf: ['A', 'B', 'C', 'D'] },
      { name: 'Warning', type: 'int', required: true, oneOf: [0, 1], default: 0 },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  /* -------------------------- 扩展表（说明书未覆盖） -------------------------- */

  USER_WORD_STATE: {
    collection: 'USER_WORD_STATE',
    pk: 'StateID',
    extension: true,
    note: '扩展表：逐词学习状态与 5/15/25 天复习节奏（PRD F3.3 / F3.4）',
    fields: [
      { name: 'StateID', type: 'string', required: true, maxLength: 40 },
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'WordID', type: 'string', required: true, maxLength: 20 },
      { name: 'State', type: 'int', required: true, oneOf: [0, 1, 2, 3] },
      { name: 'LearnedAt', type: 'datetime', default: null },
      { name: 'ReviewStage', type: 'int', required: true, min: 0, max: 3, default: 0 },
      { name: 'ReviewCount', type: 'int', min: 0, max: 3, default: 0 },
      { name: 'NextReviewAt', type: 'datetime', default: null },
      { name: 'MasteredAt', type: 'datetime', default: null },
      { name: 'StudyCount', type: 'int', min: 0, default: 0 },
      { name: 'LastStudyTime', type: 'datetime', default: null },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  QUIZ_SESSION: {
    collection: 'QUIZ_SESSION',
    pk: 'SessionID',
    extension: true,
    note: '扩展表：测试/训练会话，支撑断点续考与「答错停留、阶段重练」',
    fields: [
      { name: 'SessionID', type: 'string', required: true, maxLength: 20 },
      { name: 'UserID', type: 'string', required: true, maxLength: 20 },
      { name: 'Mode', type: 'string', required: true, oneOf: ['quiz', 'train', 'retry', 'listen'] },
      { name: 'Level', type: 'int', min: 1, max: 6, default: 1 },
      { name: 'Status', type: 'int', required: true, oneOf: [1, 2] },
      { name: 'StartTime', type: 'datetime', required: true },
      { name: 'FinishTime', type: 'datetime', default: null },
      { name: 'Questions', type: 'json', required: true, default: [] },
      { name: 'Answers', type: 'json', default: [] },
      { name: 'Attempts', type: 'json', default: {} },
      { name: 'WordWronged', type: 'json', default: {} },
      { name: 'CorrectCount', type: 'int', min: 0, default: 0 },
      { name: 'FirstCorrectCount', type: 'int', min: 0, default: 0 },
      { name: 'PlanID', type: 'string', maxLength: 20, default: '' },
      { name: 'Extra', type: 'json', default: {} }
    ]
  },

  // 审计日志（说明书 3.6(4) AuditLog.Write / 10.2 业务日志）：只增不改，超量截断
  AUDIT_LOG: {
    collection: 'AUDIT_LOG',
    pk: 'AuditID',
    note: '审计日志表（扩展：承载登录、发布、方案、报告等关键动作）',
    fields: [
      { name: 'AuditID', type: 'string', required: true, maxLength: 40 },
      { name: 'UserID', type: 'string', required: true, allowEmpty: true, maxLength: 20 },
      { name: 'Action', type: 'string', required: true, maxLength: 30 },
      { name: 'Detail', type: 'string', required: true, allowEmpty: true, maxLength: 500 },
      { name: 'ResultCode', type: 'number', required: true, min: 0, max: 9999 },
      { name: 'CreateTime', type: 'datetime', required: true }
    ]
  },
  CONFIG: {
    collection: 'CONFIG',
    pk: 'ConfigID',
    extension: true,
    note: '扩展表：分级配置、业务阈值、配置版本与站内通知（单文档）',
    fields: [
      { name: 'ConfigID', type: 'string', required: true, maxLength: 20 },
      { name: 'GradeConfig', type: 'json', required: true, default: {} },
      { name: 'Rules', type: 'json', required: true, default: {} },
      { name: 'Versions', type: 'json', default: [] },
      { name: 'Notifications', type: 'json', default: [] },
      { name: 'UpdateTime', type: 'datetime', required: true }
    ]
  }
};

/** 说明书 5-2 的 13 个索引，外加扩展表索引 */
const INDEXES = [
  { name: 'PRIMARY', table: 'USER', fields: ['UserID'], unique: true, desc: '按 ID 取用户' },
  { name: 'uk_user_phone', table: 'USER', fields: ['Phone'], unique: true, desc: '手机号登录、注册查重' },
  { name: 'idx_user_class', table: 'USER', fields: ['ClassID'], unique: false, desc: '按班级取学生名单' },
  { name: 'idx_user_parent', table: 'USER', fields: ['ParentID'], unique: false, desc: '家长端查绑定的孩子' },
  { name: 'uk_word_word', table: 'WORD', fields: ['Word'], unique: true, desc: '词汇录入查重' },
  { name: 'idx_word_level', table: 'WORD', fields: ['Level', 'Frequency'], unique: false, desc: '按级别取词、按频率排序' },
  { name: 'idx_question_word', table: 'QUESTION', fields: ['WordID', 'Difficulty'], unique: false, desc: '按词汇抽题' },
  { name: 'idx_answer_user_time', table: 'ANSWER_RECORD', fields: ['UserID', 'AnswerTime'], unique: false, desc: '按学生与时间区间统计' },
  { name: 'idx_answer_question', table: 'ANSWER_RECORD', fields: ['QuestionID'], unique: false, desc: '统计题目正确率' },
  { name: 'uk_wrong_user_word', table: 'WRONG_WORD', fields: ['UserID', 'WordID'], unique: true, desc: '错题去重' },
  { name: 'idx_wrong_mastered', table: 'WRONG_WORD', fields: ['UserID', 'Mastered'], unique: false, desc: '筛选未掌握错题' },
  { name: 'idx_plan_user_time', table: 'TRAIN_PLAN', fields: ['UserID', 'CreateTime'], unique: false, desc: '查最近训练方案' },
  { name: 'idx_report_user_time', table: 'REPORT', fields: ['UserID', 'CreateTime'], unique: false, desc: '查历史报告' },
  // 扩展表索引
  { name: 'uk_state_user_word', table: 'USER_WORD_STATE', fields: ['UserID', 'WordID'], unique: true, desc: '逐词状态唯一' },
  { name: 'idx_state_review', table: 'USER_WORD_STATE', fields: ['UserID', 'NextReviewAt'], unique: false, desc: '取待复习词' },
  { name: 'idx_session_user_time', table: 'QUIZ_SESSION', fields: ['UserID', 'StartTime'], unique: false, desc: '查最近会话' },
  { name: 'idx_audit_user_time', table: 'AUDIT_LOG', fields: ['UserID', 'CreateTime'], unique: false, desc: '按用户查审计轨迹' },
  { name: 'idx_audit_action_time', table: 'AUDIT_LOG', fields: ['Action', 'CreateTime'], unique: false, desc: '按动作统计' }
];

/* ------------------------------ 枚举与转换工具 ------------------------------ */

const FREQ_TO_INT = { high: 1, mid: 2, low: 3 };
const INT_TO_FREQ = { 1: 'high', 2: 'mid', 3: 'low' };
const TRAIN_TYPE = { wrong: 1, level: 2 };
const TRAIN_TYPE_LABEL = { 1: '错题巩固', 2: '分级巩固' };
const STATUS_TO_INT = { pending: 0, published: 1, rejected: 2, disabled: 3 };

function num(v, dft) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dft;
}

function str(v) {
  return v === undefined || v === null ? '' : String(v);
}

function toTime(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return v;
  const t = Date.parse(String(v).replace(/-/g, '/'));
  return Number.isFinite(t) ? t : null;
}

function dateKey(ts) {
  const d = new Date(ts || Date.now());
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function round2(v) {
  return Math.round(num(v, 0) * 100) / 100;
}

/** 由词汇级别推导题目难度（1~5）：3 级词 ≈ 3 星 */
function difficultyOf(word) {
  const lv = num(word && word.level, 1);
  return Math.min(5, Math.max(1, Math.round(0.6 * lv + 0.6)));
}

/* ------------------------------ 校验 ------------------------------ */

/**
 * 按说明书第 6 章校验单行
 * @returns {{ok:boolean, errors:string[]}}
 */
function validateRow(tableName, row) {
  const table = TABLES[tableName];
  const errors = [];
  if (!table) return { ok: false, errors: ['未知表 ' + tableName] };
  if (!row || typeof row !== 'object') return { ok: false, errors: [tableName + ' 行不是对象'] };

  table.fields.forEach((f) => {
    const v = row[f.name];
    if (f.required && (v === undefined || v === null || (v === '' && !f.allowEmpty))) {
      // 数值 0 合法
      if (!(typeof v === 'number' && v === 0)) {
        errors.push(tableName + '.' + f.name + ' 必填');
        return;
      }
    }
    if (v === undefined || v === null || v === '') return;

    if (f.type === 'int' || f.type === 'decimal') {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errors.push(tableName + '.' + f.name + ' 应为数字');
        return;
      }
      if (f.min !== undefined && v < f.min) errors.push(tableName + '.' + f.name + ' 小于下限 ' + f.min);
      if (f.max !== undefined && v > f.max) errors.push(tableName + '.' + f.name + ' 超过上限 ' + f.max);
    }

    if (f.oneOf && f.oneOf.indexOf(v) < 0) {
      errors.push(tableName + '.' + f.name + ' 取值非法：' + v);
    }

    if ((f.type === 'string' || f.type === 'datetime') && f.maxLength && String(v).length > f.maxLength) {
      errors.push(tableName + '.' + f.name + ' 超长（' + String(v).length + '>' + f.maxLength + '）');
    }
  });

  return { ok: errors.length === 0, errors };
}

/** 批量校验，返回首个错误 */
function validateRows(tableName, rows) {
  for (let i = 0; i < rows.length; i += 1) {
    const r = validateRow(tableName, rows[i]);
    if (!r.ok) return { ok: false, errors: r.errors, index: i };
  }
  return { ok: true, errors: [], index: -1 };
}

/** 唯一键检查（内存内） */
function checkUnique(tableName, rows) {
  const table = TABLES[tableName];
  const errors = [];
  INDEXES.filter((i) => i.table === tableName && i.unique && i.name !== 'PRIMARY').forEach((idx) => {
    const seen = new Map();
    rows.forEach((row) => {
      const key = idx.fields.map((f) => str(row[f])).join('\u0001');
      if (!key.replace(/\u0001/g, '')) return;
      if (seen.has(key)) {
        errors.push(tableName + ' 违反唯一约束 ' + idx.name + '：' + key.replace(/\u0001/g, '/'));
      } else {
        seen.set(key, true);
      }
    });
  });
  return { ok: errors.length === 0, errors };
}

/**
 * 业务阈值的兜底默认值（与 mock/config.js 的 RULE_CONFIG 保持一致）
 *
 * 为什么放在 schema 里：repo 读 CONFIG 行时如果 Rules 是空的（历史数据 / 早期版本
 * 在 CONFIG 行缺失时写成了 {}），必须用默认值补齐，否则 `rules.ability.A`
 * 会直接把首页、个人中心、报告页整条链路打挂。
 * check-db.js 会校验这里与 mock/config.js 的 RULE_CONFIG 一致，避免两边漂移。
 */
const RULE_DEFAULTS = {
  quizCount: 10,
  upgradeLine: 0.8,
  trainMax: 10,
  trainWeight: { wrong: 0.6, decay: 0.4 },
  decayDays: 7,
  ability: { A: 0.9, B: 0.75, C: 0.6 },
  abilityProgress: 0.8,
  warningRate: 0.6,
  reportRange: 7,
  sessionHours: 24,
  wrongMasteredCount: 1
};

module.exports = {
  RULE_DEFAULTS,
  TABLES,
  INDEXES,
  FREQ_TO_INT,
  INT_TO_FREQ,
  TRAIN_TYPE,
  TRAIN_TYPE_LABEL,
  STATUS_TO_INT,
  validateRow,
  validateRows,
  checkUnique,
  difficultyOf,
  dateKey,
  toTime,
  num,
  str,
  round2
};
