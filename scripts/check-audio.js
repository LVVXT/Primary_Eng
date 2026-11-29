/**
 * scripts/check-audio.js —— 单词发音自检
 *
 * 用假的 wx.createInnerAudioContext 跑 utils/audio.js 的真实逻辑，
 * 覆盖音源解析、自定义音频、TTS 降级、错误码映射、连点与停止。
 * 不依赖真机与网络：node scripts/check-audio.js
 */

const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CONFIG = path.join(ROOT, 'services', 'config.js');
const AUDIO = path.join(ROOT, 'utils', 'audio.js');

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name + (extra ? '  → ' + extra : ''));
  } else {
    fails.push(name + (extra ? '  → ' + extra : ''));
    console.log('  ✗ ' + name + (extra ? '  → ' + extra : ''));
  }
}

function eq(name, actual, expect) {
  ok(name, actual === expect, '实际 ' + actual + ' / 期望 ' + expect);
}

/** 假 InnerAudioContext：记录 src 与 play 次数，允许手动触发事件 */
function createFakeAudio() {
  const handlers = {};
  const inst = {
    src: '',
    playCount: 0,
    stopCount: 0,
    pauseCount: 0,
    paused: false,
    playbackRate: 1,
    obeyMuteSwitch: true,
    play() {
      this.playCount += 1;
      this.paused = false;
    },
    pause() {
      this.pauseCount += 1;
      this.paused = true;
    },
    stop() {
      this.stopCount += 1;
    },
    seek() {},
    destroy() {},
    onPlay(fn) {
      handlers.play = fn;
    },
    onEnded(fn) {
      handlers.ended = fn;
    },
    onStop(fn) {
      handlers.stop = fn;
    },
    onError(fn) {
      handlers.error = fn;
    },
    emit(name, arg) {
      if (handlers[name]) handlers[name](arg);
    }
  };
  return inst;
}

function loadAudio(audioBase) {
  // 每个场景重新加载模块，避免单例状态互相干扰
  delete require.cache[require.resolve(AUDIO)];
  const cfg = require(CONFIG);
  cfg.audioBase = audioBase;
  const audio = require(AUDIO);
  return { audio, cfg };
}

const fake = createFakeAudio();
global.wx = {
  createInnerAudioContext: () => fake
};

