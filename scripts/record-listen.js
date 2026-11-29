/**
 * scripts/record-listen.js —— 听力题库「录音任务」：逐题生成音频并校验
 *
 * 用途：把 mock/listen.js 的 90 道听力题，按**实际播放粒度**录成 mp3 落到 docs/audio/，
 *      并逐项校验「内容对得上 / 文件完整 / 能正常播放」，输出清单。
 *
 * 播放粒度与 App 一致（见 services/api.js#listenSrc、utils/audio.js#speakLines）：
 *   - 听音选词 / 听音选义 / 辨音（kind=word）      → 1 段：有道单词音源
 *   - 听句选词 / 听句选数字（kind=sentence）        → 1 段：百度整句音源
 *   - 听对话选信息（subtype=dialog）                → N 段（A 女声 per=0 / B 男声 per=1）
 *                                                    + 1 段整段兜底（某句失败时重播）
 *
 * 校验项：
 *   1. HTTP 200、content-type 含 audio、字节数 ≥ 1.5KB
 *   2. MP3 帧头可解析：帧数 ≥ 5、时长 ≥ 0.35s、无截断（尾帧完整）
 *   3. 时长与文本长度匹配（英文词数 / 时长 落在 0.6～6.0 词/秒，超出记为「节奏异常」警告）
 *   4. 内容一致性：逐句文本拼起来 == script 去掉 A:/B: 后的文本；中文句数 == 英文句数
 *
 * 用法：
 *   node scripts/record-listen.js            # 全量重录 + 校验 + 写清单
 *   node scripts/record-listen.js --only dialog   # 只录某类
 *   node scripts/record-listen.js --check     # 不下载，只校验本地已有文件与清单
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'docs', 'audio');
const MANIFEST_CSV = path.join(ROOT, 'docs', 'audio-manifest.csv');
const MANIFEST_MD = path.join(ROOT, 'docs', 'audio-manifest.md');
// 浏览器解码出的真实时长（scripts/check-audio-playable.js 产出），有就优先用
const DECODE_JSON = path.join(ROOT, 'docs', 'audio-decode.json');

const listen = require(path.join(ROOT, 'mock', 'listen.js'));
const question = require(path.join(ROOT, 'services', 'question.js'));
const tts = require(path.join(ROOT, 'utils', 'tts.js'));

const ARGS = process.argv.slice(2);
const ONLY = (() => {
  const i = ARGS.indexOf('--only');
  return i >= 0 ? ARGS[i + 1] : '';
})();
const CHECK_ONLY = ARGS.indexOf('--check') >= 0;

const CONCURRENCY = 4;
const RETRY = 2;
const MIN_BYTES = 1500;
const MIN_FRAMES = 5;
const MIN_SECONDS = 0.35;

/* ------------------------------ MP3 解析 ------------------------------ */

const BR_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR_V1 = [44100, 48000, 32000];
const SR_V2 = [22050, 24000, 16000];
const SR_V25 = [11025, 12000, 8000];

/** 解析 MP3：返回帧数、采样率、总时长、尾帧是否完整 */
function parseMp3(buf) {
  const out = { frames: 0, sampleRate: 0, bitrate: 0, seconds: 0, truncated: false, id3: 0, junk: 0, parsedBytes: 0, trailing: 0 };
  let off = 0;
  if (buf.length >= 10 && buf.slice(0, 3).toString('latin1') === 'ID3') {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    off = 10 + size;
    out.id3 = off;
  }
  let samples = 0;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff || (buf[off + 1] & 0xe0) !== 0xe0) {
      off += 1;
      out.junk += 1;
      continue;
    }
    const b1 = buf[off + 1];
    const b2 = buf[off + 2];
    const verBits = (b1 >> 3) & 3; // 3=MPEG1 2=MPEG2 0=MPEG2.5
    const layer = (b1 >> 1) & 3; // 1=Layer III
    if (layer !== 1 || verBits === 1) {
      off += 1;
      continue;
    }
    const brIdx = (b2 >> 4) & 0xf;
    const srIdx = (b2 >> 2) & 3;
    const pad = (b2 >> 1) & 1;
    if (brIdx === 0 || brIdx === 15 || srIdx === 3) {
      off += 1;
      continue;
    }
    const v1 = verBits === 3;
    const sr = (v1 ? SR_V1 : verBits === 2 ? SR_V2 : SR_V25)[srIdx];
    const br = (v1 ? BR_V1_L3 : BR_V2_L3)[brIdx];
    const frameLen = v1 ? Math.floor((144 * br * 1000) / sr) + pad : Math.floor((72 * br * 1000) / sr) + pad;
    if (frameLen < 24) {
      off += 1;
      continue;
    }
    if (off + frameLen > buf.length) {
      out.truncated = true; // 尾帧只剩一半 → 文件被截断
      break;
    }
    out.frames += 1;
    samples += v1 ? 1152 : 576;
    if (!out.sampleRate) out.sampleRate = sr;
    if (!out.bitrate) out.bitrate = br;
    off += frameLen;
  }
  out.seconds = out.sampleRate ? samples / out.sampleRate : 0;
  out.parsedBytes = off;
  // ID3v1 尾巴固定 128B，允许少量填充；再多就是混进了别的内容
  out.trailing = out.truncated ? 0 : Math.max(0, buf.length - off - 128);
  return out;
}

