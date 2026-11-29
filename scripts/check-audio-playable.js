/**
 * scripts/check-audio-playable.js —— 用真实解码器验证录音「能播」
 *
 * 为什么要单独一个脚本：
 *   record-listen.js 只能校验「HTTP 正常 + MP3 帧结构完整 + 时长合理」，
 *   那是字节层面的完整性，不等于浏览器/微信真能解出声音。
 *   这里把 126 段音频丢给 Edge 的 <audio>（内部走系统 MP3 解码器），
 *   逐段读 loadedmetadata 的 duration，能解出时长即证明可正常播放。
 *
 * 做法：起一个本地 HTTP 服务托管页面与音频 → 无头 Edge 打开 → 页面并发解码 →
 *      结果 POST 回服务端 → 与 docs/audio-manifest.csv 的估算时长对比。
 *
 * 用法：
 *   node scripts/check-audio-playable.js
 *   环境变量 EDGE_PATH 可指定浏览器路径；未安装 Edge 时脚本会提示并退出。
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'docs', 'audio');
const CSV = path.join(ROOT, 'docs', 'audio-manifest.csv');
const PORT = 18117;

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);
const EDGE = EDGE_CANDIDATES.filter((p) => fs.existsSync(p))[0];

if (!EDGE) {
  console.log('未找到 Edge，跳过解码校验（可用 EDGE_PATH 指定浏览器路径）');
  process.exit(0);
}
if (!fs.existsSync(AUDIO_DIR)) {
  console.log('docs/audio 不存在，先运行 node scripts/record-listen.js');
  process.exit(1);
}

const files = fs.readdirSync(AUDIO_DIR).filter((f) => /\.mp3$/.test(f)).sort();

const PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>audio-playable</title></head>
<body><pre id="out">RUNNING</pre><script>
const FILES = ${JSON.stringify(files)};
const results = [];
let idx = 0;
const CONC = 4;
function check(file) {
  return new Promise((resolve) => {
    const a = new Audio();
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      try { a.removeAttribute('src'); a.load(); } catch (e) {}
      resolve(Object.assign({ file }, r));
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), 12000);
    a.addEventListener('loadedmetadata', () => {
      clearTimeout(timer);
      finish({ ok: true, duration: Math.round(a.duration * 1000) / 1000 });
    });
    a.addEventListener('error', () => {
      clearTimeout(timer);
      const e = a.error;
      finish({ ok: false, error: 'media-error ' + (e ? e.code : '?') });
    });
    a.preload = 'metadata';
    a.src = '/audio/' + encodeURIComponent(file);
  });
}
async function worker() {
  while (idx < FILES.length) {
    const i = idx++;
    results[i] = await check(FILES[i]);
  }
}
(async () => {
  const ws = [];
  for (let i = 0; i < CONC; i += 1) ws.push(worker());
  await Promise.all(ws);
  document.getElementById('out').textContent = 'DONE ' + results.filter((r) => r.ok).length + '/' + results.length;
  await fetch('/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(results) });
})();
</script></body></html>`;

function readManifest() {
  const map = new Map();
  if (!fs.existsSync(CSV)) return map;
  const text = fs.readFileSync(CSV, 'utf8').replace(/^\uFEFF/, '');
  text.split(/\r?\n/).slice(1).filter(Boolean).forEach((line) => {
    const m = line.match(/,([^,]*\.mp3),([\d.]*),/);
    if (m) map.set(m[1], Number(m[2]));
  });
  return map;
}

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/page') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
    return;
  }
  if (req.url.indexOf('/audio/') === 0) {
    const name = decodeURIComponent(req.url.slice('/audio/'.length));
    const file = path.join(AUDIO_DIR, name);
    if (!file.startsWith(AUDIO_DIR) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
    return;
  }
  if (req.url === '/report' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(204);
      res.end();
      finish(JSON.parse(body || '[]'));
    });
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

let child = null;
let finished = false;

function finish(results) {
  if (finished) return;
  finished = true;
  const manifest = readManifest();
  const bad = results.filter((r) => !r.ok);
  const ok = results.filter((r) => r.ok);
  let worst = { file: '', delta: 0, expect: 0, real: 0 };
  ok.forEach((r) => {
    const expect = manifest.get(r.file);
    if (!expect) return;
    const delta = Math.abs(r.duration - expect) / expect;
    if (delta > worst.delta) worst = { file: r.file, delta, expect, real: r.duration };
  });
  // 落盘真实解码时长，供 record-listen.js 写进清单（帧估算只作兜底）
  const decoded = {};
  ok.forEach((r) => { decoded[r.file] = r.duration; });
  fs.writeFileSync(path.join(ROOT, 'docs', 'audio-decode.json'), JSON.stringify(decoded, null, 1));
  const total = ok.reduce((a, r) => a + r.duration, 0);
  console.log('\n================ 解码校验 ================');
  console.log('提交 ' + results.length + ' 段 · 解码成功 ' + ok.length + ' · 失败 ' + bad.length);
  console.log('解码总时长 ' + total.toFixed(1) + ' 秒');
  if (worst.file) {
    console.log('时长最大偏差：' + worst.file + ' 清单 ' + worst.expect.toFixed(2) + 's / 实际 ' +
      worst.real.toFixed(2) + 's（' + (worst.delta * 100).toFixed(1) + '%）');
  }
  if (bad.length) {
    console.log('失败明细：');
    bad.forEach((r) => console.log('  - ' + r.file + '：' + r.error));
    process.exitCode = 1;
  } else {
    console.log('结论：全部音频均可被系统 MP3 解码器正常解析，可正常播放');
  }
  cleanup(process.exitCode || 0);
}

function cleanup(code) {
  try { if (child && !child.killed) child.kill(); } catch (e) {}
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 1500);
}

server.listen(PORT, '127.0.0.1', () => {
  console.log('【解码校验】' + files.length + ' 段音频，启动无头浏览器解码…');
  child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--user-data-dir=' + path.join(require('os').tmpdir(), 'pe-audio-check-' + Date.now()),
    'http://127.0.0.1:' + PORT + '/'
  ], { stdio: 'ignore' });
  child.on('error', (e) => {
    console.log('浏览器启动失败：' + e.message);
    cleanup(1);
  });
});

setTimeout(() => {
  if (!finished) {
    console.log('超时：未收到页面回传结果');
    cleanup(1);
  }
}, 180000);
