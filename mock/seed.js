/**
 * mock/seed.js —— 初始状态种子（模拟数据库快照）
 *
 * 说明：mock/ 下只存放「不可变的内容数据」（词库、用户、配置），
 *      seed 负责把它们组装成一份可读写的状态快照，首次启动写入本地存储，
 *      后续所有变更由 services/api.js 读写该快照，页面永不直接改数据。
 */

const { WORDS } = require('./words');
const users = require('./users');
const { GRADE_CONFIG, RULE_CONFIG, CONFIG_VERSIONS } = require('./config');
const review = require('../utils/review');
const question = require('../services/question');

const DAY = 86400000;

function daysAgo(n, hour) {
  const d = new Date(Date.now() - n * DAY);
  if (hour != null) d.setHours(hour, Math.floor(Math.random() * 50));
  return d.getTime();
}

/** 上个月第 day 天 19 点（日历翻页用例要求「上个月也有学习记录」，与今天是几号无关） */
function prevMonthDay(day, hour) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, day, hour == null ? 19 : hour, 5, 0, 0);
  return d.getTime();
}

/** 近 7 天答题记录模板：[距今天数, 总题数, 正确数] */
const DAILY_ANSWER = [
  [6, 5, 4],
  [5, 6, 5],
  [4, 5, 4],
  [3, 7, 5],
  [2, 5, 4],
  [1, 6, 5],
  [0, 4, 3]
];

/** 错题种子：[wordId, 题型, 错误次数, 距今天数] */
const WRONG_SEED = [
  ['W013', 1, 2, 3],
  ['W014', 2, 4, 1],
  ['W030', 3, 1, 5],
  ['W032', 1, 3, 6],
  ['W034', 3, 2, 2],
  ['W025', 2, 3, 1],
  ['W027', 1, 1, 4],
  ['W035', 2, 4, 2],
  ['W020', 1, 2, 8]
];

/** 日历演示：更早的答题记录 [距今天数, 总题数, 正确数]（第 7 天故意留空，保证连续天数 = 7） */
const HISTORY_ANSWER = [
  [8, 6, 5], [9, 4, 3], [10, 5, 4],
  [12, 6, 5], [13, 4, 3], [15, 5, 4],
  [16, 6, 4], [18, 4, 3], [19, 5, 4],
  [22, 6, 5], [23, 4, 3], [25, 5, 4]
];

/** 3 级：已完成三次复习的已掌握词 */
const MASTERED_L3 = ['W025', 'W028'];
/** 3 级：学习中（浏览过、还没答对过） */
const LEARNING_L3 = ['W026', 'W027', 'W029'];
/**
 * 3 级：待复习 —— [词 id, 已完成复习次数, 首次学习距今天数, 距下次复习天数（负数 = 已到期）]
 * 5 个待复习词 + 5 个待学词，正好填满星云球的 10 个位置
 */
const REVIEW_L3 = [
  ['W030', 0, 12, -3],
  ['W032', 1, 30, -1],
  ['W033', 2, 60, 0],
  ['W034', 0, 9, -6],
  ['W035', 1, 22, 2]
];

/** 已完成三次复习的掌握状态 */
function masteredState(learnedDaysAgo, masteredDaysAgo) {
  const learnedAt = daysAgo(learnedDaysAgo, 20);
  const masteredAt = daysAgo(masteredDaysAgo, 20);
  return {
    state: 3,
    studyCount: 6,
    lastStudyTime: masteredAt,
    learnedAt,
    reviewStage: review.TOTAL,
    reviewCount: review.TOTAL,
    nextReviewAt: null,
    masteredAt
  };
}

/** 待复习状态（nextOffsetDays 为负表示已过期） */
function reviewState(learnedDaysAgo, stage, nextOffsetDays) {
  return {
    state: 2,
    studyCount: stage + 1,
    lastStudyTime: daysAgo(1, 20),
    learnedAt: daysAgo(learnedDaysAgo, 20),
    reviewStage: stage,
    reviewCount: stage,
    nextReviewAt: Date.now() + nextOffsetDays * DAY,
    masteredAt: null
  };
}

/** 学习中状态 */
function learningState(days) {
  const st = review.create();
  st.state = 1;
  st.studyCount = 1;
  st.lastStudyTime = daysAgo(days, 20);
  return st;
}

