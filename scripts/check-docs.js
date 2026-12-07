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
// PRD 为外部文档，不入库：依次尝试环境变量 PE_PRD → 仓库 docs/PRD.md → 桌面「小学英语」目录
const PRD_CANDIDATES = [
  process.env.PE_PRD,
  path.join(ROOT, 'docs', 'PRD.md'),
  path.join(process.env.USERPROFILE || '', 'Desktop', '小学英语', '小学英语词汇分级拓展系统-PRD.md')
].filter(Boolean);
const PRD = PRD_CANDIDATES.filter((p) => fs.existsSync(p))[0] || PRD_CANDIDATES[1];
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

ok('PRD 存在且为 v1.9.31', prd.indexOf('version: v1.9.31') >= 0);
ok('PRD 含实现差异表（0.4）', prd.indexOf('### 0.4 与当前实现的差异及处理') >= 0);
ok('PRD 页面数与 app.json 一致（15）', prd.indexOf('15 页') >= 0 && app.pages.length === 15, 'app.json ' + app.pages.length + ' 页');
ok('app.json 注册页已注册', app.pages.indexOf('pages/register/register') === 1);
ok('PRD 含学习日历页 P13', prd.indexOf('P13') >= 0 && app.pages.indexOf('pages/calendar/calendar') >= 0);
ok('PRD 含复习节奏 5 / 15 / 25', prd.indexOf('5 / 15 / 25') >= 0 && prd.indexOf('F3.4') >= 0);
ok('PRD 测试为 30 题三阶段', prd.indexOf('3 阶段') >= 0 && prd.indexOf('30 题') >= 0);
ok('PRD 接口为 action 路由', prd.indexOf('pe-api') >= 0 && prd.indexOf('{action, payload}') >= 0);
ok('PRD 环境 ID 与代码一致', prd.indexOf(config.envId) >= 0 && prd.indexOf('wx13a7cf15941fb83e') >= 0, config.envId);
ok('PRD 云函数名与代码一致', prd.indexOf('`' + config.functionName + '`') >= 0, config.functionName);
ok('PRD 表名与说明书一致', ['USER', 'CLASS', 'WORD', 'QUESTION', 'ANSWER_RECORD', 'WRONG_WORD', 'TRAIN_PLAN', 'REPORT'].every((t) => prd.indexOf(t) >= 0));
ok('代码表定义与说明书一致（8 张核心表）', (() => {
  const schema = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'schema.js'));
  const core = ['USER', 'CLASS', 'WORD', 'QUESTION', 'ANSWER_RECORD', 'WRONG_WORD', 'TRAIN_PLAN', 'REPORT'];
  return core.every((t) => schema.TABLES[t]) && schema.INDEXES.length >= 13;
})());
ok('数据映射文档存在', fs.existsSync(path.join(ROOT, 'docs', 'db-mapping.md')) && read(path.join(ROOT, 'docs', 'db-mapping.md')).indexOf('db-design-v1.0') >= 0);
const methodCount = Object.keys(api).filter((k) => typeof api[k] === 'function').length;
const actionCount = methodCount - 1; // quizFinish 与 finishSession 同一 action
ok('PRD action 数与代码一致（' + actionCount + ' action / ' + methodCount + ' 方法）', prd.indexOf(actionCount + ' 个 action') >= 0 && methodCount === 48);
ok('README 含听力题库与听力专练说明', readme.indexOf('mock/listen.js') >= 0 && readme.indexOf('listenStart') >= 0 && readme.indexOf('audioSentenceBase') >= 0);
ok('PRD 含听力题库与听力专练章节', prd.indexOf('F2.1.2 听力题库') >= 0 && prd.indexOf('F3.5 听力专练') >= 0 && prd.indexOf('AC-42') >= 0);
ok('design.md 含听音题规范', design.indexOf('5.6 听力题库与听音题') >= 0 && design.indexOf('minimum') < 0);
ok('README 含数据隔离与班级同步说明', readme.indexOf('### 6.7 数据隔离与班级同步') >= 0 && readme.indexOf('scopeRows') >= 0);
ok('PRD 含数据隔离规则与验收', prd.indexOf('D25') >= 0 && prd.indexOf('AC-43') >= 0 && prd.indexOf('AC-46') >= 0);
ok('design.md 含数据隔离规范', design.indexOf('5.7 数据隔离与班级同步') >= 0);
ok('数据映射文档说明归属人与班级聚合', read('' + path.join(ROOT, 'docs', 'db-mapping.md')).indexOf('数据隔离（v1.8）') >= 0);
ok('隔离自检脚本存在', fs.existsSync(path.join(ROOT, 'scripts', 'check-isolation.js')));
ok('README 含会话稳定与体验优化说明', readme.indexOf('### 6.8 答题会话稳定与切换流畅度') >= 0 && readme.indexOf('syncSessions') >= 0);
ok('design.md 含会话稳定性规范', design.indexOf('5.8 会话稳定性与请求体验') >= 0);
ok('PRD 含会话失效修复与验收', prd.indexOf('D28') >= 0 && prd.indexOf('AC-47') >= 0 && prd.indexOf('AC-49') >= 0);
ok('会话自检脚本存在', fs.existsSync(path.join(ROOT, 'scripts', 'check-session.js')));
ok('README 含点击即响应说明', readme.indexOf('### 6.9 点击即响应') >= 0 && readme.indexOf('localJudge') >= 0);
ok('design.md 含即时反馈规范', design.indexOf('5.9 即时反馈与答题时序') >= 0);
ok('PRD 含即时反馈与接口耗时条目', prd.indexOf('D30') >= 0 && prd.indexOf('AC-50') >= 0 && prd.indexOf('AC-52') >= 0);
ok('即时反馈自检脚本存在', fs.existsSync(path.join(ROOT, 'scripts', 'check-fast.js')) && fs.existsSync(path.join(ROOT, 'utils', 'hash.js')));
ok('README 含弹层与浮层说明', readme.indexOf('### 6.10 弹层与浮层') >= 0 && readme.indexOf('check-ui.js') >= 0);
ok('design.md 含弹层规范', design.indexOf('5.10 弹层与浮层规范') >= 0);
ok('PRD 含弹层修复验收', prd.indexOf('D32') >= 0 && prd.indexOf('AC-53') >= 0);
ok('弹层自检脚本存在', fs.existsSync(path.join(ROOT, 'scripts', 'check-ui.js')));
ok('README 含首页头部与头像说明', readme.indexOf('### 6.11 首页头部与头像') >= 0 && readme.indexOf('saveAvatar') >= 0);
ok('design.md 含头像规范', design.indexOf('5.11 头像规范') >= 0);
ok('PRD 含头像与头部验收', prd.indexOf('D33') >= 0 && prd.indexOf('AC-56') >= 0 && prd.indexOf('saveAvatar') >= 0);
ok('头像自检脚本存在', fs.existsSync(path.join(ROOT, 'scripts', 'check-avatar.js')) && fs.existsSync(path.join(ROOT, 'utils', 'avatar.js')));
ok('README 含教师端题库界面说明', readme.indexOf('### 6.13 教师端题库界面') >= 0 && readme.indexOf('themeTotal') >= 0);
ok('design.md 含筛选行规范', design.indexOf('5.13 筛选行规范') >= 0);
ok('PRD 含题库界面差异与验收', prd.indexOf('D35') >= 0 && prd.indexOf('AC-61') >= 0);
ok('README 含对话录音说明', readme.indexOf('对话录音（v1.9.7）') >= 0 && readme.indexOf('dialog-audio') >= 0);
ok('design.md 含对话录音规范', design.indexOf('5.14 对话录音规范') >= 0);
ok('PRD 含对话录音差异与验收', prd.indexOf('D36') >= 0 && prd.indexOf('AC-62') >= 0 && prd.indexOf('AC-64') >= 0);
ok('对话录音组件存在', fs.existsSync(path.join(ROOT, 'components', 'dialog-audio', 'dialog-audio.js')) && fs.existsSync(path.join(ROOT, 'utils', 'tts.js')));
ok('README 含听力录音清单说明', readme.indexOf('### 7.5 听力录音清单') >= 0 && readme.indexOf('record-listen.js') >= 0);
ok('README 含固定录音接入说明', readme.indexOf('### 7.6 固定录音接入') >= 0 && readme.indexOf('audioFixed') >= 0);
ok('README 含分级测试单词发音说明', readme.indexOf('### 6.14 分级测试的单词发音') >= 0 && readme.indexOf('autoPlayWord') >= 0);
ok('README 含题库同步与自愈说明', readme.indexOf('### 6.15 题库同步与数据自愈') >= 0 && readme.indexOf('repairSeedWords') >= 0);
ok('README 含作答推进幂等说明', readme.indexOf('### 6.16 作答推进幂等与结算口径') >= 0 && readme.indexOf('_answerSeq') >= 0);
ok('README 含组卷轮转说明', readme.indexOf('### 6.17 分级测试按组轮转') >= 0 && readme.indexOf('quizHistory') >= 0);
ok('design.md 含组卷轮转规范', design.indexOf('5.19 分级测试按组轮转') >= 0);
ok('PRD 含组卷轮转差异与验收', prd.indexOf('D41') >= 0 && prd.indexOf('AC-70') >= 0);
ok('README 含错题主键说明', readme.indexOf('### 6.18 错题本主键与唯一索引') >= 0 && readme.indexOf('DEDUPE_KEYS') >= 0);
ok('design.md 含唯一索引规范', design.indexOf('5.20 唯一索引与跨实例写入') >= 0);
ok('PRD 含错题主键差异与验收', prd.indexOf('D42') >= 0 && prd.indexOf('AC-71') >= 0);
ok('README 含一键掌握说明', readme.indexOf('### 6.19 分级测试的「一键掌握」') >= 0 && readme.indexOf('masterWord') >= 0);
ok('design.md 含一键掌握规范', design.indexOf('5.21 一键掌握') >= 0);
ok('PRD 含一键掌握差异与验收', prd.indexOf('D43') >= 0 && prd.indexOf('AC-72') >= 0);
ok('PRD 含点击无反应修复', prd.indexOf('D44') >= 0 && prd.indexOf('AC-73') >= 0);
ok('PRD 含确认层改造', prd.indexOf('D45') >= 0 && prd.indexOf('AC-74') >= 0);
ok('README 含星云点词说明', readme.indexOf('### 6.20 单词星云点词进学词页') >= 0 && readme.indexOf('scoped') >= 0);
ok('design.md 含星云点词规范', design.indexOf('5.22 单词星云点词进学词页') >= 0);
ok('PRD 含星云点词差异与验收', prd.indexOf('D46') >= 0 && prd.indexOf('AC-75') >= 0);
ok('PRD 含星云层级修复', prd.indexOf('D47') >= 0 && prd.indexOf('AC-76') >= 0);
ok('PRD 含星云限定范围', prd.indexOf('D48') >= 0 && prd.indexOf('AC-77') >= 0);
ok('README 含首页等级切换说明', readme.indexOf('### 6.21 首页等级切换与按等级恢复') >= 0 && readme.indexOf('quizByLevel') >= 0);
ok('design.md 含等级选择规范', design.indexOf('5.23 等级选择与会话归属') >= 0);
ok('PRD 含等级切换差异与验收', prd.indexOf('D49') >= 0 && prd.indexOf('AC-78') >= 0);
ok('PRD 含测试入口移除记录', prd.indexOf('D50') >= 0 && prd.indexOf('AC-79') >= 0);
ok('README 含中→英题面与例句说明', readme.indexOf('### 6.22 中→英题面统一与例句') >= 0 && readme.indexOf('sentenceBefore') >= 0);
ok('design.md 含选择题题面规范', design.indexOf('5.24 选择题题面与例句') >= 0);
ok('PRD 含题面统一差异与验收', prd.indexOf('D51') >= 0 && prd.indexOf('AC-80') >= 0);
ok('README 含音频图标规格', readme.indexOf('### 6.23 音频图标规格') >= 0 && readme.indexOf('0.80em') >= 0);
ok('design.md 含图标规范', design.indexOf('5.25 音频图标规格') >= 0);
ok('PRD 含图标修复记录', prd.indexOf('D52') >= 0 && prd.indexOf('AC-81') >= 0);
ok('word-view 模块存在且导出 prepare', (() => {
  const p2 = path.join(ROOT, 'utils', 'word-view.js');
  if (!fs.existsSync(p2)) return false;
  const m = require(p2);
  return typeof m.prepare === 'function' && !!m.prepare({ word: 'apple', en: 'an apple' }).sentence;
})());
ok('design.md 含推进幂等规范', design.indexOf('5.18 作答推进幂等') >= 0);
ok('PRD 含错题口径差异与验收', prd.indexOf('D40') >= 0 && prd.indexOf('AC-69') >= 0);
ok('design.md 含题库自愈规范', design.indexOf('5.17 题库数据自愈') >= 0);
ok('PRD 含题库不同步差异与验收', prd.indexOf('D39') >= 0 && prd.indexOf('AC-68') >= 0);
ok('design.md 含单词自动播放规范', design.indexOf('5.16 分级测试单词发音') >= 0);
ok('PRD 含答题页发音差异与验收', prd.indexOf('D38') >= 0 && prd.indexOf('AC-67') >= 0);
ok('design.md 含固定录音规范', design.indexOf('5.15 固定录音规范') >= 0);
ok('PRD 含固定录音差异与验收', prd.indexOf('D37') >= 0 && prd.indexOf('AC-65') >= 0);
ok('录音映射与题库一致（126 条 cloud:// fileID）', (() => {
  const mapPath = path.join(ROOT, 'mock', 'audio-map.js');
  if (!fs.existsSync(mapPath)) return false;
  const map = require(mapPath);
  const ids = Object.keys(map.MAP || {});
  const listen = require(path.join(ROOT, 'mock', 'listen.js'));
  const dialogLines = listen.ITEMS.filter((x) => x.subtype === 'dialog')
    .reduce((a, x) => a + require(path.join(ROOT, 'services', 'question.js')).dialogScript(x).length, 0);
  const expect = listen.ITEMS.length + dialogLines; // 每题一段 + 对话逐句额外段（-all 也算在每题一段里）
  return map.count === 126 && ids.length === 126
    && ids.every((k) => map.MAP[k].indexOf('cloud://') === 0 && map.MAP[k].indexOf('/audio/listen/' + k) > 0)
    && expect === 126;
})());
ok('录音清单与题库一致（90 题 / 126 段，文件齐全）', (() => {
  const dir = path.join(ROOT, 'docs', 'audio');
  const man = path.join(ROOT, 'docs', 'audio-manifest.md');
  if (!fs.existsSync(dir) || !fs.existsSync(man)) return false;
  const files = fs.readdirSync(dir).filter((f) => /\.mp3$/.test(f));
  if (files.length !== 126) return false;
  const ids = new Set(files.map((f) => f.replace(/(-all|-\d+)?\.mp3$/, '')));
  const allBig = files.every((f) => fs.statSync(path.join(dir, f)).size >= 1500);
  return ids.size === 90 && allBig && fs.readFileSync(man, 'utf8').indexOf('录音段数 | 126') >= 0;
})());
ok('README 含听力语音增强说明', readme.indexOf('发音与听力语音（v1.9.4）') >= 0 && readme.indexOf('speakLines') >= 0);
ok('design.md 含听力语音规范', design.indexOf('5.12 听力语音规范') >= 0);
ok('PRD 含语音体验与验收', prd.indexOf('AC-57') >= 0 && prd.indexOf('AC-59') >= 0 && prd.indexOf('对话分角色') >= 0);
ok('音频缓存模块存在', fs.existsSync(path.join(ROOT, 'utils', 'audio-cache.js')));
ok('README 含历史数据兜底说明', readme.indexOf('### 6.12 历史数据兜底与页面失败态') >= 0 && readme.indexOf('RULE_DEFAULTS') >= 0);
ok('PRD 含规则兜底条目与验收', prd.indexOf('D34') >= 0 && prd.indexOf('AC-60') >= 0);
ok('design.md 约定规则必须兜底', design.indexOf('规则配置必须有默认值兜底') >= 0);