/* ------------------------------ 录音任务构建 ------------------------------ */

/** 去掉脚本里的说话人前缀，用于内容一致性比对 */
function stripWho(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*[AB]\s*[:：]\s*/, '').trim())
    .filter(Boolean)
    .join(' ');
}

function norm(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9']/g, '')
    .trim();
}

function words(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

/** 生成所有录音任务（与 App 实际播放单元一一对应） */
function buildTasks() {
  const tasks = [];
  listen.ITEMS.forEach((item) => {
    const base = {
      itemId: item.id,
      subtype: item.subtype,
      subtypeLabel: item.subtypeLabel,
      level: item.level,
      difficulty: item.difficultyLabel,
      stem: item.stem,
      answer: item.answerText || '',
      cn: item.subtype === 'meaning' ? (item.answerText || '') : (item.cnScript || '')
    };
    if (item.subtype === 'dialog') {
      const lines = question.dialogScript(item);
      lines.forEach((l, i) => {
        tasks.push(Object.assign({}, base, {
          seq: i + 1,
          kindLabel: '对话第 ' + (i + 1) + ' 句',
          who: l.who,
          per: l.per,
          text: l.text,
          cnLine: l.cn,
          file: item.id + '-' + (i + 1) + '.mp3',
          url: tts.sentenceUrl(l.text, l.per)
        }));
      });
      tasks.push(Object.assign({}, base, {
        seq: 0,
        kindLabel: '整段兜底',
        who: 'A/B',
        per: 0,
        text: item.audioText,
        cnLine: item.cnScript || '',
        file: item.id + '-all.mp3',
        url: tts.sentenceUrl(item.audioText, 0)
      }));
    } else {
      const isWord = item.kind === 'word';
      tasks.push(Object.assign({}, base, {
        seq: 0,
        kindLabel: isWord ? '单词（整题）' : '整句（整题）',
        who: '',
        per: 0,
        text: item.audioText,
        cnLine: base.cn,
        file: item.id + '.mp3',
        url: isWord ? tts.wordUrl(item.audioText) : tts.sentenceUrl(item.audioText, 0)
      }));
    }
  });
  return tasks;
}

/* ------------------------------ 下载 ------------------------------ */

async function fetchOnce(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        Referer: 'https://fanyi.baidu.com/',
        Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8'
      }
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, type: res.headers.get('content-type') || '', buf };
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(task) {
  let last = null;
  for (let i = 0; i <= RETRY; i += 1) {
    try {
      const r = await fetchOnce(task.url);
      if (r.status === 200 && r.buf.length) return r;
      last = 'HTTP ' + r.status + (r.buf.length ? ' / ' + r.buf.length + 'B' : '');
    } catch (e) {
      last = (e && e.name === 'AbortError') ? '请求超时' : String(e && e.message || e);
    }
    if (i < RETRY) await sleep(400 * (i + 1));
  }
  return { error: last || '未知错误' };
}

/* ------------------------------ 校验 ------------------------------ */

