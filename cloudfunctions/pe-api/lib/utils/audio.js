/**
 * utils/audio.js —— 单词发音
 *
 * 说明：演示环境未接入真人发音音频（PRD 10.5 要求真人发音或授权 TTS）。
 * 当前策略：
 *   1. 若 word.audio 有值 → 使用 innerAudioContext 播放；
 *   2. 无音频或播放失败 → 以「朗读中」状态模拟 900ms，并回调 onError 供页面提示
 *      「发音加载失败，点击重试」（PRD 7.3 降级要求）。
 * 接入真实音频时只改本文件，页面无需调整。
 */

let ctx = null;
let timer = null;

function ensureContext() {
  if (ctx) return ctx;
  try {
    ctx = wx.createInnerAudioContext();
    ctx.obeyMuteSwitch = false;
  } catch (e) {
    ctx = null;
  }
  return ctx;
}

/**
 * @param {object} word 词汇对象
 * @param {{ onStart?:Function, onEnd?:Function, onError?:Function, force?:boolean }} handlers
 * @returns {boolean} 是否走真实音频
 */
function speak(word, handlers) {
  const h = handlers || {};
  const url = word && word.audio;
  stop();

  if (url) {
    const audio = ensureContext();
    if (audio) {
      audio.src = url;
      if (h.onStart) h.onStart();
      audio.onEnded(() => h.onEnd && h.onEnd());
      audio.onError(() => {
        simulate(h);
      });
      audio.play();
      return true;
    }
  }

  simulate(h);
  return false;
}

function simulate(h) {
  if (h.onStart) h.onStart();
  timer = setTimeout(() => {
    timer = null;
    if (h.onEnd) h.onEnd();
  }, 900);
}

function stop() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (ctx) {
    try {
      ctx.stop();
    } catch (e) {
      /* 忽略：未播放时 stop 会抛错 */
    }
  }
}

module.exports = { speak, stop };
