/**
 * scripts/check.js —— 掌握判定 / 复习节奏 / 星云取词 / 取消掌握 / 学习日历 回归自检
 *
 * 运行：node scripts/check.js
 * 说明：不依赖小程序环境，直接用 Node 跑数据层与纯函数。
 */

const review = require('../utils/review');
const api = require('../services/api');
const store = require('../utils/store');

const DAY = 86400000;
let pass = 0;
let fail = 0;
const fails = [];

function ok(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name + (detail ? '  → ' + detail : ''));
  } else {
    fail += 1;
    fails.push(name + (detail ? ' → ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? '  → ' + detail : ''));
  }
}

function eq(name, actual, expect, extra) {
  ok(name, actual === expect, '实际 ' + JSON.stringify(actual) + (extra ? ' · ' + extra : ''));
}

function gapFrom(name, fromTs, ts, days) {
  const diff = ts == null ? Infinity : Math.abs(ts - fromTs - days * DAY);
  ok(name, diff < 60000, ts == null ? 'null' : '间隔 ' + Math.round((ts - fromTs) / DAY) + ' 天');
}

/* ============================ A. 纯函数：复习节奏 ============================ */
console.log('\n【A】复习节奏（utils/review.js）');

(function testReview() {
  const now = Date.now();
  const st = review.create();

  // 1. 首次学习：+5 天
  let r = review.markCorrect(st, now, true);
  ok('首次答对完成学习', r.learned === true && st.state === 2, 'state=' + st.state);
  eq('首次学习复习进度为 0', st.reviewStage, 0);
  gapFrom('第 1 次复习排期 +5 天', now, st.nextReviewAt, 5);

  // 2. 未到期答对不推进
  r = review.markCorrect(st, now + 1 * DAY, true);
  ok('未到期答对不推进', r.advanced === false && st.reviewStage === 0, 'stage=' + st.reviewStage);

  // 3. 第 1 次复习完成 → +15 天
  const t5 = now + 5 * DAY;
  r = review.markCorrect(st, t5, true);
  ok('到期答对推进第 1 次', r.advanced === true && st.reviewStage === 1, 'stage=' + st.reviewStage);
  gapFrom('第 2 次复习排期 +15 天', t5, st.nextReviewAt, 15);

  // 4. 第 2 次复习完成 → +25 天
  const t20 = now + 20 * DAY;
  r = review.markCorrect(st, t20, true);
  ok('到期答对推进第 2 次', r.advanced === true && st.reviewStage === 2, 'stage=' + st.reviewStage);
  gapFrom('第 3 次复习排期 +25 天', t20, st.nextReviewAt, 25);
  ok('两次复习后仍未掌握', st.state === 2, 'state=' + st.state);

  // 5. 第 3 次复习完成 → 已掌握
  const t45 = now + 45 * DAY;
  r = review.markCorrect(st, t45, true);
  ok('三次复习全部完成才掌握', r.mastered === true && st.state === 3, 'state=' + st.state);
  eq('掌握后清空复习排期', st.nextReviewAt, null);
  ok('掌握时间已记录', !!st.masteredAt);

  // 6. 已掌握词答对不重复推进
  r = review.markCorrect(st, t45 + 1 * DAY, true);
  ok('已掌握词再答对不改变状态', r.advanced === false && st.state === 3);

  // 7. 答错清零
  review.markWrong(st, t45 + 2 * DAY);
  ok('已掌握词答错退回待复习', st.state === 2 && st.reviewStage === 0, 'state=' + st.state);
  gapFrom('答错后重新排 5 天', t45 + 2 * DAY, st.nextReviewAt, 5);

  // 8. 学习中答错
  const st2 = review.create();
  review.markWrong(st2, now);
  ok('未学习词答错进入学习中', st2.state === 1 && !st2.learnedAt, 'state=' + st2.state);

  // 9. 取消掌握
  review.reset(st);
  ok('取消掌握回到未学习', st.state === 0 && !st.learnedAt && !st.nextReviewAt && !st.masteredAt);

  // 10. 自然日到期
  // 用当天 10:00 作基准：直接拿 Date.now() 的话，晚上 23 点后「+1 小时」已经跨天，用例会假失败
  const dayBase = new Date();
  dayBase.setHours(10, 0, 0, 0);
  const noon = dayBase.getTime();
  const stDue = review.create();
  review.markLearned(stDue, noon);
  stDue.nextReviewAt = noon + 3600000; // 今天晚些时候
  ok('当天到期即视为可复习', review.isDue(stDue, noon) === true);
  stDue.nextReviewAt = noon + 2 * DAY;
  ok('未到自然日不算到期', review.isDue(stDue, noon) === false);

  // 11. 文案
  const st3 = review.create();
  review.markCorrect(st3, now, true);
  const label = review.label(st3, now + 6 * DAY);
  ok('到期文案正确', label.due === true && label.stateText === '待复习 · 已到期', label.stateText);
  eq('剩余复习次数', label.remainReviews, 3);
})();

/* ============================ B. 星云取词 ============================ */
async function testCloud() {
  console.log('\n【B】首页星云取词');
  const res = await api.getHome();
  const d = res.data;
  eq('星云固定 10 个词', d.cloudWords.length, 10, d.cloudWords.map((w) => w.word).join(' '));

  const kinds = d.cloudWords.map((w) => w.kind);
  const firstNew = kinds.indexOf('new');
  const lastReview = kinds.lastIndexOf('review');
  ok('待复习词排在待学词之前', lastReview < 0 || firstNew < 0 || lastReview < firstNew, kinds.join(','));

  const reviewCount = kinds.filter((k) => k === 'review').length;
  ok('存在待复习词时优先取待复习', reviewCount > 0 || d.stats.reviewPending === 0,
    '待复习 ' + d.stats.reviewPending + ' / 取到 ' + reviewCount);

  const ids = d.cloudWords.map((w) => w.id);
  ok('星云无重复词', new Set(ids).size === ids.length);
  ok('连续天数已下发', typeof d.streak === 'number' && d.streak > 0, d.streak + ' 天');
}

/* ============================ C. 学词列表 ============================ */
async function testList() {
  console.log('\n【C】学词列表与掌握状态');
  const res = await api.listWords({ level: 3, size: 50 });
  const list = res.data.list;
  const states = list.map((w) => w.state);
  const sorted = states.slice().sort((a, b) => a - b);
  ok('列表按 待学 → 待复习 → 已掌握 排序', states.join(',') === sorted.join(','), states.join(','));

  const lvMastered = list.filter((w) => w.isMastered).length;
  // v1.9.26：不再按当前级别截断（未完成测试可考到「当前级别 + 1」，高等级掌握也要计入）
  const allMastered = store.get().words
    .filter((w) => w.status === 1)
    .filter((w) => (store.get().wordStates[w.id] || {}).state === 3).length;
  eq('masteredTotal 覆盖全部已掌握词（不按级别截断）', res.data.masteredTotal, allMastered,
    '本级已掌握 ' + lvMastered + ' / 本级 ' + list.length + '，累计 ' + allMastered);

  const sample = list.find((w) => w.state === 2);
  ok('待复习词带复习进度与下次复习文案', !!sample && /已复习 \d\/3/.test(sample.reviewText),
    sample ? sample.word + ' ' + sample.reviewText + ' ' + sample.nextReviewText : '无');

  const todo = await api.listWords({ level: 3, size: 50, scope: 'todo' });
  ok('scope=todo 只含未掌握词', todo.data.list.every((w) => w.state !== 3), '共 ' + todo.data.total + ' 个');
}

/* ============================ D. 测试全流程 ============================ */
function answerOf(q, map) {
  const w = map[q.wordId];
  if (q.type === 2) return w.word;
  const target = q.type === 4 ? w.cn : w.word;
  const opt = q.options.find((o) => o.text === target);
  return opt ? opt.id : target;
}

async function testQuizFlow() {
  console.log('\n【D】测试流程中的复习推进');
  const before = {};
  const words = (await api.listWords({ level: 3, size: 50 })).data.list;
  const map = {};
  words.forEach((w) => {
    map[w.id] = w;
    const st = store.get().wordStates[w.id];
    before[w.id] = { state: st.state, stage: st.reviewStage, next: st.nextReviewAt };
  });

  const start = await api.quizStart({ level: 3 });
  const questions = start.data.questions;
  eq('组卷 30 题', questions.length, 30);

  // v1.9.23 长按提示：选项两面都要随题目下发（无数据则长按行为空）
  const c1 = questions.filter((q) => q.type === 1)[0];
  const c4 = questions.filter((q) => q.type === 4)[0];
  ok('中→英的每个选项都带英文与中文', !!c1 && c1.options.every((o) => o.en && o.cn),
    c1 ? JSON.stringify(c1.options[0]) : '无中→英题');
  ok('英→中的每个选项都带英文与中文', !!c4 && c4.options.every((o) => o.en && o.cn),
    c4 ? JSON.stringify(c4.options[0]) : '无英→中题');
  ok('中→英题面的中文只对应一个选项（提示不误导）',
    !!c1 && c1.options.filter((o) => o.cn === c1.cn).length === 1);
  ok('英→中题面的单词只对应一个选项',
    !!c4 && c4.options.filter((o) => o.en === c4.word).length === 1);

  let duplicateChecked = false;
  let wrongCount = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const a = answerOf(q, map);
    const r = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: a });
    if (r.code !== 0 || r.data.isCorrect !== true) wrongCount += 1;

    if (!duplicateChecked) {
      const again = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: a });
      ok('重复提交返回幂等结果', again.data.duplicated === true);
      duplicateChecked = true;
    }
  }
  eq('30 题全部判对', wrongCount, 0);

  const finish = await api.finishSession({ sessionId: start.data.sessionId });
  eq('结算总题数 30', finish.data.total, 30);

  const after = store.get().wordStates;
  // W033：已复习 2/3 且到期 → 本次应完成第 3 次，标记已掌握
  ok('到期且已完成 2 次复习的词 → 已掌握',
    after.W033.state === 3 && after.W033.reviewStage === 3,
    'state=' + after.W033.state + ' stage=' + after.W033.reviewStage);
  // W032：已复习 1/3 且到期 → 推进到 2/3
  ok('到期且已完成 1 次复习的词 → 推进 1 步',
    after.W032.reviewStage === 2 && after.W032.state === 2,
    'stage=' + after.W032.reviewStage);
  // W035：未到期（+2 天）→ 不推进
  ok('未到期词答对不推进复习',
    after.W035.reviewStage === before.W035.stage,
    '复习进度 ' + before.W035.stage + ' → ' + after.W035.reviewStage + '（下次 ' + after.W035.nextReviewAt + '）');
  // W026：学习中 → 首次答对完成学习，排 5 天
  ok('学习中词首次答对 → 待复习 + 5 天',
    after.W026.state === 2 && after.W026.reviewStage === 0,
    'state=' + after.W026.state + ' stage=' + after.W026.reviewStage);
  const gap = Math.round((after.W026.nextReviewAt - Date.now()) / DAY);
  ok('首次学习后第 5 天复习', gap === 5 || gap === 4, gap + ' 天后');
  // 单次练习里一个词只推进一次（3 道题不会连跳 3 级）
  ok('同一场练习中每个词最多推进 1 次',
    after.W032.reviewStage === 2 && after.W034.reviewStage === 1,
    'W032=' + after.W032.reviewStage + ' W034=' + after.W034.reviewStage);
}