function validate(task, buf, httpInfo) {
  const issues = [];
  const warns = [];
  if (!buf || !buf.length) {
    issues.push('文件为空');
    return { issues, warns, mp3: null };
  }
  if (buf.length < MIN_BYTES) issues.push('体积过小 ' + buf.length + 'B');
  if (httpInfo && httpInfo.type && httpInfo.type.indexOf('audio') < 0) {
    issues.push('返回类型异常 ' + httpInfo.type);
  }
  const mp3 = parseMp3(buf);
  if (!mp3.frames) issues.push('找不到 MP3 帧头（不是可播放音频）');
  else {
    if (mp3.frames < MIN_FRAMES) issues.push('帧数过少 ' + mp3.frames);
    if (mp3.seconds < MIN_SECONDS) issues.push('时长过短 ' + mp3.seconds.toFixed(2) + 's');
    if (mp3.truncated) issues.push('尾帧不完整（文件被截断）');
    if (mp3.junk > mp3.frames) issues.push('无效字节过多（帧间杂质 ' + mp3.junk + ' 处）');
    if (mp3.trailing > 2000) issues.push('尾部多余数据 ' + mp3.trailing + 'B');
    else if (mp3.trailing > 200) warns.push('尾部有 ' + mp3.trailing + 'B 填充');
  }
  // 节奏是否合理：英文 TTS 一般 0.6～6 词/秒
  const w = words(task.text);
  if (mp3.seconds > 0 && w >= 2) {
    const wps = w / mp3.seconds;
    if (wps > 6) warns.push('语速偏快 ' + wps.toFixed(1) + ' 词/秒');
    else if (wps < 0.6) warns.push('语速偏慢 ' + wps.toFixed(1) + ' 词/秒');
  }
  return { issues, warns, mp3 };
}

/** 内容一致性：题目台词 ↔ 录音文本 */
function checkContent() {
  const problems = [];
  listen.ITEMS.forEach((item) => {
    if (item.subtype !== 'dialog') {
      if (!item.audioText) problems.push(item.id + '：没有朗读文本');
      return;
    }
    const lines = question.dialogScript(item);
    if (!lines.length) {
      problems.push(item.id + '：对话拆不出句子');
      return;
    }
    const joined = lines.map((l) => l.text).join(' ');
    if (norm(joined) !== norm(stripWho(item.script))) {
      problems.push(item.id + '：逐句文本与 script 不一致');
    }
    const cnCount = String(item.cnScript || '').split(/[A-Z]\s*[:：]/).filter((s) => s.trim()).length;
    if (cnCount !== lines.length) {
      problems.push(item.id + '：中文句数(' + cnCount + ') 与英文句数(' + lines.length + ') 不一致');
    }
    const whoSeq = lines.map((l) => l.who + (l.per === 0 ? '♀' : '♂')).join('→');
    if (!/^A[♀♂](→B[♀♂])?/.test(whoSeq)) problems.push(item.id + '：说话人序列异常 ' + whoSeq);
  });
  return problems;
}

/* ------------------------------ 清单输出 ------------------------------ */

function fmtSec(s) {
  return (Math.round(s * 100) / 100).toFixed(2);
}

