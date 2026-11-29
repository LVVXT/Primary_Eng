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
  const stDue = review.create();
  review.markLearned(stDue, now);
  stDue.nextReviewAt = now + 3600000; // 今天晚些时候
  ok('当天到期即视为可复习', review.isDue(stDue, now) === true);
  stDue.nextReviewAt = now + 2 * DAY;
  ok('未到自然日不算到期', review.isDue(stDue, now) === false);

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
  const cap = store.get().user.level;
  const allMastered = store.get().words
    .filter((w) => w.status === 1 && w.level <= cap)
    .filter((w) => (store.get().wordStates[w.id] || {}).state === 3).length;
  eq('masteredTotal 覆盖所有已解锁级别', res.data.masteredTotal, allMastered,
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
}


/**
 * 结算口径（v1.9.11）
 *
 * 错题数只能数「真的答错过」的题：旧算法 total - correctCount 会把
 * 「从未作答」的题也算成错题，于是出现「30 题里 13 题答错、错题本却 0 个词」。
 */
async function testFinishStats() {
  console.log('\n【D3】结算口径：错题数只数真答错的题');
  const words = (await api.listWords({ level: 3, size: 50 })).data.list;
  const map = {};
  words.forEach((w) => { map[w.id] = w; });

  // ① 只答 2 题就结算：未作答的题不能算错
  let start = await api.quizStart({ level: 3, count: 10 });
  const qs = start.data.questions;
  for (let i = 0; i < 2; i += 1) {
    await api.submitAnswer({ sessionId: start.data.sessionId, questionId: qs[i].id, answer: answerOf(qs[i], map) });
  }
  let fin = await api.quizFinish({ sessionId: start.data.sessionId });
  eq('未答完也能结算', fin.code, 0);
  eq('总题数仍是 30', fin.data.total, 30);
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
  eq('答完 30 题', fin.data.answeredCount, 30);
  eq('错题数 = 真正答错的题数', fin.data.wrongCount, wrongMade);
  eq('完成后不再标记未完成', fin.data.incomplete, false);
  ok('错题列表按词去重且不为空', fin.data.wrongList.length > 0 && fin.data.wrongList.length <= wrongMade,
    fin.data.wrongList.length + ' 个词');
}

/* ============================ 运行 ============================ */
(async () => {
  await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  await testCloud();
  await testList();
  await testQuizFlow();
  await testQuizFallback();
  await testFinishStats();
  await testUnmaster();
  await testFallback();
  await testCalendar();

  console.log('\n================ 结果 ================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) {
    fails.forEach((f) => console.log('  ✗ ' + f));
    process.exit(1);
  }
})();