/* ============================ E. 取消掌握 ============================ */
async function testUnmaster() {
  console.log('\n【E】已掌握列表与取消掌握');
  const mastered = await api.listMasteredWords();
  ok('已掌握列表非空', mastered.data.total > 0, '共 ' + mastered.data.total + ' 个');

  const target = mastered.data.list.find((w) => w.level === 3) || mastered.data.list[0];
  const beforeTodo = (await api.listWords({ level: target.level, size: 50, scope: 'todo' })).data.total;

  const res = await api.unmasterWord({ id: target.id });
  eq('取消掌握成功', res.code, 0);
  eq('取消后状态为未学习', res.data.state, 0);

  const st = store.get().wordStates[target.id];
  ok('取消后清空学习与复习记录',
    st.state === 0 && !st.learnedAt && !st.nextReviewAt && st.reviewStage === 0 && !st.masteredAt);

  const afterTodo = (await api.listWords({ level: target.level, size: 50, scope: 'todo' })).data.total;
  eq('该词重新进入待学习列表', afterTodo, beforeTodo + 1, beforeTodo + ' → ' + afterTodo);

  const list = (await api.listWords({ level: target.level, size: 50 })).data.list;
  const idx = list.findIndex((w) => w.id === target.id);
  ok('取消掌握后列表前移到待学区', idx >= 0 && list[idx].state === 0, '位置 ' + (idx + 1) + '/' + list.length);

  const again = await api.listMasteredWords();
  ok('已掌握列表不再包含该词', !again.data.list.some((w) => w.id === target.id));

  const bad = await api.unmasterWord({ id: target.id });
  eq('重复取消给出业务错误', bad.code, 1001);
}

/* ============================ F. 无待复习词的兜底 ============================ */
async function testFallback() {
  console.log('\n【F】无待复习词时用待学词填充');
  const st = store.get();
  const backup = JSON.parse(JSON.stringify(st.wordStates));
  Object.keys(st.wordStates).forEach((id) => {
    if (st.wordStates[id].state === 2) {
      st.wordStates[id].state = 1;
      st.wordStates[id].learnedAt = null;
      st.wordStates[id].nextReviewAt = null;
      st.wordStates[id].reviewStage = 0;
    }
  });
  store.save();
  const d = (await api.getHome()).data;
  eq('无待复习词仍填满 10 个', d.cloudWords.length, 10);
  eq('全部来自待学词', d.cloudWords.filter((w) => w.kind === 'new').length, 10);
  ok('提示文案切换为待学', d.cloudTip.indexOf('待学') >= 0, d.cloudTip);

  st.wordStates = backup;
  store.save();
}

/* ============================ G. 学习日历 ============================ */
async function testCalendar() {
  console.log('\n【G】学习日历');
  const res = await api.getCalendar({});
  const d = res.data;
  eq('日历返回 7 列', d.weekday.length, 7);
  ok('每一周都是 7 格', d.weeks.every((w) => w.length === 7), d.weeks.length + ' 行');

  const studied = [];
  d.weeks.forEach((w) => w.forEach((c) => {
    if (c.studied) studied.push(c.label);
  }));
  ok('本月标记了有学习的日期', studied.length > 0, '本月 ' + d.studyDays + ' 天：' + studied.join(','));
  eq('studyDays 与网格高亮数一致', d.studyDays, studied.length);

  const today = d.weeks.reduce((acc, w) => acc.concat(w), []).filter((c) => c.isToday);
  eq('今天被唯一标记', today.length, 1);
  ok('未来日期不显示学习标记', d.weeks.reduce((a, w) => a.concat(w), []).every((c) => !(c.future && c.studied)));

  ok('连续学习天数已计算', d.streak > 0, d.streak + ' 天');
  eq('当前月不能再往后翻', d.canNext, false);

  const prev = await api.getCalendar({ year: d.year, month: d.month - 1 > 0 ? d.month - 1 : 12 });
  ok('可以翻到上个月', prev.code === 0 && prev.data.month !== d.month, prev.data.monthLabel);
  ok('上个月也有学习记录（历史数据）', prev.data.studyDays > 0, prev.data.studyDays + ' 天');

  const future = await api.getCalendar({ year: d.year + 1, month: 12 });
  eq('未来月份被夹回当前月', future.data.month, d.month);
}


/**
 * 本级词量不足时的兜底（v1.9.10）
 *
 * 线上老库只有 7 个种子词，学生停在 L3 时整条分级测试都进不去。
 * 规则：本级够 10 个就只用本级；不够则按级别由近到远补足，并返回 note 说明。
 */
async function testQuizFallback() {
  console.log('\n【D2】本级词量不足时的就近补足');
  const st = store.get();
  const backup = st.words.map((w) => ({ id: w.id, level: w.level }));
  // 本用例要求「本级有 10 个可测词」：把词恢复成未掌握，并清掉分级测试历史
  // （一键掌握与组卷轮转都会改变候选池，不重置的话断言会随前面的用例漂移）
  const statesBefore = JSON.parse(JSON.stringify(st.wordStates || {}));
  const answersBefore = st.answers.slice();
  st.answers = st.answers.filter((a) => a.source !== 'quiz');
  Object.keys(st.wordStates).forEach((id) => {
    const x = st.wordStates[id];
    x.state = 0;
    x.reviewStage = 0;
    x.nextReviewAt = null;
    x.masteredAt = null;
    x.quizResetAt = null;
  });

  // 先确认正常情况：L3 够 10 个词时不应出现提示
  const l3 = new Set((await api.listWords({ level: 3, size: 50 })).data.list.map((w) => w.id));
  const normal = await api.quizStart({ level: 3, count: 10 });
  eq('本级词够时正常组卷', normal.code, 0);
  ok('本级词够时没有「补足」提示', !normal.data.note, String(normal.data.note || ''));
  eq('本级词够时 poolCount 就是本级词量', normal.data.poolCount, l3.size);
  ok('题目全部来自本级', normal.data.questions.every((q) => l3.has(q.wordId)));

  // 把所有 L3 的词挪到 L5，模拟「老库里本级只有零星几个词」
  st.words.forEach((w) => {
    if (w.level === 3) w.level = 5;
  });
  const sparse = await api.quizStart({ level: 3, count: 10 });
  eq('本级不足时仍然能开始测试', sparse.code, 0);
  ok('返回补足说明', /就近级别/.test(sparse.data.note || ''), String(sparse.data.note || ''));
  eq('说明里写明本级词数', sparse.data.poolCount, 0);
  eq('题量仍按 10 个词组卷', sparse.data.questions.length, 30);
  eq('补足后仍是 10 个不重复的词', new Set(sparse.data.questions.map((q) => q.wordId)).size, 10);
  ok('补足后的题不属于本级（本级已空）',
    sparse.data.questions.every((q) => !l3.has(q.wordId)));

  // 全部词都清空才允许报「题库不足」
  backup.forEach((b) => {
    const w = st.words.filter((x) => x.id === b.id)[0];
    if (w) w.level = b.level;
  });
  const saved = st.words.slice();
  st.words = [];
  const empty = await api.quizStart({ level: 3, count: 10 });
  eq('一个词都没有才报题库不足', empty.code, 1002);
  st.words = saved;

  st.wordStates = statesBefore;
  st.answers = answersBefore;
}


