/**
 * 编译前静态校验（模拟开发者工具的解析规则）
 * 1. app.json 页面存在性
 * 2. 页面/组件 JSON 的 usingComponents 路径可解析（相对路径 + 绝对路径）
 * 3. 组件四件套完整性
 * 4. WXML 标签闭合与 wx:if/elif/else 链
 * 5. WXSS 花括号配对
 * 6. JS 语法
 */
const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const problems = [];
const stats = { pages: 0, components: 0, wxml: 0, wxss: 0, jsFiles: 0 };

function exists(p) {
  return fs.existsSync(p);
}

function listWxml(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) listWxml(p, out);
    else if (f.endsWith('.wxml')) out.push(p);
  }
  return out;
}

// 1. 页面
const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
app.pages.forEach((pg) => {
  stats.pages += 1;
  ['js', 'json', 'wxml', 'wxss'].forEach((ext) => {
    if (!exists(path.join(ROOT, pg + '.' + ext))) problems.push('缺少页面文件: ' + pg + '.' + ext);
  });
});

// 2+3. usingComponents 解析
function resolveComp(jsonFile, rel) {
  const dir = path.dirname(jsonFile);
  if (rel.startsWith('/')) return path.join(ROOT, rel.slice(1));
  return path.normalize(path.join(dir, rel));
}

function checkJson(jsonFile) {
  let j;
  try {
    j = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  } catch (e) {
    problems.push('JSON 解析失败: ' + jsonFile + ' ' + e.message);
    return;
  }
  const uc = j.usingComponents || {};
  Object.keys(uc).forEach((tag) => {
    const target = resolveComp(jsonFile, uc[tag]);
    if (!exists(target + '.json')) {
      problems.push('组件不存在: ' + uc[tag] + '（' + path.relative(ROOT, jsonFile) + ' 的 ' + tag + '）');
      return;
    }
    ['js', 'wxml', 'wxss'].forEach((ext) => {
      if (!exists(target + '.' + ext)) problems.push('组件缺少 ' + ext + ': ' + path.relative(ROOT, target));
    });
    const cj = JSON.parse(fs.readFileSync(target + '.json', 'utf8'));
    if (cj.component !== true) problems.push('组件 json 缺少 "component": true → ' + path.relative(ROOT, target));
  });
}

['pages', 'components'].forEach((top) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.json')) {
        if (p.includes('components')) stats.components += 1;
        checkJson(p);
      }
    }
  };
  walk(path.join(ROOT, top));
});

// 4. WXML
const PAIRED = ['view', 'text', 'scroll-view', 'swiper', 'swiper-item', 'block', 'picker', 'slot'];
listWxml(ROOT, []).forEach((file) => {
  if (!file.includes('pages') && !file.includes('components')) return;
  stats.wxml += 1;
  const src = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  PAIRED.forEach((t) => {
    const open = (src.match(new RegExp('<' + t + '(?=[\\s>])', 'g')) || []).length;
    const self = (src.match(new RegExp('<' + t + '(?=[\\s>])[^>\\n]*/>', 'g')) || []).length;
    const close = (src.match(new RegExp('</' + t + '>', 'g')) || []).length;
    if (open - self !== close) problems.push('标签不闭合 ' + path.relative(ROOT, file) + ' <' + t + '> ' + (open - self) + '/' + close);
  });
  // mustache 配对
  const m1 = (src.match(/\{\{/g) || []).length;
  const m2 = (src.match(/\}\}/g) || []).length;
  if (m1 !== m2) problems.push('插值符号不配对 ' + path.relative(ROOT, file) + ' ' + m1 + '/' + m2);
  // 属性引号重复（例如 wx:key="key"" → 编译期直接报错）
  const dq = src.match(/="[^"\n]*""/g);
  if (dq) problems.push('属性引号重复 ' + path.relative(ROOT, file) + ' ' + dq.join(' '));
  // wx:elif / wx:else 必须紧跟 wx:if
  const lines = src.split('\n');
  lines.forEach((l, i) => {
    if (/wx:(elif|else)/.test(l)) {
      const prev = lines.slice(Math.max(0, i - 40), i).join(' ');
      if (!/wx:if|wx:elif/.test(prev)) problems.push('wx:elif/else 前无 if: ' + path.relative(ROOT, file) + ':' + (i + 1));
    }
  });
});

