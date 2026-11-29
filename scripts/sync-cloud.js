/**
 * scripts/sync-cloud.js —— 把小程序端业务代码同步进云函数
 *
 * 目的：让云端与本地跑同一份 services/utils/mock，避免「本地对了线上错了」。
 * 只做复制，不改写源码；两个适配层（store / request）在复制后用 server/ 版本覆盖。
 *
 * 运行：node scripts/sync-cloud.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FN = path.join(ROOT, 'cloudfunctions', 'pe-api');
const LIB = path.join(FN, 'lib');

function rmrf(dir) {
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

function copyDir(from, to, exts) {
  fs.mkdirSync(to, { recursive: true });
  fs.readdirSync(from).forEach((f) => {
    const src = path.join(from, f);
    const dst = path.join(to, f);
    const st = fs.statSync(src);
    if (st.isDirectory()) {
      copyDir(src, dst, exts);
      return;
    }
    if (exts && exts.indexOf(path.extname(f)) < 0) return;
    fs.copyFileSync(src, dst);
  });
}

rmrf(LIB);

copyDir(path.join(ROOT, 'services'), path.join(LIB, 'services'), ['.js']);
copyDir(path.join(ROOT, 'utils'), path.join(LIB, 'utils'), ['.js']);
copyDir(path.join(ROOT, 'mock'), path.join(LIB, 'mock'), ['.js']);

// 用服务端适配层覆盖
fs.copyFileSync(path.join(FN, 'server', 'store.js'), path.join(LIB, 'utils', 'store.js'));
fs.copyFileSync(path.join(FN, 'server', 'request.js'), path.join(LIB, 'services', 'request.js'));

// 分表持久化依赖：store.js 与 repo/users 同目录，保证 require('./repo') 可解析
['repo.js', 'users.js', 'schema.js'].forEach((f) => {
  fs.copyFileSync(path.join(FN, 'server', f), path.join(LIB, 'utils', f));
});

// 统计
function count(dir) {
  let n = 0;
  fs.readdirSync(dir).forEach((f) => {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) n += count(p);
    else n += 1;
  });
  return n;
}

console.log('已同步到 cloudfunctions/pe-api/lib，共 ' + count(LIB) + ' 个文件');
['services', 'utils', 'mock'].forEach((d) => {
  console.log('  ' + d + ': ' + count(path.join(LIB, d)) + ' 个');
});
