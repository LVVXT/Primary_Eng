/**
 * utils/audio.js —— 发音 / 听力音频（单例播放器 + 本地缓存 + 音源降级）
 *
 * 音源优先级：
 *   1. word.audio —— 云存储 / 自建音频（教师或教研上传的真人发音）；
 *   2. TTS —— services/config.js 的模板：单词走 audioBase，整句走 audioSentenceBase
 *      （kind='sentence'，用于听音题的听句选词 / 听对话 / 听数字）；
 *      模板里的 {per} 会被替换成音色号，实现对话 A/B 不同音色；
 *   3. 模拟 —— 既无音频也无网络配置时，用 900ms 状态代替，并回调 onError，
 *      页面提示「暂未接入发音」，不静默失败。
 *
 * v1.9.4 起：
 *   · 播放前先查本地缓存（utils/audio-cache），命中直接播本地文件，重听基本瞬时；
 *   · `preload()` 支持进入题目时预热，避免第一次点击干等；
 *   · `speakLines()` 支持对话按说话人分段、逐句用不同音色播放；
 *   · 新增 onLoading 状态回调，页面可以显示「正在加载录音」而不是毫无反应。
 *
 * v1.9.7 起（对话录音）：
 *   · 分段播放支持暂停 / 继续 / 跳到某一句 / 变速（0.8x、1.0x），
 *     每段开始时回调 onLine(index)，页面据此高亮「第 N 句」与原文对照行；
 *   · 每段可以直接下发音源地址 `src`（由云函数算好），客户端不再需要明文台词；
 *   · 某一段彻底失败时可退回 `fallbackSrc`（整段录音）重播一次。
 *
 * 稳定性：
 *   - 全局只创建一个 InnerAudioContext，事件只绑定一次；
 *   - 每次播放递增 token，旧播放的 ended/error 回调自动丢弃，避免连点串音；
 *   - onPlay 超时（默认 4s）判为失败，停止并降级；
 *   - 本地文件播放失败会退回网络地址，自定义音频失败退回 TTS，TTS 再失败才模拟；
 *   - 错误码映射为可读原因，交给页面提示。
 *
 * 域名要求：TTS 域名需加入小程序后台「downloadFile 合法域名」；
 * 开发者工具可在「详情 → 本地设置」勾选「不校验合法域名」临时调试。
 */

const config = require('../services/config');
const tts = require('./tts');
const cache = require('./audio-cache');

const TIMEOUT = Number(config.audioTimeout) || 4000;
const SIMULATE_MS = 900;
const ERROR_TEXT = {
  10001: '系统错误',
  10002: '网络异常',
  10003: '音频文件出错',
  10004: '音频格式不支持',
  '-1': '未知错误',
  timeout: '加载超时',
  cloud: '录音加载失败',
  empty: '暂未接入发音'
};

/** 云存储固定录音：InnerAudioContext 不能直接播 cloud://，要先换成本地文件 */
function isCloud(src) {
  return String(src || '').indexOf('cloud://') === 0;
}

let ctx = null;
let bound = false;
let token = 0;
let timer = null;
let timeoutTimer = null;
let current = {};
let listeners = {};
let queue = null; // 对话分段播放队列

/** 用词条与模板拼出音源地址；拼接规则与云函数共用 utils/tts.js */
function resolveUrl(word, base, kind, per) {
  const w = word || {};
  if (w.audio && /^(https?:|cloud:|wxfile:)/.test(String(w.audio))) return String(w.audio);
  const text = String(w.text || w.word || '').trim();
  if (!text) return '';
  if (base !== undefined) return tts.build(text, base, per);
  return kind === 'sentence' ? tts.sentenceUrl(text, per) : tts.wordUrl(text);
}

/** 播放速率收敛到 0.5~1.5，非法值回落到 1（0.8 / 1 是页面给出的两档） */
function normRate(rate) {
  const v = Number(rate);
  if (!v || v <= 0 || Number.isNaN(v)) return 1;
  return Math.min(1.5, Math.max(0.5, Math.round(v * 100) / 100));
}

/** 把下标收敛到 [0, len-1] */
function clampIndex(index, len) {
  const n = Number(index);
  if (!len) return 0;
  if (Number.isNaN(n) || n < 0) return 0;
  return Math.min(len - 1, Math.floor(n));
}

/** 错误码 → 可读文案 */
function mapError(code) {
  return ERROR_TEXT[code] || '发音播放失败';
}

function clearTimers() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (timeoutTimer) {
    clearTimeout(timeoutTimer);
    timeoutTimer = null;
  }
}

