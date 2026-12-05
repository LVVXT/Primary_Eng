/**
 * utils/quiz-flow.js —— 练习流程状态机（纯逻辑，可单测）
 *
 * 规则（design.md 5.4）：
 *   1. 三个阶段整体推进：全部词做完「中→英」→ 全部词「英→中」→ 全部词「拼写」。
 *   2. 每个阶段结束后，把本阶段答错过的题按原顺序再练一遍（重练轮不产生新的重练轮）。
 *   3. 单题答错后停留在本题直到答对（由页面控制，这里只记标记）。
 *   4. 某题只要出现过错误，最终答对时弹一次单词卡（每题最多一次）。
 */

function createFlow(questions) {
  const list = questions || [];
  const byStage = { 1: [], 2: [], 3: [] };
  list.forEach((q) => {
    const s = q.stage || 1;
    if (!byStage[s]) byStage[s] = [];
    byStage[s].push(q);
  });

  const state = {
    stage: 1,
    phase: 'main', // main | remedial
    queue: byStage[1].slice(),
    pos: 0,
    wrong: { 1: [], 2: [], 3: [] },
    cards: {},
    done: false
  };

  function current() {
    if (state.done) return null;
    return state.queue[state.pos] || null;
  }

  function info() {
    const q = current();
    return {
      stage: state.stage,
      phase: state.phase,
      index: state.pos,
      total: state.queue.length,
      question: q,
      stageWrong: state.wrong[state.stage].length,
      done: state.done
    };
  }

  /** 记录一道题答错（仅正式轮计入阶段错题） */
  function markWrong(qid) {
    if (state.phase !== 'main') return;
    const arr = state.wrong[state.stage];
    if (arr.indexOf(qid) < 0) arr.push(qid);
  }

  /** 是否该弹单词卡：每题最多一次 */
  function takeCard(qid) {
    if (state.cards[qid]) return false;
    state.cards[qid] = true;
    return true;
  }

  function stageQueue(stage) {
    return (byStage[stage] || []).slice();
  }

  /**
   * 推进到下一题
   * @returns {{type:'next'|'remedial'|'stage'|'done', info:object, count?:number}}
   */
  function advance() {
    if (state.done) return { type: 'done', info: info() };
    state.pos += 1;
    if (state.pos < state.queue.length) {
      return { type: 'next', info: info() };
    }

    // 本轮结束：正式轮 → 有错题则进入重练轮
    if (state.phase === 'main') {
      const wrongQs = state.queue.filter((q) => state.wrong[state.stage].indexOf(q.id) >= 0);
      if (wrongQs.length) {
        state.phase = 'remedial';
        state.queue = wrongQs;
        state.pos = 0;
        return { type: 'remedial', count: wrongQs.length, info: info() };
      }
    }

    // 进入下一阶段
    if (state.stage < 3) {
      state.stage += 1;
      state.phase = 'main';
      state.queue = stageQueue(state.stage);
      state.pos = 0;
      if (!state.queue.length) return advance();
      return { type: 'stage', info: info() };
    }

    state.done = true;
    return { type: 'done', info: info() };
  }

  /**
   * 续做：根据后端返回的每题状态重建位置
   * @param {object} summary { [qid]: { resolved, everWrong, remedialDone } }
   */
  function restore(summary) {
    const s = summary || {};
    const has = (id, key) => !!(s[id] && s[id][key]);
    for (let st = 1; st <= 3; st += 1) {
      const qs = stageQueue(st);
      if (!qs.length) continue;
      const pending = qs.findIndex((q) => !has(q.id, 'resolved'));
      if (pending >= 0) {
        state.stage = st;
        state.phase = 'main';
        state.queue = qs;
        state.pos = pending;
        state.done = false;
        qs.forEach((q) => {
          if (has(q.id, 'everWrong') && state.wrong[st].indexOf(q.id) < 0) state.wrong[st].push(q.id);
        });
        return info();
      }
      const wrongQs = qs.filter((q) => has(q.id, 'everWrong'));
      const remedialPending = wrongQs.findIndex((q) => !has(q.id, 'remedialDone'));
      if (remedialPending >= 0) {
        state.stage = st;
        state.phase = 'remedial';
        state.queue = wrongQs;
        state.pos = remedialPending;
        state.done = false;
        wrongQs.forEach((q) => {
          if (state.wrong[st].indexOf(q.id) < 0) state.wrong[st].push(q.id);
        });
        return info();
      }
    }
    state.done = true;
    return info();
  }

  /**
   * 摘掉某个单词的全部题（一键掌握后本地立即生效，v1.9.26）
   *
   * 为什么要在本地摘：掌握请求是异步的，等服务端回包再重建流程，学生会在这段时间里
   * 继续看到并作答「已经点过掌握」的题；并发掌握多个词时，旧回包还会把后掌握的词
   * 又带回来（「已点击却仍重复出现」）。
   *
   * 摘完要把位置收敛到下一道还有效的题：当前阶段空了就按原规则进入重练 / 下一阶段 / 结束。
   * @returns {{removed:number, info:object}}
   */
  function removeWord(wordId) {
    if (!wordId || state.done) return { removed: 0, info: info() };
    const gone = {};
    const drop = (arr) => arr.filter((q) => {
      if (q && q.wordId === wordId) {
        gone[q.id] = true;
        return false;
      }
      return true;
    });

    let removed = 0;
    Object.keys(byStage).forEach((st) => {
      const before = byStage[st].length;
      byStage[st] = drop(byStage[st]);
      removed += before - byStage[st].length;
    });
    const beforeQueue = state.queue.length;
    state.queue = drop(state.queue);
    removed += beforeQueue - state.queue.length;

    // 错题 / 弹卡记录按题号一并清掉，避免重练轮把已掌握的题又拉回来
    Object.keys(state.wrong).forEach((st) => {
      state.wrong[st] = state.wrong[st].filter((id) => !gone[id]);
    });
    Object.keys(state.cards).forEach((id) => {
      if (gone[id]) delete state.cards[id];
    });

    // 当前队列空了：按「重练 → 下一阶段 → 结束」收敛
    while (!state.done && !state.queue.length) {
      const r = advance();
      if (r.type === 'done') break;
      if (state.queue.length) break;
    }
    if (state.pos > state.queue.length) state.pos = state.queue.length;
    if (!state.queue.length) {
      state.done = true;
    }
    return { removed, info: info() };
  }

  return {
    state,
    current,
    info,
    markWrong,
    takeCard,
    advance,
    restore,
    removeWord
  };
}

module.exports = { createFlow };
