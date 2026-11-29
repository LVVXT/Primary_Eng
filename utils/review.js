/**
 * utils/review.js —— 掌握判定与复习节奏（纯函数，可脱离小程序单测）
 *
 * 规则（design.md 5.5）：
 *   首次学习完成 → 第 5 天第 1 次复习 → 完成后第 15 天第 2 次 → 完成后第 25 天第 3 次
 *   → 三次复习全部按时答对，才标记为「已掌握」（state = 3）
 *
 * 关键约束：
 *   - 复习未到期时答对，只记录练习，不推进复习进度（防止「练一次就升级」）。
 *   - 复习到期后答对，推进一次；推进满 3 次才算掌握。
 *   - 任何阶段答错，复习进度清零，重新按第 5 天周期排队；已掌握词答错会退回待复习。
 *   - 取消掌握后回到「未学习」，重新进入待学习列表。
 */

const DAY = 86400000;
/** 三次复习的间隔：首次学习后 5 天、第 1 次复习后 15 天、第 2 次复习后 25 天 */
const GAPS = [5, 15, 25];
const TOTAL = GAPS.length;

const STATE_TEXT = { 0: '未学习', 1: '学习中', 2: '待复习', 3: '已掌握' };

function create() {
  return {
    state: 0,
    studyCount: 0,
    lastStudyTime: null,
    learnedAt: null,
    reviewStage: 0,
    reviewCount: 0,
    nextReviewAt: null,
    masteredAt: null
  };
}

/** 补齐字段（兼容旧快照），返回同一个对象 */
function normalize(st, now) {
  const base = create();
  const t = now || Date.now();
  Object.keys(base).forEach((k) => {
    if (st[k] === undefined) st[k] = base[k];
  });
  // 旧快照里「已掌握」没有复习记录 → 视为已完成三次复习
  if (st.state === 3 && st.reviewStage < TOTAL) {
    st.reviewStage = TOTAL;
    st.reviewCount = Math.max(st.reviewCount || 0, TOTAL);
    st.learnedAt = st.learnedAt || st.lastStudyTime || t;
    st.masteredAt = st.masteredAt || st.lastStudyTime || t;
    st.nextReviewAt = null;
  }
  // 待复习但没有排期 → 视为立即到期，避免词汇卡死
  if (st.state === 2 && !st.nextReviewAt) {
    st.learnedAt = st.learnedAt || st.lastStudyTime || t;
    st.nextReviewAt = t;
  }
  return st;
}

/** 当天 00:00 的时间戳（到期按自然日判断） */
function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function isDue(st, now) {
  const t = now || Date.now();
  if (st.state !== 2 || st.nextReviewAt == null) return false;
  return startOfDay(t) >= startOfDay(st.nextReviewAt);
}

/** 首次学习完成：进入待复习，排第 1 次复习 */
function markLearned(st, now) {
  const t = now || Date.now();
  st.state = 2;
  st.learnedAt = t;
  st.reviewStage = 0;
  st.reviewCount = 0;
  st.nextReviewAt = t + GAPS[0] * DAY;
  st.masteredAt = null;
  st.studyCount = (st.studyCount || 0) + 1;
  st.lastStudyTime = t;
  return st;
}

/**
 * 答对
 * @param {object} st 词状态
 * @param {number} now 当前时间
 * @param {boolean} allowAdvance 是否允许推进复习（本次练习里该词答错过则传 false）
 */
function markCorrect(st, now, allowAdvance) {
  const t = now || Date.now();
  if (!st.learnedAt) {
    markLearned(st, t);
    return { learned: true, advanced: false, mastered: false, due: false };
  }

  st.studyCount = (st.studyCount || 0) + 1;
  st.lastStudyTime = t;

  const due = isDue(st, t);
  if (allowAdvance === false || !due) {
    return { learned: false, advanced: false, mastered: false, due };
  }

  const stage = Math.min(TOTAL, (st.reviewStage || 0) + 1);
  st.reviewStage = stage;
  st.reviewCount = (st.reviewCount || 0) + 1;

  if (stage >= TOTAL) {
    st.state = 3;
    st.masteredAt = t;
    st.nextReviewAt = null;
    return { learned: false, advanced: true, mastered: true, due: true };
  }

  st.state = 2;
  st.nextReviewAt = t + GAPS[stage] * DAY;
  return { learned: false, advanced: true, mastered: false, due: true };
}

