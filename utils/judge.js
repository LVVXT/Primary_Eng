/**
 * utils/judge.js —— 判题与答案归一化（PRD 6.3）
 * 顺序：去首尾空白 → 全角转半角 → 统一小写 → 去所有空格 → 去音标斜杠 → 弯引号转直引号
 */

const hash = require('./hash');

function toHalfWidth(str) {
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code === 0x3000) {
      out += ' ';
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
    } else {
      out += str.charAt(i);
    }
  }
  return out;
}

function normalize(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  s = s.trim();
  s = toHalfWidth(s);
  s = s.toLowerCase();
  s = s.replace(/\s+/g, '');
  s = s.replace(/\//g, '');
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  return s;
}

/**
 * 判题
 * @param {object} question { type, answer, answerText }
 * @param {string} submitted 选择/听音题为选项 id，拼写题为文本
 */
function judge(question, submitted) {
  if (!question) return false;
  // 选择题、听音题、英译中均为选项 ID 比对
  if (question.type === 1 || question.type === 3 || question.type === 4) {
    return String(submitted) === String(question.answer);
  }
  return normalize(submitted) === normalize(question.answerText || question.answer);
}

/**
 * 本地即时判题（点击即出结果，不等云函数往返）
 *
 * 依据服务端随题目下发的答案指纹（`question.fp`）：选择题对 4 个选项 id 逐个取指纹，
 * 命中者即正确项；拼写题对归一化后的输入取指纹比对。
 *
 * @param {{id:string, type:number, fp:string, options?:Array}} question 题目
 * @param {string} submitted 选项 id 或拼写文本
 * @returns {{isCorrect:boolean, correctOptionId:string, correctAnswer:string}|null}
 *   返回 null 表示该题没有指纹（旧数据 / 本地模式），调用方应回退到服务端判题
 */
function localJudge(question, submitted) {
  if (!question || !question.fp) return null;
  if (question.type === 2) {
    // 拼写题：答案文本不下发，只比指纹；答错时正确拼写由服务端回包补全
    const mine = hash.fingerprintText(question.id, normalize(submitted));
    return { isCorrect: mine === question.fp, correctOptionId: '', correctAnswer: '' };
  }
  const list = question.options || [];
  let correctId = '';
  for (let i = 0; i < list.length; i += 1) {
    if (hash.fingerprintOption(question.id, list[i].id) === question.fp) {
      correctId = list[i].id;
      break;
    }
  }
  if (!correctId) return null;
  const hit = list.filter((o) => o.id === correctId)[0];
  return {
    isCorrect: String(submitted) === String(correctId),
    correctOptionId: correctId,
    correctAnswer: hit ? hit.text : ''
  };
}

/** 逐字符差异标注，用于「高亮差异字符」（PRD 7.4） */
function diffMarks(input, answer) {
  const a = normalize(input);
  const b = normalize(answer);
  const max = Math.max(a.length, b.length);
  const marks = [];
  for (let i = 0; i < max; i += 1) {
    marks.push({
      expect: b.charAt(i) || '',
      actual: a.charAt(i) || '',
      same: a.charAt(i) === b.charAt(i)
    });
  }
  return marks;
}

module.exports = { normalize, judge, localJudge, diffMarks };
