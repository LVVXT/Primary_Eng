/**
 * utils/audio-cache.js —— 听力音频本地缓存
 *
 * 为什么要缓存：TTS 是「每次点都现下载一条 mp3」，首次点击往往要等 300~1500ms，
 * 重听同一句还要再下一遍。听力专练里同一段录音会反复听，缓存后：
 *   · 第一次播放前先下载并保存到本地，之后的播放直接从本地文件出声（基本瞬时）；
 *   · 同一道题重听、前后题复用同一句话时不再走网络；
 *   · 弱网或接口限流时，已听过的题仍然能播。
 *
 * 存储策略：
 *   · 额度有限（小程序本地文件约 10MB），按 LRU 只保留最近 N 条（config.audioCacheLimit）；
 *   · 索引存在 storage（url → 本地路径 + 最近使用时间），文件用 FileSystemManager.saveFile 持久化；
 *   · 任何一步不可用（低版本 / 无文件系统 / 下载失败）都返回空串，调用方直接用网络地址播放，不阻断。
 */

const config = require('../services/config');
const hash = require('./hash');

const INDEX_KEY = 'pe_audio_index_v1';
const LIMIT = Number(config.audioCacheLimit) || 120;
const TIMEOUT = (Number(config.audioTimeout) || 4000) * 2;

let index = null; // { [url]: { path, at } }
const mem = {}; // 本次会话命中：url → 本地路径
const inflight = {}; // url → Promise<path>，并发同一地址只下载一次

function wxApi() {
  return typeof wx !== 'undefined' && wx ? wx : null;
}

function fsApi() {
  const api = wxApi();
  if (!api || typeof api.getFileSystemManager !== 'function') return null;
  try {
    return api.getFileSystemManager();
  } catch (e) {
    return null;
  }
}

/** 可缓存音源：http(s) 直接下载；cloud:// 走云存储 downloadFile（v1.9.8 固定录音） */
function cacheable(url) {
  const u = String(url || '');
  return /^https?:\/\//i.test(u) || u.indexOf('cloud://') === 0;
}

function isCloud(url) {
  return String(url || '').indexOf('cloud://') === 0;
}

function loadIndex() {
  if (index) return index;
  const api = wxApi();
  index = {};
  if (api && typeof api.getStorageSync === 'function') {
    try {
      const raw = api.getStorageSync(INDEX_KEY);
      if (raw && typeof raw === 'object') index = raw;
    } catch (e) {
      index = {};
    }
  }
  return index;
}

function saveIndex() {
  const api = wxApi();
  if (!api || typeof api.setStorageSync !== 'function') return;
  try {
    api.setStorageSync(INDEX_KEY, loadIndex());
  } catch (e) {
    /* 存储写满时忽略：缓存只是优化，不能影响播放 */
  }
}

function exists(path) {
  if (!path) return false;
  const manager = fsApi();
  if (!manager || typeof manager.accessSync !== 'function') return false;
  try {
    manager.accessSync(path);
    return true;
  } catch (e) {
    return false;
  }
}

/** 查缓存：命中返回本地路径，未命中返回空串（同步，供播放前快速判断） */
function lookup(url) {
  if (!cacheable(url)) return '';
  if (mem[url]) return mem[url];
  const item = loadIndex()[url];
  if (item && item.path && exists(item.path)) {
    mem[url] = item.path;
    return item.path;
  }
  return '';
}

/** 索引超出上限时，按最近使用时间淘汰最旧的文件 */
function prune() {
  const map = loadIndex();
  const keys = Object.keys(map);
  if (keys.length <= LIMIT) return 0;
  keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
  const manager = fsApi();
  let removed = 0;
  while (keys.length > LIMIT) {
    const key = keys.shift();
    const path = map[key] && map[key].path;
    delete map[key];
    delete mem[key];
    if (path && manager && typeof manager.removeSavedFile === 'function') {
      try {
        manager.removeSavedFile({ filePath: path, success() {}, fail() {} });
      } catch (e) {
        /* 文件已被系统清理时忽略 */
      }
    }
    removed += 1;
  }
  saveIndex();
  return removed;
}

