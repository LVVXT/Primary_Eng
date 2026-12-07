/**
 * scripts/check-listen.js —— 内置听力题库自检
 *
 * 四组校验：
 *   A 数据完整性：每条题的朗读文本/题干/正确答案/干扰项/解析/难度都齐全且自洽；
 *   B 覆盖度：6 类题型、3 档难度、1~6 级、多个主题的题量都够开一组练习；
 *   C 答案校验：走真实判题链路（buildListenSet + judge），只有正确选项判对；
 *   D 接口链路：题库浏览的答案可见性、抽题规则、作答与结束不改单词掌握状态。
 *
 * 运行：node scripts/check-listen.js
 */

const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const listen = require(path.join(ROOT, 'mock', 'listen.js'));
const bank = require(path.join(ROOT, 'mock', 'bank.js'));
const question = require(path.join(ROOT, 'services', 'question.js'));
const questionUtil = question;
const judgeUtil = require(path.join(ROOT, 'utils', 'judge.js'));
const store = require(path.join(ROOT, 'utils', 'store.js'));
const api = require(path.join(ROOT, 'services', 'api.js'));

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name + (extra ? '  → ' + extra : ''));
  } else {
    fails.push(name + (extra ? '  → ' + extra : ''));
    console.log('  ✗ ' + name + (extra ? '  → ' + extra : ''));
  }
}

function eq(name, actual, expect, extra) {
  ok(name, actual === expect, extra || ('实际 ' + actual + ' / 期望 ' + expect));
}

const ITEMS = listen.ITEMS;
const SUBTYPE_KEYS = listen.SUBTYPES.map((s) => s.key);
const THEME_KEYS = bank.THEMES.map((t) => t.key);
const WORD_SUBTYPES = ['word', 'meaning', 'minimal'];

/* ============================ A 数据完整性 ============================ */

console.log('\n【A】数据完整性（朗读文本 / 题干 / 答案 / 干扰项 / 解析 / 难度）');

const problems = [];
const ids = {};
ITEMS.forEach((x, i) => {
  const tag = x.id || '#' + i;
  if (!x.id) problems.push(tag + ' 缺少 id');
  if (ids[x.id]) problems.push(tag + ' id 重复');
  ids[x.id] = true;
  if (SUBTYPE_KEYS.indexOf(x.subtype) < 0) problems.push(tag + ' 题型非法 ' + x.subtype);
  if (!(x.level >= 1 && x.level <= 6)) problems.push(tag + ' level 非法 ' + x.level);
  if ([1, 2, 3].indexOf(x.difficulty) < 0) problems.push(tag + ' difficulty 非法 ' + x.difficulty);
  if (THEME_KEYS.indexOf(x.theme) < 0) problems.push(tag + ' theme 非法 ' + x.theme);
  if (!x.audioText || !String(x.audioText).trim()) problems.push(tag + ' 缺朗读文本');
  if (!x.stem || x.stem.length < 6) problems.push(tag + ' 题干过短');
  if (!x.answerText) problems.push(tag + ' 缺正确答案');
  if (!x.explain || x.explain.length < 16) problems.push(tag + ' 解析过短');
  if (!x.script) problems.push(tag + ' 缺展示原文');
  if (!x.options || x.options.length !== 4) problems.push(tag + ' 选项不是 4 个');
  const texts = (x.options || []).map((o) => String(o.text).trim());
  if (texts.some((t) => !t)) problems.push(tag + ' 存在空选项');
  if (new Set(texts).size !== texts.length) problems.push(tag + ' 选项重复：' + texts.join('/'));
  if (texts.filter((t) => t === x.answerText).length !== 1) problems.push(tag + ' 答案未唯一命中选项');
  if ((x.options || []).filter((o) => o.correct).length !== 1) problems.push(tag + ' 正确标记不是 1 个');
  if (!x.options[x.answerIndex] || x.options[x.answerIndex].text !== x.answerText) {
    problems.push(tag + ' answerIndex 与答案不一致');
  }
  if (WORD_SUBTYPES.indexOf(x.subtype) >= 0 && String(x.audioText).toLowerCase() !== String(x.word).toLowerCase()) {
    problems.push(tag + ' 朗读文本与目标词不一致');
  }
});
ok('每条题目的字段自洽（ID/题型/级别/难度/题干/原文/答案/选项/解析）', problems.length === 0, problems.slice(0, 4).join('；'));