function writeCsv(rows) {
  const head = ['序号', '题目ID', '题型', '录音类型', '级别', '难度', '说话人', '音色',
    '录音文本', '中文对照', '音频文件', '时长(秒)', '大小(KB)', '帧数', '采样率', '状态', '备注'];
  const esc = (v) => {
    const s = String(v === undefined || v === null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [head.map(esc).join(',')];
  rows.forEach((r) => {
    lines.push([
      r.no, r.itemId, r.subtypeLabel, r.kindLabel, 'L' + r.level, r.difficulty,
      r.who, r.per === 0 ? '女声(per=0)' : '男声(per=1)',
      r.text, r.cnLine, r.answer, r.file,
      r.seconds ? fmtSec(r.seconds) : '', r.bytes ? (Math.round(r.bytes / 102.4) / 10).toFixed(1) : '',
      r.frames || '', r.sampleRate || '', r.status, (r.issues || []).concat(r.warns || []).join('；')
    ].map(esc).join(','));
  });
  fs.writeFileSync(MANIFEST_CSV, '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
}

function writeMd(rows, stat) {
  const bySub = {};
  rows.forEach((r) => {
    if (!bySub[r.subtypeLabel]) bySub[r.subtypeLabel] = [];
    bySub[r.subtypeLabel].push(r);
  });
  const L = [];
  L.push('# 听力题库录音清单（v1.9.7）');
  L.push('');
  L.push('> 由 `node scripts/record-listen.js` 生成，' + new Date().toISOString().slice(0, 10) + '。');
  L.push('> 音频按 App 实际播放单元录制：单词/整句一题一段；对话按 A/B 逐句分段 + 整段兜底。');
  L.push('');
  L.push('## 总览');
  L.push('');
  L.push('| 指标 | 数值 |');
  L.push('| --- | --- |');
  L.push('| 题目数 | 90 |');
  L.push('| 录音段数 | ' + stat.total + ' |');
  L.push('| 通过 | ' + stat.pass + ' |');
  L.push('| 警告（可播放但不理想） | ' + stat.warn + ' |');
  L.push('| 失败 | ' + stat.fail + ' |');
  L.push('| 总时长 | ' + stat.seconds.toFixed(1) + ' 秒 |');
  L.push('| 总体积 | ' + (stat.bytes / 1048576).toFixed(2) + ' MB |');
  L.push('');
  L.push('## 分题型');
  L.push('');
  L.push('| 题型 | 题数 | 录音段数 | 时长 | 状态 |');
  L.push('| --- | --- | --- | --- | --- |');
  Object.keys(bySub).forEach((k) => {
    const list = bySub[k];
    const ids = new Set(list.map((r) => r.itemId));
    const sec = list.reduce((a, r) => a + (r.seconds || 0), 0);
    const bad = list.filter((r) => r.status !== '通过').length;
    L.push('| ' + k + ' | ' + ids.size + ' | ' + list.length + ' | ' + sec.toFixed(1) + 's | ' + (bad ? bad + ' 段异常' : '全部通过') + ' |');
  });
  L.push('');
  L.push('## 明细');
  Object.keys(bySub).forEach((k) => {
    L.push('');
    L.push('### ' + k);
    L.push('');
    L.push('| # | ID | 录音类型 | 说话人 | 录音内容 | 中文 | 参考答案 | 时长 | 文件 | 状态 |');
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    bySub[k].forEach((r) => {
      const text = String(r.text).replace(/\|/g, '\\|');
      const cn = String(r.cnLine || '').replace(/\|/g, '\\|');
      const st = r.status === '通过' ? (r.warns && r.warns.length ? '⚠ ' + r.warns.join('；') : '✅') : '❌ ' + r.issues.join('；');
      L.push('| ' + r.no + ' | ' + r.itemId + ' | ' + r.kindLabel + ' | ' + (r.who || '-') + ' | ' + text +
        ' | ' + cn + ' | ' + String(r.answer || '').replace(/\|/g, '\\|') + ' | ' +
        fmtSec(r.seconds || 0) + 's | `docs/audio/' + r.file + '` | ' + st + ' |');
    });
  });
  L.push('');
  fs.writeFileSync(MANIFEST_MD, L.join('\n'), 'utf8');
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  let decodeMap = {};
  if (fs.existsSync(DECODE_JSON)) {
    try { decodeMap = JSON.parse(fs.readFileSync(DECODE_JSON, 'utf8')); } catch (e) { decodeMap = {}; }
  }

  const contentProblems = checkContent();
  let tasks = buildTasks();
  if (ONLY) tasks = tasks.filter((t) => t.subtype === ONLY);
  console.log('\n【听力录音任务】共 ' + tasks.length + ' 段' + (ONLY ? '（仅 ' + ONLY + '）' : '') + (CHECK_ONLY ? ' · 只校验' : ' · 下载并校验'));
  if (contentProblems.length) {
    console.log('内容一致性预检发现 ' + contentProblems.length + ' 处问题：');
    contentProblems.forEach((p) => console.log('  - ' + p));
  } else {
    console.log('内容一致性预检：90 题台词与 script / 中文句数全部对得上');
  }

  const rows = [];
  let done = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor;
      cursor += 1;
      const t = tasks[idx];
      const file = path.join(OUT_DIR, t.file);
      let buf = null;
      let httpInfo = null;

      if (CHECK_ONLY) {
        if (fs.existsSync(file)) buf = fs.readFileSync(file);
      } else {
        const r = await download(t);
        if (r && r.buf) {
          buf = r.buf;
          httpInfo = r;
          fs.writeFileSync(file, buf);
        } else {
          httpInfo = { type: '' };
          t.downloadError = (r && r.error) || '下载失败';
        }
      }

      const v = validate(t, buf, httpInfo);
      const issues = v.issues.slice();
      const decoded = decodeMap[t.file];
      if (decoded && v.mp3) {
        const d = Math.abs(decoded - v.mp3.seconds) / decoded;
        if (d > 0.15) v.warns.push('解码时长 ' + decoded.toFixed(2) + 's 与帧估算 ' + v.mp3.seconds.toFixed(2) + 's 相差 ' + (d * 100).toFixed(0) + '%');
      }
      if (t.downloadError) issues.unshift(t.downloadError);
      const status = issues.length ? '失败' : '通过';
      rows[idx] = {
        no: idx + 1,
        itemId: t.itemId,
        subtype: t.subtype,
        subtypeLabel: t.subtypeLabel,
        kindLabel: t.kindLabel,
        level: t.level,
        difficulty: t.difficulty,
        who: t.who,
        per: t.per,
        text: t.text,
        cnLine: t.cnLine,
        answer: t.answer || '',
        file: t.file,
        bytes: buf ? buf.length : 0,
        seconds: decoded || (v.mp3 ? v.mp3.seconds : 0),
        estSeconds: v.mp3 ? v.mp3.seconds : 0,
        frames: v.mp3 ? v.mp3.frames : 0,
        sampleRate: v.mp3 ? v.mp3.sampleRate : 0,
        status,
        issues,
        warns: v.warns
      };
      done += 1;
      const mark = status === '通过' ? (v.warns.length ? '⚠' : '✓') : '✗';
      console.log('  ' + mark + ' [' + done + '/' + tasks.length + '] ' + t.itemId + ' ' + t.kindLabel +
        ' ' + (v.mp3 ? fmtSec(v.mp3.seconds) + 's ' + (buf.length / 1024).toFixed(1) + 'KB' : '') +
        (issues.length ? ' ← ' + issues.join('；') : '') +
        (v.warns.length ? ' ⚠ ' + v.warns.join('；') : ''));
      if (!CHECK_ONLY) await sleep(120);
    }
  }

  const workers = [];
  for (let i = 0; i < CONCURRENCY; i += 1) workers.push(worker());
  await Promise.all(workers);

  rows.sort((a, b) => String(a.itemId).localeCompare(String(b.itemId)) || a.no - b.no);
  rows.forEach((r, i) => { r.no = i + 1; });

  const stat = {
    total: rows.length,
    pass: rows.filter((r) => r.status === '通过' && (!r.warns || !r.warns.length)).length,
    warn: rows.filter((r) => r.status === '通过' && r.warns && r.warns.length).length,
    fail: rows.filter((r) => r.status !== '通过').length,
    seconds: rows.reduce((a, r) => a + (r.seconds || 0), 0),
    bytes: rows.reduce((a, r) => a + (r.bytes || 0), 0)
  };

  writeCsv(rows);
  writeMd(rows, stat);

  console.log('\n================ 录音结果 ================');
  console.log('录音段数 ' + stat.total + ' · 通过 ' + (stat.pass + stat.warn) + '（其中警告 ' + stat.warn + '）· 失败 ' + stat.fail);
  console.log('总时长 ' + stat.seconds.toFixed(1) + ' 秒 · 总体积 ' + (stat.bytes / 1048576).toFixed(2) + ' MB');
  console.log('音频目录 ' + path.relative(ROOT, OUT_DIR));
  console.log('清单 ' + path.relative(ROOT, MANIFEST_MD) + ' / ' + path.relative(ROOT, MANIFEST_CSV));
  if (contentProblems.length) console.log('内容一致性问题 ' + contentProblems.length + ' 处，见上方列表');
  if (stat.fail) {
    console.log('\n失败明细：');
    rows.filter((r) => r.status !== '通过').forEach((r) => console.log('  - ' + r.itemId + ' ' + r.kindLabel + '：' + r.issues.join('；')));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