/** 把下载得到的临时文件转成持久文件；失败则退化为临时路径（本次会话可用） */
function persist(url, tempPath) {
  const manager = fsApi();
  if (!manager || typeof manager.saveFile !== 'function') {
    mem[url] = tempPath;
    return Promise.resolve(tempPath);
  }
  return new Promise((resolve) => {
    try {
      manager.saveFile({
        tempFilePath: tempPath,
        success: (res) => resolve((res && res.savedFilePath) || tempPath),
        fail: () => resolve(tempPath)
      });
    } catch (e) {
      resolve(tempPath);
    }
  }).then((path) => {
    mem[url] = path;
    if (path !== tempPath) {
      loadIndex()[url] = { path, at: Date.now() };
      saveIndex();
      prune();
    }
    return path;
  });
}

/**
 * 解析出可播放的本地路径（异步：未命中时先下载）
 * @param {string} url 网络音源
 * @returns {Promise<string>} 本地路径；无法缓存时返回空串（调用方用原 url 播放）
 */
function resolve(url) {
  if (!cacheable(url)) return Promise.resolve('');
  const hit = lookup(url);
  if (hit) return Promise.resolve(hit);
  const api = wxApi();
  if (inflight[url]) return inflight[url];

  // 云存储：wx.cloud.downloadFile 走的是云开发通道，不需要「downloadFile 合法域名」，
  // 拿到 tempFilePath 后同样落成本地文件，后续复用缓存
  if (isCloud(url)) {
    if (!api || !api.cloud || typeof api.cloud.downloadFile !== 'function') return Promise.resolve('');
    const cloudTask = new Promise((resolveUrl) => {
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        resolveUrl(v);
      };
      const timer = setTimeout(() => finish(''), TIMEOUT);
      try {
        api.cloud.downloadFile({
          fileID: url,
          success: (res) => {
            clearTimeout(timer);
            if (!res || !res.tempFilePath) {
              finish('');
              return;
            }
            persist(url, res.tempFilePath).then(finish);
          },
          fail: () => {
            clearTimeout(timer);
            finish('');
          }
        });
      } catch (e) {
        clearTimeout(timer);
        finish('');
      }
    }).then((p) => {
      delete inflight[url];
      return p;
    });
    inflight[url] = cloudTask;
    return cloudTask;
  }

  if (!api || typeof api.downloadFile !== 'function') return Promise.resolve('');

  const task = new Promise((resolveUrl) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      resolveUrl(v);
    };
    const timer = setTimeout(() => finish(''), TIMEOUT);
    try {
      api.downloadFile({
        url,
        success: (res) => {
          clearTimeout(timer);
          if (!res || res.statusCode !== 200 || !res.tempFilePath) {
            finish('');
            return;
          }
          persist(url, res.tempFilePath).then(finish);
        },
        fail: () => {
          clearTimeout(timer);
          finish('');
        }
      });
    } catch (e) {
      clearTimeout(timer);
      finish('');
    }
  }).then((path) => {
    delete inflight[url];
    return path;
  });

  inflight[url] = task;
  return task;
}

/** 预取：只下载不播放，用于进入听力题 / 切到下一题时预热 */
function preload(url) {
  if (!cacheable(url)) return Promise.resolve('');
  const hit = lookup(url);
  if (hit) return Promise.resolve(hit);
  return resolve(url);
}

/** 当前缓存了多少条（自检与排查用） */
function stats() {
  const map = loadIndex();
  return { count: Object.keys(map).length, limit: LIMIT, urls: Object.keys(map) };
}

function clear() {
  const map = loadIndex();
  const manager = fsApi();
  Object.keys(map).forEach((key) => {
    const path = map[key] && map[key].path;
    if (path && manager && typeof manager.removeSavedFile === 'function') {
      try {
        manager.removeSavedFile({ filePath: path, success() {}, fail() {} });
      } catch (e) {
        /* 忽略 */
      }
    }
    delete map[key];
    delete mem[key];
  });
  saveIndex();
}

/** 供自检模拟：直接写入索引（不影响真实文件） */
function _setIndex(map) {
  index = map || {};
  Object.keys(mem).forEach((k) => delete mem[k]);
  saveIndex();
}

module.exports = {
  resolve,
  preload,
  lookup,
  stats,
  clear,
  prune,
  cacheable,
  keyOf: (url) => hash.hashText(String(url || '')),
  _setIndex
};