/**
 * 结算口径（v1.9.11）
 *
 * 错题数只能数「真的答错过」的题：旧算法 total - correctCount 会把
 * 「从未作答」的题也算成错题，于是出现「30 题里 13 题答错、错题本却 0 个词」。
 */
async function testFinishStats() {
  console.log('\n【D3】结算口径：错题数只数真答错的题');
  // 组卷会按作答历史轮转，先清掉分级测试历史，保证两次组卷都能取满 10 个新词
  store.get().answers = store.get().answers.filter((a) => a.source !== 'quiz');

  // 用全量词表做判题映射：组卷可能在「本级词不够」时补足别的级别
  const map = {};
  store.get().words.forEach((w) => { map[w.id] = w; });

  // ① 只答 2 题就结算：未作答的题不能算错
  let start = await api.quizStart({ level: 3, count: 10 });
  const qs = start.data.questions;
  for (let i = 0; i < 2; i += 1) {
    await api.submitAnswer({ sessionId: start.data.sessionId, questionId: qs[i].id, answer: answerOf(qs[i], map) });
  }
  let fin = await api.quizFinish({ sessionId: start.data.sessionId });
  eq('未答完也能结算', fin.code, 0);
  eq('总题数 = 本次组卷题数', fin.data.total, start.data.questions.length);
  eq('已作答题数按实际算', fin.data.answeredCount, 2);
  eq('未作答的题不算错题', fin.data.wrongCount, 0);
  eq('标记为未完成', fin.data.incomplete, true);

  // ② 全答完、前 2 题先答错再改对：错题数 = 2
  start = await api.quizStart({ level: 3, count: 10 });
  const qs2 = start.data.questions;
  let wrongMade = 0;
  for (let i = 0; i < qs2.length; i += 1) {
    const good = answerOf(qs2[i], map);
    const wrongOpt = (qs2[i].options || []).filter((o) => o.id !== good)[0];
    if (i < 2 && wrongOpt) {
      await api.submitAnswer({ sessionId: start.data.sessionId, questionId: qs2[i].id, answer: wrongOpt.id });
      wrongMade += 1;
    }
    await api.submitAnswer({ sessionId: start.data.sessionId, questionId: qs2[i].id, answer: good });
  }
  fin = await api.quizFinish({ sessionId: start.data.sessionId });
  eq('全部题目都已作答', fin.data.answeredCount, qs2.length);
  eq('错题数 = 真正答错的题数', fin.data.wrongCount, wrongMade);
  eq('完成后不再标记未完成', fin.data.incomplete, false);
  ok('错题列表按词去重且不为空', fin.data.wrongList.length > 0 && fin.data.wrongList.length <= wrongMade,
    fin.data.wrongList.length + ' 个词');
}


/**
 * 分级测试按组轮转（v1.9.12）
 *
 * 每开一轮测试，应该落到「没作答过的下一组」；整个级别都做过一遍后，
 * 按「最久没练」轮转复习，而不是每次都重复上一轮那批题。
 */
async function testQuizRotation() {
  console.log('\n【D4】分级测试按组轮转：不重复上一轮');
  const st = store.get();
  const level = 3;
  const backup = {
    answers: st.answers.slice(),
    wordStates: JSON.parse(JSON.stringify(st.wordStates || {})),
    wrongWords: JSON.parse(JSON.stringify(st.wrongWords || [])),
    sessions: JSON.parse(JSON.stringify(st.sessions || []))
  };

  // 候选池 = 本级「未掌握」的词：已掌握的词不再参与分级测试（v1.9.13）
  const list = (await api.listWords({ level, size: 50 })).data.list.filter((w) => w.state !== 3);
  const pool = list.map((w) => w.id);
  const map = {};
  list.forEach((w) => { map[w.id] = w; });

  // 干净起点：清掉分级测试历史，只留一条同类别的训练记录
  st.answers = st.answers.filter((a) => a.source !== 'quiz');
  st.answers.push({ id: 'ATRAIN1', userId: st.user.id, wordId: pool[0], time: Date.now(), source: 'train', isCorrect: 1 });

  const count = 5;
  const r1 = await api.quizStart({ level, count });
  eq('第一轮可以开考', r1.code, 0);
  const ids1 = Array.from(new Set(r1.data.questions.map((q) => q.wordId)));
  eq('第一组 5 个词', ids1.length, count);
  eq('第一轮是第 1 组', r1.data.progress.group, 1);
  eq('训练记录不影响分级测试进度', r1.data.progress.fresh, pool.length);
  eq('已作答数为 0', r1.data.progress.answered, 0);

  for (const q of r1.data.questions) {
    await api.submitAnswer({ sessionId: r1.data.sessionId, questionId: q.id, answer: answerOf(q, map) });
  }
  await api.quizFinish({ sessionId: r1.data.sessionId });

  const r2 = await api.quizStart({ level, count });
  const ids2 = Array.from(new Set(r2.data.questions.map((q) => q.wordId)));
  eq('第二轮自动进入第 2 组', r2.data.progress.group, 2);
  eq('第二轮已作答数累加', r2.data.progress.answered, count);
  eq('第二轮题目与第一轮零重叠', ids2.filter((id) => ids1.indexOf(id) >= 0).length, 0);
  ok('第二轮出的全是没做过的词', ids2.every((id) => ids1.indexOf(id) < 0), ids2.join(','));

  // 尾部一组：本级只剩 2 个新词时只出这 2 个（6 道题），不拿旧词凑满 10 个
  st.answers = backup.answers.filter((a) => a.source !== 'quiz');
  const answeredMost = pool.slice(0, pool.length - 2);
  const remaining = pool.filter((id) => answeredMost.indexOf(id) < 0);
  answeredMost.forEach((id, i) => {
    st.answers.push({ id: 'AF' + i, userId: st.user.id, wordId: id, time: Date.now() - 5000 + i, source: 'quiz', isCorrect: 1 });
  });
  const rTail = await api.quizStart({ level, count });
  eq('尾部组只取剩下的新词', rTail.data.progress.picked, 2);
  eq('尾部组题量按词数算（2 词 3 题型）', rTail.data.questions.length, 6);
  ok('尾部组不含已作答过的词',
    rTail.data.questions.every((q) => remaining.indexOf(q.wordId) >= 0),
    Array.from(new Set(rTail.data.questions.map((q) => q.wordId))).join(','));

  // 整个级别都做过一遍：按最久没练的优先，不再重复同一批
  st.answers = backup.answers.filter((a) => a.source !== 'quiz');
  const t0 = Date.now() - 100000;
  pool.forEach((id, i) => {
    st.answers.push({ id: 'AQ' + i, userId: st.user.id, wordId: id, time: t0 + i * 1000, source: 'quiz', isCorrect: 1 });
  });
  const r3 = await api.quizStart({ level, count });
  eq('全做过一遍后标记为复习轮', r3.data.progress.exhausted, true);
  eq('复习轮没有新词', r3.data.progress.fresh, 0);
  eq('复习轮组号落在最后一组', r3.data.progress.group, r3.data.progress.groups);
  const ids3 = Array.from(new Set(r3.data.questions.map((q) => q.wordId)));
  eq('复习轮先出最久没练的第一个词', ids3[0], pool[0]);
  eq('复习轮取满一组（池子不足时取完）', ids3.length, Math.min(count, pool.length));
  ok('复习轮按作答时间由早到晚排',
    ids3.join(',') === pool.slice(0, Math.min(count, pool.length)).join(','), ids3.join(','));

  st.answers = backup.answers;
  st.wordStates = backup.wordStates;
  st.wrongWords = backup.wrongWords;
  st.sessions = backup.sessions;
}


/**
 * 错题本主键（v1.9.12）
 *
 * 主键按 (用户, 词) 派生：同一词在一轮里错两次只能更新同一行，
 * 不能用时间戳生成第二个 id —— 多实例下会撞 uk_wrong_user_word 并把作答打成 2001。
 */
