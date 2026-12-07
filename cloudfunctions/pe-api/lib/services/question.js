/**
 * services/question.js —— 题目构造（模拟题库）
 *
 * 题型（design.md 5.3）：
 *   1 根据中文选英文（choice）
 *   4 根据英文选中文（en2cn）
 *   2 单词拼写（spell）
 *   3 听音辨词（listen）—— 由 mock/listen.js 内置听力题库生成，见 buildListenSet
 *
 * 分级测试/训练/重练固定为「中→英 → 英→中 → 拼写」三段；
 * 听音题不参与这三段，单独组「听力专练」（一次只跑一个阶段，阶段内错题重练一轮）。
 */

const listenBank = require('../mock/listen');
const bank = require('../mock/bank');

const TYPE = { CHOICE: 1, SPELL: 2, LISTEN: 3, EN2CN: 4 };
const TYPE_LABEL = { 1: '选择', 2: '拼写', 3: '听音', 4: '英译中' };
const TYPE_TAG = { 1: 'choice', 2: 'spell', 3: 'listen', 4: 'en2cn' };

/**
 * 听力题型清单（错题本二级筛选用，v1.9.35）
 *
 * 直接来自内置听力题库的 SUBTYPES，页面不写死 —— 以后题库加题型，筛选项自动跟上。
 * @returns {Array<{key:string,label:string}>}
 */
function listenSubtypes() {
  return (listenBank.SUBTYPES || []).map((s) => ({ key: s.key, label: s.label }));
}

/** 题型 key → 中文名（兼容没有存 key 的老记录：用 label 反查） */
function listenSubtypeLabel(key) {
  const hit = (listenBank.SUBTYPES || []).filter((s) => s.key === key)[0];
  return hit ? hit.label : '';
}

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

/**
 * 挑干扰项
 *
 * v1.9.26 起按「显示文本」去重（中→英看 word，英→中看 cn）：两个不同词可能共享同一个
 * 中文释义，只按 word 去重会让 4 个选项里出现两个一样的字面，看起来像「选项少了」。
 * 同时调用方要保证 pool 足够大（至少 4 个词），否则仍然凑不满 —— 这个由 api 层传全库兜底。
 */
function pickDistractors(word, pool, count, salt, field) {
  const f = field || 'word';
  const others = pool.filter((w) => w.id !== word.id && w.word !== word.word);
  const rotated = rotate(others, hash(word.id + salt) % Math.max(1, others.length));
  const chosen = [];
  const usedWord = {};
  const usedText = {};
  rotated.forEach((w) => {
    if (chosen.length >= count) return;
    const text = String(w[f] === undefined || w[f] === null ? '' : w[f]);
    if (usedWord[w.word] || usedText[text]) return;
    usedWord[w.word] = true;
    usedText[text] = true;
    chosen.push(w);
  });
  return chosen;
}

/**
 * 生成选项
 *
 * v1.9.23 起每个选项额外带 `en` / `cn`：答题页长按选项时，在选项框内显示「另一面」
 * （英文选项给中文、中文选项给英文），作为不跳转、不弹窗的记忆提示。
 *
 * @param {object} correctWord 正确词
 * @param {Array} distractors 干扰词
 * @param {string} salt 打乱种子
 * @param {string} field 取哪个字段做选项文本（word | cn）
 */
