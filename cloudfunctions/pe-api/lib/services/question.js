/**
 * services/question.js —— 题目构造（模拟题库）
 *
 * 题型（design.md 5.3）：
 *   1 根据中文选英文（choice）
 *   4 根据英文选中文（en2cn）
 *   2 单词拼写（spell）
 *   3 听音辨词（listen，历史数据保留，当前组卷不再产出）
 *
 * 组卷顺序固定为「中→英 → 英→中 → 拼写」三段，训练与重练复用同一规则。
 */

const TYPE = { CHOICE: 1, SPELL: 2, LISTEN: 3, EN2CN: 4 };
const TYPE_LABEL = { 1: '选择', 2: '拼写', 3: '听音', 4: '英译中' };
const TYPE_TAG = { 1: 'choice', 2: 'spell', 3: 'listen', 4: 'en2cn' };

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (h * 31 + str.charCodeAt(i)) % 100000;
  }
  return h;
}

function rotate(list, offset) {
  const n = list.length;
  if (!n) return [];
  const k = offset % n;
  return list.slice(k).concat(list.slice(0, k));
}

function pickDistractors(word, pool, count, salt) {
  const others = pool.filter((w) => w.id !== word.id && w.word !== word.word);
  const rotated = rotate(others, hash(word.id + salt) % Math.max(1, others.length));
  const chosen = [];
  const used = {};
  rotated.forEach((w) => {
    if (chosen.length >= count) return;
    if (used[w.word]) return;
    used[w.word] = true;
    chosen.push(w);
  });
  return chosen;
}

/**
 * 生成选项
 * @param {object} correctWord 正确词
 * @param {Array} distractors 干扰词
 * @param {string} salt 打乱种子
 * @param {string} field 取哪个字段做选项文本（word | cn）
 */
function buildOptions(correctWord, distractors, salt, field) {
  const f = field || 'word';
  const raw = [{ id: 'o1', text: correctWord[f], correct: true }].concat(
    distractors.map((w, i) => ({ id: 'o' + (i + 2), text: w[f], correct: false }))
  );
  const rotated = rotate(raw, hash(salt) % raw.length);
  return rotated.map((item, i) => ({
    id: 'o' + (i + 1),
    text: item.text,
    correct: !!item.correct,
    letter: 'ABCD'.charAt(i)
  }));
}

/**
 * 构造单题
 * @param {object} word 词汇
 * @param {Array} pool 同级词池（用于干扰项）
 * @param {number} type 题型
 * @param {number} stage 阶段序号 1~3（阶段推进用，可缺省）
 */
function buildQuestion(word, pool, type, stage) {
  const salt = word.id + '-' + type;
  const id = 'Q_' + word.id + '_' + type;
  const meta = STAGES[stage - 1];
  const base = {
    id,
    wordId: word.id,
    type,
    stage: stage || 0,
    stageLabel: meta ? meta.name + ' · ' + meta.short : TYPE_LABEL[type],
    typeLabel: TYPE_LABEL[type],
    typeTag: TYPE_TAG[type],
    word: word.word,
    phonetic: word.us,
    audio: word.audio,
    posLabel: word.posLabel,
    cn: word.cn
  };

  // 中 → 英
  if (type === TYPE.CHOICE) {
    const options = buildOptions(word, pickDistractors(word, pool, 3, salt), salt, 'word');
    return Object.assign(base, {
      stem: '「' + word.cn + '」用英语怎么说？',
      options,
      answer: (options.find((o) => o.correct) || {}).id,
      answerText: word.word
    });
  }

  // 英 → 中
  if (type === TYPE.EN2CN) {
    const options = buildOptions(word, pickDistractors(word, pool, 3, salt), salt, 'cn');
    return Object.assign(base, {
      stem: '选出正确的中文意思',
      options,
      answer: (options.find((o) => o.correct) || {}).id,
      answerText: word.cn
    });
  }

  // 拼写
  if (type === TYPE.SPELL) {
    return Object.assign(base, {
      stem: '根据中文释义，拼写这个单词',
      hint: word.word.charAt(0).toUpperCase() + ' 开头 · 共 ' + word.word.replace(/[^a-zA-Z]/g, '').length + ' 个字母',
      options: [],
      answer: word.word,
      answerText: word.word
    });
  }

  // 听音（保留支持）
  const options = buildOptions(word, pickDistractors(word, pool, 3, salt), salt, 'word');
  return Object.assign(base, {
    stem: '听发音，选出你听到的单词',
    options,
    answer: (options.find((o) => o.correct) || {}).id,
    answerText: word.word
  });
}

/**
 * 阶段推进（design.md 5.3）：
 *   第一阶段：全部词做「根据中文选英文」
 *   第二阶段：全部词做「根据英文选中文」
 *   第三阶段：全部词做「单词拼写」
 * 即 10 个词 = 10 + 10 + 10 = 30 题，同一阶段内不同词只出现一次。
 */
const STAGES = [
  { type: TYPE.CHOICE, name: '第一阶段', short: '中→英' },
  { type: TYPE.EN2CN, name: '第二阶段', short: '英→中' },
  { type: TYPE.SPELL, name: '第三阶段', short: '拼写' }
];

/** 全部词走完三个阶段（词序在阶段内保持传入顺序） */
function buildStageSet(words) {
  const list = words || [];
  if (!list.length) return [];
  const out = [];
  STAGES.forEach((st, si) => {
    list.forEach((word) => {
      out.push(buildQuestion(word, list, st.type, si + 1));
    });
  });
  return out;
}

/**
 * 组一套题
 * @param {Array} words 词池（调用方已排好优先级）
 * @param {number} count 词数（不是题数；题数 = 词数 × 3）
 */
function buildSet(words, count) {
  const pool = words || [];
  const wordCount = count || pool.length;
  if (pool.length < wordCount) return [];
  return buildStageSet(pool.slice(0, wordCount));
}

/** 错题重练 / 训练方案：同样按三阶段推进 */
function buildForWords(words) {
  return buildStageSet(words || []);
}

module.exports = {
  TYPE,
  TYPE_LABEL,
  TYPE_TAG,
  STAGES,
  buildQuestion,
  buildSet,
  buildForWords,
  buildStageSet
};
