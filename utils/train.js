/**
 * utils/train.js —— 针对性训练方案排序（PRD 6.6）
 * w = 0.6 * min(WrongCount, 5) / 5 + 0.4 * e^(-Δt / 7)
 */

const DEFAULT_OPTION = {
  wrongCoef: 0.6,
  decayCoef: 0.4,
  decayDays: 7,
  maxWrong: 5,
  limit: 10
};

function daysBetween(from, to) {
  const a = typeof from === 'number' ? from : new Date(from).getTime();
  const b = typeof to === 'number' ? to : Date.now();
  return Math.max(0, (b - a) / 86400000);
}

/** 单个错词的训练权重 */
function weightOf(item, option) {
  const opt = Object.assign({}, DEFAULT_OPTION, option || {});
  const wrongCount = Math.min(Number(item.wrongCount) || 0, opt.maxWrong);
  const deltaDays = daysBetween(item.lastWrongTime || Date.now());
  const w = (opt.wrongCoef * wrongCount) / opt.maxWrong + opt.decayCoef * Math.exp(-deltaDays / opt.decayDays);
  return Math.round(w * 1000) / 1000;
}

/**
 * 排序取前 N
 * @param {Array} list 未掌握错题
 * @returns {Array} 带 weight 字段的降序列表
 */
function rank(list, option) {
  const opt = Object.assign({}, DEFAULT_OPTION, option || {});
  return (list || [])
    .map((item) => Object.assign({}, item, { weight: weightOf(item, opt) }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, opt.limit);
}

module.exports = { weightOf, rank, daysBetween, DEFAULT_OPTION };