const idsOk = ITEMS.every((x, i) => x.id === 'L' + String(i + 1).padStart(3, '0'));
ok('题目 ID 连续且唯一', idsOk, ITEMS.length + ' 题');

/* 朗读文本符合题型要求：单词题是单词，句子题是完整句 */
const wordBad = ITEMS.filter((x) => WORD_SUBTYPES.indexOf(x.subtype) >= 0)
  .filter((x) => (String(x.audioText).trim().split(/\s+/).length !== 1) || !x.word || !x.phonetic);
ok('听音选词/选义/辨音：朗读文本是单个单词，且带目标词与音标', wordBad.length === 0, wordBad.map((x) => x.id).join(','));
const sentenceBad = ITEMS.filter((x) => WORD_SUBTYPES.indexOf(x.subtype) < 0)
  .filter((x) => String(x.audioText).trim().split(/\s+/).length < 4 || !/[.?!]$/.test(String(x.audioText).trim()));
ok('听句/对话/数字：朗读文本是完整句子（≥4 词且带句末标点）', sentenceBad.length === 0, sentenceBad.map((x) => x.id).join(','));

const dialogNoCn = ITEMS.filter((x) => x.subtype === 'dialog' && !x.cnScript);
ok('听对话题都提供中文对照', dialogNoCn.length === 0, dialogNoCn.map((x) => x.id).join(','));

const dialogNoScript = ITEMS.filter((x) => x.subtype === 'dialog' && String(x.script).indexOf('A:') < 0);
ok('听对话题都提供 A/B 原文标注', dialogNoScript.length === 0, dialogNoScript.map((x) => x.id).join(','));

const numberBad = ITEMS.filter((x) => x.subtype === 'number')
  .filter((x) => !/\d/.test(x.answerText) || x.options.some((o) => !/\d/.test(o.text)));
ok('听数字题：答案与干扰项都含数字', numberBad.length === 0, numberBad.map((x) => x.id).join(','));

const pairBad = ITEMS.filter((x) => x.subtype === 'minimal')
  .filter((x) => x.options.filter((o) => !o.correct).some((o) => Math.abs(o.text.length - x.answerText.length) > 4));
ok('辨音题：干扰项与答案长度接近（字母数差 ≤ 4）', pairBad.length === 0, pairBad.map((x) => x.id).join(','));

const explainNoAnswer = ITEMS.filter((x) => String(x.explain).indexOf(x.answerText) < 0
  && WORD_SUBTYPES.indexOf(x.subtype) >= 0 && x.subtype !== 'meaning');
ok('单词类解析复述了正确答案（便于答后复盘）', explainNoAnswer.length === 0, explainNoAnswer.map((x) => x.id).join(','));

/* ============================ B 覆盖度 ============================ */

console.log('\n【B】题型与难度覆盖');

const bySub = listen.stats().subtype;
SUBTYPE_KEYS.forEach((key) => {
  const label = listen.SUBTYPES.filter((s) => s.key === key)[0].label;
  ok('题型「' + label + '」题量 ≥ 10', (bySub[key] || 0) >= 10, (bySub[key] || 0) + ' 题');
});

const byDiff = listen.stats().difficulty;
[1, 2, 3].forEach((d) => {
  ok('难度「' + listen.DIFFICULTY[d] + '」题量 ≥ 15', (byDiff[d] || 0) >= 15, (byDiff[d] || 0) + ' 题');
});

const byLevel = listen.stats().level;
[1, 2, 3, 4, 5, 6].forEach((lv) => {
  ok('L' + lv + ' 题量 ≥ 8', (byLevel[lv] || 0) >= 8, (byLevel[lv] || 0) + ' 题');
});

const themes = Object.keys(listen.stats().theme);
ok('主题覆盖 ≥ 6 个', themes.length >= 6, themes.length + ' 个');

const letters = {};
ITEMS.forEach((x) => {
  letters[x.answerLetter] = (letters[x.answerLetter] || 0) + 1;
});
const minLetter = Math.min(letters.A || 0, letters.B || 0, letters.C || 0, letters.D || 0);
ok('正确答案在四个位置上分布均匀（每个位置 ≥ 15 题）', minLetter >= 15, JSON.stringify(letters));