async function main() {
  console.log('\n================ 单词发音自检 ================');

  console.log('\n【A】音源解析');
  let mod = loadAudio('https://tts.example.com/say?w={word}&type=2');
  const audio = mod.audio;
  eq('按模板生成 TTS 地址', audio.resolveUrl({ word: 'apple' }), 'https://tts.example.com/say?w=apple&type=2');
  eq('单词带 audio 时优先自定义音频', audio.resolveUrl({ word: 'apple', audio: 'https://cdn.example.com/a.mp3' }), 'https://cdn.example.com/a.mp3');
  eq('未配置模板时返回空', audio.resolveUrl({ word: 'apple' }, ''), '');
  eq('空单词不拼地址', audio.resolveUrl({ word: '' }), '');
  eq('含空格单词会做 URL 编码', audio.resolveUrl({ word: 'ice cream' }), 'https://tts.example.com/say?w=ice%20cream&type=2');

  console.log('\n【B】错误码映射');
  eq('网络错误', audio.mapError(10002), '网络异常');
  eq('文件错误', audio.mapError(10003), '音频文件出错');
  eq('超时', audio.mapError('timeout'), '加载超时');
  eq('未知码有兜底文案', audio.mapError(99999), '发音播放失败');

  console.log('\n【C】TTS 播放与事件');
  fake.playCount = 0;
  let started = 0;
  let ended = 0;
  let errText = '';
  const r1 = audio.speak({ word: 'apple' }, {
    onStart: () => { started += 1; },
    onEnd: () => { ended += 1; },
    onError: (msg) => { errText = msg; }
  });
  eq('返回 tts 模式', r1.mode, 'tts');
  eq('播放地址正确', fake.src, 'https://tts.example.com/say?w=apple&type=2');
  eq('调用了 play', fake.playCount, 1);
  fake.emit('play');
  eq('onPlay 触发 onStart', started, 1);
  fake.emit('ended');
  eq('onEnded 触发 onEnd', ended, 1);

  console.log('\n【D】自定义音频失败 → 自动降级 TTS');
  fake.playCount = 0;
  fake.src = '';
  let fallbackEnd = 0;
  const r2 = audio.speak({ word: 'banana', audio: 'https://cdn.example.com/banana.mp3' }, {
    onEnd: () => { fallbackEnd += 1; }
  });
  eq('先播自定义音频', r2.mode, 'url');
  eq('首次播放自定义地址', fake.src, 'https://cdn.example.com/banana.mp3');
  fake.emit('error', { errCode: 10002 });
  eq('失败后自动改播 TTS', fake.src, 'https://tts.example.com/say?w=banana&type=2');
  eq('降级后再次调用 play', fake.playCount, 2);
  fake.emit('ended');
  eq('降级播放结束后回调 onEnd', fallbackEnd, 1);

  console.log('\n【E】连点与停止');
  fake.playCount = 0;
  let firstEnd = 0;
  audio.speak({ word: 'cat' }, { onEnd: () => { firstEnd += 1; } });
  audio.speak({ word: 'dog' }, { onEnd: () => { firstEnd += 1; } });
  eq('连点会重新播放', fake.src, 'https://tts.example.com/say?w=dog&type=2');
  fake.emit('ended');
  eq('只回调最后一次的 onEnd', firstEnd, 1);

  audio.speak({ word: 'egg' }, { onEnd: () => { firstEnd += 1; } });
  const before = fake.stopCount;
  audio.stop();
  ok('stop 调用了播放器 stop', fake.stopCount > before, before + ' → ' + fake.stopCount);
  fake.emit('ended');
  eq('stop 之后的 ended 不再回调', firstEnd, 1);

  console.log('\n【F】无音源时降级模拟');
  mod = loadAudio('');
  const audio2 = mod.audio;
  let simStart = 0;
  let simErr = '';
  const r3 = audio2.speak({ word: 'fish' }, {
    onStart: () => { simStart += 1; },
    onError: (msg, code) => { simErr = code; }
  });
  eq('返回 simulated 模式', r3.mode, 'simulated');
  eq('模拟时仍通知 onStart', simStart, 1);
  eq('模拟时抛出 empty 错误码', simErr, 'empty');
  audio2.stop();

  console.log('\n【G】整句音源（听力题的听句/对话/数字）');
  const mod3 = loadAudio('https://tts.example.com/say?w={word}&type=2');
  mod3.cfg.audioSentenceBase = 'https://sentence.example.com/tts?text={text}&lan=en';
  eq(
    '整句按 {text} 模板拼地址',
    mod3.audio.resolveUrl({ text: 'I have three pencils.' }, undefined, 'sentence'),
    'https://sentence.example.com/tts?text=I%20have%20three%20pencils.&lan=en'
  );
  eq(
    '单词题仍走单词模板',
    mod3.audio.resolveUrl({ word: 'apple' }, undefined, 'word'),
    'https://tts.example.com/say?w=apple&type=2'
  );
  fake.src = '';
  const r4 = mod3.audio.speak({ text: 'I have three pencils.', kind: 'sentence' }, {});
  eq('听句播放走整句音源', fake.src, 'https://sentence.example.com/tts?text=I%20have%20three%20pencils.&lan=en');
  eq('听句返回 tts 模式', r4.mode, 'tts');

  console.log('\n【H】对话音色（{per} 占位）');
  const mod4 = loadAudio('https://tts.example.com/say?w={word}&type=2');
  mod4.cfg.audioSentenceBase = 'https://fanyi.baidu.com/gettts?lan=en&text={text}&per={per}';
  eq(
    '模板里的 {per} 被替换成音色号',
    mod4.audio.resolveUrl({ text: 'Hello.' }, undefined, 'sentence', 1),
    'https://fanyi.baidu.com/gettts?lan=en&text=Hello.&per=1'
  );
  eq(
    '不给 per 时默认 0（女声）',
    mod4.audio.resolveUrl({ text: 'Hello.' }, undefined, 'sentence'),
    'https://fanyi.baidu.com/gettts?lan=en&text=Hello.&per=0'
  );
  mod4.cfg.audioSentenceBase = 'https://fanyi.baidu.com/gettts?lan=en&text={text}';
  eq(
    '模板没有 {per} 时，百度音源自动补参数',
    mod4.audio.resolveUrl({ text: 'Hello.' }, undefined, 'sentence', 1),
    'https://fanyi.baidu.com/gettts?lan=en&text=Hello.&per=1'
  );
  mod4.cfg.audioSentenceBase = 'https://other.example.com/t?text={text}';
  eq(
    '非百度音源不硬拼 per（避免 400）',
    mod4.audio.resolveUrl({ text: 'Hello.' }, undefined, 'sentence', 1),
    'https://other.example.com/t?text=Hello.'
  );

  console.log('\n【I】本地缓存：命中播本地、未命中边下边放');
  const storage = {};
  const files = new Set();
  const savedOf = {};
  let savedSeq = 0;
  global.wx.getStorageSync = (k) => (k in storage ? storage[k] : '');
  global.wx.setStorageSync = (k, v) => { storage[k] = v; };
  global.wx.getFileSystemManager = () => ({
    accessSync(p) {
      if (!files.has(p)) {
        const e = new Error('no such file');
        throw e;
      }
    },
    saveFile({ tempFilePath, success }) {
      savedSeq += 1;
      const p = 'saved://audio_' + savedSeq + '.mp3';
      files.add(p);
      savedOf[tempFilePath] = p;
      if (success) success({ savedFilePath: p });
    },
    removeSavedFile({ filePath, success }) {
      files.delete(filePath);
      if (success) success({});
    }
  });
  let downloadCount = 0;
  global.wx.downloadFile = ({ url, success }) => {
    downloadCount += 1;
    const temp = 'tmp://dl_' + downloadCount + '.mp3';
    files.add(temp);
    if (success) success({ statusCode: 200, tempFilePath: temp });
  };

  // 缓存与播放器都要重新加载，避免上一次用例的单例状态串进来
  delete require.cache[require.resolve(path.join(ROOT, 'utils', 'audio-cache.js'))];
  const mod5 = loadAudio('https://tts.example.com/say?w={word}&type=2');
  mod5.cfg.audioSentenceBase = 'https://fanyi.baidu.com/gettts?lan=en&text={text}&per={per}';
  const cache = require(path.join(ROOT, 'utils', 'audio-cache.js'));
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));

  fake.src = '';
  const r5 = mod5.audio.speak({ word: 'apple' }, {});
  eq('未命中缓存：先播网络地址（不等下载）', fake.src, 'https://tts.example.com/say?w=apple&type=2');
  eq('未命中缓存：local=false', r5.local, false);
  await tick(20);
  eq('后台已下载并缓存 1 条', cache.stats().count, 1);
  ok('缓存里能查到该地址', !!cache.lookup('https://tts.example.com/say?w=apple&type=2'));

  fake.src = '';
  const r6 = mod5.audio.speak({ word: 'apple' }, {});
  eq('再听同一句：直接播本地文件', fake.src, 'saved://audio_1.mp3');
  eq('命中缓存：local=true', r6.local, true);

  // 本地文件损坏 → 退回网络地址
  fake.src = '';
  mod5.audio.speak({ word: 'apple' }, {});
  fake.emit('error', { errCode: 10003 });
  eq('本地文件出错时退回网络地址重试', fake.src, 'https://tts.example.com/say?w=apple&type=2');

  console.log('\n【J】对话分段：A/B 交替音色、结尾只回调一次');
  const lines = [
    { who: 'A', text: 'What would you like?', per: 0 },
    { who: 'B', text: 'I would like some orange juice.', per: 1 }
  ];
  let seqStart = 0;
  let seqEnd = 0;
  fake.src = '';
  const r7 = mod5.audio.speakLines(lines, { onStart: () => { seqStart += 1; }, onEnd: () => { seqEnd += 1; } }, {});
  eq('返回 sequence 模式', r7.mode, 'sequence');
  ok('先播 A 段（女声 per=0）', fake.src.indexOf('per=0') >= 0, fake.src);
  ok('A 段内容正确', fake.src.indexOf('What%20would%20you%20like%3F') >= 0, fake.src);
  fake.emit('play');
  eq('整段对话只回调一次 onStart', seqStart, 1);
  fake.emit('ended');
  ok('第一段结束后播 B 段（男声 per=1）', fake.src.indexOf('per=1') >= 0, fake.src);
  eq('第一段结束还不算播完', seqEnd, 0);
  fake.emit('play');
  eq('中途不会重复回调 onStart', seqStart, 1);
  fake.emit('ended');
  eq('最后一段结束才回调 onEnd', seqEnd, 1);

  console.log('\n【K】分段播放可被 stop 打断');
  fake.src = '';
  mod5.audio.speakLines(lines, {}, {});
  const afterFirst = fake.src;
  mod5.audio.stop();
  fake.emit('ended');
  eq('stop 之后不会继续播下一段', fake.src, afterFirst);

  console.log('\n【L】单句对话同样走分段队列');
  fake.src = '';
  const r8 = mod5.audio.speakLines([{ who: 'A', text: 'Hello there.' }], {}, { fallbackText: 'Hello there.' });
  eq('只有一句也返回 sequence（保留暂停/定位能力）', r8.mode, 'sequence');
  ok('走句子模板', fake.src.indexOf('gettts') >= 0, fake.src);
  mod5.audio.stop();

  console.log('\n【M】对话录音控制：暂停 / 继续 / 定位 / 变速');
  const seqLines = [
    { who: 'A', src: 'https://cdn.example.com/d1a.mp3' },
    { who: 'B', src: 'https://cdn.example.com/d1b.mp3' },
    { who: 'A', src: 'https://cdn.example.com/d1c.mp3' }
  ];
  const seen = [];
  let pausedCount = 0;
  let resumedCount = 0;
  fake.src = '';
  fake.playbackRate = 1;
  const ctl = mod5.audio.speakLines(seqLines, {
    onLine: (i) => seen.push(i),
    onPause: () => { pausedCount += 1; },
    onResume: () => { resumedCount += 1; }
  }, { rate: 0.8 });
  ok('返回可控制句柄（pause / resume / seek / setRate）',
    typeof ctl.pause === 'function' && typeof ctl.resume === 'function'
      && typeof ctl.seek === 'function' && typeof ctl.setRate === 'function');
  eq('首句直接用下发的音源地址', fake.src, 'https://cdn.example.com/d1a.mp3');
  eq('首句回调 onLine(0)', seen.join(','), '0');
  eq('0.8 倍速已作用到播放器', fake.playbackRate, 0.8);

  fake.emit('play');
  ok('暂停成功', ctl.pause() === true && fake.paused === true);
  eq('暂停回调一次', pausedCount, 1);
  ok('重复暂停返回 false', ctl.pause() === false);
  ok('继续成功', ctl.resume() === true && fake.paused === false);
  eq('继续回调一次', resumedCount, 1);

  ok('跳到第 3 句', ctl.seek(2) === true);
  eq('定位后播放该句地址', fake.src, 'https://cdn.example.com/d1c.mp3');
  eq('定位也回调 onLine', seen.join(','), '0,2');
  eq('定位后速率保持 0.8', fake.playbackRate, 0.8);

  ctl.setRate(1);
  eq('变速立即生效', fake.playbackRate, 1);
  eq('变速返回收敛后的值', ctl.setRate(0.8), 0.8);
  ctl.setRate(1);

  fake.emit('ended');
  eq('最后一句播完清空队列', ctl.alive(), false);
  ok('播完后暂停无效', ctl.pause() === false);

  console.log('\n【N】从指定句开始播（startAt）');
  const seen2 = [];
  fake.src = '';
  mod5.audio.speakLines(seqLines, { onLine: (i) => seen2.push(i) }, { startAt: 1 });
  eq('startAt 从第 2 句开始', fake.src, 'https://cdn.example.com/d1b.mp3');
  eq('onLine 回调对应下标', seen2.join(','), '1');
  mod5.audio.stop();

  // 越界 startAt 收敛到首句，不会静默不播
  const seen3 = [];
  fake.src = '';
  mod5.audio.speakLines(seqLines, { onLine: (i) => seen3.push(i) }, { startAt: 99 });
  eq('startAt 越界收敛到末句', seen3.join(','), '2');
  mod5.audio.stop();

  console.log('\n【O】固定录音（cloud:// → downloadFile → 本地文件）');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const downloads = [];
  let cloudOk = true;
  global.wx.cloud = {
    downloadFile(opt) {
      downloads.push(opt.fileID);
      setTimeout(() => {
        if (cloudOk) opt.success({ tempFilePath: 'wxfile://tmp/' + downloads.length + '.mp3' });
        else opt.fail({ errMsg: 'downloadFile:fail' });
      }, 5);
    }
  };

  // 云文件可直接播：先下载再播本地文件，不再依赖 TTS
  fake.src = '';
  fake.playCount = 0;
  const cloudUrl = 'cloud://pri-test.bucket/audio/listen/L001.mp3';
  const r9 = mod5.audio.speak({ audio: cloudUrl, text: 'apple', kind: 'word' }, {});
  eq('cloud:// 走固定录音模式', r9.mode, 'cloud');
  await wait(30);
  eq('先按 fileID 下载', downloads[0], cloudUrl);
  ok('播放的是下载后的本地文件', /^(saved|wxfile):\/\//.test(fake.src), fake.src);
  eq('下载完成后才 play', fake.playCount, 1);

  // 命中缓存不再重复下载（同一 fileID 第二次播放瞬时出声）
  fake.src = '';
  const dlBefore = downloads.length;
  mod5.audio.speak({ audio: cloudUrl, text: 'apple', kind: 'word' }, {});
  await wait(20);
  eq('同一段录音不重复下载', downloads.length, dlBefore);
  ok('缓存命中直接播本地文件', /^(saved|wxfile):\/\//.test(fake.src), fake.src);

  // 云文件取不到 → 退回 TTS，播放不中断
  cloudOk = false;
  fake.src = '';
  const failUrl = 'cloud://pri-test.bucket/audio/listen/L002.mp3';
  mod5.audio.speak({ audio: failUrl, text: 'banana', kind: 'word' }, {});
  await wait(30);
  ok('云文件失败后退回 TTS', fake.src.indexOf('tts.example.com') >= 0, fake.src);
  cloudOk = true;

  // 对话分段同样走 cloud://：逐句下载后再顺序播
  fake.src = '';
  const cloudLines = [
    { who: 'A', per: 0, src: 'cloud://pri-test.bucket/audio/listen/L052-1.mp3' },
    { who: 'B', per: 1, src: 'cloud://pri-test.bucket/audio/listen/L052-2.mp3' }
  ];
  const cloudSeen = [];
  mod5.audio.speakLines(cloudLines, { onLine: (i) => cloudSeen.push(i) }, { rate: 1 });
  await wait(30);
  ok('对话首句播的是下载后的本地文件', /^(saved|wxfile):\/\//.test(fake.src), fake.src);
  eq('对话首句高亮下标', cloudSeen.join(','), '0');
  fake.emit('ended');
  await wait(30);
  eq('第一句结束后播第二句', cloudSeen.join(','), '0,1');
  ok('第二句同样是本地文件', /^(saved|wxfile):\/\//.test(fake.src), fake.src);
  mod5.audio.stop();

  console.log('\n================ 结果 ================');
  console.log('通过 ' + pass + ' 项，失败 ' + fails.length + ' 项');
  if (fails.length) {
    fails.forEach((f) => console.log('  ✗ ' + f));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