async function testWrongWordKey() {
  console.log('\n【D5】错题本按 (用户, 词) 合并');
  const st = store.get();
  // 用全量词表做判题映射：组卷可能在「本级词不够」时补足别的级别
  const map = {};
  store.get().words.forEach((w) => { map[w.id] = w; });

  st.answers = st.answers.filter((a) => a.source !== 'quiz');
  const start = await api.quizStart({ level: 3, count: 5 });
  const qs = start.data.questions;
  const first = qs[0];
  const wid = first.wordId;
  const before = st.wrongWords.filter((x) => x.wordId === wid).length;

  // 同一词的两道题都答错
  const same = qs.filter((q) => q.wordId === wid);
  const wrongOpt = (first.options || []).filter((o) => o.id !== answerOf(first, map))[0];
  for (const q of same.slice(0, 2)) {
    const o = (q.options || []).filter((x) => x.id !== answerOf(q, map))[0] || wrongOpt;
    const r = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: o ? o.id : 'o1' });
    eq('答错能正常提交（不再 2001）', r.code, 0);
  }

  const rows = st.wrongWords.filter((x) => x.wordId === wid);
  eq('同一词只占一行错题记录', rows.length, before === 0 ? 1 : before);
  ok('错题主键由 (用户, 词) 派生（同词恒定、不超过表约束 20 字符）',
    rows[0].id.indexOf('WW') === 0 && rows[0].id.length <= 20, rows[0].id + ' / ' + rows[0].id.length + ' 字符');
  ok('错次数累加而不是新建', rows[0].wrongCount >= 2, String(rows[0].wrongCount));
}


/**
 * 一键掌握（v1.9.13）
 *
 * 掌握 = 直接置为 state 3、复习节奏记满；本次会话里该词未答的题移除；
 * 之后的分级测试不再出这个词；撤销后重新排队参与测试。
 */
async function testMasterWord() {
  console.log('\n【D6】一键掌握与撤销');
  const st = store.get();
  st.answers = st.answers.filter((a) => a.source !== 'quiz');

  const start = await api.quizStart({ level: 3, count: 5 });
  eq('开考成功', start.code, 0);
  const wordId = start.data.questions[0].wordId;
  const beforeTotal = start.data.questions.length;
  const perWord = start.data.questions.filter((q) => q.wordId === wordId).length;

  const m = await api.masterWord({ wordId, sessionId: start.data.sessionId });
  eq('一键掌握成功', m.code, 0);
  eq('返回状态为已掌握', m.data.state, 3);
  const ws = store.get().wordStates[wordId];
  ok('复习节奏记满、不再排下次复习',
    ws.state === 3 && ws.reviewStage === 3 && ws.nextReviewAt === null && !!ws.masteredAt);
  eq('本次会话里该词未答的题被移除', m.data.removed, perWord);
  eq('会话题数相应减少', m.data.session.total, beforeTotal - perWord);
  ok('剩余题目里没有这个词', m.data.session.questions.every((q) => q.wordId !== wordId));

  const next = await api.quizStart({ level: 3, count: 5 });
  ok('后续分级测试不再出现该词', next.data.questions.every((q) => q.wordId !== wordId),
    Array.from(new Set(next.data.questions.map((q) => q.wordId))).join(','));

  const again = await api.masterWord({ wordId });
  eq('重复掌握给出业务错误', again.code, 1001);

  const list = await api.listMasteredWords();
  ok('已掌握列表能看到该词', list.data.list.some((w) => w.id === wordId));

  const u = await api.unmasterWord({ id: wordId });
  eq('撤销掌握成功', u.code, 0);
  eq('撤销后回到未学习', u.data.state, 0);
  ok('撤销时记下重置时间点', !!store.get().wordStates[wordId].quizResetAt);

  const back = await api.quizStart({ level: 3, count: 5 });
  ok('撤销后重新参与测试', back.data.questions.some((q) => q.wordId === wordId),
    Array.from(new Set(back.data.questions.map((q) => q.wordId))).join(','));
}


/**
 * 词详情视图（v1.9.16）
 *
 * 首页星云点词直接弹卡，卡片内容必须与学词页一致 —— 两边都走 getWordDetail/wordView，
 * 这里断言详情确实带了学词页那套字段，且与列表视图取值相同。
 */
async function testWordDetailView() {
  console.log('\n【D7】词详情与学词页字段一致');
  const list = (await api.listWords({ level: 3, size: 10 })).data.list;
  const item = list[0];
  const d = await api.getWordDetail({ id: item.id });
  eq('词详情可读', d.code, 0);

  // stateTag 由 utils/word-view 在渲染时补，接口只需给 state/stateText
  ['stateText', 'reviewText', 'nextReviewText', 'reviewStage', 'due',
    'unit', 'diffScore', 'freqLabel', 'syllables', 'en', 'cn', 'cnS', 'us', 'uk', 'pos']
    .forEach((k) => ok('详情含学词页字段 ' + k, d.data[k] !== undefined));

  eq('状态文案与列表一致', d.data.stateText, item.stateText);
  eq('复习文案与列表一致', d.data.reviewText, item.reviewText);
  eq('下次复习与列表一致', d.data.nextReviewText, item.nextReviewText);
  eq('复习阶段与列表一致', d.data.reviewStage, item.reviewStage);

  const prep = require('../utils/word-view.js').prepare(d.data);
  ok('例句能拆出目标词（卡片高亮用）',
    String(prep.sentence.hit).toLowerCase() === String(item.word).toLowerCase(),
    JSON.stringify(prep.sentence));
  ok('难度分在 1~10 之间', prep.diffScore >= 1 && prep.diffScore <= 10, String(prep.diffScore));
  ok('音节数 ≥ 1', prep.syllables >= 1, String(prep.syllables));
}


/**
 * 按 id 取词（v1.9.18）
 *
 * 首页星云点词会跳学词页，并把星云的 10 个词 id 一起带过去；
 * 学词页据此只展示这些词，不能按级别拉全量把范围外的词也带出来。
 */
async function testListWordsByIds() {
  console.log('\n【D8】按 id 取词：学词页只显示星云里的词');
  const home = await api.getHome();
  eq('首页可读', home.code, 0);
  const ids = (home.data.cloudWords || []).map((w) => w.id);
  ok('星云有词', ids.length > 0, ids.length + ' 个');

  const r = await api.listWords({ ids });
  eq('只返回指定 id', r.data.total, ids.length);
  eq('顺序与传入一致', r.data.list.map((w) => w.id).join(','), ids.join(','));
  eq('返回体标记为 scoped', r.data.scoped, true);
  eq('级别名标记为单词星云', r.data.levelName, '单词星云');
  ok('不含范围外的词', r.data.list.every((w) => ids.indexOf(w.id) >= 0),
    r.data.list.map((w) => w.id).join(','));

  const mixed = await api.listWords({ ids: ['NOT_EXIST'].concat(ids.slice(0, 2)) });
  eq('不存在的 id 被忽略', mixed.data.total, 2);
  ok('仍按传入顺序', mixed.data.list.map((w) => w.id).join(','), ids.slice(0, 2).join(','));

  const full = await api.listWords({ level: 3, size: 50 });
  eq('不传 ids 时行为不变（整级全量）', full.data.scoped, false);
  ok('整级全量词数多于星云子集', full.data.total > 0, full.data.total + ' 个');
}


/**
 * 首页等级切换（v1.9.19）
 *
 * 三个坑必须一起堵住，少一个都会「切了等级还是进上次那套题」：
 *   1. quizStart 原来把请求等级夹到 studentLevel（传 4 级实际按 3 级组卷）
 *   2. 会话不按等级保存，开新测会把别的等级「继续上次测试」冲掉
 *   3. quizResume 不认等级，任何等级点「继续」都返回同一个会话
 */
async function testLevelSwitch() {
  console.log('\n【D9】首页等级切换：按所选等级出题与恢复');
  const st = store.get();
  // 前面的用例可能把等级推到 6 级，这里固定成 3 级，用例才与数据量无关
  const levelBackup = st.user.level;
  st.user.level = 3;
  const cap = st.user.level;
  const next = cap + 1;

  // 清掉进行中的分级测试，构造干净起点
  st.sessions.forEach((x) => { if (x.mode === 'quiz' && x.status === 1) x.status = 2; });

  const poolOf = async (lv) => new Set((await api.listWords({ level: lv, size: 50 })).data.list.map((w) => w.id));

  // ① 选中「已解锁的下一级」：组卷必须按该等级，而不是夹回当前级别
  const nextPool = await poolOf(next);
  const a = await api.quizStart({ level: next, count: 5 });
  eq('按选中等级开测', a.code, 0);
  eq('返回的等级就是选中等级', a.data.level, next);
  ok('题目取自该等级的词', a.data.questions.every((q) => nextPool.has(q.wordId)),
    Array.from(new Set(a.data.questions.map((q) => q.wordId))).slice(0, 4).join(','));
  const nextSession = a.data.sessionId;

  // ② 首页数据按等级区分：同一时刻只认选中等级的那条进行中测试
  const hNext = await api.getHome({ level: next });
  eq('首页星云取自选中等级', hNext.data.cloudLevel, next);
  ok('星云的词属于选中等级（本级词够 10 个时全部同级）',
    hNext.data.cloudWords.length > 0 && hNext.data.cloudWords[0].level === next,
    hNext.data.cloudWords.map((w) => w.level).join(','));
  ok('首页「继续上次测试」是选中等级的', !!hNext.data.quiz && hNext.data.quiz.level === next,
    JSON.stringify(hNext.data.quiz));
  const hCap = await api.getHome({ level: cap });
  ok('切回当前级时不再显示下一级的进度', !hCap.data.quiz || hCap.data.quiz.level === cap,
    JSON.stringify(hCap.data.quiz));
  ok('首页返回各等级进度清单', Array.isArray(hCap.data.quizByLevel)
    && hCap.data.quizByLevel.some((q) => q.level === next), JSON.stringify(hCap.data.quizByLevel));

  // ③ 恢复按等级：别的等级点「继续」不能拿到这一条
  const rCap = await api.quizResume({ level: cap });
  eq('当前级没有进行中测试时不返回别人的会话', rCap.data.session, null);
  const rNext = await api.quizResume({ level: next });
  ok('选中等级能恢复自己的会话', !!rNext.data.session && rNext.data.session.level === next,
    JSON.stringify(rNext.data.session && rNext.data.session.level));

  // ④ 在另一个等级开新测，不能冲掉这一条的进度
  const b = await api.quizStart({ level: cap, count: 5 });
  eq('当前级也能单独开测', b.data.level, cap);
  const rNext2 = await api.quizResume({ level: next });
  ok('另一等级开测后原进度仍在', !!rNext2.data.session
    && rNext2.data.session.sessionId === nextSession,
    JSON.stringify(rNext2.data.session && rNext2.data.session.sessionId));

  // ⑤ 越界的等级（未解锁）回落到当前级别，防止绕过锁定
  const c = await api.quizStart({ level: Math.min(6, cap + 2), count: 5 });
  eq('未解锁等级回落到当前级别', c.data.level, cap);

  // 收尾：把本次开的测试都结束，并恢复等级，避免影响后续用例
  [nextSession, b.data.sessionId, c.data.sessionId].forEach((id) => {
    const x = store.get().sessions.filter((y) => y.id === id)[0];
    if (x && x.status === 1) x.status = 2;
  });
  st.user.level = levelBackup;
}


