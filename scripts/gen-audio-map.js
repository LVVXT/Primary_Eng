/**
 * scripts/gen-audio-map.js —— 生成 mock/audio-map.js（听力固定录音的云存储映射）
 *
 * 背景：docs/audio 里的 126 段录音由 scripts/record-listen.js 录好并上传到云存储，
 *      听力题优先播这批固定录音（`cloud://` fileID，客户端用 wx.cloud.downloadFile 取本地文件），
 *      fileID 拼不出来就只能退回 TTS —— 所以映射必须是生成物，不能手写。
 *
 * 用法：
 *   node scripts/gen-audio-map.js                  # 按 docs/audio 目录重写映射
 *   node scripts/gen-audio-map.js --bucket=xxx     # 指定存储桶（默认读环境变量/常量）
 *
 * 上传（映射生成后执行一次即可，新增录音时重跑）：
 *   tcb storage upload docs/audio audio/listen -e <envId> --times 3
 */

const fs = require('fs');
const path = require('path');
const config = require('../services/config');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'docs', 'audio');
const OUT = path.join(ROOT, 'mock', 'audio-map.js');
const CLOUD_DIR = 'audio/listen';
const BUCKET = (process.argv.filter((a) => a.indexOf('--bucket=') === 0)[0] || '').split('=')[1]
  || '7072-pri-eng1-d5gujvaghe0a24986-1523574091';

if (!fs.existsSync(DIR)) {
  console.log('docs/audio 不存在，先运行 node scripts/record-listen.js');
  process.exit(1);
}

const files = fs.readdirSync(DIR).filter((f) => /\.mp3$/.test(f)).sort();
const prefix = 'cloud://' + config.envId + '.' + BUCKET + '/' + CLOUD_DIR + '/';

const lines = [];
lines.push('/**');
lines.push(' * mock/audio-map.js —— 听力固定录音的云存储映射（自动生成，勿手改）');
lines.push(' *');
lines.push(' * 由 `node scripts/gen-audio-map.js` 依据 docs/audio 目录生成；');
lines.push(' * 录音由 `node scripts/record-listen.js` 录制，再上传到云存储同一路径。');
lines.push(' * 服务端 stripQuestions 用 fileID 代替 TTS 地址下发，客户端走 wx.cloud.downloadFile 播放；');
lines.push(' * 映射缺失（新题还没录）时自动回退 TTS，不影响可用性。');
lines.push(' */');
lines.push('');
lines.push('const ENV_ID = ' + JSON.stringify(config.envId) + ';');
lines.push('const BUCKET = ' + JSON.stringify(BUCKET) + ';');
lines.push('const CLOUD_DIR = ' + JSON.stringify(CLOUD_DIR) + ';');
lines.push('');
lines.push('const FILES = [');
for (let i = 0; i < files.length; i += 6) {
  lines.push('  ' + files.slice(i, i + 6).map((f) => JSON.stringify(f)).join(', ') + (i + 6 < files.length ? ',' : ''));
}
lines.push('];');
lines.push('');
lines.push('const MAP = {};');
lines.push('FILES.forEach((name) => {');
lines.push("  MAP[name] = 'cloud://' + ENV_ID + '.' + BUCKET + '/' + CLOUD_DIR + '/' + name;");
lines.push('});');
lines.push('');
lines.push('/** 按文件名取 fileID；没有这段录音返回空串（调用方回退 TTS） */');
lines.push('function fileId(name) {');
lines.push('  return MAP[name] || \'\';');
lines.push('}');
lines.push('');
lines.push('module.exports = { ENV_ID, BUCKET, CLOUD_DIR, FILES, MAP, fileId, count: FILES.length };');
lines.push('');

fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
console.log('已生成 ' + path.relative(ROOT, OUT) + '：' + files.length + ' 段录音');
console.log('云存储前缀 ' + prefix);
console.log('若刚录了新音频，记得上传：tcb storage upload docs/audio ' + CLOUD_DIR + ' -e ' + config.envId + ' --times 3');
