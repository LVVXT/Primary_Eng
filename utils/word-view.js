/**
 * utils/word-view.js —— 单词展示视图（学词页 / 首页星云卡片共用）
 *
 * 为什么抽出来：学词页原本在页面里现算「例句拆分、词根标签、状态文案、难度分、音节」，
 * 星云弹出的单词卡如果另算一份，两边迟早会不一致。统一在这里算，页面只负责摆放。
 *
 * 纯函数：不依赖 wx，可脱离小程序单测。
 */

const levelUtil = require('./level');

const STATE_TEXT = { 0: '未学习', 1: '学习中', 2: '待复习', 3: '已掌握' };
const STATE_TAG = { 0: 'mute', 1: 'primary', 2: 'warn', 3: 'success' };
const ROOT_LABEL = { prefix: '前缀', root: '词根', suffix: '后缀' };
const FREQ_LABEL = { high: '高频', mid: '中频', low: '低频' };

/**
 * 把一条词条补成可直接渲染的视图对象
 * @param {object} word 词条（含 word/en/cn/us/uk/pos/roots/freq/unit...）
 * @returns {object|null}
 */
function prepare(word) {
  if (!word) return null;
  const w = Object.assign({}, word);

  // 例句：把目标词从整句里切出来单独高亮，切不到就整句当普通文本
  const en = String(w.en || '');
  const target = String(w.word || '');
  const at = target ? en.toLowerCase().indexOf(target.toLowerCase()) : -1;
  const sentence = at >= 0
    ? { before: en.slice(0, at), hit: en.slice(at, at + target.length), after: en.slice(at + target.length) }
    : { before: en, hit: '', after: '' };

  const rootParts = w.roots && w.roots.parts
    ? w.roots.parts.map((p) => ({ t: p.t, m: p.m, y: ROOT_LABEL[p.y] || '词根', type: p.y }))
    : [];

  return Object.assign(w, {
    sentence,
    rootParts,
    rootLogic: w.roots ? (w.roots.logic || '') : '',
    state: typeof w.state === 'number' ? w.state : 0,
    // 三个「有没有这项信息」的开关：答错弹的卡片没有状态/复习/单元，避免显示成「未学习 / 已复习 0/3」
    showState: typeof word.state === 'number',
    hasReview: typeof word.reviewStage === 'number',
    hasGrid: !!(word.unit || word.freq),
    stateText: w.stateText || STATE_TEXT[w.state] || '未学习',
    stateTag: STATE_TAG[w.state] || 'mute',
    reviewStage: typeof w.reviewStage === 'number' ? w.reviewStage : 0,
    reviewText: w.reviewText || '已复习 0/3',
    nextReviewText: w.nextReviewText || '—',
    due: !!w.due,
    freqLabel: w.freqLabel || FREQ_LABEL[w.freq] || '中频',
    diffScore: typeof w.diffScore === 'number' ? w.diffScore : levelUtil.estimateDiff(w.word, w.freq),
    syllables: w.syllables || levelUtil.countSyllables(w.word)
  });
}

module.exports = { prepare, STATE_TEXT, STATE_TAG, ROOT_LABEL, FREQ_LABEL };