ok('README 含云端部署章节', readme.indexOf('## 五、云端部署') >= 0);
ok('README 环境 ID 与代码一致', readme.indexOf(config.envId) >= 0);
ok('README 含本地/云端切换说明', readme.indexOf('useCloud') >= 0);
  ok('README 含手机端使用说明', readme.indexOf('## 八、手机上使用') >= 0 && readme.indexOf('选为体验版') >= 0);
  ok('README 含内置题库与发音说明', readme.indexOf('## 七、内置题库与单词发音') >= 0 && readme.indexOf('importBankWords') >= 0 && readme.indexOf('audioBase') >= 0);
  ok('PRD 含内置题库与发音口径', prd.indexOf('F2.1.1 内置题库') >= 0 && prd.indexOf('audioBase') >= 0 && prd.indexOf('AC-35') >= 0);
  ok('README 指向测试账号文档', readme.indexOf('## 六、登录与测试账号') >= 0
    && readme.indexOf('docs/test-accounts.md') >= 0);
  ok('测试账号文档齐全（4 个种子账号 + 绑定码）', (() => {
    const p2 = path.join(ROOT, 'docs', 'test-accounts.md');
    if (!fs.existsSync(p2)) return false;
    const t = fs.readFileSync(p2, 'utf8');
    return ['stu001', 'tea001', 'par001', 'stu999', 'A7K2P9QX', 'TCH-3021', 'STU-8821']
      .every((k) => t.indexOf(k) >= 0);
  })());
  ok('登录/注册页不再内置测试账号与演示码', (() => {
    const loginWxml = fs.readFileSync(path.join(ROOT, 'pages', 'login', 'login.wxml'), 'utf8');
    const regWxml = fs.readFileSync(path.join(ROOT, 'pages', 'register', 'register.wxml'), 'utf8');
    const loginJs = fs.readFileSync(path.join(ROOT, 'pages', 'login', 'login.js'), 'utf8');
    return loginWxml.indexOf('testAccounts') < 0 && loginWxml.indexOf('填入演示码') < 0
      && regWxml.indexOf('填入演示码') < 0 && loginJs.indexOf('testVisible') < 0;
  })());
  ok('我的页不再提供切换角色 / 重置演示数据', (() => {
    const mineJs = fs.readFileSync(path.join(ROOT, 'pages', 'mine', 'mine.js'), 'utf8');
    const mineWxml = fs.readFileSync(path.join(ROOT, 'pages', 'mine', 'mine.wxml'), 'utf8');
    return mineJs.indexOf('switchRole') < 0 && mineJs.indexOf('resetDemo') < 0
      && mineWxml.indexOf('切换演示角色') < 0;
  })());
  ok('PRD 登录章节与实现对齐', prd.indexOf('loginByPassword') >= 0 && prd.indexOf('3004') >= 0 && prd.indexOf('USER') >= 0);