function createSeed() {
  const words = WORDS.map((w) => Object.assign({}, w));

  // 给驳回的词补一条审核意见（P09 列表回显）
  words.forEach((w) => {
    if (w.word === 'dictionary') {
      w.auditNote = '释义过于书面化，建议改为「字典；词典」并补一个例句';
      w.auditor = '王雅静';
    }
  });

  const wordStates = {};
  words.forEach((w) => {
    wordStates[w.id] = review.create();
  });
  words.forEach((w) => {
    if (w.status !== 1) return;
    if (w.level <= 2) {
      // 1、2 级视为已经走完「学习 + 三次复习」，两天前完成最后一次复习
      wordStates[w.id] = masteredState(48 + (w.id.charCodeAt(3) % 5), 2);
    }
  });
  MASTERED_L3.forEach((id) => {
    wordStates[id] = masteredState(38, 6);
  });
  LEARNING_L3.forEach((id, i) => {
    wordStates[id] = learningState(2 + i);
  });
  REVIEW_L3.forEach((row) => {
    wordStates[row[0]] = reviewState(row[2], row[1], row[3]);
  });

  const wrongWords = WRONG_SEED.map((row, i) => ({
    id: 'WW' + String(i + 1).padStart(3, '0'),
    userId: users.STUDENT.id,
    wordId: row[0],
    type: row[1],
    wrongCount: row[2],
    firstWrongTime: daysAgo(row[3] + 2, 19),
    lastWrongTime: daysAgo(row[3], 19),
    mastered: wordStates[row[0]] && wordStates[row[0]].state === 3 ? 1 : 0
  }));

  // 近 7 天 + 历史答题记录（日历页需要本月有学习的日期）
  const answers = [];
  let seq = 0;
  const published = words.filter((w) => w.status === 1);
  const pushDay = (offset, total, correct, base) => {
    for (let i = 0; i < total; i += 1) {
      const w = published[(offset * 3 + i * 5) % published.length];
      const type = (i % 3) + 1;
      seq += 1;
      answers.push({
        id: 'A' + String(seq).padStart(4, '0'),
        userId: users.STUDENT.id,
        sessionId: 'SEED-' + offset,
        questionId: 'Q_' + w.id + '_' + type,
        wordId: w.id,
        type,
        isCorrect: i < correct ? 1 : 0,
        time: (base || daysAgo(offset, 19)) + i * 40000,
        duration: 4 + (i % 7),
        source: 'seed'
      });
    }
  };
  DAILY_ANSWER.forEach((day) => pushDay(day[0], day[1], day[2]));
  HISTORY_ANSWER.forEach((day) => pushDay(day[0], day[1], day[2]));
  // 上个月固定三天有学习记录：日历翻到上个月要能看到学习日，
  // 只靠「距今天数」的固定偏移会随日期漂移（月末跑测试时 25 天前仍是本月）→ 断言偶发失败
  [3, 9, 16].forEach((day, i) => pushDay(60 + i, 4, 3, prevMonthDay(day)));

  // 今日训练方案（错题巩固）
  const candidates = wrongWords
    .filter((x) => !x.mastered)
    .map((x) => Object.assign({}, x, {
      word: words.find((w) => w.id === x.wordId)
    }))
    .filter((x) => x.word);
  const ranked = require('../utils/train').rank(candidates, {
    wrongCoef: RULE_CONFIG.trainWeight.wrong,
    decayCoef: RULE_CONFIG.trainWeight.decay,
    decayDays: RULE_CONFIG.decayDays,
    limit: RULE_CONFIG.trainMax
  });
  const planWords = ranked.map((x) => x.word);
  const planQuestions = question.buildForWords(planWords);
  const plans = [
    {
      id: 'P20261102001',
      userId: users.STUDENT.id,
      type: 'wrong',
      typeLabel: '错题巩固',
      wordIds: planWords.map((w) => w.id),
      questions: planQuestions,
      status: 0,
      rate: null,
      createdAt: daysAgo(0, 8),
      finishedAt: null,
      estimatedMin: Math.max(5, Math.round(planQuestions.length * 0.55))
    }
  ];

  const classes = users.CLASSES.map((c) => Object.assign({}, c, {
    createTime: daysAgo(60, 9),
    studentCount: 0
  }));

  return {
    // schema 5：班级改为多班级数组（classes），班级人数由 USER 表实时统计
    schema: 5,
    createdAt: Date.now(),
    reports: [],
    role: 0,
    user: null,
    savedStudent: null,
    classes,
    classInfo: classes[0],
    words,
    wordStates,
    wrongWords,
    answers,
    sessions: [],
    plans,
    config: JSON.parse(JSON.stringify(GRADE_CONFIG)),
    rules: JSON.parse(JSON.stringify(RULE_CONFIG)),
    versions: JSON.parse(JSON.stringify(CONFIG_VERSIONS)),
    auditLogs: [],
    // 种子通知只属于演示学生，避免新注册学生看到别人的消息（数据隔离）
    notifications: [
      { id: 'N1', type: 'train', title: '今日训练已生成', desc: '为你准备了 ' + planWords.length + ' 道针对性练习', to: 1, user: users.STUDENT.id, time: daysAgo(0, 8), read: false },
      { id: 'N2', type: 'report', title: '本周学情已更新', desc: '近 7 天正确率 79%，能力等级 B', to: 1, user: users.STUDENT.id, time: daysAgo(1, 21), read: false }
    ]
  };
}

module.exports = { createSeed, DAILY_ANSWER, WRONG_SEED };