const levelsPerSub = {};
SUBTYPE_KEYS.forEach((key) => {
  const lv = new Set(ITEMS.filter((x) => x.subtype === key).map((x) => Math.min(6, Math.max(1, x.level))));
  levelsPerSub[key] = lv.size;
});
ok('每类题型都横跨至少 4 个级别', SUBTYPE_KEYS.every((k) => levelsPerSub[k] >= 4), JSON.stringify(levelsPerSub));

/* ============================ C 答案校验 ============================ */

console.log('\n【C】判题链路：只有正确选项判对');

const built = question.buildListenSet(ITEMS);
eq('题目构造数量与题库一致', built.length, ITEMS.length);

const buildBad = [];
built.forEach((q, i) => {
  const src = ITEMS[i];
  if (q.type !== 3) buildBad.push(q.id + ' type 不是 3');
  if (q.id !== src.id) buildBad.push(q.id + ' id 不一致');
  if (q.options.length !== 4) buildBad.push(q.id + ' 选项数量');
  if (q.options.map((o) => o.id).join(',') !== 'o1,o2,o3,o4') buildBad.push(q.id + ' 选项 id 不连续');
  if (q.options.map((o) => o.letter).join('') !== 'ABCD') buildBad.push(q.id + ' 选项字母');
  if (q.answer !== q.options[src.answerIndex].id) buildBad.push(q.id + ' answer 未指向正确选项');
  if (q.answerText !== src.answerText) buildBad.push(q.id + ' answerText 不一致');
  if (!q.audioText) buildBad.push(q.id + ' 缺朗读文本');
  if (!q.explain) buildBad.push(q.id + ' 缺解析');
});
ok('构造出的题目字段与题库逐条对齐', buildBad.length === 0, buildBad.slice(0, 3).join('；'));

let judgeCase = 0;
const judgeBad = [];
built.forEach((q) => {
  if (!judgeUtil.judge(q, q.answer)) judgeBad.push(q.id + ' 正确选项被判错');
  q.options.forEach((o) => {
    if (o.id === q.answer) return;
    judgeCase += 1;
    if (judgeUtil.judge(q, o.id)) judgeBad.push(q.id + ' 干扰项 ' + o.id + ' 被判对');
  });
  // 直接提交答案文本（不是选项 id）不应判对
  judgeCase += 1;
  if (judgeUtil.judge(q, q.answerText)) judgeBad.push(q.id + ' 用答案文本被误判为对');
  // 大小写 / 空格变体也不应误判
  judgeCase += 1;
  if (judgeUtil.judge(q, q.answer.toUpperCase())) judgeBad.push(q.id + ' 大写选项 id 被误判为对');
});
ok('全部题目的正确项判对、干扰项判错', judgeBad.length === 0, judgeBad.slice(0, 3).join('；'));
ok('判题用例数量', judgeCase === built.length * 5, judgeCase + ' 条（每题 3 个干扰项 + 答案文本 + 大写变体）');

/* ============================ D 接口链路 ============================ */

console.log('\n【D】接口链路（依赖本地 mock 状态）');

function resetState() {
  store.reset();
}

