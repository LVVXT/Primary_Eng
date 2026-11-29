/**
 * utils/tts.js —— TTS 音源地址拼接（纯函数，客户端与云函数共用）
 *
 * 为什么单独抽出来：
 *   1. 云函数在下发听音题时就要把「每句的音源地址」算好（见 services/api.js#stripQuestions），
 *      客户端只拿到 src，不再拿到对话明文 —— 原文必须等作答后再回传；
 *   2. 客户端播放、预取、降级都走同一套拼接规则，避免两边各写一份导致音色/占位符不一致。
 *
 * 模板占位：
 *   {text} / {word} —— 朗读内容（encodeURIComponent）
 *   {per}           —— 音色号（百度 TTS：0 女声 / 1 男声），模板没有该占位时
 *                      只对百度音源追加 &per=，避免给别的音源硬拼参数导致 400。
 */

const config = require('../services/config');

/** 统一做 encodeURIComponent，并去掉首尾空白 */
function encode(text) {
  return encodeURIComponent(String(text || '').trim());
}

/** 把音色号写进地址 */
function applyPer(url, per) {
  const voice = Number(per) || 0;
  if (url.indexOf('{per}') >= 0) return url.replace('{per}', String(voice));
  if (voice && url.indexOf('fanyi.baidu.com') >= 0 && url.indexOf('per=') < 0) {
    return url + '&per=' + voice;
  }
  return url;
}

/**
 * 用指定模板拼地址
 * @param {string} text 朗读内容
 * @param {string} template 模板（含 {text} 或 {word}）
 * @param {number} per 音色号
 */
function build(text, template, per) {
  const t = String(text || '').trim();
  if (!t || !template) return '';
  const tpl = String(template);
  const holder = tpl.indexOf('{text}') >= 0 ? '{text}' : '{word}';
  return applyPer(tpl.replace(holder, encode(t)), per);
}

/** 整句音源（听句 / 对话 / 数字） */
function sentenceUrl(text, per) {
  return build(text, config.audioSentenceBase, per);
}

/** 单词音源（发音按钮、单词卡） */
function wordUrl(text) {
  return build(text, config.audioBase, 0);
}

module.exports = { build, sentenceUrl, wordUrl, applyPer, encode };