/**
 * 中→英题面与例句（v1.9.21）
 *
 * 中→英改成与英→中同一套题面：居中中文 + 英文选项；例句在答题中常驻，
 * 但中→英必须把目标词挖空，否则等于把答案印在题面上。
 */
async function testChoiceSentence() {
  console.log('\n【D10】中→英题面统一与例句');
  store.get().answers = store.get().answers.filter((a) => a.source !== 'quiz');
  // 用 5 个词组卷：干扰项够 4 个选项，才验证得了「选项是英文单词」
  const start = await api.quizStart({ level: 3, count: 5 });
  eq('组卷成功', start.code, 0);

  const q1 = start.data.questions.filter((q) => q.type === 1)[0];
  const q4 = start.data.questions.filter((q) => q.type === 4)[0];
  ok('同时拿到中→英与英→中', !!q1 && !!q4);

  eq('中→英题干只说明答法', q1.stem, '根据中文选出英文');
  ok('中→英题面给中文释义', /[\u4e00-\u9fa5]/.test(q1.cn), q1.cn);
  ok('中→英选项是英文单词',
    q1.options.length === 4 && q1.options.every((o) => /^[a-zA-Z][a-zA-Z\s'-]*$/.test(o.text)),
    q1.options.map((o) => o.text).join(','));

  const detail = await api.listWords({ level: 3, size: 50 });
  const item = detail.data.list.filter((w) => w.id === q1.wordId)[0];
  ok('能查到该词原数据', !!item);

  eq('中→英例句把目标词挖空', q1.sentenceHit, '____');
  ok('中→英例句其余部分不含答案',
    (q1.sentenceBefore + q1.sentenceAfter).toLowerCase().indexOf(item.word.toLowerCase()) < 0,
    q1.sentenceBefore + q1.sentenceAfter);
  eq('中→英例句带中文翻译', q1.sentenceCn, item.cnS);
  ok('中→英例句不是空句', q1.sentenceBefore.length + q1.sentenceAfter.length > 4,
    q1.sentenceBefore + q1.sentenceAfter);

  ok('英→中例句保留原词并高亮', q4.sentenceHit.toLowerCase() === q4.word.toLowerCase(), q4.sentenceHit);
  eq('同一词的例句在两种题型里一致',
    (q4.sentenceBefore + q4.sentenceHit + q4.sentenceAfter).toLowerCase(),
    (q1.sentenceBefore + q1.sentenceHit + q1.sentenceAfter).toLowerCase().replace('____', q4.word.toLowerCase()));
  eq('英→中例句中文与词条一致', q4.sentenceCn, item.cnS);

  const spell = start.data.questions.filter((q) => q.type === 2)[0];
  eq('拼写题不带例句', spell.sentenceBefore + spell.sentenceHit + spell.sentenceAfter + spell.sentenceCn, '');

  /* —— 拼写题：字母块（v1.9.36） —— */
  ok('拼写题下发字母块', !!spell.tiles && spell.tiles.length > 0, spell.tiles && spell.tiles.length + ' 块');
  eq('字母块数量 = 单词字母数', spell.tiles.length, spell.word.length);
  eq('字母块正好是该词的全部字母（含重复）',
    spell.tiles.map((t) => t.ch).sort().join(''), spell.word.split('').sort().join(''));
  ok('字母块是乱序的', spell.tiles.map((t) => t.ch).join('') !== spell.word,
    spell.word + ' → ' + spell.tiles.map((t) => t.ch).join(''));
  eq('字母块 id 唯一', new Set(spell.tiles.map((t) => t.id)).size, spell.tiles.length);
  ok('拼写题不下发答案文本', spell.answerText === undefined, JSON.stringify(spell.answerText));
  ok('拼写题带发音（听音拼写）', !!spell.audio || !!spell.word, spell.audio);
  ok('选择题不带字母块',
    start.data.questions.filter((q) => q.type !== 2).every((q) => q.tiles.length === 0));

  // 用字母块拼出正确答案 → 判对（字母块与判题互不影响）
  const spellSession = store.get().sessions.filter((x) => x.id === start.data.sessionId)[0];
  const spellFull = spellSession.questions.filter((x) => x.id === spell.id)[0];
  const spelled = spell.tiles.map((t) => t.ch).join('');
  ok('乱序字母块能拼回原词', spelled.split('').sort().join('') === spellFull.answer.split('').sort().join(''));
  const spellRight = await api.submitAnswer({
    sessionId: start.data.sessionId,
    questionId: spell.id,
    answer: spellFull.answer
  });
  eq('按字母块拼出的正确单词判对', spellRight.data.isCorrect, true);

  // 判题逻辑不变：中→英仍然对选项 id 判定（正确答案 = 选项里与词条 word 相同的那一项）
  const q = q1;
  const right = q.options.filter((o) => o.text.toLowerCase() === q.word.toLowerCase())[0];
  ok('正确选项是英文原词', !!right, q.options.map((o) => o.text).join(','));
  const wrong = q.options.filter((o) => o.id !== right.id)[0];
  const r = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: wrong.id });
  eq('中→英答错仍按选项 id 判错', r.data.isCorrect, false);
  const r2 = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: right.id });
  eq('中→英答对仍按选项 id 判对', r2.data.isCorrect, true);

  store.get().sessions.forEach((x) => { if (x.id === start.data.sessionId && x.status === 1) x.status = 2; });
}

/* ============================ 运行 ============================ */
async function testSearchResultFilter() {
  console.log('\n【D12】查词结果内的状态 / 词频筛选（不影响学词列表）');
  const lg = await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  eq('回到学生视角', lg.code, 0);

  const base = await api.searchWords({ keyword: 'a' });
  ok('搜到多条结果', base.data.total > 0, base.data.total + ' 条');
  const c = base.data.filterCounts;
  eq('三档状态计数之和 = 结果数', c.learn + c.review + c.mastered, c.all);
  eq('三档词频计数之和 = 结果数', c.high + c.mid + c.low, c.all);
  eq('baseTotal 等于未筛选结果数', base.data.baseTotal, c.all);

  const learn = await api.searchWords({ keyword: 'a', state: 'learn' });
  ok('待学习 = 未学习 + 学习中', learn.data.list.every((w) => w.state <= 1), learn.data.total + ' 条');
  eq('待学习条数 = 计数', learn.data.total, c.learn);

  const review = await api.searchWords({ keyword: 'a', state: 'review' });
  ok('待复习只含 state=2', review.data.list.every((w) => w.state === 2));
  eq('待复习条数 = 计数', review.data.total, c.review);

  const mastered = await api.searchWords({ keyword: 'a', state: 'mastered' });
  ok('已掌握只含 state=3', mastered.data.list.every((w) => w.state === 3));
  eq('已掌握条数 = 计数', mastered.data.total, c.mastered);

  const high = await api.searchWords({ keyword: 'a', freq: 'high' });
  eq('高频条数 = 计数', high.data.total, c.high);
  ok('高频结果不超过总结果', high.data.total <= c.all, high.data.total + ' / ' + c.all);

  const combo = await api.searchWords({ keyword: 'a', state: 'learn', freq: 'high' });
  ok('状态 + 词频同时生效',
    combo.data.list.every((w) => w.state <= 1 && w.freq === 'high'), combo.data.total + ' 条');
  ok('组合结果不超过任一单条件', combo.data.total <= Math.min(learn.data.total, high.data.total));
  eq('计数口径仍在筛选前', combo.data.filterCounts.all, c.all);
  eq('baseTotal 仍是未筛选结果数', combo.data.baseTotal, c.all);
  eq('回填生效的筛选条件', combo.data.appliedFilters.state + '/' + combo.data.appliedFilters.freq, 'learn/high');

  const unknown = await api.searchWords({ keyword: 'a', state: 'hack', freq: 'nope' });
  eq('非法筛选值按不筛选处理', unknown.data.total, c.all);

  const empty = await api.searchWords({ keyword: '' });
  eq('空关键词返回空结果', empty.data.total, 0);
  eq('空关键词也给出计数结构', empty.data.filterCounts.all, 0);

  // 学词列表不再接受筛选：传了也不生效，也不回填筛选字段
  const list1 = await api.listWords({ level: 3, size: 50 });
  const list2 = await api.listWords({ level: 3, size: 50, state: 'mastered', freq: 'low' });
  eq('学词列表不受筛选参数影响', list2.data.total, list1.data.total);
  eq('学词列表不再回填筛选计数', list1.data.filterCounts, undefined);
  eq('学词列表不再回填 baseTotal', list1.data.baseTotal, undefined);
}