function ensureContext() {
  if (ctx || typeof wx === 'undefined' || typeof wx.createInnerAudioContext !== 'function') return ctx;
  try {
    ctx = wx.createInnerAudioContext();
    // 学习场景下静音键不应让单词发音静默
    ctx.obeyMuteSwitch = false;
  } catch (e) {
    ctx = null;
    return ctx;
  }
  if (bound) return ctx;
  bound = true;

  ctx.onPlay(() => {
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    if (listeners.onStart) listeners.onStart();
  });

  ctx.onEnded(() => {
    clearTimers();
    const handlers = listeners;
    listeners = {};
    if (handlers.onEnd) {
      try {
        handlers.onEnd();
      } catch (e) {
        /* 页面回调异常不应影响播放器状态 */
      }
    }
  });

  ctx.onStop(() => {
    // 主动 stop 时由调用方决定状态，不回调 onEnd，避免页面状态闪烁
    clearTimers();
  });

  ctx.onError((err) => {
    const code = err && err.errCode !== undefined ? err.errCode : '-1';
    handleFailure(code);
  });

  return ctx;
}

/** 播放失败：先尝试降级音源（本地→网络、自定义→TTS），再落到模拟 */
function handleFailure(code) {
  const handlers = listeners;
  const fallback = current.fallback;
  clearTimers();
  if (fallback) {
    current.fallback = '';
    playUrl(fallback, current.primaryHandlers || handlers, { simulateOnFail: true });
    return;
  }
  if (handlers.onError) handlers.onError(mapError(code), code);
  simulate(current.primaryHandlers || handlers);
}

function playUrl(url, handlers, opts) {
  const audio = ensureContext();
  const myToken = ++token;
  const options = opts || {};
  if (!audio) {
    if (options.simulateOnFail) simulate(handlers);
    return false;
  }

  listeners = handlers || {};
  current = { fallback: options.fallback || '', primaryHandlers: handlers, token: myToken };

  try {
    if (audio.src !== url) audio.src = url;
    else if (typeof audio.seek === 'function') audio.seek(0);
    // 变速：对话录音的 0.8x。部分基础库不支持该属性，忽略即可（不影响播放）
    try {
      audio.playbackRate = normRate(options.rate);
    } catch (e) {
      /* 忽略：低版本基础库无 playbackRate */
    }
    audio.play();
  } catch (e) {
    handleFailure('play-failed');
    return false;
  }

  timeoutTimer = setTimeout(() => {
    timeoutTimer = null;
    if (myToken !== token) return;
    try {
      audio.stop();
    } catch (e) {
      /* 忽略：未播放时 stop 会抛错 */
    }
    handleFailure('timeout');
  }, TIMEOUT);

  return true;
}

function simulate(handlers) {
  const h = handlers || {};
  clearTimers();
  if (h.onStart) h.onStart();
  timer = setTimeout(() => {
    timer = null;
    if (h.onEnd) h.onEnd();
  }, SIMULATE_MS);
  if (h.onError) h.onError(mapError('empty'), 'empty');
}

/** 解析音源：自定义音频优先，其次按 kind 选 TTS 模板 */
function pickSource(word) {
  const w = word || {};
  const kind = w.kind === 'sentence' ? 'sentence' : 'word';
  const custom = w.audio && /^(https?:|cloud:|wxfile:)/.test(String(w.audio))
    ? String(w.audio)
    : '';
  // 降级音源必须是 TTS：不能把同一个自定义音频再解析一遍
  const tts = resolveUrl({ text: w.text || w.word }, undefined, kind, w.per);
  return { kind, custom, tts, url: custom || tts };
}

/**
 * 播放发音
 * @param {{word?:string, text?:string, kind?:'word'|'sentence', audio?:string, per?:number}} word
 *   kind='sentence' 时走整句音源模板（听音题：听句选词 / 听对话 / 听数字）
 *   per 指定 TTS 音色（对话里区分说话人）
 * @param {{onLoading?:Function, onStart?:Function, onEnd?:Function, onError?:Function}} handlers
 * @returns {{mode:'url'|'tts'|'simulated', url:string}}
 */
