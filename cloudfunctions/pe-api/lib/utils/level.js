/**
 * utils/level.js —— 词汇分级算法（PRD 6.1 / F2.2）
 *
 * score = 0.5 * diffScore + 0.3 * (10 * freqWeight) + 0.2 * courseRank
 * 原公式：level = clamp(ceil(score / 10 * 6), 1, 6)
 * 修正公式（normalize = true，PRD 6.1 校验发现 / R2）：按理论上下界归一化，解决 1 级不可达
 */

const DEFAULT_CONFIG = {
  weights: { diff: 0.5, freq: 0.3, course: 0.2 },
  freqCoef: { high: 1.0, mid: 0.7, low: 0.4 },
  normalize: false,
  scoreRange: { min: 1.9, max: 9.2 },
  levelRange: { min: 1, max: 6 }
};

const COURSE_RANK = { 三: 1, 四: 3, 五: 4, 六: 6 };

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** 音节数估算：统计连续元音组，结尾不发音的 e 不计 */
function countSyllables(word) {
  const w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 1;
  const groups = w.match(/[aeiouy]+/g) || [];
  let n = groups.length;
  if (/e$/.test(w) && n > 1) n -= 1;
  return Math.max(1, n);
}

/** 难度分估算：词长 + 音节数，按使用频率修正（高频词更「简单」） */
function estimateDiff(word, freq) {
  const len = String(word || '').replace(/[^a-zA-Z]/g, '').length || 1;
  const syll = countSyllables(word);
  const adjust = freq === 'high' ? 2.2 : freq === 'mid' ? 1.2 : 0.4;
  return clamp(Math.round(len * 0.55 + syll * 0.9 - adjust), 1, 10);
}

/** 课标等级：由教材单元首字映射（三/四/五/六年级） */
function estimateCourseRank(unit) {
  const key = String(unit || '').charAt(0);
  return COURSE_RANK[key] || 3;
}

/**
 * 计算建议级别
 * @param {{diffScore:number, freq:string, courseRank:number}} input
 * @param {object} config 分级配置（缺省用默认值）
 * @returns {{score:number, level:number, raw:number, detail:object}}
 */
function computeGrade(input, config) {
  const cfg = Object.assign({}, DEFAULT_CONFIG, config || {});
  const weights = Object.assign({}, DEFAULT_CONFIG.weights, cfg.weights || {});
  const coefMap = Object.assign({}, DEFAULT_CONFIG.freqCoef, cfg.freqCoef || {});
  const freq = input.freq || 'mid';
  const diffScore = Number(input.diffScore) || 1;
  const courseRank = Number(input.courseRank) || 1;
  const freqCoef = coefMap[freq] != null ? coefMap[freq] : 0.7;

  const partDiff = weights.diff * diffScore;
  const partFreq = weights.freq * (10 * freqCoef);
  const partCourse = weights.course * courseRank;
  const score = partDiff + partFreq + partCourse;

  const min = cfg.scoreRange && cfg.scoreRange.min != null ? cfg.scoreRange.min : 1.9;
  const max = cfg.scoreRange && cfg.scoreRange.max != null ? cfg.scoreRange.max : 9.2;
  const range = cfg.levelRange || DEFAULT_CONFIG.levelRange;

  const raw = Math.ceil((score / 10) * 6);
  const normalized = Math.ceil(((score - min) / (max - min)) * 5 + 1);
  const level = clamp(cfg.normalize ? normalized : raw, range.min, range.max);

  return {
    score: Math.round(score * 100) / 100,
    level,
    raw: clamp(raw, range.min, range.max),
    normalized: clamp(normalized, range.min, range.max),
    detail: {
      partDiff: Math.round(partDiff * 100) / 100,
      partFreq: Math.round(partFreq * 100) / 100,
      partCourse: Math.round(partCourse * 100) / 100,
      freqCoef,
      normalize: !!cfg.normalize
    }
  };
}

/** 由单词本身推算建议级别（教师录入时调用） */
function suggestLevel(word, freq, unit, config) {
  return computeGrade(
    {
      diffScore: estimateDiff(word, freq),
      freq: freq || 'mid',
      courseRank: estimateCourseRank(unit)
    },
    config
  );
}

module.exports = {
  clamp,
  countSyllables,
  estimateDiff,
  estimateCourseRank,
  computeGrade,
  suggestLevel,
  DEFAULT_CONFIG
};