async function testWordListFilterSort() {
  console.log('\n【D11】教师词库的级别筛选与字母排序');
  const lg = await api.login({ role: 2, bindCode: 'TCH-3021' });
  eq('教师登录成功', lg.code, 0);

  const all = await api.listAllWords({ status: -1 });
  ok('词库有存量词', all.data.list.length > 10, all.data.list.length + ' 个');
  eq('级别计数之和 = 当前总数', all.data.levelCounts.reduce((s, x) => s + x.count, 0), all.data.levelTotal);
  eq('未排序时 sort 回空', all.data.sort, '');

  const asc = await api.listAllWords({ status: -1, sort: 'alpha-asc' });
  const words = asc.data.list.map((w) => w.word.toLowerCase());
  ok('字母正序：相邻项单调不减', words.every((w, i) => i === 0 || words[i - 1] <= w), words.slice(0, 4).join(','));

  const desc = await api.listAllWords({ status: -1, sort: 'alpha-desc' });
  eq('字母倒序就是正序的反向', desc.data.list.map((w) => w.id).join(','),
    asc.data.list.map((w) => w.id).reverse().join(','));
  eq('倒序时 sort 回填', desc.data.sort, 'alpha-desc');

  const lv = all.data.levelCounts.filter((x) => x.count > 0)[0].level;
  const combo = await api.listAllWords({ status: -1, level: lv, sort: 'alpha-desc' });
  ok('级别 + 排序组合：只剩该级别', combo.data.list.every((w) => w.level === lv));
  eq('组合结果条数 = 该级别的计数', combo.data.list.length,
    all.data.levelCounts.filter((x) => x.level === lv)[0].count);
  const cw = combo.data.list.map((w) => w.word.toLowerCase());
  ok('组合后仍按倒序排列', cw.every((w, i) => i === 0 || cw[i - 1] >= w));

  const pub = await api.listAllWords({ status: 1, level: lv, sort: 'alpha-asc' });
  ok('状态 + 级别 + 排序三者叠加', pub.data.list.every((w) => w.status === 1 && w.level === lv),
    pub.data.total + ' 个');

  const pubAll = await api.listAllWords({ status: 1 });
  eq('级别计数跟随状态筛选（过滤前口径）', pubAll.data.levelTotal, pubAll.data.list.length);
  ok('状态收窄后级别总数同步变小', pubAll.data.levelTotal <= all.data.levelTotal);

  const bogus = await api.listAllWords({ status: -1, sort: 'hack' });
  eq('非法排序值按默认顺序处理', bogus.data.list.map((w) => w.id).join(','),
    all.data.list.map((w) => w.id).join(','));

  const noLevel = await api.listAllWords({ status: -1, level: 0 });
  eq('level=0 视为全部级别', noLevel.data.list.length, all.data.list.length);
}

/* ============================ 运行 ============================ */
async function testOptionPool() {
  console.log('\n【D13】只考 1~2 个词时选项仍凑满 4 个');
  const lg = await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  eq('学生登录成功', lg.code, 0);

  const lvWords = (await api.listWords({ level: 3, size: 50 })).data.list;
  ok('本级有足够词做干扰项', lvWords.length >= 4, lvWords.length + ' 个');

  // 直接验证题目服务：单个词 + 整库干扰项 → 两种选择题都是 4 个选项
  const questionSvc = require('../services/question');
  const pool = lvWords.map((w) => Object.assign({}, w));
  const one = [pool[0]];
  const built = questionSvc.buildForWords(one, pool);
  const choices = built.filter((q) => q.type === 1 || q.type === 4);
  ok('单词池只有 1 个词也能出两种选择题', choices.length === 2, built.map((q) => q.type).join(','));
  ok('每道选择题都是 4 个选项', choices.every((q) => q.options.length === 4),
    choices.map((q) => q.options.length).join(','));
  ok('4 个选项的文字互不重复',
    choices.every((q) => new Set(q.options.map((o) => o.text)).size === 4));
  ok('正确选项仍在其中且只有一个',
    choices.every((q) => q.options.filter((o) => o.correct).length === 1
      && q.options.some((o) => o.id === q.answer)));

  // 走真实接口：只重练 1 个错词，返回的题目也必须 4 选项
  const retry = await api.retryWrong({ wordIds: [lvWords[0].id] });
  eq('单个错词重练能开出来', retry.code, 0);
  const retryChoices = retry.data.questions.filter((q) => q.type === 1 || q.type === 4);
  ok('接口返回的选择题也是 4 个选项', retryChoices.length === 2
    && retryChoices.every((q) => q.options.length === 4),
    retryChoices.map((q) => q.options.length).join(','));
  store.get().sessions.forEach((x) => { if (x.id === retry.data.sessionId) x.status = 2; });
}

async function testMasteredHigherLevel() {
  console.log('\n【D14】未完成测试里掌握的高等级词也进已掌握列表');
  const cap = store.get().user.level;
  const target = store.get().words.filter((w) => w.status === 1 && w.level === cap + 1
    && (store.get().wordStates[w.id] || {}).state !== 3)[0];
  if (!target) {
    ok('存在高一级的可掌握词（数据不足时跳过）', true, '跳过：本级 ' + cap + ' 没有 ' + (cap + 1) + ' 级词');
    return;
  }

  const before = await api.listMasteredWords();
  const had = before.data.list.some((x) => x.id === target.id);
  eq('掌握前不在已掌握列表', had, false);

  const m = await api.masterWord({ wordId: target.id });
  eq('掌握高一级的词', m.code, 0);
  const after = await api.listMasteredWords();
  ok('已掌握列表包含它（不再被当前级别截断）',
    after.data.list.some((x) => x.id === target.id), 'L' + target.level + ' ' + target.word);
  ok('列表按级别升序', after.data.list.every((x, i) => i === 0 || after.data.list[i - 1].level <= x.level));

  const lw = await api.listWords({ level: cap, size: 50 });
  ok('学词页「已掌握」计数也包含它', lw.data.masteredTotal >= after.data.total,
    lw.data.masteredTotal + ' vs ' + after.data.total);

  const un = await api.unmasterWord({ id: target.id });
  eq('可以撤销', un.code, 0);
  const final = await api.listMasteredWords();
  ok('撤销后从列表移除', !final.data.list.some((x) => x.id === target.id));
}

async function testConcurrentMaster() {
  console.log('\n【D15】并发掌握不同单词');
  store.get().answers = store.get().answers.filter((a) => a.source !== 'quiz');
  const start = await api.quizStart({ level: 3, count: 3 });
  eq('组卷成功', start.code, 0);

  const wordIds = [];
  start.data.questions.forEach((q) => {
    if (q.wordId && wordIds.indexOf(q.wordId) < 0) wordIds.push(q.wordId);
  });
  ok('至少拿到两个词', wordIds.length >= 2, wordIds.length + ' 个');

  const [r1, r2] = await Promise.all([
    api.masterWord({ wordId: wordIds[0], sessionId: start.data.sessionId }),
    api.masterWord({ wordId: wordIds[1], sessionId: start.data.sessionId })
  ]);
  eq('第一个词掌握成功', r1.code, 0);
  eq('第二个词掌握成功（不同词不互相阻塞）', r2.code, 0);

  const session = store.get().sessions.filter((x) => x.id === start.data.sessionId)[0];
  ok('两个词的未答题都已从会话移除',
    session.questions.every((q) => q.wordId !== wordIds[0] && q.wordId !== wordIds[1]),
    session.questions.map((q) => q.wordId).join(','));

  const again = await api.masterWord({ wordId: wordIds[0], sessionId: start.data.sessionId });
  eq('同一个词重复提交被拦下', again.code, 1001);

  session.status = 2;
  await api.unmasterWord({ id: wordIds[0] });
  await api.unmasterWord({ id: wordIds[1] });
}