function buildOptions(correctWord, distractors, salt, field) {
  const f = field || 'word';
  const pack = (w, id, isCorrect) => ({
    id,
    text: w[f],
    correct: isCorrect,
    en: w.word || '',
    cn: w.cn || ''
  });
  const raw = [pack(correctWord, 'o1', true)].concat(
    distractors.map((w, i) => pack(w, 'o' + (i + 2), false))
  );
  const rotated = rotate(raw, hash(salt) % raw.length);
  return rotated.map((item, i) => ({
    id: 'o' + (i + 1),
    text: item.text,
    // 长按提示用：与 text 互补的另一面（中→英给中文、英→中给英文）
    en: item.en,
    cn: item.cn,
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
/**
 * 拼写题的字母块（v1.9.36）
 *
 * 取单词的全部字母（含重复字母，各自独立成块），按题号哈希做确定性乱序：
 * 同一道题每次进来顺序一致（重试不会「换一批字母」），但相对字母表 / 原词顺序是乱的。
 * 长度 > 1 且乱序结果恰好等于原序时整体左移一位，避免「照顺序点一遍就对了」。
 *
 * @param {string} word 目标单词
 * @param {string} salt 乱序种子（用题目 id，保证同题稳定）
 * @returns {Array<{id:string, ch:string}>}
 */
function spellTiles(word, salt) {
  const chars = String(word || '').split('');
  const n = chars.length;
  if (!n) return [];
  const list = chars.map((ch) => ({ ch }));
  // Fisher-Yates：用 LCG 而不是 Math.random，服务端与云端结果必须一致
  let seed = (hash(salt) * 7919 + 104729) % 2147483647;
  for (let i = n - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    const t = list[i];
    list[i] = list[j];
    list[j] = t;
  }
  const same = list.every((x, i) => x.ch === chars[i]);
  if (n > 1 && same) list.push(list.shift());
  return list.map((x, i) => ({ id: 't' + (i + 1), ch: x.ch }));
}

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
    cn: word.cn,
    // 例句：答题过程中展示，帮助理解与记忆（下发时按题型做裁剪，见 stripQuestions）
    en: word.en || '',
    cnS: word.cnS || ''
  };

  // 中 → 英
  if (type === TYPE.CHOICE) {
    const options = buildOptions(word, pickDistractors(word, pool, 3, salt, 'word'), salt, 'word');
    return Object.assign(base, {
      stem: '根据中文选出英文',
      options,
      answer: (options.find((o) => o.correct) || {}).id,
      answerText: word.word
    });
  }

  // 英 → 中
  if (type === TYPE.EN2CN) {
    const options = buildOptions(word, pickDistractors(word, pool, 3, salt, 'cn'), salt, 'cn');
    return Object.assign(base, {
      stem: '选出正确的中文意思',
      options,
      answer: (options.find((o) => o.correct) || {}).id,
      answerText: word.cn
    });
  }

  // 拼写（v1.9.36：不再调系统键盘，改为「听发音 + 点字母块」）
  if (type === TYPE.SPELL) {
    return Object.assign(base, {
      stem: '听发音，点字母拼出这个单词',
      // 字母块已经给出全部字母，再提示首字母没有意义；只说数量与操作
      hint: '共 ' + word.word.replace(/[^a-zA-Z]/g, '').length + ' 个字母，按顺序点字母块',
      tiles: spellTiles(word.word, id),
      options: [],
      answer: word.word,
      answerText: word.word
    });
  }

  // 听音（保留支持）
  const options = buildOptions(word, pickDistractors(word, pool, 3, salt, 'word'), salt, 'word');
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

/**
 * 全部词走完三个阶段（词序在阶段内保持传入顺序）
 *
 * @param {Array} words 本轮要考的单词
 * @param {Array} pool 干扰项词池（可传整库）：只考 1~3 个词时，选项仍要凑满 4 个
 */
function buildStageSet(words, pool) {
  const list = words || [];
  if (!list.length) return [];
  const source = Array.isArray(pool) && pool.length ? pool : list;
  const out = [];
  STAGES.forEach((st, si) => {
    list.forEach((word) => {
      out.push(buildQuestion(word, source, st.type, si + 1));
    });
  });
  return out;
}

/**
 * 组一套题
 * @param {Array} words 词池（调用方已排好优先级）
 * @param {number} count 词数（不是题数；题数 = 词数 × 3）
 */
function buildSet(words, count, pool) {
  const list = words || [];
  const wordCount = count || list.length;
  if (list.length < wordCount) return [];
  return buildStageSet(list.slice(0, wordCount), pool);
}

/** 错题重练 / 训练方案：同样按三阶段推进，干扰项可来自整库 */
function buildForWords(words, pool) {
  return buildStageSet(words || [], pool);
}

/* ============================ 听力题（type 3） ============================ */

/**
 * 由内置听力题库的一条数据构造练习题
 *
 * 与 1/2/4 题型的差别：
 *   · 没有 wordId —— 听力题按「听力专练」独立成组，不改动单词掌握状态；
 *   · 带 audioText（朗读文本）与 listenKind（word/sentence），前端据此选 TTS 音源；
 *   · 带 subtype/difficulty/level，用于分组浏览与难度筛选题；
 *   · 原文（script）与解析（explain）不下发到题目集，答完后由 submitAnswer 回传。
 */
/**
 * 对话题按说话人拆句：脚本形如
 *   A: What would you like?
 *   B: I would like some orange juice.
 * 拆成 [{who:'A', text:'...'}, {who:'B', text:'...'}]，播放时 A/B 用不同音色，
 * 听起来才像两个人在对话（整段同音色读下来，孩子分不出是问还是答）。
 * 没有 A:/B: 标记（单句题）返回空数组，调用方走整段播放。
 */
function splitDialog(script) {
  const raw = String(script || '');
  if (!raw) return [];
  const out = [];
  raw.split('\n').forEach((line) => {
    const s = line.trim();
    if (!s) return;
    const head = s.slice(0, 2).toUpperCase(); // "A:" / "B:" / "A：" / "B："
    if (head === 'A:' || head === 'A：' || head === 'B:' || head === 'B：') {
      const text = s.slice(2).trim();
      if (text) out.push({ who: head.charAt(0), text });
    }
  });
  return out;
}

/**
 * 中文译文按说话人拆行：mock 里的 cnScript 是「A：…B：…」一整段，
 * 这里按 A/B 标记切成与英文一一对应的若干句（数量不符时由调用方降级）。
 */
function splitDialogCn(cnScript) {
  const raw = String(cnScript || '');
  if (!raw) return [];
  const out = [];
  const re = /([AB])\s*[：:]\s*/g;
  const marks = [];
  let m = re.exec(raw);
  while (m) {
    marks.push({ who: m[1], start: m.index, end: re.lastIndex });
    m = re.exec(raw);
  }
  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].start : raw.length;
    const text = raw.slice(mark.end, end).trim();
    if (text) out.push({ who: mark.who, text });
  });
  return out;
}

