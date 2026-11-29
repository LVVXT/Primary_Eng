/**
 * utils/hash.js —— 轻量哈希与「答案指纹」
 *
 * 用途：答题时**本地即时判题**（点击即出结果），不必等一次云函数往返。
 * 两端（小程序 / 云函数 lib）共用同一份实现，保证服务端下发的指纹与客户端算出来的一致。
 *
 * 安全口径（PRD 9.2 补充）：
 *   · 指纹是单向哈希，题目里仍然没有答案原文，抓包也看不到 "answer"；
 *   · 但选项只有 4 个，理论上可以逐个被试算出来 —— 因此指纹**只用于 UI 即时反馈**；
 *   · 写库、掌握状态、升级、错题本、正确率一律以服务端 `submitAnswer` 的结果为准，
 *     客户端篡改判题结果只会骗到自己，不会影响成绩。
 */

/** FNV-1a 32 位，输出 8 位十六进制（比 md5 轻，够用且两端结果一致） */
function hashText(input) {
  const s = String(input === undefined || input === null ? '' : input);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    // 乘以 16777619（FNV prime），用移位避免大数精度问题
    h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
    h >>>= 0;
  }
  const hex = (h >>> 0).toString(16);
  return ('00000000' + hex).slice(-8);
}

const SALT = 'pe-fp-v1';

/** 选择题 / 听音题：对选项 id 取指纹 */
function fingerprintOption(questionId, optionId) {
  return hashText(SALT + '|c|' + (questionId || '') + '|' + (optionId || ''));
}

/** 拼写题：对归一化后的答案文本取指纹 */
function fingerprintText(questionId, normalizedText) {
  return hashText(SALT + '|s|' + (questionId || '') + '|' + (normalizedText || ''));
}

/**
 * 给一道题算出下发给客户端的指纹
 * @param {{id:string, type:number, answer:string, answerText:string}} q 服务端题目（含答案）
 * @param {function} normalize 归一化函数（拼写题用，与判题同一份）
 */
function fingerprintOf(q, normalize) {
  if (!q || !q.id) return '';
  if (q.type === 2) {
    const fn = normalize || ((v) => String(v === undefined || v === null ? '' : v));
    return fingerprintText(q.id, fn(q.answerText || q.answer));
  }
  return fingerprintOption(q.id, q.answer);
}

module.exports = { hashText, fingerprintOption, fingerprintText, fingerprintOf };