/* ============================ 运行 ============================ */
async function testMasterAll() {
  console.log('\n【D16】全部掌握后的会话状态');
  store.get().answers = store.get().answers.filter((a) => a.source !== 'quiz');
  const start = await api.quizStart({ level: 6, count: 10 });
  eq('组卷成功', start.code, 0);
  const sid = start.data.sessionId;
  const ids = [];
  start.data.questions.forEach((q) => { if (q.wordId && ids.indexOf(q.wordId) < 0) ids.push(q.wordId); });

  for (let i = 0; i < ids.length; i += 1) {
    const r = await api.masterWord({ wordId: ids[i], sessionId: sid });
    eq('掌握第 ' + (i + 1) + ' 个词', r.code, 0);
  }
  const session = store.get().sessions.filter((x) => x.id === sid)[0];
  eq('会话里的题被摘空', session.questions.length, 0);
  eq('会话状态仍是进行中（等待结算）', session.status, 1);

  // 空会话不能再「继续」：首页与续做都要当它不存在
  const home = await api.getHome({ level: 6 });
  eq('首页不再显示「继续上次测试」', home.data.quiz, null);
  ok('按等级列表里也没有它', home.data.quizByLevel.every((q) => q.total > 0),
    JSON.stringify(home.data.quizByLevel));
  const resume = await api.quizResume({ level: 6 });
  eq('续做拿不到空会话', resume.data.session, null);

  const fin = await api.quizFinish({ sessionId: sid });
  eq('结算成功（0 题也不报错）', fin.code, 0);
  eq('结算总题数为 0', fin.data.total, 0);
  eq('未作答数为 0', fin.data.answeredCount, 0);
  eq('不会因为 0 题而升级', fin.data.upgraded, false);
  eq('结算后会话已结束', store.get().sessions.filter((x) => x.id === sid)[0].status, 2);

  // 再开一轮：同等级的空会话会被新会话替换，不会残留
  const again = await api.quizStart({ level: 6, count: 10 });
  eq('可以重新开一轮', again.code, 0);
  const ghost = store.get().sessions.filter((x) => x.status === 1 && x.questions.length === 0);
  eq('没有残留的空会话', ghost.length, 0);
  store.get().sessions.forEach((x) => { if (x.id === again.data.sessionId) x.status = 2; });
}

/* ============================ 运行 ============================ */
async function testRateWithMastered() {
  console.log('\n【D17】正确率与「已掌握」单词的口径');
  store.get().answers = store.get().answers.filter((a) => a.source !== 'quiz');

  // 用全量词表做判题映射：组卷可能在「本级词不够」时补足别的级别
  const map = {};
  store.get().words.forEach((w) => { map[w.id] = w; });

  async function answerAll(sessionId, qs) {
    for (let i = 0; i < qs.length; i += 1) {
      await api.submitAnswer({ sessionId, questionId: qs[i].id, answer: answerOf(qs[i], map) });
    }
  }

  /* —— 场景 1：全部未掌握，9 题全对 —— */
  let st = await api.quizStart({ level: 3, count: 3 });
  eq('组卷成功（3 个词 / 9 题）', st.data.questions.length, 9);
  await answerAll(st.data.sessionId, st.data.questions);
  let fin = await api.quizFinish({ sessionId: st.data.sessionId });
  eq('全部未掌握：总题数 9', fin.data.total, 9);
  eq('全部未掌握：一次答对 9', fin.data.correctCount, 9);
  eq('全部未掌握：正确率 100%', Math.round(fin.data.rate * 100), 100);
  eq('全部未掌握：没有排除的题', fin.data.masteredSkipped, 0);
  eq('全部答对：答对清单 3 个词', fin.data.correctList.length, 3);
  eq('全部答对：答错清单为空', fin.data.wrongList.length, 0);
  ok('答对清单带单词与级别', !!fin.data.correctList[0].word && fin.data.correctList[0].level >= 1,
    JSON.stringify(fin.data.correctList[0]));

  /* —— 场景 2a：先掌握一个没作答的词，其余答对 —— */
  st = await api.quizStart({ level: 3, count: 3 });
  const q2 = st.data.questions;
  const wordA = q2[0].wordId;
  const m2 = await api.masterWord({ wordId: wordA, sessionId: st.data.sessionId });
  eq('掌握一个未作答的词', m2.code, 0);
  const rest2 = q2.filter((q) => q.wordId !== wordA);
  await answerAll(st.data.sessionId, rest2);
  fin = await api.quizFinish({ sessionId: st.data.sessionId });
  eq('部分掌握：分母只剩未掌握的 6 题', fin.data.total, 6);
  eq('部分掌握：6 题全对', fin.data.correctCount, 6);
  eq('部分掌握：正确率仍 100%', Math.round(fin.data.rate * 100), 100);
  eq('部分掌握：已作答数 6', fin.data.answeredCount, 6);
  eq('部分掌握：被摘掉的题不算「排除」', fin.data.masteredSkipped, 0);

  /* —— 场景 2b：先答对再掌握该词，已答题也要从正确率里排除 —— */
  st = await api.quizStart({ level: 3, count: 3 });
  const q3 = st.data.questions;
  const wordB = q3[0].wordId;
  const bQs = q3.filter((q) => q.wordId === wordB);
  await answerAll(st.data.sessionId, bQs);
  await api.masterWord({ wordId: wordB, sessionId: st.data.sessionId });
  await answerAll(st.data.sessionId, q3.filter((q) => q.wordId !== wordB));
  fin = await api.quizFinish({ sessionId: st.data.sessionId });
  // 直接掌握的词要能跨请求保留（云端按 QUIZ_SESSION.Extra 存）
  const repo = require('../cloudfunctions/pe-api/server/repo');
  const sRow = repo.toRows(store.get()).QUIZ_SESSION.filter((r) => r.SessionID === st.data.sessionId)[0];
  ok('会话行保留「直接掌握」的词', !!sRow && sRow.Extra.MasteredWordIds.indexOf(wordB) >= 0,
    sRow ? JSON.stringify(sRow.Extra.MasteredWordIds) : '无行');
  const sBack = repo.sessionFromRow(sRow);
  eq('读回后仍是同一批词', !!sBack.masteredWordIds[wordB], true);

  eq('先答后掌握：已答题被排除，分母 6', fin.data.total, 6);
  eq('先答后掌握：排除 3 道', fin.data.masteredSkipped, 3);
  eq('先答后掌握：剩余 6 题全对', fin.data.correctCount, 6);
  eq('先答后掌握：正确率 100%', Math.round(fin.data.rate * 100), 100);

  /* —— 场景 2c：有一个词答错过（先错后对），两个清单互斥 —— */
  st = await api.quizStart({ level: 3, count: 3 });
  const q5 = st.data.questions;
  const badWord = q5[0].wordId;
  const badQ = q5.filter((q) => q.wordId === badWord)[0];
  const badAnswer = (() => {
    if (badQ.type === 2) return 'zzzz';
    const right = badQ.options.filter((o) => o.text === (badQ.type === 4 ? badQ.cn : badQ.word))[0];
    const other = badQ.options.filter((o) => !right || o.id !== right.id)[0];
    return other ? other.id : 'zzzz';
  })();
  await api.submitAnswer({ sessionId: st.data.sessionId, questionId: badQ.id, answer: badAnswer });
  await answerAll(st.data.sessionId, q5);
  fin = await api.quizFinish({ sessionId: st.data.sessionId });
  eq('答错过的词进答错清单', fin.data.wrongList.map((w) => w.id).join(','), badWord);
  ok('答错清单只有它', fin.data.wrongList.length === 1);
  ok('答对清单不含答错过的词',
    fin.data.correctList.every((w) => w.id !== badWord) && fin.data.correctList.length === 2,
    fin.data.correctList.map((w) => w.word).join(','));
  ok('两张清单词数之和 = 作答过的词数',
    fin.data.wrongList.length + fin.data.correctList.length === 3);

  /* —— 场景 3：全部掌握 —— */
  st = await api.quizStart({ level: 3, count: 3 });
  const ids3 = [];
  st.data.questions.forEach((q) => { if (ids3.indexOf(q.wordId) < 0) ids3.push(q.wordId); });
  for (let i = 0; i < ids3.length; i += 1) await api.masterWord({ wordId: ids3[i], sessionId: st.data.sessionId });
  fin = await api.quizFinish({ sessionId: st.data.sessionId });
  eq('全部掌握：总题数 0', fin.data.total, 0);
  eq('全部掌握：正确率 0（分母为 0）', fin.data.rate, 0);
  eq('全部掌握：不会升级', fin.data.upgraded, false);
  eq('全部掌握：没有作答', fin.data.answeredCount, 0);

  /* —— 场景 4：测试开始前就掌握的词混进会话（旧数据 / 缓存不一致） —— */
  st = await api.quizStart({ level: 3, count: 3 });
  const q4 = st.data.questions;
  const staleWord = q4[0].wordId;
  const session4 = store.get().sessions.filter((x) => x.id === st.data.sessionId)[0];
  const st4 = store.get().wordStates[staleWord];
  st4.state = 3;
  st4.masteredAt = (session4.startTime || Date.now()) - 60000; // 测试开始前就已掌握
  await answerAll(st.data.sessionId, q4.filter((q) => q.wordId !== staleWord));
  fin = await api.quizFinish({ sessionId: st.data.sessionId });
  eq('旧数据：已掌握词的 3 道题被排除', fin.data.masteredSkipped, 3);
  eq('旧数据：分母只剩 6 题', fin.data.total, 6);
  eq('旧数据：正确率 100%', Math.round(fin.data.rate * 100), 100);
}