/** 音色分配：A 女声、B 男声（百度 TTS 的 per 参数，0 女 / 1 男） */
const VOICE_OF = { A: 0, B: 1 };

/**
 * 对话题的完整脚本（英文 + 中文 + 音色），供「答后原文对照」使用。
 * 中文按说话人拆不出对应句时，该句 cn 留空，由页面回退显示整段译文。
 */
function dialogScript(item) {
  if (!item || item.subtype !== 'dialog') return [];
  const en = splitDialog(item.script);
  const cn = splitDialogCn(item.cnScript);
  return en.map((l, i) => ({
    who: l.who,
    text: l.text,
    cn: cn[i] && cn[i].who === l.who ? cn[i].text : '',
    per: VOICE_OF[l.who] === undefined ? 0 : VOICE_OF[l.who]
  }));
}

/** 听音题的分段播放脚本（目前只有对话题需要；不含中文，避免题目集泄露台词） */
function listenLines(item) {
  return dialogScript(item).map((l) => ({ who: l.who, text: l.text, per: l.per }));
}

/**
 * 听力题的选项不在词库表里（是题干素材直接写的文本），长按提示只能尽力而为：
 * 能对上内置词库的补 en/cn，对不上就留空，由前端自动隐藏提示（不出现空长按）。
 *
 * 中文释义按「；/、」拆开建索引：bank 里 `grandpa` 的 cn 是「爷爷；外公」，
 * 听力题的干扰项可能只写了其中一个义项，精确整串匹配会漏。
 */
const BANK_BY_WORD = {};
const BANK_BY_CN = {};
(bank.WORDS || []).forEach((w) => {
  const key = String(w.word || '').trim().toLowerCase();
  if (key && !BANK_BY_WORD[key]) BANK_BY_WORD[key] = w;
  String(w.cn || '').split(/[；;、/]/).forEach((s) => {
    const cn = s.trim();
    if (cn && !BANK_BY_CN[cn]) BANK_BY_CN[cn] = w;
  });
});

/** 选项文本 → 词库条目（英文按词形、中文按义项），取不到返回 null */
function faceOf(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  return BANK_BY_WORD[t.toLowerCase()] || BANK_BY_CN[t] || null;
}

function buildListen(item, index) {
  const list = item.options || [];
  const options = list.map((o, i) => {
    const hit = faceOf(o.text);
    return {
      id: 'o' + (i + 1),
      text: o.text,
      // 长按提示：能对上词库才有，前端据此决定是否可长按
      en: hit ? hit.word : '',
      cn: hit ? hit.cn : '',
      correct: !!o.correct,
      letter: 'ABCD'.charAt(i)
    };
  });
  const correct = options.filter((o) => o.correct)[0];
  // 正确答案对应的词库条目（英文按词形、中文按义项）：听力题不写单词状态，但错题要进错题本，
  // 有对照时用英文词 + 中文释义展示，没有就退回选项原文（v1.9.34）
  const answerHit = faceOf(item.answerText);
  return {
    id: item.id || 'L' + String((index || 0) + 1).padStart(3, '0'),
    wordId: '',
    // 仅用于错题本展示与归类，不参与复习 / 掌握状态
    answerWord: answerHit ? answerHit.word : '',
    answerCn: answerHit ? answerHit.cn : '',
    type: TYPE.LISTEN,
    stage: 1,
    stageLabel: '听力专练 · ' + item.subtypeLabel,
    typeLabel: TYPE_LABEL[TYPE.LISTEN],
    typeTag: TYPE_TAG[TYPE.LISTEN],
    subtype: item.subtype,
    subtypeLabel: item.subtypeLabel,
    listenKind: item.kind,
    level: item.level,
    difficulty: item.difficulty,
    difficultyLabel: item.difficultyLabel,
    stem: item.stem,
    word: item.word || '',
    phonetic: item.phonetic || '',
    audio: '',
    audioText: item.audioText,
    // 对话题的分段脚本（A/B 各自音色）；空数组表示整段播放
    lines: listenLines(item),
    // 答后才回传的完整对照（英文 + 中文），随题目对象走服务端，不进题目集
    scriptLines: dialogScript(item),
    script: item.script || item.audioText,
    cnScript: item.cnScript || '',
    explain: item.explain,
    options,
    answer: correct ? correct.id : 'o1',
    answerText: item.answerText
  };
}

/** 听力专练：一组题只跑一个阶段，组内错题在末尾重练一轮（quiz-flow 天然支持） */
function buildListenSet(items) {
  return (items || []).map((item, i) => buildListen(item, i));
}

module.exports = {
  TYPE,
  TYPE_LABEL,
  TYPE_TAG,
  STAGES,
  buildQuestion,
  buildSet,
  buildForWords,
  buildStageSet,
  buildListen,
  buildListenSet,
  listenSubtypes,
  spellTiles,
  listenSubtypeLabel,
  splitDialog,
  splitDialogCn,
  dialogScript,
  listenLines
};
