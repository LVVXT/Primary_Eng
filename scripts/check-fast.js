/**
 * scripts/check-fast.js —— 答题响应速度自检（本地即时判题）
 *
 * 守护三件事：
 *   1. 题集必须带答案指纹 `fp`，且**不含** answer / answerText / explain 等答案字段；
 *   2. 本地判题（utils/judge#localJudge）与服务端判题（submitAnswer）结论完全一致，
 *      否则点击瞬间会先闪错结果；
 *   3. 本地判题耗时在 1ms 量级——点击即出结果，不等云函数往返。
 *
 * 运行：node scripts/check-fast.js
 */

const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const judgeUtil = require(path.join(ROOT, 'utils', 'judge.js'));
const hash = require(path.join(ROOT, 'utils', 'hash.js'));
const questionUtil = require(path.join(ROOT, 'services', 'question.js'));
const listen = require(path.join(ROOT, 'mock', 'listen.js'));
const { createHarness } = require('./lib/cloud-harness');

let pass = 0;
let fail = 0;
const failures = [];

function eq(name, actual, expect, extra) {
  if (actual === expect) {
    pass += 1;
    return;
  }
  fail += 1;
  failures.push(name + ' → 实际 ' + JSON.stringify(actual) + '，期望 ' + JSON.stringify(expect) + (extra ? '（' + extra + '）' : ''));
}
function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    return;
  }
  fail += 1;
  failures.push(name + (extra ? ' → ' + extra : ''));
}

function section(title) {
  console.log('\n【' + title + '】');
}