ok('PRD 注册章节与实现对齐', prd.indexOf('register') >= 0 && prd.indexOf('3006') >= 0 && prd.indexOf('3007') >= 0);
ok('README 含自助注册说明', readme.indexOf('### 6.6 自助注册') >= 0 && readme.indexOf('checkAvailability') >= 0);
ok('README 目录含 cloudfunctions', readme.indexOf('cloudfunctions/pe-api') >= 0);

ok('design.md 含复习规则 5 / 15 / 25', design.indexOf('5 / 15 / 25') >= 0);
ok('design.md 含星云固定 10 个词', design.indexOf('固定 10 个') >= 0 || design.indexOf('固定 10 个词') >= 0);
ok('design.md 含单入口原则', design.indexOf('单入口') >= 0);
ok('design.md 运行形态与 config 一致', design.indexOf(config.envId) >= 0);
ok('design.md P01 为账号密码登录', design.indexOf('测试账号') >= 0 && design.indexOf('微信一键登录') >= 0 && design.indexOf('pe_session_v1') >= 0);
ok('design.md 含注册页与表单校验规范', design.indexOf('P15 注册') >= 0 && design.indexOf('utils/validate.js') >= 0);

ok('云函数入口存在', fs.existsSync(path.join(ROOT, 'cloudfunctions', 'pe-api', 'index.js')));
ok('鉴权模块存在并导出令牌方法', (() => {
  const auth = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'auth.js'));
  return ['sign', 'verifyToken', 'authenticate', 'canAccess', 'ensureSeed'].every((k) => typeof auth[k] === 'function');
})());
ok('云函数入口接入鉴权与角色白名单', (() => {
  const idx = read(path.join(ROOT, 'cloudfunctions', 'pe-api', 'index.js'));
  return idx.indexOf('auth.authenticate') >= 0 && idx.indexOf('canAccess') >= 0 && idx.indexOf('loginByPassword') >= 0;
})());
ok('前端会话层与云适配成对存在', fs.existsSync(path.join(ROOT, 'services', 'session.js')) && read(path.join(ROOT, 'services', 'cloud.js')).indexOf('session.getToken') >= 0);
ok('注册校验模块被两侧共用', fs.existsSync(path.join(ROOT, 'utils', 'validate.js'))
  && read(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'auth.js')).indexOf('utils/validate') >= 0
  && read(path.join(ROOT, 'pages', 'register', 'register.js')).indexOf("utils/validate") >= 0);
ok('登录自检脚本齐全', fs.existsSync(path.join(ROOT, 'scripts', 'check-auth.js')) && fs.existsSync(path.join(ROOT, 'scripts', 'check-e2e.js')) && readme.indexOf('check-e2e.js') >= 0);
ok('数据库自检脚本齐全', fs.existsSync(path.join(ROOT, 'scripts', 'check-db.js')) && readme.indexOf('check-db.js') >= 0 && readme.indexOf('docs/db-mapping.md') >= 0);
ok('云函数 lib 已同步（api.js 存在）', fs.existsSync(path.join(ROOT, 'cloudfunctions', 'pe-api', 'lib', 'services', 'api.js')));
ok('project.config 声明 cloudfunctionRoot', JSON.parse(read(path.join(ROOT, 'project.config.json'))).cloudfunctionRoot === 'cloudfunctions/');

console.log('\n通过 ' + pass + ' 项，失败 ' + fails.length + ' 项');
if (fails.length) {
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