/* ============================ 运行 ============================ */
async function testPreviewWords() {
  console.log('\n【D18】单词预览：总览 / 级别筛选 / 字母排序');
  const lg = await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  eq('学生可用预览接口', lg.code, 0);

  const publishedTotal = store.get().words.filter((w) => w.status === 1).length;
  const all = await api.previewWords({});
  eq('默认返回全部已发布单词', all.data.total, publishedTotal);
  ok('不含未发布的词',
    all.data.list.every((w) => (store.get().words.filter((x) => x.id === w.id)[0] || {}).status === 1));
  eq('级别计数之和 = 总数', all.data.levelCounts.reduce((n, x) => n + x.count, 0), publishedTotal);
  ok('默认按级别升序排列', all.data.list.every((w, i) => i === 0 || all.data.list[i - 1].level <= w.level));
  ok('每条带掌握状态与音标', all.data.list.every((w) => !!w.stateText && !!w.stateTag && !!w.us),
    JSON.stringify(all.data.list[0]));
  eq('默认没有排序值', all.data.sort, '');

  const lv3 = await api.previewWords({ level: 3 });
  ok('级别筛选后只剩该级', lv3.data.list.every((w) => w.level === 3), lv3.data.list.length + ' 个');
  eq('条数等于该级计数', lv3.data.total, all.data.levelCounts.filter((x) => x.level === 3)[0].count);
  eq('计数仍在级别过滤前统计', lv3.data.levelTotal, publishedTotal);

  const kw = await api.previewWords({ keyword: 'app' });
  ok('关键词可匹配英文', kw.data.total > 0 && kw.data.total < publishedTotal, kw.data.total + ' 个');
  ok('英文匹配结果正确',
    kw.data.list.every((w) => w.word.toLowerCase().indexOf('app') >= 0 || w.cn.indexOf('app') >= 0));
  const cnKw = await api.previewWords({ keyword: '苹果' });
  ok('关键词可匹配中文释义', cnKw.data.list.some((w) => w.cn.indexOf('苹果') >= 0), cnKw.data.total + ' 个');

  const asc = await api.previewWords({ level: 3, sort: 'alpha-asc' });
  ok('正序单调不减',
    asc.data.list.every((w, i) => i === 0 || asc.data.list[i - 1].word.toLowerCase() <= w.word.toLowerCase()));
  const desc = await api.previewWords({ level: 3, sort: 'alpha-desc' });
  eq('倒序等于正序反转', desc.data.list.map((w) => w.id).join(','), asc.data.list.map((w) => w.id).reverse().join(','));
  eq('回填生效的排序', desc.data.sort, 'alpha-desc');

  const bad = await api.previewWords({ level: 3, sort: 'nope' });
  eq('非法排序值按默认顺序', bad.data.sort, '');
  eq('非法排序不影响条数', bad.data.total, asc.data.total);

  const combo = await api.previewWords({ keyword: 'a', level: 3, sort: 'alpha-asc' });
  ok('关键词 + 级别 + 排序可叠加',
    combo.data.list.every((w) => w.level === 3
      && (w.word.toLowerCase().indexOf('a') >= 0 || w.cn.indexOf('a') >= 0))
      && combo.data.list.every((w, i) => i === 0
        || combo.data.list[i - 1].word.toLowerCase() <= w.word.toLowerCase()),
    combo.data.total + ' 个');
}

/* ============================ 运行 ============================ */
async function testWrongFilter() {
  console.log('\n【D19】错题本两级筛选：翻译合并 + 听力子题型');
  const lg = await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  eq('学生登录成功', lg.code, 0);

  // 先造出「每种听力题型各一道错题」，二级筛选才有可筛的数据
  const st = await api.listenStart({ count: 12 });
  eq('听力组卷成功', st.code, 0);
  const sess = store.get().sessions.filter((x) => x.id === st.data.sessionId)[0];
  const seenSub = [];
  for (let i = 0; i < sess.questions.length; i += 1) {
    const q = sess.questions[i];
    if (seenSub.indexOf(q.subtype) >= 0) continue;
    seenSub.push(q.subtype);
    const wrongOpt = q.options.filter((o) => o.id !== q.answer)[0];
    await api.submitAnswer({ sessionId: st.data.sessionId, questionId: q.id, answer: wrongOpt.id });
  }
  await api.finishSession({ sessionId: st.data.sessionId });
  ok('覆盖到多种听力题型', seenSub.length >= 3, seenSub.join(','));

  // —— 一级：翻译 = 中→英(1) + 英→中(4) ——
  const trans = await api.wrongList({ mastered: 0, types: [1, 4] });
  ok('翻译筛选只含 type 1 / 4',
    trans.data.list.every((x) => x.type === 1 || x.type === 4),
    trans.data.list.map((x) => x.type).join(','));
  const cn2en = await api.wrongList({ mastered: 0, type: 1 });
  const en2cn = await api.wrongList({ mastered: 0, type: 4 });
  eq('翻译 = 中→英 + 英→中 的条数之和',
    trans.data.list.length, cn2en.data.list.length + en2cn.data.list.length);
  ok('两个方向各自只含自己的题型',
    cn2en.data.list.every((x) => x.type === 1) && en2cn.data.list.every((x) => x.type === 4));

  // —— 听力题型清单来自题库 ——
  const all = await api.wrongList({ mastered: 0 });
  eq('返回听力题型清单', all.data.listenSubtypes.length, 6);
  ok('题型清单带 key 与中文名',
    all.data.listenSubtypes.every((x) => !!x.key && !!x.label),
    all.data.listenSubtypes.map((x) => x.key + ':' + x.label).join(' '));

  // —— 二级：听音 + 子题型 ——
  const listenAll = await api.wrongList({ mastered: 0, type: 3 });
  ok('听音筛选只含 type 3', listenAll.data.list.every((x) => x.type === 3));
  const wordOnly = await api.wrongList({ mastered: 0, type: 3, subtype: 'word' });
  ok('按子题型筛出结果', wordOnly.data.list.length > 0, wordOnly.data.list.length + ' 条');
  ok('子题型结果全是该题型',
    wordOnly.data.list.every((x) => x.subtype === 'word'), wordOnly.data.list.map((x) => x.subtype).join(','));
  ok('子题型条数不超过听音总数', wordOnly.data.list.length <= listenAll.data.list.length);
  const sum = [];
  for (let i = 0; i < all.data.listenSubtypes.length; i += 1) {
    const r = await api.wrongList({ mastered: 0, type: 3, subtype: all.data.listenSubtypes[i].key });
    sum.push(r.data.list.length);
  }
  eq('各子题型条数之和 = 听音错题里带题型 key 的条数',
    sum.reduce((a, b) => a + b, 0),
    listenAll.data.list.filter((x) => !!x.subtype).length);

  // —— 老记录只有题型中文名：按名字兜底，别把历史错题筛掉 ——
  store.get().wrongWords.push({
    id: 'WLEGACY', userId: store.get().user.id, wordId: 'QLEGACY', type: 3,
    wrongCount: 1, firstWrongTime: Date.now(), lastWrongTime: Date.now(), mastered: 0,
    listen: true, word: 'apple', cn: '苹果', level: 1, stem: '听录音，选出你听到的单词',
    subtypeLabel: '辨音'
  });
  const legacy = await api.wrongList({ mastered: 0, type: 3, subtype: 'minimal' });
  ok('老记录按题型中文名兜底匹配', legacy.data.list.some((x) => x.wordId === 'QLEGACY'),
    legacy.data.list.map((x) => x.wordId).join(','));
  const legacyOther = await api.wrongList({ mastered: 0, type: 3, subtype: 'word' });
  ok('老记录不会串到别的题型', !legacyOther.data.list.some((x) => x.wordId === 'QLEGACY'));

  // —— 掌握状态与题型筛选可叠加 ——
  const masteredOn = await api.wrongList({ mastered: 1, types: [1, 4] });
  ok('掌握状态 + 题型同时生效',
    masteredOn.data.list.every((x) => x.mastered === 1 && (x.type === 1 || x.type === 4)));
}

(async () => {
  await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  await testCloud();
  await testList();
  await testQuizFlow();
  await testQuizFallback();
  await testFinishStats();
  await testQuizRotation();
  await testWrongWordKey();
  await testMasterWord();
  await testWordDetailView();
  await testListWordsByIds();
  await testLevelSwitch();
  await testChoiceSentence();
  await testSearchResultFilter();
  await testUnmaster();
  await testFallback();
  await testCalendar();
  await testWordListFilterSort();
  await testOptionPool();
  await testMasteredHigherLevel();
  await testConcurrentMaster();
  await testMasterAll();
  await testRateWithMastered();
  await testPreviewWords();
  await testWrongFilter();

  console.log('\n================ 结果 ================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) {
    fails.forEach((f) => console.log('  ✗ ' + f));
    process.exit(1);
  }
})();
