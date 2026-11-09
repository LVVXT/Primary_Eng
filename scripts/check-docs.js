/**
 * scripts/check-docs.js —— 文档与代码一致性校验
 *
 * 校验 PRD / README / design.md 与仓库实际实现（页面数、接口数、环境 ID、
 * 云函数名、掌握规则、星云词数）是否一致，避免文档漂移。
 *
 * 运行：node scripts/check-docs.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PRD = 'C:/Users/21740/Desktop/小学英语/小学英语词汇分级拓展系统-PRD.md';
const README = path.join(ROOT, 'README.md');
const DESIGN = path.join(ROOT, 'design.md');

let pass = 0;
const fails = [];

function ok(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name + (detail ? '  → ' + detail : ''));
  } else {
    fails.push(name);
    console.log('  ✗ ' + name + (detail ? '  → ' + detail : ''));
  }
}

function read(p) {
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

const prd = read(PRD);
const readme = read(README);
const design = read(DESIGN);
const app = JSON.parse(read('' + path.join(ROOT, 'app.json')));
const config = require(path.join(ROOT, 'services', 'config.js'));
const api = require(path.join(ROOT, 'services', 'api.js'));

console.log('\n【文档一致性】');

ok('PRD 存在且为 v1.1', prd.indexOf('version: v1.1') >= 0);
ok('PRD 含实现差异表（0.4）', prd.indexOf('### 0.4 与当前实现的差异及处理') >= 0);
ok('PRD 页面数与 app.json 一致（14）', prd.indexOf('14 页') >= 0 && app.pages.length === 14, 'app.json ' + app.pages.length + ' 页');
ok('PRD 含学习日历页 P13', prd.indexOf('P13') >= 0 && app.pages.indexOf('pages/calendar/calendar') >= 0);
ok('PRD 含复习节奏 5 / 15 / 25', prd.indexOf('5 / 15 / 25') >= 0 && prd.indexOf('F3.4') >= 0);
ok('PRD 测试为 30 题三阶段', prd.indexOf('3 阶段') >= 0 && prd.indexOf('30 题') >= 0);
ok('PRD 接口为 action 路由', prd.indexOf('pe-api') >= 0 && prd.indexOf('{action, payload}') >= 0);
ok('PRD 环境 ID 与代码一致', prd.indexOf(config.envId) >= 0 && prd.indexOf('wx13a7cf15941fb83e') >= 0, config.envId);
ok('PRD 云函数名与代码一致', prd.indexOf('`' + config.functionName + '`') >= 0, config.functionName);
ok('PRD 集合名与云函数一致', prd.indexOf('pe_state') >= 0 && read(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'store.js')).indexOf("'pe_state'") >= 0);
ok('PRD action 数与代码一致（35 业务）', prd.indexOf('35 个业务 action') >= 0 && Object.keys(api).filter((k) => typeof api[k] === 'function').length === 36);

ok('README 含云端部署章节', readme.indexOf('## 五、云端部署') >= 0);
ok('README 环境 ID 与代码一致', readme.indexOf(config.envId) >= 0);
ok('README 含本地/云端切换说明', readme.indexOf('useCloud') >= 0);
  ok('README 含手机端使用说明', readme.indexOf('## 六、手机上使用') >= 0 && readme.indexOf('选为体验版') >= 0);
ok('README 目录含 cloudfunctions', readme.indexOf('cloudfunctions/pe-api') >= 0);

ok('design.md 含复习规则 5 / 15 / 25', design.indexOf('5 / 15 / 25') >= 0);
ok('design.md 含星云固定 10 个词', design.indexOf('固定 10 个') >= 0 || design.indexOf('固定 10 个词') >= 0);
ok('design.md 含单入口原则', design.indexOf('单入口') >= 0);
ok('design.md 运行形态与 config 一致', design.indexOf(config.envId) >= 0);

ok('云函数入口存在', fs.existsSync(path.join(ROOT, 'cloudfunctions', 'pe-api', 'index.js')));
ok('云函数 lib 已同步（api.js 存在）', fs.existsSync(path.join(ROOT, 'cloudfunctions', 'pe-api', 'lib', 'services', 'api.js')));
ok('project.config 声明 cloudfunctionRoot', JSON.parse(read(path.join(ROOT, 'project.config.json'))).cloudfunctionRoot === 'cloudfunctions/');

console.log('\n通过 ' + pass + ' 项，失败 ' + fails.length + ' 项');
if (fails.length) {
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