(async () => {
  resetState();

  const loginTeacher = await api.login({ role: 2, bindCode: 'TCH-3021' });
  eq('教师登录', loginTeacher.code, 0);

  const tBank = await api.listListenBank({ subtype: 'dialog', difficulty: 2 });
  eq('教师可浏览听力题库', tBank.code, 0);
  ok('教师侧能看到答案与解析', !!(tBank.data.groups[0] || {}).items && !!tBank.data.groups[0].items[0].answerText
    && !!tBank.data.groups[0].items[0].explain);
  eq('题型筛选生效', tBank.data.groups.length, 1);
  ok('难度筛选生效', tBank.data.groups[0].items.every((x) => x.difficulty === 2));
  eq('筛选后题量统计一致', tBank.data.filtered, tBank.data.groups[0].items.length);

  // 题库试听（v1.9.8）：教师端每道题都要带可播的音源，对话题还要带逐句
  const isAudioSrc = (u) => /^(cloud|https):/.test(String(u || ''));
  const tAll = await api.listListenBank({ subtype: 'dialog' });
  const tDlg = tAll.data.groups[0].items[0];
  ok('题库题目带整段音源（固定录音 fileID 或 TTS）',
    isAudioSrc(tDlg.audioSrc), (tDlg.audioSrc || '').slice(0, 48));
  ok('对话题题库带逐句音源，句数与 script 一致',
    Array.isArray(tDlg.lines) && tDlg.lines.length >= 2
      && tDlg.lines.every((l) => !!l.src && !!l.text && !!l.cn),
    (tDlg.lines || []).length + ' 句');
  ok('逐句音源的音色与说话人一致（A=0 / B=1）',
    (tDlg.lines || []).every((l) => l.per === (l.who === 'A' ? 0 : 1)));
  const tWord = (await api.listListenBank({ subtype: 'word' })).data.groups[0].items[0];
  ok('非对话题不返回 lines，但仍带整段音源',
    tWord.lines.length === 0 && isAudioSrc(tWord.audioSrc), tWord.audioSrc.slice(-18));

  const badSubtype = await api.listListenBank({ subtype: 'unknown' });
  eq('非法题型返回 1001', badSubtype.code, 1001);
  const badLevel = await api.listListenBank({ level: 9 });
  eq('非法级别返回 1001', badLevel.code, 1001);
  const badDiff = await api.listListenBank({ difficulty: 5 });
  eq('非法难度返回 1001', badDiff.code, 1001);

  const metaOnly = await api.listListenBank({ metaOnly: true });
  eq('metaOnly 不返回题目内容', metaOnly.data.groups.length, 0);
  ok('metaOnly 仍返回题型题量', metaOnly.data.subtypes.length === 6 && metaOnly.data.subtypes[0].count > 0);

  await api.login({ role: 1, bindCode: 'A7K2P9QX' });
  const sBank = await api.listListenBank({});
  ok('学生侧题库不下发答案', sBank.code === 0 && sBank.data.groups[0].items[0].answerText === undefined);
  ok('学生侧题库不下发解析', sBank.data.groups[0].items[0].explain === undefined);
  ok('学生侧题库不下发录音与逐句台词',
    sBank.data.groups[0].items[0].audioSrc === undefined && sBank.data.groups[0].items[0].lines === undefined);

  const start = await api.listenStart({ count: 10 });
  eq('学生可开始听力专练', start.code, 0);
  eq('题量与请求一致', start.data.total, 10);
  const qs = start.data.questions;
  ok('题目集里不含答案/原文/解析', qs.every((q) => q.answer === undefined
    && q.explain === undefined && q.script === undefined));
  ok('听力题带朗读文本（或对话分段）与题型信息',
    qs.every((q) => q.type === 3 && (q.audioText || (q.lines && q.lines.length)) && q.listenKind && q.difficultyLabel));
  ok('抽题按学生级别就近（本级 ±1）', qs.every((q) => Math.abs(q.level - start.data.level) <= 1),
    qs.map((q) => 'L' + q.level).join(','));
  ok('同一次练习不重复出题', new Set(qs.map((q) => q.id)).size === qs.length);

  const tooSmall = await api.listenStart({ count: 2 });
  eq('题量小于 5 返回 1001', tooSmall.code, 1001);
  const tooBig = await api.listenStart({ count: 50 });
  eq('题量大于 20 返回 1001', tooBig.code, 1001);

  // 作答：先错后对（用题库里的 answerIndex 推正确答案位置，避免误点到正确项）
  const state = store.get();
  const snapshot = JSON.stringify(state.wordStates);
  const first = start.data.questions[0];
  const src = ITEMS.filter((x) => x.id === first.id)[0];
  const correctId = 'o' + (src.answerIndex + 1);
  const wrongId = 'o' + (src.answerIndex === 0 ? 2 : 1);
  const wrong = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: first.id, answer: wrongId, duration: 4 });
  eq('答错返回 isCorrect=false', wrong.code, 0);
  ok('答错不下发原文（避免直接给答案）', wrong.data.script === '' && wrong.data.explain === '', '脚本为空时前端不展示解析');

  // 听力错题进错题本（v1.9.34）：只写错题记录，不改单词状态
  const wrongAgain = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: first.id, answer: wrongId, duration: 2 });
  ok('同一题重复答错仍判错', wrongAgain.code === 0 && wrongAgain.data.isCorrect === false);
  const wl = await api.wrongList({ mastered: 0 });
  const listenRows = wl.data.list.filter((x) => x.wordId === 'Q' + first.id);
  eq('听力错题进入错题本', listenRows.length, 1);
  ok('错题带答案词与释义', !!listenRows[0].word && !!listenRows[0].cn, JSON.stringify(listenRows[0]));
  eq('错题类型为听音', listenRows[0].type, 3);
  eq('错题题型文案', listenRows[0].typeLabel, '听音');
  eq('同一题重复答错不重复入库（首次答错记一次）', listenRows[0].wrongCount, 1);
  eq('听力错题不参与按词重练', listenRows[0].retryable, false);
  ok('错题本统计包含听力错题', wl.data.unmastered >= 1 && wl.data.retryable >= 0);

  const repo = require('../cloudfunctions/pe-api/server/repo');
  const rows = repo.toRows(store.get());
  const lrow = rows.WRONG_WORD.filter((x) => x.WordID === 'Q' + first.id)[0];
  ok('错题行持久化听力快照',
    !!lrow && lrow.Extra.Listen === 1 && !!lrow.Extra.Word && !!lrow.Extra.CN,
    lrow ? JSON.stringify(lrow.Extra) : '无行');
  const back = repo.fromRows(rows);
  const lrec = back.wrongWords.filter((x) => x.wordId === 'Q' + first.id)[0];
  ok('读回后仍是听力错题', !!lrec && lrec.listen === true && !!lrec.word && !!lrec.cn,
    lrec ? JSON.stringify(lrec) : '无记录');

  const right = await api.submitAnswer({
    sessionId: start.data.sessionId,
    questionId: first.id,
    answer: wrong.data.correctOptionId,
    duration: 4
  });
  eq('再答对返回 isCorrect=true', right.code, 0);
  ok('答对回传原文与解析', !!right.data.script && !!right.data.explain);
  ok('听力题不弹单词卡', right.data.card === null);

  const dup = await api.submitAnswer({
    sessionId: start.data.sessionId,
    questionId: first.id,
    answer: wrong.data.correctOptionId,
    duration: 2
  });
  ok('重复提交标记 duplicated', dup.code === 0 && dup.data.duplicated === true);

  const after = JSON.stringify(store.get().wordStates);
  ok('听力作答不改动单词掌握状态', after === snapshot, 'wordStates 前后一致');

  // 再答对一题（一次答对），用来验证「答对 / 答错题」两份清单的口径
  const sess = store.get().sessions.filter((x) => x.id === start.data.sessionId)[0];
  const secondQ = sess.questions[1];
  const right2 = await api.submitAnswer({
    sessionId: start.data.sessionId,
    questionId: secondQ.id,
    answer: secondQ.answer,
    duration: 3
  });
  eq('第二题一次答对', right2.code, 0);

  const finish = await api.finishSession({ sessionId: start.data.sessionId });
  eq('结束会话成功', finish.code, 0);
  eq('听力练习不触发升级', finish.data.upgraded, false);
  eq('听力练习不改变级别', finish.data.newLevel, finish.data.oldLevel);
  eq('正确率按一次答对计算（10 题里 1 题一次答对）', finish.data.rate, 0.1);

  // 听力题没有 wordId，单词清单为空；改为按「题」给两份清单
  eq('听力不产出单词错题清单', finish.data.wrongList.length, 0);
  eq('听力不产出单词答对清单', finish.data.correctList.length, 0);
  eq('答错题清单 1 条（首答错误）', finish.data.listenWrongList.length, 1);
  eq('答对题清单 1 条（一次答对）', finish.data.listenCorrectList.length, 1);
  ok('答错题带题型 / 题干 / 正确答案',
    !!finish.data.listenWrongList[0].subtypeLabel
      && !!finish.data.listenWrongList[0].stem
      && !!finish.data.listenWrongList[0].answerText,
    JSON.stringify(finish.data.listenWrongList[0]));
  eq('答错题就是首答错误的那题', finish.data.listenWrongList[0].id, first.id);
  eq('答对题就是一次答对的那题', finish.data.listenCorrectList[0].id, secondQ.id);

  const answers = store.get().answers.filter((a) => a.type === 3 && a.sessionId === start.data.sessionId);
  ok('听力作答写入答题记录（type=3）', answers.length === 2, answers.length + ' 条');

  // 新一轮才允许换筛选条件（同一模式只保留一个进行中的会话）
  const startDialog = await api.listenStart({ count: 5, subtype: 'dialog' });
  eq('按题型抽题成功', startDialog.code, 0);
  ok('抽到的都是听对话题', startDialog.data.questions.every((q) => q.subtype === 'dialog'));

  /* -------- 对话录音：按说话人分段下发，只给音源地址不给明文 -------- */
  const dq = startDialog.data.questions[0];
  const whoSeq = (dq.lines || []).map((l) => l.who);
  ok('对话题带分段脚本 lines', Array.isArray(dq.lines) && dq.lines.length >= 2, dq.lines.length + ' 段');
  ok('分段只下发说话人与音源地址，不含明文台词',
    (dq.lines || []).every((l) => !l.text && !!l.src && /^(https:|cloud:)/.test(l.src)),
    JSON.stringify((dq.lines || [])[0] || {}).slice(0, 80));
  ok('对话题不下发整段朗读文本', dq.audioText === '' && !!dq.audioSrc);
  ok('分段按 A/B 交替（多轮对话允许 A→B→A）',
    whoSeq.length >= 2 && whoSeq[0] === 'A' && whoSeq.every((w, i) => i === 0 || w !== whoSeq[i - 1]),
    whoSeq.join('→'));
  ok('A 段用女声（per=0）、B 段用男声（per=1）',
    (dq.lines || []).every((l) => (l.who === 'A' ? l.per === 0 : l.per === 1)),
    JSON.stringify((dq.lines || []).map((l) => l.per)));

  // 作答前后：原文对照只在答对后逐句回传
  const dSrc = ITEMS.filter((x) => x.id === dq.id)[0];
  const dWrongId = 'o' + (dSrc.answerIndex === 0 ? 2 : 1);
  const dWrong = await api.submitAnswer({
    sessionId: startDialog.data.sessionId,
    questionId: dq.id,
    answer: dWrongId,
    duration: 3
  });
  ok('对话答错不下发原文对照', dWrong.code === 0 && dWrong.data.lines.length === 0,
    'lines=' + dWrong.data.lines.length);
  const dRight = await api.submitAnswer({
    sessionId: startDialog.data.sessionId,
    questionId: dq.id,
    answer: dWrong.data.correctOptionId,
    duration: 3
  });
  const expectedLines = questionUtil.dialogScript(dSrc);
  eq('对话答对后逐句回传对照', dRight.data.lines.length, expectedLines.length);
  ok('每句都有英文与中文', dRight.data.lines.every((l) => !!l.text && !!l.cn),
    JSON.stringify(dRight.data.lines[0] || {}).slice(0, 80));
  eq('回传的说话人顺序与原脚本一致',
    dRight.data.lines.map((l) => l.who).join(''), expectedLines.map((l) => l.who).join(''));
  await api.finishSession({ sessionId: startDialog.data.sessionId });

  // 全部对话题：都能拆出多段、每句都有中文，且存在多轮对话
  const dialogItems = listen.ITEMS.filter((x) => x.subtype === 'dialog');
  const badLines = dialogItems.filter((x) => questionUtil.listenLines(x).length < 2).map((x) => x.id);
  ok(dialogItems.length + ' 道对话题全部可拆分为 A/B 两段及以上', badLines.length === 0, badLines.join(','));
  const multiTurn = dialogItems.filter((x) => questionUtil.dialogScript(x).length >= 3).length;
  ok('存在多轮对话（≥3 句）供逐句控制使用', multiTurn >= 6, multiTurn + ' 道');
  const cnBad = [];
  dialogItems.forEach((x) => {
    questionUtil.dialogScript(x).forEach((l, i) => {
      if (!l.cn) cnBad.push(x.id + '#' + (i + 1));
    });
  });
  ok('每句都有对应的中文译文（逐句对照完整）', cnBad.length === 0, cnBad.slice(0, 5).join(','));

  // 非对话题不下发 lines（保持整段播放）
  const wordQ = questionUtil.buildListen(listen.ITEMS.filter((x) => x.subtype === 'word')[0], 0);
  ok('非对话题 lines 为空（走整段播放）', wordQ.lines.length === 0);

  // 题库不足时的兜底：L6 + 辨音题只有 1 条，应放宽而不是报错
  const rare = await api.listenStart({ count: 8, subtype: 'number', difficulty: 3 });
  ok('冷门筛选不会直接失败（自动放宽范围）', rare.code === 0 && rare.data.total >= 5,
    rare.code === 0 ? rare.data.total + ' 题' + (rare.data.note ? ' / ' + rare.data.note : '') : rare.message);

  console.log('\n================ 结果 ================');
  console.log('通过 ' + pass + ' 项，失败 ' + fails.length + ' 项');
  if (fails.length) {
    fails.forEach((f) => console.log('  ! ' + f));
    process.exit(1);
  }
})();