/** 答错：复习进度清零；未完成首次学习的词回到「学习中」 */
function markWrong(st, now) {
  const t = now || Date.now();
  st.studyCount = (st.studyCount || 0) + 1;
  st.lastStudyTime = t;
  st.masteredAt = null;

  if (!st.learnedAt) {
    st.state = 1;
    st.reviewStage = 0;
    st.nextReviewAt = null;
    return { reset: true, learned: false };
  }

  st.state = 2;
  st.reviewStage = 0;
  st.nextReviewAt = t + GAPS[0] * DAY;
  return { reset: true, learned: true };
}

/**
 * 一键掌握：跳过后续复习节奏，直接标记为已掌握（PRD F3.2）
 *
 * 与「按 5/15/25 天推进」的结果保持一致：三次复习记满、不再排下一次复习；
 * 区别只是不经过复习轮次，由学生/老师在测试中直接判定「这个词已经会了」。
 */
function markMastered(st, now) {
  const t = now || Date.now();
  st.state = 3;
  st.learnedAt = st.learnedAt || t;
  st.reviewStage = TOTAL;
  st.reviewCount = Math.max(st.reviewCount || 0, TOTAL);
  st.nextReviewAt = null;
  st.masteredAt = t;
  st.lastStudyTime = t;
  st.studyCount = (st.studyCount || 0) + 1;
  return { state: st.state, masteredAt: t };
}

/** 取消掌握：回到未学习，重新进入待学习列表 */
function reset(st) {
  st.state = 0;
  st.learnedAt = null;
  st.reviewStage = 0;
  st.reviewCount = 0;
  st.nextReviewAt = null;
  st.masteredAt = null;
  return st;
}

function daysUntil(ts, now) {
  const a = new Date(now || Date.now());
  a.setHours(0, 0, 0, 0);
  const b = new Date(ts);
  b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / DAY);
}

function dayGapText(ts, now) {
  const d = daysUntil(ts, now);
  if (d <= 0) return '今天复习';
  if (d === 1) return '明天复习';
  return d + ' 天后复习';
}

/** 展示文案：状态、复习进度、下次复习时间 */
function label(st, now) {
  const t = now || Date.now();
  const stage = st.reviewStage || 0;
  const due = isDue(st, t);
  let stateText = STATE_TEXT[st.state] || STATE_TEXT[0];
  if (st.state === 2) stateText = due ? '待复习 · 已到期' : '待复习';
  return {
    stateText,
    due,
    reviewStage: stage,
    remainReviews: Math.max(0, TOTAL - stage),
    reviewText: st.state === 3 ? '已完成 ' + TOTAL + ' 次复习' : '已复习 ' + stage + '/' + TOTAL,
    nextReviewText: st.state === 3
      ? '已掌握'
      : (!st.nextReviewAt ? '—' : due ? '今天复习' : dayGapText(st.nextReviewAt, t))
  };
}

/** 答对后的反馈文案（测试页与训练页共用，避免两处口径不一致） */
function correctDesc(r, everWrong) {
  if (!r) return '这次练习已记录';
  if (r.mastered) return '完成 3 次复习，已掌握';
  if (r.advanced) return '复习进度 ' + r.reviewStage + '/' + TOTAL;
  if (r.learned) return '首次学会，' + (r.nextReviewText || '5 天后复习');
  if (everWrong) return '这个词刚出错过，看一眼单词卡';
  return '复习未到期，这次练习已记录';
}

module.exports = {
  DAY,
  GAPS,
  TOTAL,
  STATE_TEXT,
  create,
  normalize,
  isDue,
  markLearned,
  markCorrect,
  markWrong,
  markMastered,
  reset,
  daysUntil,
  dayGapText,
  startOfDay,
  label,
  correctDesc
};