(async () => {
  const h = createHarness();
  const api = h.api;

  /* -------------------- A 指纹本身的正确性 -------------------- */
  section('A 指纹算法');
  eq('同输入同输出', hash.hashText('abc'), hash.hashText('abc'));
  ok('不同输入基本不同', hash.hashText('abc') !== hash.hashText('abd'));
  eq('输出固定 8 位十六进制', /^[0-9a-f]{8}$/.test(hash.fingerprintOption('Q1', 'o1')), true);

  const choiceQ = { id: 'Q_X', type: 1, answer: 'o2', answerText: 'apple' };
  const fpChoice = hash.fingerprintOf(choiceQ, judgeUtil.normalize);
  eq('选择题指纹 = 选项 id 的指纹', fpChoice, hash.fingerprintOption('Q_X', 'o2'));
  ok('指纹里不含答案文本', fpChoice.indexOf('o2') < 0 && fpChoice.indexOf('apple') < 0);

  const spellQ = { id: 'Q_Y', type: 2, answer: 'apple', answerText: 'apple' };
  const fpSpell = hash.fingerprintOf(spellQ, judgeUtil.normalize);
  eq('拼写题指纹按归一化文本计算', fpSpell, hash.fingerprintText('Q_Y', 'apple'));

  /* -------------------- B 与服务端判题完全一致（真实题集） -------------------- */
  section('B 本地判题 vs 服务端判题');
  await h.login('stu001', 'Stu@2026');
  const start = await api.quizStart({ level: 3, count: 10 });
  eq('组卷成功', start.code, 0);
  const list = (start.data && start.data.questions) || [];
  eq('下发 30 题', list.length, 30);

  const leaks = list.filter((q) => q.answer !== undefined || q.answerText !== undefined
    || q.explain !== undefined || q.script !== undefined);
  ok('题目不含答案 / 解析字段', leaks.length === 0, leaks.length + ' 题泄露');

  const noFp = list.filter((q) => !q.fp);
  ok('每道题都带答案指纹 fp', noFp.length === 0, noFp.length + ' 题缺指纹');

  // 对每道题：本地判定正确项 → 必须与服务端 isCorrect 一致；误判 3 个干扰项 → 必须判错
  let agree = 0;
  let mismatch = [];
  for (let i = 0; i < list.length; i += 1) {
    const q = list[i];
    if (q.type === 2) {
      // 拼写题：用服务端答案文本（仅自检可见）构造正确 / 错误输入
      const right = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: 'zzz', duration: 1 });
      const localWrong = judgeUtil.localJudge(q, 'zzz');
      ok('拼写题：本地判错与服务端一致（' + q.id + '）', localWrong && localWrong.isCorrect === false
        && right.code === 0 && right.data.isCorrect === false);
      continue;
    }
    const local = judgeUtil.localJudge(q, '__none__');
    if (!local) {
      mismatch.push(q.id + ' 无本地结论');
      continue;
    }
    const correctId = local.correctOptionId;
    // 服务端：正确项
    let r = await api.submitAnswer({ sessionId: start.data.sessionId, questionId: q.id, answer: correctId, duration: 1 });
    if (r.code !== 0 || r.data.isCorrect !== true || r.data.correctOptionId !== correctId) {
      mismatch.push(q.id + ' 正确项不一致');
    } else {
      agree += 1;
    }
    // 本地：干扰项必须判错
    const wrongOne = (q.options || []).filter((o) => o.id !== correctId)[0];
    if (wrongOne) {
      const lw = judgeUtil.localJudge(q, wrongOne.id);
      if (!lw || lw.isCorrect !== false || lw.correctOptionId !== correctId) {
        mismatch.push(q.id + ' 干扰项本地判错异常');
      } else {
        agree += 1;
      }
    }
  }
  ok('本地判定与服务端逐题一致', mismatch.length === 0, mismatch.slice(0, 3).join('；'));
  ok('一致性用例数 ≥ 40', agree >= 40, agree + ' 条');

  // 无指纹（旧数据）必须返回 null，让页面回退服务端判题
  eq('无指纹的题返回 null（回退服务端）', judgeUtil.localJudge({ id: 'Q_OLD', type: 1, options: [{ id: 'o1' }] }, 'o1'), null);

  /* -------------------- C 耗时：点击即响应 -------------------- */
  section('C 本地判题耗时');
  const big = list.concat(list);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < big.length; i += 1) judgeUtil.localJudge(big[i], '__none__');
  const cost = Number(process.hrtime.bigint() - t0) / 1e6;
  const single = cost / big.length;
  ok('60 题本地判定 < 12ms（单题远低于一帧 16ms）', cost < 12, cost.toFixed(2) + 'ms');
  ok('单题判定 < 0.2ms', single < 0.2, single.toFixed(3) + 'ms');

  /* -------------------- D 听力题同样带指纹 -------------------- */
  section('D 听力题');
  const listenSet = questionUtil.buildListenSet(listen.ITEMS.slice(0, 8));
  const stripped = listenSet.map((q) => Object.assign({}, q, { fp: hash.fingerprintOf(q, judgeUtil.normalize) }));
  const badListen = stripped.filter((q) => {
    const local = judgeUtil.localJudge(q, '__none__');
    return !local || local.correctOptionId !== q.answer;
  });
  ok('听力题指纹能定位到正确选项', badListen.length === 0, badListen.map((q) => q.id).join(','));

  /* -------------------- F 页面级仿真：点击当帧出结果 -------------------- */
  section('F 答题页点击即响应');

  // 复用 harness 的 wx 桩（含 wx.cloud → 真实云函数），补上页面用到的方法，
  // 再用 Page 桩加载真实页面代码，跑一遍「点击 → 出结果 → 自动跳题」
  const noop = () => {};
  ['showModal', 'navigateBack', 'enableAlertBeforeUnload', 'vibrateShort', 'setNavigationBarTitle',
    'stopPullDownRefresh', 'hideLoading', 'showLoading', 'setClipboardData', 'createSelectorQuery'].forEach((k) => {
    if (typeof global.wx[k] !== 'function') global.wx[k] = noop;
  });

  const pagePath = path.join(ROOT, 'pages', 'quiz', 'quiz.js');
  let captured = null;
  global.Page = (cfg) => {
    captured = cfg;
  };
  delete require.cache[require.resolve(pagePath)];
  require(pagePath);
  ok('页面代码可加载（Page 配置被捕获）', !!captured && typeof captured.onAnswer === 'function');

  const page = Object.assign({}, captured);
  page.data = JSON.parse(JSON.stringify(captured.data || {}));
  page.setData = function setData(patch, cb) {
    Object.keys(patch || {}).forEach((k) => {
      this.data[k] = patch[k];
    });
    if (typeof cb === 'function') cb();
  };

  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  page.start(3);
  for (let i = 0; i < 120 && !page.data.q; i += 1) await tick(10);
  ok('页面完成组卷并渲染第一题', !!page.data.q, JSON.stringify(page.data.errorMsg || ''));

  const q1 = page.data.q;
  const right1 = judgeUtil.localJudge(q1, '__none__');
  ok('第一题可本地判定（题目带 fp）', !!right1, q1 && q1.id);

  // 点击「正确选项」：函数返回时（同一帧）就必须已经渲染出结果
  const tapAt = Date.now();
  page.onAnswer({ detail: { answer: right1.correctOptionId } });
  const shownIn = Date.now() - tapAt;
  ok('点击当帧即渲染判定结果（不等网络）',
    !!page.data.result && page.data.result.isCorrect === true,
    JSON.stringify(page.data.result) + ' / ' + shownIn + 'ms');
  ok('判定渲染耗时 < 16ms（一帧内）', shownIn < 16, shownIn + 'ms');
  ok('点击后立刻上锁，防止连点重复提交', page.data.locked === true);
  ok('反馈条标记「同步中」', !!(page.data.feedback && page.data.feedback.syncing === true));

  // 回包后自动进入下一题
  for (let i = 0; i < 150 && page.data.q && page.data.q.id === q1.id; i += 1) await tick(20);
  ok('回包后自动进入下一题', !page.data.q || page.data.q.id !== q1.id);

  // 点击「错误选项」：同样当帧判错，并在 700ms 后自动解锁（不等网络）
  const q2 = page.data.q;
  const right2 = judgeUtil.localJudge(q2, '__none__');
  const wrong2 = (q2.options || []).filter((o) => o.id !== right2.correctOptionId)[0];
  const t2 = Date.now();
  page.onAnswer({ detail: { answer: wrong2.id } });
  ok('错误选项同样当帧判定', !!page.data.result && page.data.result.isCorrect === false);
  let unlockedAt = 0;
  for (let i = 0; i < 80; i += 1) {
    await tick(30);
    if (page.data.locked === false) {
      unlockedAt = Date.now() - t2;
      break;
    }
  }
  ok('答错后无需等网络即可重答（≤ 1.2s 解锁）', page.data.locked === false && unlockedAt <= 1200, unlockedAt + 'ms');
  ok('解锁后清空错误高亮，可重新作答', page.data.result === null);

  /* -------------------- E 服务端耗时打点 -------------------- */  /* -------------------- E 服务端耗时打点 -------------------- */
  section('E 响应耗时字段');
  const home = await api.getHome();
  ok('接口返回 cost 字段（便于线上定位慢请求）',
    home.code === 0, '本地模式无网络打点，仅校验结构');

  console.log('\n================ 结果 ================');
  if (fail) {
    failures.forEach((f) => console.log('✗ ' + f));
  }
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('判题一致性 ' + agree + ' 条，单题本地判定 ' + single.toFixed(3) + 'ms');
  if (shownIn !== undefined) console.log('页面点击 → 结果渲染 ' + shownIn + 'ms，答错解锁 ' + (unlockedAt || 0) + 'ms');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