// 5. WXSS 花括号
function listWxss(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) listWxss(p, out);
    else if (f.endsWith('.wxss')) out.push(p);
  }
  return out;
}
listWxss(ROOT).forEach((f) => {
  stats.wxss += 1;
  const s = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const o = (s.match(/\{/g) || []).length;
  const c = (s.match(/\}/g) || []).length;
  if (o !== c) problems.push('WXSS 花括号不配对 ' + path.relative(ROOT, f) + ' ' + o + '/' + c);
});

// 6. JS 语法
const { execSync } = require('child_process');
function listJs(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (f === 'node_modules' || f === '.workbuddy') continue;
    if (fs.statSync(p).isDirectory()) listJs(p, out);
    else if (f.endsWith('.js')) out.push(p);
  }
  return out;
}
listJs(ROOT).forEach((f) => {
  stats.jsFiles += 1;
  try {
    execSync('node --check "' + f + '"', { stdio: 'pipe' });
  } catch (e) {
    problems.push('JS 语法错误: ' + path.relative(ROOT, f));
  }
});

// 7. 布局与弹层规范（回归防护）
//   · .page 不能有 transform（会成为 position:fixed 的包含块，导致弹层/底栏错位）
//   · 弹层面板必须裁切溢出，主体不能用 flex:1(basis 0)
//   · 同一页的弹层必须互斥
const stripComment = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');

const appStyle = stripComment(fs.readFileSync(path.join(ROOT, 'app.wxss'), 'utf8'));
const enterRule = (appStyle.match(/@keyframes\s+page-enter\s*\{[\s\S]*?\n\}/) || [''])[0];
if (!enterRule) problems.push('app.wxss 缺少 page-enter 入场动画');
else if (/transform/.test(enterRule)) {
  problems.push('.page 入场动画里出现 transform：带 transform 的祖先会让 position:fixed 后代（弹层 / 底栏 / 悬浮按钮）相对它定位，键盘弹起或滚动时整体错位');
}

const sheetStyle = stripComment(fs.readFileSync(path.join(ROOT, 'components', 'sheet', 'sheet.wxss'), 'utf8'));
if (!/\.sheet\s*\{[^}]*visibility:[ \t]*hidden/.test(sheetStyle)) {
  problems.push('sheet 关闭态缺少 visibility:hidden：退出动画期间内容可能漏到页面上');
}
if (!/\.sheet__panel\s*\{[^}]*overflow:[ \t]*hidden/.test(sheetStyle)) {
  problems.push('sheet 面板缺少 overflow:hidden：内容超出会盖住整个页面（「挤成一团」）');
}
const sheetBody = (sheetStyle.match(/\.sheet__body\s*\{[^}]*\}/) || [''])[0];
if (!sheetBody) problems.push('sheet 缺少 .sheet__body 规则');
else if (/flex:[ \t]*1[ \t]*[;}]/.test(sheetBody)) {
  problems.push('.sheet__body 用了 flex:1（flex-basis:0）：面板高度为 auto 时 scroll-view 算不出高度，内容会溢出面板');
}

const sheetJs = fs.readFileSync(path.join(ROOT, 'components', 'sheet', 'sheet.js'), 'utf8');
if (!/claimExclusive/.test(sheetJs)) problems.push('sheet 组件缺少「同时只开一个」的互斥逻辑');

const wordJs = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.js'), 'utf8');
const openSearch = (wordJs.match(/openSearch\(\)\s*\{[\s\S]*?\n  \}/) || [''])[0];
const openMastered = (wordJs.match(/openMastered\(\)\s*\{[\s\S]*?\n  \}/) || [''])[0];
if (!/masteredVisible:[ \t]*false/.test(openSearch)) problems.push('学词页 openSearch 未关闭「已掌握」弹层（会出现两层弹层叠加）');
if (!/searchVisible:[ \t]*false/.test(openMastered)) problems.push('学词页 openMastered 未关闭「查词」弹层（会出现两层弹层叠加）');

console.log('检查范围: 页面 ' + stats.pages + ' / 组件 ' + stats.components + ' / wxml ' + stats.wxml + ' / wxss ' + stats.wxss + ' / js ' + stats.jsFiles);
if (problems.length) {
  console.log('发现 ' + problems.length + ' 个问题:');
  problems.forEach((p) => console.log(' - ' + p));
} else {
  console.log('全部通过，无结构性问题');
}