function speak(word, handlers) {
  const h = handlers || {};
  stop();

  const src = pickSource(word);
  if (!src.url) {
    simulate(h);
    return { mode: 'simulated', url: '' };
  }

  // 固定录音（cloud://）：先 downloadFile 落成本地文件再播，命中缓存则瞬时出声。
  // 下载失败就退回 TTS —— 录音是「更好」，不是「唯一」。
  if (isCloud(src.url)) {
    const myToken = token;
    if (h.onLoading) h.onLoading();
    cache.resolve(src.url).then((local) => {
      if (myToken !== token) return; // 期间已 stop / 换题，本次结果作废
      if (local) {
        playUrl(local, h, { fallback: src.tts || '' });
        return;
      }
      if (src.tts) {
        playUrl(src.tts, h, {});
        return;
      }
      if (h.onError) h.onError(mapError('cloud'), 'cloud');
      simulate(h);
    });
    return { mode: 'cloud', url: src.url, local: !!cache.lookup(src.url) };
  }

  // 命中本地缓存就直接播本地文件（瞬时）；没命中先播网络地址（边下边放），
  // 同时在后台把文件存下来，下次再听就不用走网络了 —— 首次播放不会因此变慢。
  const local = cache.lookup(src.url);
  if (!local) {
    cache.preload(src.url);
    if (h.onLoading) h.onLoading();
  }
  const playable = local || src.url;
  const fallback = local
    ? src.url
    : (src.custom && src.tts && src.tts !== src.custom ? src.tts : '');
  playUrl(playable, h, { fallback });

  return { mode: src.custom ? 'url' : 'tts', url: src.url, local: !!local };
}

/**
 * 预取音频（不播放）：进入听力题、切到下一题时调用，首次点击就能立即出声
 * @returns {Promise<string>} 本地路径；无法缓存时为空串
 */
function preload(word) {
  const src = pickSource(word);
  if (!src.url) return Promise.resolve('');
  return cache.preload(src.url);
}

/**
 * 预取某道听音题的录音（不播放）
 * 对话题按说话人分段预取，普通题预取整段；config.audioPreload=false 时跳过。
 * @param {{type?:number, audioText?:string, listenKind?:string, lines?:Array}} q 题目
 * @returns {Promise}
 */
function preloadQuestion(q) {
  if (!q || q.type !== 3) return Promise.resolve('');
  if (config.audioPreload === false) return Promise.resolve('');
  if (q.lines && q.lines.length > 1) {
    return Promise.all(q.lines.map((l) => cache.preload(
      l.src || resolveUrl({ text: l.text }, undefined, 'sentence', l.per)
    )));
  }
  if (q.audioSrc) return cache.preload(q.audioSrc);
  return preload({ text: q.audioText, kind: q.listenKind === 'sentence' ? 'sentence' : 'word' });
}

/**
 * 顺序播放多段（对话录音：A/B 不同音色），返回可控制的句柄
 *
 * @param {Array<{src?:string, text?:string, per?:number}>} lines
 *   优先用 src（云函数算好的音源地址）；没有 src 时按 text + per 现场拼
 * @param {{onLoading?:Function, onStart?:Function, onLine?:Function, onPause?:Function,
 *          onResume?:Function, onEnd?:Function, onError?:Function}} handlers
 *   onLine(index) 每段开始时回调，页面据此高亮「第 N 句」
 * @param {{startAt?:number, rate?:number, fallbackText?:string, fallbackSrc?:string}} opts
 *   startAt 从第几句开始（0 起）；rate 1 / 0.8；fallbackSrc 整段录音，用于某句失败时兜底
 * @returns {{mode:string, pause:Function, resume:Function, seek:Function, setRate:Function, stop:Function}}
 */
function speakLines(lines, handlers, opts) {
  const h = handlers || {};
  const options = opts || {};
  const list = (lines || []).filter((l) => l && (l.src || String(l.text || '').trim()));
  if (!list.length) {
    return speak({ text: options.fallbackText || '', audio: options.fallbackSrc || '' }, h);
  }

  stop();
  const startAt = clampIndex(options.startAt, list.length);
  queue = {
    items: list,
    i: startAt,
    started: false,
    handlers: h,
    opts: options,
    paused: false,
    rate: normRate(options.rate)
  };
  if (h.onLoading) h.onLoading();
  playQueue();
  return makeController(queue);
}

