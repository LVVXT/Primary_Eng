/**
 * scripts/check-session.js —— 答题会话稳定性与请求体验自检（v1.9）
 *
 * 针对「答题过程中反复提示会话失效」：
 *   1) 云函数多实例时，提交落到没有该会话缓存的实例 → 旧实现直接 1002；
 *      现在会从 QUIZ_SESSION 读回再继续（用 store.forgetSession 模拟旧缓存）；
 *   2) 续考 / 继续训练 / 结算同样能读回会话；
 *   3) 会话缓存裁剪不会把「进行中」的会话挤掉；
 *   4) 客户端只读请求 5 秒缓存 + 并发去重 + 15 秒超时，写操作清缓存。
 *
 * 运行：node scripts/check-session.js
 */

const path = require('path');
const { createHarness } = require('./lib/cloud-harness');

const ROOT = path.resolve(__dirname, '..');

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

const h = createHarness();
const { api, store, calls, opts, config } = h;

async function main() {
  console.log('\n================ 会话稳定性与请求体验自检 ================');

  console.log('\n【A】提交落到「没有该会话缓存」的实例（旧问题的根因）');
  let r = await h.login('stu001', 'Stu@2026');
  eq('学生登录', r.code, 0);

  r = await api.quizStart({ level: 3, count: 10 });
  eq('开始分级测试', r.code, 0);
  const sid = r.data.sessionId;
  eq('一次测试 30 题', r.data.total, 30);
  let q = r.data.questions[0];

  ok('缓存里原本有这条会话', store.hasSession(sid));
  // 先记下正确答案位置（仅供自检构造错误选项），再把会话从内存里去掉
  const localSession = (store.get().sessions || []).filter((s) => s.id === sid)[0];
  const correctId = localSession.questions.filter((x) => x.id === q.id)[0].answer;
  const wrongId = 'o' + (Number(String(correctId).replace('o', '')) === 1 ? 2 : 1);
  ok('模拟另一实例的旧缓存（从内存移除该会话）', store.forgetSession(sid) && !store.hasSession(sid));

  let sub = await api.submitAnswer({ sessionId: sid, questionId: q.id, answer: wrongId, duration: 6 });
  eq('会话不在缓存时提交仍成功（自动读回）', sub.code, 0, sub.code === 0 ? '' : sub.message);
  ok('判题结果正常返回', sub.code === 0 && sub.data.isCorrect === false);
  ok('读回后会话回到缓存', store.hasSession(sid));

  sub = await api.submitAnswer({ sessionId: sid, questionId: q.id, answer: sub.data.correctOptionId, duration: 4 });
  ok('继续作答正确', sub.code === 0 && sub.data.isCorrect === true, 'code=' + sub.code);

  // 续考：缓存里没有任何会话时，quizResume 也要能从库里读回来
  store.forgetSession(sid);
  r = await api.quizResume();
  ok('缓存缺失时仍能续考', r.code === 0 && r.data.session && r.data.session.sessionId === sid,
    r.code === 0 && r.data.session ? '恢复 ' + r.data.session.total + ' 题' : r.message);
  ok('续考摘要保留了已作答题', r.code === 0 && r.data.session.summary[q.id].resolved === true);

  // 结算：同样先丢缓存
  store.forgetSession(sid);
  r = await api.quizFinish({ sessionId: sid });
  eq('缓存缺失时仍能正常结算', r.code, 0);
  ok('结算返回正确率', r.code === 0 && typeof r.data.rate === 'number', 'rate=' + (r.data && r.data.rate));

  const again = await api.submitAnswer({ sessionId: sid, questionId: q.id, answer: 'o1', duration: 1 });
  eq('已结束的会话再提交 → 1002', again.code, 1002);
  ok('提示是「已结束」而不是「失效」', /结束/.test(again.message || ''), again.message);

  console.log('\n【B】会话缓存裁剪不会挤掉进行中的会话');
  for (let i = 0; i < 12; i += 1) {
    const s = await api.quizStart({ level: 3, count: 10 });
    await api.quizFinish({ sessionId: s.data.sessionId });
  }
  r = await api.quizStart({ level: 3, count: 10 });
  const liveSid = r.data.sessionId;
  const liveQ = r.data.questions[0];
  const live = await api.submitAnswer({ sessionId: liveSid, questionId: liveQ.id, answer: 'o1', duration: 2 });
  eq('连续 13 轮后新的进行中会话仍可作答', live.code, 0, live.code === 0 ? '' : live.message);
  ok('会话表被裁剪到 12 条以内', (store.get().sessions || []).length <= 12,
    '当前 ' + (store.get().sessions || []).length + ' 条');

  console.log('\n【C】只读请求缓存与并发去重');
  // 任何写操作都会清缓存；先做一次写
  await api.touchWord({ id: 'W015' });
  let before = calls.length;
  const home1 = await api.getHome();
  const afterFirst = calls.length;
  const home2 = await api.getHome();
  const afterSecond = calls.length;
  eq('首次取首页发起 1 次请求', afterFirst - before, 1);
  eq('5 秒内再次取首页命中缓存（0 次请求）', afterSecond - afterFirst, 0);
  ok('两次返回内容一致', JSON.stringify(home1.data.stats) === JSON.stringify(home2.data.stats));

  // 并发相同请求只发一次
  await api.touchWord({ id: 'W015' });
  before = calls.length;
  const pair = await Promise.all([api.getHome(), api.getHome()]);
  eq('两个并发的相同请求合并为 1 次', calls.length - before, 1);
  ok('两个并发结果一致', JSON.stringify(pair[0].data.stats) === JSON.stringify(pair[1].data.stats));

  // 写操作后缓存失效，读到新数据
  await api.touchWord({ id: 'W016' });
  before = calls.length;
  await api.getHome();
  eq('写操作后缓存被清空，首页重新请求', calls.length - before, 1);

  console.log('\n【D】网络失败与超时可恢复');
  // 先做一次写操作清掉只读缓存，确保下面命中的是真实网络路径
  await api.touchWord({ id: 'W017' });
  opts.failAction = 'getHome';
  r = await api.getHome();
  eq('网络失败返回 2001', r.code, 2001);
  ok('失败结果不写缓存', /网络|cannot|mock/i.test(r.message || ''), r.message);
  opts.failAction = '';
  before = calls.length;
  r = await api.getHome();
  eq('网络恢复后重新请求成功', r.code, 0);
  eq('失败没有被缓存成空结果', calls.length - before, 1);

  const oldTimeout = config.callTimeout;
  eq('默认超时 15 秒', Number(oldTimeout), 15000);
  config.callTimeout = 80;
  await api.touchWord({ id: 'W018' });
  opts.hangAction = 'getHome';
  const startedAt = Date.now();
  r = await api.getHome();
  const cost = Date.now() - startedAt;
  eq('挂起的请求按超时返回 2001', r.code, 2001);
  ok('提示是「请求超时」', /超时/.test(r.message || ''), r.message);
  ok('80ms 超时在 1 秒内返回（不会一直转圈）', cost < 1000, cost + 'ms');
  opts.hangAction = '';
  config.callTimeout = oldTimeout;
  r = await api.getHome();
  eq('超时后恢复正常请求', r.code, 0);

  console.log('\n【E】续期网络失败不清登录态（答题中途不被踢回登录页）');
  const navBefore = h.nav.reLaunch.length;
  h.session.save({ token: 'v1.bad.bad', expiresIn: 60 });
  h.cloud.clearCache();
  opts.failAction = 'refreshToken';
  r = await api.getHome();
  eq('续期遇到网络问题返回 2001', r.code, 2001);
  ok('提示「登录状态已保留」', /保留/.test(r.message || ''), r.message);
  eq('没有跳回登录页', h.nav.reLaunch.length, navBefore);
  ok('本地登录态仍在', !!h.session.getToken(), (h.session.getToken() || '').slice(0, 12) + '…');
  opts.failAction = '';
  r = await api.getHome();
  eq('网络恢复后自动续期并成功', r.code, 0);

  console.log('\n================ 结果 ================');
  console.log('通过 ' + pass + ' 项，失败 ' + fails.length + ' 项');
  if (fails.length) {
    fails.forEach((f) => console.log('  ✗ ' + f));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
