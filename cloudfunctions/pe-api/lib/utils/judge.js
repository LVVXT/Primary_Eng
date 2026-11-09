/**
 * utils/judge.js —— 判题与答案归一化（PRD 6.3）
 * 顺序：去首尾空白 → 全角转半角 → 统一小写 → 去所有空格 → 去音标斜杠 → 弯引号转直引号
 */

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

module.exports = { normalize, judge, diffMarks };