/** 播放队列句柄：暂停 / 继续 / 跳到第 N 句 / 变速 / 停止 */
function makeController(q) {
  const alive = () => queue === q;
  return {
    mode: 'sequence',
    alive,
    pause() {
      if (!alive() || q.paused) return false;
      try {
        if (ctx) ctx.pause();
      } catch (e) {
        /* 忽略：未开始播放时 pause 可能抛错 */
      }
      q.paused = true;
      if (q.handlers.onPause) q.handlers.onPause();
      return true;
    },
    resume() {
      if (!alive() || !q.paused) return false;
      try {
        if (ctx) ctx.play();
      } catch (e) {
        /* 忽略 */
      }
      q.paused = false;
      if (q.handlers.onResume) q.handlers.onResume();
      return true;
    },
    seek(index) {
      if (!alive()) return false;
      const idx = clampIndex(index, q.items.length);
      token += 1;
      clearTimers();
      try {
        if (ctx) ctx.stop();
      } catch (e) {
        /* 忽略 */
      }
      q.i = idx;
      q.paused = false;
      // 视为一次新的播放：页面会重新收到 onStart，状态从「已暂停」回到「播放中」
      q.started = false;
      playQueue();
      return true;
    },
    setRate(rate) {
      const v = normRate(rate);
      q.rate = v;
      if (alive() && ctx) {
        try {
          ctx.playbackRate = v;
        } catch (e) {
          /* 忽略：低版本基础库无 playbackRate */
        }
      }
      return v;
    },
    stop() {
      if (alive()) stop();
    }
  };
}

/** 播下一段；最后一段结束后统一回调 onEnd */
function playQueue() {
  const q = queue;
  // 用「队列是否为同一个」判断有效性：stop() / 新播放都会把 queue 置空，
  // 不能用 token 比对 —— 每播一段 playUrl 都会自增 token。
  if (!q) return;
  if (q.i >= q.items.length) {
    queue = null;
    if (q.handlers.onEnd) q.handlers.onEnd();
    return;
  }
  const idx = q.i;
  const item = q.items[idx];
  q.i += 1;
  // 优先用云函数算好的音源地址；本地模式 / 旧数据没有 src 时再按文本拼
  const url = item.src || resolveUrl({ text: item.text }, undefined, 'sentence', item.per);
  if (!url) {
    playQueue();
    return;
  }
  // 高亮「第 N 句」：把回调放在播放前，避免加载期间进度条不动
  if (q.handlers.onLine) q.handlers.onLine(idx);
  const handlers = {
    onStart: () => {
      if (q.started) return;
      q.started = true;
      if (q.handlers.onStart) q.handlers.onStart();
    },
    onEnd: () => playQueue(),
    onError: (msg, code) => failQueue(msg, code)
  };

  // 固定录音（cloud://）：先落成本地文件再播；取不到时该句退回 TTS（对话题没有明文，交给整段兜底）
  if (isCloud(url)) {
    const ttsUrl = resolveUrl({ text: item.text }, undefined, 'sentence', item.per);
    cache.resolve(url).then((local) => {
      if (queue !== q) return;
      if (local) {
        playUrl(local, handlers, { fallback: ttsUrl || '', rate: q.rate });
        return;
      }
      if (ttsUrl) {
        playUrl(ttsUrl, handlers, { rate: q.rate });
        return;
      }
      failQueue(mapError('cloud'), 'cloud');
    });
    return;
  }

  // 与单段播放一致：命中缓存播本地，否则边下边放并后台缓存
  const local = cache.lookup(url);
  if (!local) cache.preload(url);
  playUrl(local || url, handlers, { fallback: local ? url : '', rate: q.rate });
}

/** 某一段彻底失败：用整段录音重播一次，仍失败才报错 */
function failQueue(msg, code) {
  const q = queue;
  queue = null;
  if (!q) return;
  const handlers = q.handlers;
  const fallbackSrc = q.opts.fallbackSrc || '';
  if (fallbackSrc) {
    speak({ audio: fallbackSrc }, handlers);
    return;
  }
  const text = q.opts.fallbackText || q.items.map((l) => l.text || '').join(' ');
  if (text) {
    speak({ text, kind: 'sentence' }, handlers);
    return;
  }
  if (handlers.onError) handlers.onError(msg || mapError(code), code);
  simulate(handlers);
}

/** 停止播放并让在途回调失效 */
function stop() {
  token += 1;
  clearTimers();
  listeners = {};
  current = {};
  queue = null;
  if (ctx) {
    try {
      ctx.stop();
    } catch (e) {
      /* 忽略：未播放时 stop 会抛错 */
    }
  }
}

function destroy() {
  stop();
  if (ctx && typeof ctx.destroy === 'function') {
    try {
      ctx.destroy();
    } catch (e) {
      /* 忽略 */
    }
  }
  ctx = null;
  bound = false;
}

module.exports = {
  speak,
  speakLines,
  preload,
  preloadQuestion,
  stop,
  destroy,
  resolveUrl,
  mapError,
  pickSource
};
