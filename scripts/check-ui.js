/**
 * scripts/check-ui.js —— 布局与弹层行为自检
 *
 * 对应线上问题：查词弹层里出现「已掌握」的标题与空态文字，和搜索结果挤在一起。
 * 根因两条，这里各自用行为断言守住：
 *   1. 同一页两个底部弹层可以同时打开 → 面板互相叠压；
 *   2. 弹层主体（scroll-view）在 auto 高度面板里算不出高度 → 内容溢出面板盖住页面。
 *
 * 运行：node scripts/check-ui.js
 */

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');

let pass = 0;
let fail = 0;
const failures = [];

function eq(name, actual, expect, extra) {
  if (actual === expect) {
    pass += 1;
    return;
  }
  fail += 1;
  failures.push(name + ' → 实际 ' + JSON.stringify(actual) + '，期望 ' + JSON.stringify(expect) + (extra ? '（' + extra + '）' : ''));
}
function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    return;
  }
  fail += 1;
  failures.push(name + (extra ? ' → ' + extra : ''));
}
function section(t) {
  console.log('\n【' + t + '】');
}

/** 加载页面配置（Page 桩），并把业务接口替换成同步桩 */
function loadPage(rel, apiStub) {
  const api = require(path.join(ROOT, 'services', 'api.js'));
  Object.keys(apiStub || {}).forEach((k) => {
    api[k] = apiStub[k];
  });

  const noop = () => {};
  global.wx = new Proxy({
    showToast: noop,
    showModal: noop,
    navigateTo: noop,
    redirectTo: noop,
    reLaunch: noop,
    navigateBack: noop,
    setStorageSync: noop,
    enableAlertBeforeUnload: noop,
    vibrateShort: noop,
    getSystemInfoSync: () => ({ statusBarHeight: 20, windowWidth: 375, windowHeight: 667 })
  }, {
    get: (t, k) => (k in t ? t[k] : noop)
  });

  let captured = null;
  global.Page = (cfg) => {
    captured = cfg;
  };
  const file = path.join(ROOT, rel);
  delete require.cache[require.resolve(file)];
  require(file);

  const page = Object.assign({}, captured);
  page.data = JSON.parse(JSON.stringify(captured.data || {}));
  page.setData = function setData(patch, cb) {
    Object.keys(patch || {}).forEach((k) => {
      this.data[k] = patch[k];
    });
    if (typeof cb === 'function') cb();
  };
  return page;
}

(async () => {
  /* -------------------- A 学词页：两个弹层互斥 -------------------- */
  section('A 学词页弹层互斥');

  const page = loadPage('pages/word/word.js', {
    listMasteredWords: () => Promise.resolve({ code: 0, message: 'ok', data: { list: [], total: 0 } }),
    searchWords: () => Promise.resolve({ code: 0, message: 'ok', data: { list: [] } }),
    getWordBooks: () => Promise.resolve({ code: 0, message: 'ok', data: [] }),
    listWords: () => Promise.resolve({ code: 0, message: 'ok', data: { list: [], total: 0 } }),
    touchWord: () => Promise.resolve({ code: 0, message: 'ok', data: null })
  });

  page.openSearch();
  eq('打开查词：查词可见', page.data.searchVisible, true);
  eq('打开查词：已掌握被关掉', page.data.masteredVisible, false);

  page.openSearch();
  page.setData({ keyword: 'bag', results: [{ id: 'W001' }] });
  page.openMastered();
  eq('打开已掌握：已掌握可见', page.data.masteredVisible, true);
  eq('打开已掌握：查词被关掉（不再出现两层叠加）', page.data.searchVisible, false);

  // 反复切换不应出现「两个都开」
  let bothOpen = 0;
  for (let i = 0; i < 6; i += 1) {
    page.openSearch();
    if (page.data.searchVisible && page.data.masteredVisible) bothOpen += 1;
    page.openMastered();
    if (page.data.searchVisible && page.data.masteredVisible) bothOpen += 1;
  }
  eq('连续切换 12 次，两个弹层从未同时打开', bothOpen, 0);

  let navUrl = '';
  global.wx.navigateTo = (o) => {
    navUrl = o.url;
  };
  page.openSearch();
  page.goListen();
  eq('进听力专练前关闭所有弹层（查词）', page.data.searchVisible, false);
  eq('进听力专练前关闭所有弹层（已掌握）', page.data.masteredVisible, false);
  ok('跳转到听力专练', navUrl.indexOf('mode=listen') >= 0, navUrl);

  /* -------------------- B sheet 组件：同时只开一个 -------------------- */
  section('B sheet 组件互斥');

  const sheetFile = path.join(ROOT, 'components', 'sheet', 'sheet.js');
  let sheetCfg = null;
  global.Component = (cfg) => {
    sheetCfg = cfg;
  };
  delete require.cache[require.resolve(sheetFile)];
  require(sheetFile);
  ok('sheet 组件可加载', !!sheetCfg && typeof sheetCfg.methods.claimExclusive === 'function');

  const made = [];
  function makeInst(visible) {
    const inst = {
      data: { visible: !!visible },
      events: [],
      triggerEvent(name) {
        this.events.push(name);
        // 页面收到 close 后会把对应 visible 置回 false，这里同样模拟
        if (name === 'close') this.data.visible = false;
      }
    };
    inst.claimExclusive = sheetCfg.methods.claimExclusive.bind(inst);
    sheetCfg.lifetimes.attached.call(inst);
    made.push(inst);
    return inst;
  }
  const resetAll = () => made.forEach((i) => {
    i.data.visible = false;
    i.events.length = 0;
  });

  const s1 = makeInst(true);
  const s2 = makeInst(true);
  s2.claimExclusive();
  eq('后者打开时，前者收到 close', s1.events.join(','), 'close');
  eq('后者自己不受影响', s2.events.length, 0);
  eq('前者被置为关闭', s1.data.visible, false);

  resetAll();
  s1.data.visible = true;
  s2.data.visible = true;
  s1.claimExclusive();
  eq('反向再开一次同样互斥', s2.events.join(','), 'close');

  resetAll();
  s1.claimExclusive();
  eq('没有任何弹层打开时，不发多余事件', s1.events.length + s2.events.length, 0);

  resetAll();
  const s3 = makeInst(true);
  const s4 = makeInst(false);
  sheetCfg.lifetimes.detached.call(s3);
  s4.claimExclusive();
  eq('detached 后不再参与互斥', s3.events.length, 0);
  eq('detached 的弹层也不会误伤别人', s1.events.length + s2.events.length, 0);

  resetAll();
  const s5 = makeInst(false);
  const s6 = makeInst(true);
  sheetCfg.properties.visible.observer.call(s5, true);
  eq('visible 变 true 时自动触发互斥', s6.events.join(','), 'close');

  /* -------------------- C 样式规则：不再溢出 -------------------- */
  section('C 弹层样式约束');

  const css = fs.readFileSync(path.join(ROOT, 'components', 'sheet', 'sheet.wxss'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  ok('面板裁切溢出（内容不可能盖到页面上）', /\.sheet__panel\s*\{[^}]*overflow:[ \t]*hidden/.test(css));
  const body = (css.match(/\.sheet__body\s*\{[^}]*\}/) || [''])[0];
  ok('弹层主体以内容为基准（basis auto，可收缩可填充）', /flex:[ \t]*[01][ \t]+1[ \t]+auto/.test(body), body.replace(/\s+/g, ' '));
  ok('弹层主体保留了 min-height:0（flex 收缩的前提）', /min-height:[ \t]*0/.test(body));
  ok('关闭态整体隐藏（visibility）', /\.sheet\s*\{[^}]*visibility:[ \t]*hidden/.test(css));
  ok('打开态恢复可见', /\.sheet\.is-open\s*\{[^}]*visibility:[ \t]*visible/.test(css));

  const appCss = fs.readFileSync(path.join(ROOT, 'app.wxss'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const enter = (appCss.match(/@keyframes\s+page-enter\s*\{[\s\S]*?\n\}/) || [''])[0];
  ok('页面入场动画不含 transform（否则 fixed 弹层会相对页面定位）', !!enter && !/transform/.test(enter));

  /* -------------------- D 教师端题库：筛选与勾选 -------------------- */
  section('D 教师端题库筛选与勾选');

  const bankGroups = [
    {
      key: 'family',
      label: '人与家庭',
      desc: '家人称呼',
      count: 2,
      words: [
        { id: 'B001', word: 'father', cn: '父亲', imported: false },
        { id: 'B002', word: 'mother', cn: '母亲', imported: true }
      ]
    },
    {
      key: 'school',
      label: '校园生活',
      desc: '教室文具',
      count: 2,
      words: [
        { id: 'B009', word: 'desk', cn: '书桌', imported: false },
        { id: 'B010', word: 'chair', cn: '椅子', imported: false }
      ]
    }
  ];
  const bankPayload = () => ({
    code: 0,
    message: 'ok',
    data: {
      groups: JSON.parse(JSON.stringify(bankGroups)),
      themes: [{ key: 'family', label: '人与家庭', count: 1 }, { key: 'school', label: '校园生活', count: 2 }],
      levels: [1, 2, 3, 4, 5, 6].map((lv) => ({ level: lv, count: lv === 1 ? 2 : lv === 2 ? 1 : 0 })),
      total: 4,
      importedTotal: 1,
      freshTotal: 3,
      themeTotal: 4,
      levelTotal: 4
    }
  });

  const lib = loadPage('pages/library/library.js', {
    listBank: () => Promise.resolve(bankPayload()),
    importBankWords: () => Promise.resolve({ code: 0, data: { added: 0, skipped: 0, failed: 0, addedWords: [] } }),
    listAllWords: () => Promise.resolve({ code: 0, data: { list: [], total: 0, pending: 0, published: 0 } })
  });
  const flush = () => new Promise((r) => setTimeout(r, 10));

  lib.onLoad();
  lib.loadBank();
  await flush();

  eq('题库装载完成', lib.data.bankGroups.length, 2);
  eq('已加入的词不计入可勾选数', lib.data.bankGroups[0].pickable, 1);
  eq('已加入的词不会被勾选', lib.data.bankGroups[0].words[1].selected, false);
  eq('初始未选', lib.data.selectedCount, 0);
  eq('分组头默认不是全选态', lib.data.bankGroups[0].allSelected, false);

  lib.toggleWord({ currentTarget: { dataset: { id: 'B001', imported: false } } });
  eq('勾选一个词', lib.data.selectedCount, 1);
  eq('本组已选数同步', lib.data.bankGroups[0].selCount, 1);
  eq('本组可选的全部勾上后标记为全选', lib.data.bankGroups[0].allSelected, true);

  lib.toggleWord({ currentTarget: { dataset: { id: 'B002', imported: true } } });
  eq('点已加入的词不改变选择', lib.data.selectedCount, 1);

  lib.selectGroup({ currentTarget: { dataset: { gi: 1 } } });
  eq('全选本组：整组补齐', lib.data.selectedCount, 3);
  eq('第二组标记为已全选', lib.data.bankGroups[1].allSelected, true);

  lib.selectGroup({ currentTarget: { dataset: { gi: 1 } } });
  eq('再点一次整组取消', lib.data.selectedCount, 1);

  lib.selectAll();
  eq('全选当前筛选：只勾未加入的', lib.data.selectedCount, 3);
  lib.clearSelection();
  eq('清空选择', lib.data.selectedCount, 0);
  eq('清空后分组头回到全选态之前', lib.data.bankGroups[0].allSelected, false);

  lib.setData({ bankKeyword: 'fa' });
  lib.clearBankKeyword();
  await flush();
  eq('清空搜索词', lib.data.bankKeyword, '');

  const libCss = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxss'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const fchip = (libCss.match(/\.fchip\s*\{[^}]*\}/) || [''])[0];
  ok('筛选胶囊不参与收缩（flex-shrink:0）', /flex-shrink:[ \t]*0/.test(fchip), fchip.replace(/\s+/g, ' '));
  ok('筛选胶囊文本永不换行', /white-space:[ \t]*nowrap/.test(fchip));
  ok('筛选行是横向滚动容器', /\.frow__scroll\s*\{[^}]*white-space:[ \t]*nowrap/.test(libCss));

  const libWxml = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxml'), 'utf8');
  ok('筛选区已改用 scroll-view（不再用会压窄子项的 flex 行）',
    libWxml.indexOf('class="frow__scroll"') > 0 && libWxml.indexOf('class="levels"') < 0);
  ok('分组头支持整组全选', libWxml.indexOf('catchtap="selectGroup"') > 0);
  ok('计数为 0 的胶囊隐藏（当前选中项保留）',
    libWxml.indexOf('item.count || bankTheme === item.key') > 0
      && libWxml.indexOf('item.count || bankLevel === item.level') > 0);
  ok('进度条按已加入比例渲染', libWxml.indexOf('style="width:{{bankPercent}}%"') > 0);
  ok('底部按钮显示已选数量', libWxml.indexOf("加入 ' + selectedCount + ' 个词") > 0);

  /* -------------------- E 对话录音卡 -------------------- */
  section('E 对话录音卡');

  const dlgFile = path.join(ROOT, 'components', 'dialog-audio', 'dialog-audio.js');
  let dlgCfg = null;
  global.Component = (cfg) => {
    dlgCfg = cfg;
  };
  delete require.cache[require.resolve(dlgFile)];
  require(dlgFile);
  ok('对话录音组件可加载', !!dlgCfg && typeof dlgCfg.methods.onMain === 'function');

  function makeDlg(state, rate) {
    const inst = {
      data: { state: state || 'idle', rate: rate || 1, showCn: true, seq: '' },
      events: [],
      triggerEvent(name, detail) {
        this.events.push({ name, detail });
      },
      setData(patch) {
        Object.assign(this.data, patch);
      }
    };
    ['onMain', 'onRestart', 'onRate', 'onPick', 'onToggleCn'].forEach((m) => {
      inst[m] = dlgCfg.methods[m].bind(inst);
    });
    dlgCfg.observers.lines.call(inst, [{ who: 'A' }, { who: 'B' }, { who: 'A' }]);
    return inst;
  }

  const d1 = makeDlg('idle');
  eq('说话人顺序展示为 A→B→A', d1.data.seq, 'A→B→A');
  d1.onMain();
  eq('待播时点主按钮 → play', d1.events[0].name, 'play');

  const d2 = makeDlg('playing');
  d2.onMain();
  eq('播放中点主按钮 → pause', d2.events[0].name, 'pause');

  const d3 = makeDlg('paused');
  d3.onMain();
  eq('暂停中点主按钮 → resume', d3.events[0].name, 'resume');
  d3.onRestart();
  eq('从头重播 → restart', d3.events[1].name, 'restart');

  const d4 = makeDlg('idle', 1);
  d4.onRate();
  eq('1.0x 点一次切到 0.8x', d4.events[0].detail.rate, 0.8);
  const d5 = makeDlg('idle', 0.8);
  d5.onRate();
  eq('0.8x 点一次切回 1.0x', d5.events[0].detail.rate, 1);

  const d6 = makeDlg('idle');
  d6.onPick({ currentTarget: { dataset: { index: 2 } } });
  eq('点第 3 句 → seek', d6.events[0].name, 'seek');
  eq('seek 带下标', d6.events[0].detail.index, 2);

  const d7 = makeDlg('idle');
  d7.onToggleCn();
  eq('点「隐藏中文」后 showCn=false', d7.data.showCn, false);
  dlgCfg.observers.script.call(d7, []);
  eq('原文收起后恢复显示中文', d7.data.showCn, true);

  const panelWxml = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxml'), 'utf8');
  ok('答题面板只把「答对后」的逐句对照传给录音卡',
    panelWxml.indexOf('result && result.isCorrect ? result.lines : []') > 0);
  ok('对话题用录音卡替代单个播放按钮',
    panelWxml.indexOf('<dialog-audio') > 0 && panelWxml.indexOf("question.subtype === 'dialog'") > 0);
  ok('非对话听音题仍保留原来的大播放按钮', panelWxml.indexOf('class="listen__btn') > 0);
  const trainWxml = fs.readFileSync(path.join(ROOT, 'pages', 'train', 'train.wxml'), 'utf8');
  ok('训练页把播放控制事件接到答题面板',
    trainWxml.indexOf('bind:dialogseek="onDialogSeek"') > 0
      && trainWxml.indexOf('bind:dialograte="onDialogRate"') > 0
      && trainWxml.indexOf('line-index="{{lineIndex}}"') > 0);
  ok('提供了暂停图标', fs.readFileSync(path.join(ROOT, 'components', 'icon', 'icon.wxss'), 'utf8').indexOf('.ic--pause') > 0);

  console.log('\n【F 教师题库试听】');
  const bankJs = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.js'), 'utf8');
  const bankWxml = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxml'), 'utf8');
  const bankWxss = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxss'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'services', 'api.js'), 'utf8');

  ok('题库条目带整段音源与逐句音源', apiSrc.indexOf('function listenItemAudio(item)') > 0
    && apiSrc.indexOf('}, listenItemAudio(item))') > 0);
  ok('题库音源走固定录音（fixedAudio），不是每次现拼 TTS',
    apiSrc.indexOf("fixedAudio(isDialog ? item.id + '-all.mp3' : item.id + '.mp3')") > 0);
  ok('对话题逐句音源按句序号取 fileID',
    apiSrc.indexOf("fixedAudio(item.id + '-' + (i + 1) + '.mp3')") > 0);
  ok('试听对话题走 speakLines（A/B 分音色、可定位）',
    bankJs.indexOf('audio.speakLines(item.lines') > 0 && bankJs.indexOf('fallbackSrc: item.audioSrc') > 0);
  ok('非对话题用整段固定录音，TTS 仅作兜底',
    bankJs.indexOf('audio: item.audioSrc ||') > 0 && bankJs.indexOf("kind: item.kind === 'sentence'") > 0);
  ok('加载 / 播放 / 结束三态齐全', bankJs.indexOf('listenLoadingId: id') > 0
    && bankJs.indexOf('listenPlaying: id') > 0 && bankJs.indexOf('listenPlaying: \'\', listenLoadingId: \'\', listenLine: -1') > 0);
  ok('同一题再点即停、换页签/离开页面会停', bankJs.indexOf('this.stopListen();') > 0
    && bankJs.indexOf('onUnload()') > 0);
  ok('详情里点某一句从该句开始播', bankJs.indexOf('playListenLine(e)') > 0 && bankJs.indexOf('this._seq.seek(idx)') > 0);
  ok('列表播放键有播放中 / 加载中两种视觉状态',
    bankWxml.indexOf("listenPlaying === it.id ? 'is-on' : ''") > 0
      && bankWxml.indexOf("listenLoadingId === it.id ? 'is-loading' : ''") > 0);
  ok('播放中图标切成暂停、反色', bankWxml.indexOf("name=\"{{listenPlaying === it.id ? 'pause' : 'audio'}}\"") > 0);
  ok('详情用逐句列表替代整段文本（对话题）', bankWxml.indexOf('bindtap="playListenLine"') > 0
    && bankWxml.indexOf('listenDetail.lines.length') > 0);
  ok('详情按钮文案区分整段对话 / 普通录音 / 停止', bankWxml.indexOf("'播放整段对话'") > 0
    && bankWxml.indexOf("'停止播放'") > 0);
  ok('样式覆盖播放中与当前句高亮', bankWxss.indexOf('.lq__play.is-on') > 0 && bankWxss.indexOf('.dlg-line.is-on') > 0);
  ok('逐句行是块级 flex（不会挤成一行）', bankWxss.indexOf('.dlg-line {') > 0
    && /\.dlg-line\s*\{[\s\S]*?display:\s*flex/.test(bankWxss));

  console.log('\n【G 分级测试单词发音】');
  const quizJs = fs.readFileSync(path.join(ROOT, 'pages', 'quiz', 'quiz.js'), 'utf8');
  const quizWxml = fs.readFileSync(path.join(ROOT, 'pages', 'quiz', 'quiz.wxml'), 'utf8');
  const quizPanelWxml = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxml'), 'utf8');
  const quizPanelWxss = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxss'), 'utf8');

  ok('页面把单词发音状态传给答题面板', quizWxml.indexOf('audio-state="{{wordAudio}}"') > 0);
  ok('只对中→英 / 英→中自动播', quizJs.indexOf('q.type !== 1 && q.type !== 4') > 0);
  ok('同一题只自动播一次（按题号去重）', quizJs.indexOf('this._autoAudioKey === q.id') > 0);
  ok('切题前先停上一条音频', quizJs.indexOf('this.stopWordAudio();') > 0
    && quizJs.indexOf('autoPlayWord()') > 0);
  ok('离开页面会取消延迟播放任务', quizJs.indexOf('clearTimeout(this.autoAudioTimer)') > 0
    && quizJs.indexOf('onShow() {') > 0);
  ok('两种题型都在单词旁给喇叭（catchtap 不冒泡到选项）',
    quizPanelWxml.split('catchtap="playAudio"').length - 1 >= 2);
  ok('中→英与英→中共用同一套题面结构（.prompt + .prompt__main）',
    (quizPanelWxml.match(/class="prompt"/g) || []).length >= 2
    && (quizPanelWxml.match(/class="prompt__main"/g) || []).length >= 2);
  ok('中→英题面居中显示中文释义', quizPanelWxml.indexOf('prompt__word--cn">{{question.cn}}') > 0
    && quizPanelWxss.indexOf('.prompt__word--cn') > 0
    && /\.prompt\s*\{[\s\S]*?justify-content:\s*center/.test(quizPanelWxss));
  ok('两种题型都有喇叭且与词面同一行', quizPanelWxml.split('catchtap="playAudio"').length - 1 >= 2
    && /\.prompt\s*\{[\s\S]*?flex-direction:\s*row/.test(quizPanelWxss));
  ok('喇叭有加载 / 播放两种状态', quizPanelWxss.indexOf('.wordplay.is-playing') > 0
    && quizPanelWxss.indexOf('.wordplay__spin') > 0);
  // 图标本身：图形要够大且朝向正确（v1.9.22 修过「缩成一个小点」）
  const iconWxss = fs.readFileSync(path.join(ROOT, 'components', 'icon', 'icon.wxss'), 'utf8');
  ok('喇叭图形高度 ≥ 0.5em（小尺寸下不会缩成小点）',
    iconWxss.indexOf('border-top: 0.26em solid transparent') > 0
    && iconWxss.indexOf('border-bottom: 0.26em solid transparent') > 0);
  ok('锥形开口朝右（border-right 画三角）',
    iconWxss.indexOf('border-right: 0.34em solid currentColor') > 0);
  ok('只有一道声波，不再叠 ::after 造成糊块',
    iconWxss.indexOf('.ic--audio .c::after') < 0
    && iconWxss.indexOf('border-right: 0.085em solid currentColor') > 0);
  ok('答题卡小喇叭 48rpx、听力大按钮 96rpx',
    quizPanelWxml.indexOf('size="48"') > 0 && quizPanelWxml.indexOf('size="96"') > 0);
  const quizLibWxml = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxml'), 'utf8');
  const quizCardWxml = fs.readFileSync(path.join(ROOT, 'components', 'word-card', 'word-card.wxml'), 'utf8');
  const wordWxml2 = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxml'), 'utf8');
  ok('题库 / 单词卡 / 学词页的喇叭统一 ≥ 44rpx',
    quizLibWxml.indexOf('size="44"') > 0
    && quizCardWxml.indexOf('size="44"') > 0
    && (wordWxml2.match(/size="44"/g) || []).length >= 2
    && wordWxml2.indexOf('size="72"') > 0);
  ok('答题过程中展示例句（1/4 题型）', quizPanelWxml.indexOf('class="eg"') > 0
    && quizPanelWxml.indexOf('sentenceBefore') > 0 && quizPanelWxml.indexOf('sentenceAfter') > 0
    && quizPanelWxml.indexOf('sentenceCn') > 0);
  ok('中→英例句挖空、英→中高亮原词',
    quizPanelWxml.indexOf("'is-blank'") > 0
    && quizPanelWxss.indexOf('.eg__hit.is-blank') > 0
    && quizPanelWxss.indexOf('.eg__hit {') > 0);
  ok('例句块沿用同一套圆角与暖色底（不再用旧浅蓝）',
    /\.eg\s*\{[\s\S]*?border-radius:\s*var\(--r-md\)/.test(quizPanelWxss)
    && /\.eg\s*\{[\s\S]*?background:\s*rgba\(245,\s*241,\s*231/.test(quizPanelWxss));

  // 行为：真实跑 quiz 页的 autoPlayWord / onHide，验证「切题停上条」「同题不重复」
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const quizPage = loadPage('pages/quiz/quiz.js', {});
  const fake = {
    src: '',
    playCount: 0,
    stopCount: 0,
    pauseCount: 0,
    playbackRate: 1,
    obeyMuteSwitch: true,
    play() { this.playCount += 1; },
    pause() { this.pauseCount += 1; },
    stop() { this.stopCount += 1; },
    seek() {},
    destroy() {},
    onPlay(fn) { this._play = fn; },
    onEnded(fn) { this._ended = fn; },
    onStop(fn) { this._stop = fn; },
    onError(fn) { this._error = fn; },
    emit(name) { if (this['_' + name]) this['_' + name](); }
  };
  global.wx.createInnerAudioContext = () => fake;
  const audioMod = require(path.join(ROOT, 'utils', 'audio.js'));
  audioMod.destroy();

  quizPage.data.q = { id: 'Q1', type: 1, word: 'apple', phonetic: '', audio: '' };
  quizPage.autoPlayWord();
  await sleep(340);
  eq('进题自动播一遍', fake.playCount, 1);
  ok('播的是本题单词', fake.src.indexOf('apple') >= 0, fake.src);
  fake.emit('play');
  eq('播放中状态回写', quizPage.data.wordAudio, 'playing');
  fake.emit('ended');
  eq('播完回到 idle', quizPage.data.wordAudio, 'idle');

  quizPage.autoPlayWord();
  await sleep(340);
  eq('同一题重渲染不重复播', fake.playCount, 1);

  quizPage.data.q = { id: 'Q2', type: 4, word: 'banana', phonetic: '', audio: '' };
  const stopBefore = fake.stopCount;
  quizPage.autoPlayWord();
  eq('切题立即停掉上一条音频', fake.stopCount, stopBefore + 1);
  await sleep(340);
  eq('新题自动播新单词', fake.playCount, 2);
  ok('音源换成新单词', fake.src.indexOf('banana') >= 0, fake.src);
  fake.emit('ended');

  const afterType4 = fake.playCount;
  const stopBeforeSpell = fake.stopCount;
  quizPage.data.q = { id: 'Q3', type: 2, word: 'cat', phonetic: '', audio: '' };
  quizPage.autoPlayWord();
  await sleep(340);
  eq('拼写题也自动播一遍（听音拼写）', fake.playCount, afterType4 + 1);
  ok('拼写题播的是本题单词', fake.src.indexOf('cat') >= 0, fake.src);
  fake.emit('ended');
  const afterSpell = fake.playCount;
  // 页面 render 会先 stopWordAudio，这里模拟同样的顺序
  quizPage.stopWordAudio();
  eq('切到拼写题会停掉上一条发音', fake.stopCount > stopBeforeSpell, true);
  eq('停掉后按钮状态复位', quizPage.data.wordAudio, 'idle');
  quizPage.data.q = { id: 'Q4', type: 3, word: '', phonetic: '', audio: '', audioText: 'hello' };
  quizPage.autoPlayWord();
  await sleep(340);
  eq('听音题不自动播（交给大喇叭 / 对话卡）', fake.playCount, afterSpell);

  quizPage.data.q = { id: 'Q5', type: 1, word: 'dog', phonetic: '', audio: '' };
  const beforeHide = fake.playCount;
  quizPage.autoPlayWord();
  quizPage.onHide();
  await sleep(340);
  eq('页面隐藏后不补播', fake.playCount, beforeHide);
  audioMod.destroy();

  console.log('\n【H】作答推进的幂等保护');
  ok('每次作答都打序号', quizJs.indexOf('this._answerSeq = (this._answerSeq || 0) + 1') > 0);
  ok('next 里按序号判重', quizJs.indexOf('this._advancedSeq === seq') > 0);
  ok('换题时清掉遗留的跳题计时',
    /this\._advanceRequested = false;[\s\S]{0,120}clearTimeout\(this\.timer\)/.test(quizJs));

  const pg = loadPage('pages/quiz/quiz.js', {});
  const dq = [0, 1, 2, 3, 4, 5].map((i) => ({
    id: 'Q' + i, wordId: 'W' + i, type: 2, stage: i < 3 ? 1 : 2,
    stageLabel: '第' + (i < 3 ? 1 : 2) + '阶段', stem: '', cn: '', hint: '',
    word: 'w' + i, options: []
  }));
  pg.setup('S1', dq, null, '');
  eq('初始在第一题', pg.data.q.id, 'Q0');
  pg._answerSeq = 1;
  pg.next();
  eq('一次作答前进一题', pg.data.q.id, 'Q1');
  pg.next();
  eq('同一份作答重复推进只前进一次（不会跳题）', pg.data.q.id, 'Q1');
  pg._answerSeq = 2;
  pg.next();
  eq('下一份作答可以正常前进', pg.data.q.id, 'Q2');

  console.log('\n【I】分级测试按组轮转的提示');
  ok('开考时把服务端进度带进页面', quizJs.indexOf('res.data.progress') > 0);
  ok('setup 接收 progress', /setup\(sessionId, questions, summary, note, progress\)/.test(quizJs));
  ok('轮转规则说明写进页面（不重复上一组）', quizJs.indexOf('第 \' + p.group + \' 组') > 0);

  const pg2 = loadPage('pages/quiz/quiz.js', {});
  eq('第一组不打扰', pg2.startTip('', { total: 48, count: 10, answered: 0, fresh: 48, group: 1, groups: 5, exhausted: false }), '');
  eq('第二组提示组号与已完成词数',
    pg2.startTip('', { total: 48, count: 10, answered: 10, fresh: 38, group: 2, groups: 5, exhausted: false }),
    '第 2 组（共 5 组）· 本级已完成 10 个词');
  eq('练完一轮后提示按最久没练复习',
    pg2.startTip('', { total: 48, count: 10, answered: 48, fresh: 0, group: 5, groups: 5, exhausted: true }),
    '本级 48 个词都练过一遍，本次按最久没练的优先复习');
  eq('补足说明优先于组号',
    pg2.startTip('本级只有 3 个词，已按就近级别补足', { total: 3, count: 10, answered: 0, fresh: 3, group: 1, groups: 1, exhausted: false }),
    '本级只有 3 个词，已按就近级别补足');
  eq('词量不足一组时不做组号提示', pg2.startTip('', { total: 3, count: 10, answered: 0, fresh: 3, group: 1, groups: 1, exhausted: false }), '');
  eq('尾部一组提示还剩几个新词',
    pg2.startTip('', { total: 13, count: 10, answered: 10, fresh: 3, picked: 3, group: 2, groups: 2, exhausted: false }),
    '本级还剩 3 个没练过的词，本次先测这 3 个');
  eq('取满一组时不提示剩余', pg2.startTip('', { total: 48, count: 10, answered: 10, fresh: 38, picked: 10, group: 2, groups: 5, exhausted: false }),
    '第 2 组（共 5 组）· 本级已完成 10 个词');

  console.log('\n【J】分级测试的一键掌握');
  const quizWxss = fs.readFileSync(path.join(ROOT, 'pages', 'quiz', 'quiz.wxss'), 'utf8');
  const wordWxml = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxml'), 'utf8');

  ok('按钮在固定页头里，不在 scroll-view 内（滚动容器会吞 tap）',
    quizWxml.indexOf('class="quiz-tools"') > 0
    && quizWxml.indexOf('class="quiz-tools"') < quizWxml.indexOf('<scroll-view'));
  ok('用 catchtap 绑定，避免冒泡被外层手势吃掉',
    quizWxml.indexOf('catchtap="onMaster"') > 0 && quizWxml.indexOf('bindtap="onMaster"') < 0);
  ok('只对有单词的题显示（听音题没有 wordId）', quizWxml.indexOf('wx:if="{{q.wordId}}" class="quiz-tools"') > 0);
  ok('按钮有「一键掌握」文案与图标',
    quizWxml.indexOf('一键掌握') > 0 && quizWxml.indexOf('name="check"') > 0);
  ok('按「词」防连点（不同词可以并发）',
    quizJs.indexOf('this._masteringIds[q.wordId]') > 0
      && quizJs.indexOf('this._masteringIds[wordId] = true') > 0
      && quizWxml.indexOf('quiz-master__btn {{mastering') > 0);
  ok('请求异常时回滚本地掌握并给出提示',
    quizJs.indexOf('_revertMaster') > 0 && quizJs.indexOf('标记失败，请检查网络后重试') > 0);
  ok('不再用全局 mastering 提前 return（会吞掉第二个词）',
    quizJs.indexOf('if (!this.data.mastering) return;') < 0
      && quizJs.indexOf('confirmMaster() {\n    if (this.data.mastering) return;') < 0);
  ok('二次确认说明「跳过未答题」', quizWxml.indexOf('还没作答的题目会直接跳过') > 0);
  ok('二次确认说明「后续测试不再出现」', quizWxml.indexOf('之后的分级测试不再出现') > 0);
  ok('二次确认说明「可撤销」', quizWxml.indexOf('撤销后会重新参与测试') > 0);
  ok('掌握确认层用页面内 DOM（其余 showModal 与本功能无关）',
    quizWxml.indexOf('wx:if="{{masterSheet}}"') > 0
    && quizJs.indexOf('masterSheet: true') > 0
    && quizJs.indexOf("title: '一键掌握") < 0);
  ok('整行都接管点击（点提示文字也能触发）',
    quizWxml.indexOf('class="quiz-tools" catchtap="onMaster"') > 0);
  ok('确认后走 masterWord 并传 sessionId',
    quizJs.indexOf('api.masterWord({ wordId: job.wordId, sessionId: job.sessionId })') > 0);
  ok('先发请求再本地摘题（结算才等得到这条请求）',
    quizJs.indexOf('this.flow.removeWord(wordId)') > 0
      && quizJs.indexOf('_pumpMasterQueue()') < quizJs.indexOf('this.flow.removeWord(wordId)'));
  ok('结算前等掌握请求落库', quizJs.indexOf('_finishPending') > 0
    && quizJs.indexOf('_maybeFinish()') > 0 && quizJs.indexOf('if (this._finishing) return;') > 0);
  ok('0 题结算不再跳结果页', quizJs.indexOf('本轮已全部掌握') > 0
    && quizJs.indexOf('if (!res.data.total)') > 0);
  ok('并发上限 + 排队', quizJs.indexOf('const MAX = 3;') > 0 && quizJs.indexOf('_pumpMasterQueue()') > 0);
  ok('失败后与服务端对题，已掌握的词过滤掉',
    quizJs.indexOf('flowUtil.createFlow(rest)') > 0
      && quizJs.indexOf('!mastered[q.wordId]') > 0);
  ok('按钮是次要动作样式（白底描边胶囊）',
    quizWxss.indexOf('.quiz-master__btn {') > 0
    && quizWxss.indexOf('border: 1rpx solid') > 0
    && quizWxss.indexOf('border-radius: 999rpx') > 0);
  ok('已掌握列表说明撤销后重新参与测试',
    wordWxml.indexOf('并重新参与分级测试') > 0);

  // 行为：接口 reject 时按钮必须复位，否则按钮永久卡在「处理中」，点击全被挡掉
  const Module = require('module');
  const quizPath = path.join(ROOT, 'pages', 'quiz', 'quiz.js');
  const apiPath = require.resolve(path.join(ROOT, 'services', 'api.js'));
  const savedApi = require.cache[apiPath];
  require.cache[apiPath] = {
    id: apiPath,
    filename: apiPath,
    loaded: true,
    exports: {
      masterWord: () => Promise.reject(new Error('boom')),
      quizResume: () => Promise.resolve({ code: 0, data: { session: null } })
    }
  };
  let cfg3 = null;
  const savedPage = global.Page;
  global.Page = (c) => { cfg3 = c; };
  const mod3 = new Module(quizPath, null);
  mod3.filename = quizPath;
  mod3.paths = Module._nodeModulePaths(path.dirname(quizPath));
  mod3._compile(fs.readFileSync(quizPath, 'utf8'), quizPath);
  const pg3 = Object.assign({}, cfg3);
  pg3.data = JSON.parse(JSON.stringify(cfg3.data));
  pg3.setData = function (o, cb) {
    Object.keys(o).forEach((k) => { if (k.indexOf('.') < 0) pg3.data[k] = o[k]; });
    if (cb) cb();
  };
  const pg3Qs = [
    { id: 'Q1', wordId: 'W001', word: 'apple', type: 1, stage: 1, options: [] },
    { id: 'Q2', wordId: 'W002', word: 'pear', type: 1, stage: 1, options: [] }
  ];
  pg3.setup('S1', pg3Qs, null, '');
  pg3.data.q = pg3Qs[0];
  const toasts3 = [];
  const savedToast = global.wx.showToast;
  global.wx.showToast = (o) => toasts3.push(o && o.title);

  // 关键行为：点一下就一定会出现可见的确认层（这是「点了没反应」的回归护栏）
  pg3.onMaster();
  eq('点一下立刻打开确认层', pg3.data.masterSheet, true);
  eq('确认层带上当前单词', pg3.data.masterWord, 'apple');
  pg3.closeMasterSheet();
  eq('取消后关闭确认层', pg3.data.masterSheet, false);

  pg3.onMaster();
  pg3.confirmMaster();
  eq('确认后先关层', pg3.data.masterSheet, false);
  eq('掌握后本地立刻换到下一个词（不等网络）', pg3.data.q.id, 'Q2');
  await new Promise((r) => setTimeout(r, 40));
  eq('请求失败后按钮复位', pg3.data.mastering, false);
  ok('请求失败给出提示', toasts3.length > 0, toasts3.join('/'));
  global.wx.showToast = savedToast;
  global.Page = savedPage;
  if (savedApi) require.cache[apiPath] = savedApi; else delete require.cache[apiPath];

  console.log('\n【K】单词星云点词弹卡');
  const homeJson = fs.readFileSync(path.join(ROOT, 'pages', 'home', 'home.json'), 'utf8');
  const homeWxml = fs.readFileSync(path.join(ROOT, 'pages', 'home', 'home.wxml'), 'utf8');
  const homeJs = fs.readFileSync(path.join(ROOT, 'pages', 'home', 'home.js'), 'utf8');
  const homeWxss = fs.readFileSync(path.join(ROOT, 'pages', 'home', 'home.wxss'), 'utf8');
  const globeJs = fs.readFileSync(path.join(ROOT, 'utils', 'globe.js'), 'utf8');
  const wordPageJs = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.js'), 'utf8');
  const wordPageWxml = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxml'), 'utf8');
  const cardWxml = fs.readFileSync(path.join(ROOT, 'components', 'word-card', 'word-card.wxml'), 'utf8');

  ok('星云点词跳学词页', homeJs.indexOf('wx.navigateTo') > 0
    && homeJs.indexOf("'/pages/word/word?level=' + this.data.activeLevel") > 0);
  ok('跳转时带上星云词 id', homeJs.indexOf('&ids=') > 0 && homeJs.indexOf('cloudWords || []') > 0);
  ok('首页不再挂单词卡', homeWxml.indexOf('<word-card') < 0 && homeJson.indexOf('"word-card"') < 0);
  ok('连续天数胶囊为半透明，底色与页面一致',
    homeWxss.indexOf('background: rgba(250, 249, 245, 0.72)') > 0
      && /[.]streak \{[^}]*background: var[(]--c-primary[)]/.test(homeWxss) === false);
  const streakCss = homeWxss.slice(homeWxss.indexOf('.streak {'), homeWxss.indexOf('/* 星云球'));
  ok('胶囊内文字不再用白字（半透明底上白字会消失）',
    streakCss.length > 0 && streakCss.indexOf('#FFFFFF') < 0 && streakCss.indexOf('var(--c-primary)') > 0);
  ok('胶囊日历图标用主色半透明',
    homeWxml.indexOf('name="calendar" size="28" color="rgba(201,100,66,0.70)"') > 0);

  // v1.9.43 词书卡改文件夹造型；v1.9.44 级别选择搬到六个舌片上
  ok('词书卡拆成「舌片条 + 书页」两层',
    homeWxml.indexOf('class="book-tabs"') > 0 && homeWxml.indexOf('class="book-sheet"') > 0);
  ok('舌片只靠三边描边长出轮廓（不压出横线）',
    /[.]book-tab \{[^}]*border-bottom: none/.test(homeWxss)
      && homeWxss.indexOf('z-index: 1') > 0);
  ok('书页左上角取直角、其余圆角，与舌片连成文件夹轮廓',
    homeWxss.indexOf('border-radius: 0 32rpx 32rpx 32rpx') > 0);
  ok('书页为纸张色而非纯白', /[.]book-sheet \{[^}]*#FFFDF7/.test(homeWxss)
    && homeWxss.indexOf('background: #FFFFFF;\n  border-radius: 40rpx') < 0);

  // v1.9.44 六个分级舌片：既是文件夹标签，也是级别选择
  ok('六个舌片由 books 渲染',
    /wx:for="\{\{books\}\}"[\s\S]{0,320}class="book-tab \{\{activeLevel === item\.level/.test(homeWxml));
  ok('舌片自身承担切级（带 data-level 与 onTapLevel）',
    /class="book-tab[\s\S]{0,200}data-level="\{\{item\.level\}\}"[\s\S]{0,80}bindtap="onTapLevel"/.test(homeWxml));
  ok('舌片之间少量重叠（负边距）',
    /[.]book-tab \{[^}]*margin-left: -16rpx/.test(homeWxss));
  ok('选中的舌片抬高并压在最上层',
    /[.]book-tab[.]is-active \{[^}]*height: 76rpx[^}]*z-index: 2/.test(homeWxss));
  ok('数字统一贴底对齐，选中抬高后不跟邻居错行',
    /[.]book-tab \{[^}]*padding-bottom: 12rpx/.test(homeWxss)
      && /[.]book-tab[.]is-active \{[^}]*padding-bottom: 12rpx/.test(homeWxss));
  ok('书页内不再重复放级别行',
    homeWxml.indexOf('class="levels"') < 0 && homeWxss.indexOf('.levels__item') < 0);
  ok('舌片与开始测试都在同一张词书卡内',
    homeWxml.indexOf('class="book-tabs"') < homeWxml.indexOf('bindtap="goQuiz"')
      && homeWxml.indexOf('bindtap="goQuiz"') < homeWxml.indexOf('class="task"'));
  ok('学词页读取 ids 并进入星云模式',
    wordPageJs.indexOf('options.ids') > 0 && wordPageJs.indexOf('params.ids') > 0
    && wordPageJs.indexOf('cloudMode') > 0);
  ok('回到前台重取仍带 ids（不会退回整级全量）',
    /onShow\(\)[\s\S]{0,1600}this\.loadWords\(this\.data\.activeLevel, '', this\.cloudIds\)/.test(wordPageJs));
  ok('星云模式隐藏级别切换与已掌握入口',
    wordPageWxml.indexOf('wx:if="{{cloudMode && !previewMode}}"') > 0
    && wordPageWxml.indexOf('wx:if="{{!cloudMode}}" class="mastered-fab"') > 0);
  ok('星云模式拦截切级 / 搜索 / 听力 / 已掌握',
    (wordPageJs.split('this.data.cloudMode').length - 1) >= 4
      && wordPageJs.indexOf('if (this.data.cloudMode && !this.data.previewMode)') > 0);

  ok('命中区按文字包围盒记录', globeJs.indexOf('w: tw, h: size') > 0 && globeJs.indexOf('measureText') > 0);
  ok('触摸结束按包围盒判定', globeJs.indexOf('Math.abs(startX - p.x) - p.w / 2') > 0);
  ok('长按不动仍算点击（去掉 500ms 判定）', globeJs.indexOf('Date.now() - startTime > 500') < 0);

  // v1.9.40 星云改星座：无外框、词间连线、浮动加强
  ok('不再绘制十二面体棱线（外边框）', globeJs.indexOf('GEO.edges.forEach') < 0);
  ok('不再绘制中心放射线', globeJs.indexOf('moveTo(cx, cy)') < 0);
  ok('不再绘制顶点圆点', globeJs.indexOf('1.6 * p.s') < 0);
  ok('连线改为词与词之间（buildLinks）',
    globeJs.indexOf('function buildLinks') > 0 && globeJs.indexOf('links = buildLinks(slots).links') > 0);
  ok('主链用 2-opt 拉直，仍是开放路径', globeJs.indexOf('2-opt') > 0
    && globeJs.indexOf('i === 0 && j === path.length - 1') > 0);
  ok('浮动幅度与频率已加强',
    globeJs.indexOf('amp: 7 + (i % 3) * 2.8') > 0 && globeJs.indexOf('speed: 1.3 + (i % 4) * 0.25') > 0);
  ok('浮动端点跟随（先算词位置再画线）',
    globeJs.indexOf('const pos = {}') > 0
      && globeJs.indexOf('const pos = {}') < globeJs.indexOf('links.forEach'));

  ok('卡片含学词页的信息块',
    cardWxml.indexOf('model.stateText') > 0 && cardWxml.indexOf('model.reviewText') > 0
    && cardWxml.indexOf('card__grid') > 0 && cardWxml.indexOf('model.rootParts') > 0
    && cardWxml.indexOf('model.sentence.hit') > 0);

  // 行为：文字左端 / 中心 / 右端都命中同一个词；拖动不触发
  const { createGlobe } = require(path.join(ROOT, 'utils', 'globe.js'));
  const ctx2 = {
    setTransform() {}, scale() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, arc() {}, fill() {}, fillText() {}, strokeText() {},
    measureText(t) { return { width: String(t).length * 9 }; },
    save() {}, restore() {}
  };
  const canvas2 = {
    width: 0,
    height: 0,
    getContext() { return ctx2; },
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {}
  };
  const picked = [];
  const g2 = createGlobe({
    canvas: canvas2, width: 360, height: 400, dpr: 2,
    words: [
      { id: 'W1', word: 'apple', primary: true },
      { id: 'W2', word: 'environment', primary: false },
      { id: 'W3', word: 'cat', primary: false }
    ],
    onSelect: (id) => picked.push(id)
  });
  g2.mount([
    { id: 'W1', word: 'apple', primary: true },
    { id: 'W2', word: 'environment', primary: false },
    { id: 'W3', word: 'cat', primary: false }
  ]);
  g2.render(1000);
  const hs = g2.getHits();
  eq('三个词都记录命中框', hs.length, 3);
  ok('长单词的命中框比短词宽', hs.find((h) => h.id === 'W2').w > hs.find((h) => h.id === 'W3').w);

  const tgt = hs.find((h) => h.id === 'W2');
  const tapAt = (x, y) => {
    picked.length = 0;
    g2.onTouchStart({ touches: [{ x, y }] });
    g2.onTouchEnd({});
    return picked[0] || '';
  };
  eq('点词左端命中', tapAt(tgt.x - tgt.w / 2 + 2, tgt.y), 'W2');
  eq('点词中心命中', tapAt(tgt.x, tgt.y), 'W2');
  eq('点词右端命中', tapAt(tgt.x + tgt.w / 2 - 2, tgt.y), 'W2');
  eq('点词上缘命中', tapAt(tgt.x, tgt.y - tgt.h / 2 + 2), 'W2');

  picked.length = 0;
  g2.onTouchStart({ touches: [{ x: tgt.x, y: tgt.y }] });
  g2.onTouchMove({ touches: [{ x: tgt.x + 40, y: tgt.y }] });
  g2.onTouchEnd({});
  eq('拖动手势不触发选词', picked.length, 0);

  // 星座拓扑 + 浮动幅度（v1.9.40）
  const many = [];
  for (let i = 0; i < 9; i += 1) many.push({ id: 'N' + i, word: 'word' + i });
  const g3 = createGlobe({ canvas: canvas2, width: 360, height: 400, dpr: 2, words: many });
  g3.mount(many);
  const lk = g3.getLinks();
  const mainL = lk.filter((l) => !l.branch);
  const branchL = lk.filter((l) => l.branch);
  eq('主链边数 = 词数 - 1（一条线贯穿全部单词）', mainL.length, many.length - 1);
  ok('另有若干分叉线路', branchL.length >= 1 && branchL.length <= 3, '分叉 ' + branchL.length);

  const deg = {};
  mainL.forEach((l) => {
    deg[l.a] = (deg[l.a] || 0) + 1;
    deg[l.b] = (deg[l.b] || 0) + 1;
  });
  eq('主链是开放路径（两个端点，未闭合成环）',
    Object.keys(deg).filter((k) => deg[k] === 1).length, 2);
  eq('主链覆盖全部单词', Object.keys(deg).length, many.length);

  g3.render(2000);
  const f1 = {};
  g3.getHits().forEach((h) => { f1[h.id] = { x: h.x, y: h.y }; });
  const nd = g3.getNodes();
  ok('连线端点就是单词的浮动坐标', lk.every((l) => {
    const a = nd.find((n) => n.vi === l.a);
    const b = nd.find((n) => n.vi === l.b);
    return a && b && Number.isFinite(a.py) && Number.isFinite(b.py);
  }));

  g3.render(3200);
  const f2 = {};
  g3.getHits().forEach((h) => { f2[h.id] = { x: h.x, y: h.y }; });
  let maxDy = 0;
  let maxDx = 0;
  Object.keys(f1).forEach((id) => {
    maxDy = Math.max(maxDy, Math.abs(f2[id].y - f1[id].y));
    maxDx = Math.max(maxDx, Math.abs(f2[id].x - f1[id].x));
  });
  ok('1.2s 内上下位移肉眼可辨（> 5px）', maxDy > 5, 'dy=' + maxDy.toFixed(1));
  ok('浮动以纵向为主', maxDy > maxDx * 3, 'dy=' + maxDy.toFixed(1) + ' dx=' + maxDx.toFixed(1));

  console.log('\n【L】首页等级切换与「继续上次测试」');
  ok('开始测试用选中等级，而不是学生当前级别',
    /goQuiz\(\)[\s\S]{0,260}this\.data\.activeLevel/.test(homeJs)
    && homeJs.indexOf('this.data.stats.level') < 0 || /goQuiz\(\)[\s\S]{0,300}Number\(this\.data\.activeLevel\)/.test(homeJs));
  ok('切换等级同时记住选择并重取星云词',
    /onTapLevel\(e\)[\s\S]{0,700}selectedLevel: level/.test(homeJs)
    && /onTapLevel\(e\)[\s\S]{0,900}this\.loadCloud\(level\)/.test(homeJs));
  ok('按钮状态按等级从 quizByLevel 取', homeJs.indexOf('pickQuiz(level)') > 0
    && (homeJs.match(/pickQuiz\(/g) || []).length >= 3);
  ok('重新拉首页数据时带上选中等级',
    /load\(\)[\s\S]{0,160}getHome\(lv \? \{ level: lv \} : \{\}\)/.test(homeJs));
  ok('回到前台不会把选中等级重置成学生级别',
    /keepLevel[\s\S]{0,200}activeLevel/.test(homeJs) && homeJs.indexOf('selectedLevel: activeLevel') > 0);
  ok('按钮副标题显示当前卡片等级', homeWxml.indexOf("currentBook.level + ' 级") > 0);
  ok('quiz 页恢复会话时带等级', quizJs.indexOf('api.quizResume({ level })') > 0);
  ok('会话自愈也按当前等级', quizJs.indexOf('api.quizResume({ level: this.data.level })') > 0);

  // 行为：切到 4 级后，按钮状态与跳转都跟着 4 级
  const homePage = loadPage('pages/home/home.js', {
    getHome: () => Promise.resolve({
      code: 0,
      data: { cloudWords: [{ id: 'W061', word: 'achievement', level: 4 }], cloudTip: '', cloudLevel: 4 }
    })
  });
  homePage.data.books = [
    { level: 3, title: 'PEP 三', locked: false },
    { level: 4, title: 'PEP 四', locked: false }
  ];
  homePage.data.activeLevel = 3;
  homePage.data.selectedLevel = 3;
  homePage.data.quizByLevel = [
    { level: 3, done: 8, total: 30 },
    { level: 4, done: 2, total: 15 }
  ];
  homePage.data.quiz = homePage.pickQuiz(3);
  eq('切等级前按钮是 3 级的进度', homePage.data.quiz.done, 8);

  homePage.onTapLevel({ currentTarget: { dataset: { level: 4 } } });
  eq('切到 4 级后 activeLevel 更新', homePage.data.activeLevel, 4);
  eq('切换后记住选择', homePage.data.selectedLevel, 4);
  eq('卡片换成 4 级', homePage.data.currentBook.level, 4);
  eq('按钮改成 4 级的进度（不再显示 3 级残留）', homePage.data.quiz.done, 2);

  let lvNavUrl = '';
  let lvModalTitle = '';
  global.wx.navigateTo = (o) => { lvNavUrl = o.url; };
  global.wx.showModal = (o) => { lvModalTitle = o.title; o.success({ confirm: true }); };
  homePage.goQuiz();
  eq('继续时弹出该等级的确认', lvModalTitle, '继续上次测试');
  ok('跳转地址带 4 级', lvNavUrl.indexOf('level=4') > 0, lvNavUrl);

  // 该等级没有进行中测试：直接开新的一轮
  homePage.data.quiz = null;
  homePage.data.quizByLevel = homePage.data.quizByLevel.filter((q) => q.level !== 4);
  lvNavUrl = '';
  lvModalTitle = '';
  homePage.goQuiz();
  eq('没有进度时不弹确认', lvModalTitle, '');
  ok('直接进入 4 级新测', lvNavUrl.indexOf('level=4') > 0 && lvNavUrl.indexOf('resume') < 0, lvNavUrl);

  /* -------------------- M 选项长按看提示（v1.9.23） -------------------- */
  console.log('\n【M】选项长按看提示');

  const questionSvc = require(path.join(ROOT, 'services', 'question.js'));
  const wordsMock = require(path.join(ROOT, 'mock', 'words.js')).WORDS.filter((w) => w.status === 1);
  const w1 = wordsMock[0];
  const pool = wordsMock.slice(0, 8);

  const q1 = questionSvc.buildQuestion(w1, pool, 1, 1);
  const q1Right = q1.options.filter((o) => o.id === q1.answer)[0];
  ok('中→英的每个选项都带 en / cn 两面',
    q1.options.every((o) => o.en && o.cn), JSON.stringify(q1.options[0]));
  eq('中→英正确选项的中文就是题面的中文', q1Right.cn, q1.cn);
  ok('中→英干扰项的中文与文本不同（长按才有意义）',
    q1.options.filter((o) => o.id !== q1.answer).every((o) => o.cn !== o.text));

  const q4 = questionSvc.buildQuestion(w1, pool, 4, 2);
  const q4Right = q4.options.filter((o) => o.id === q4.answer)[0];
  ok('英→中的每个选项都带 en / cn 两面', q4.options.every((o) => o.en && o.cn));
  eq('英→中正确选项的英文就是题面的单词', q4Right.en, q4.word);

  const listenQt = questionSvc.buildListenSet(require(path.join(ROOT, 'mock', 'listen.js')).ITEMS)[0];
  ok('听音题选项尽量补上另一面（能对上词库的）',
    listenQt.options.some((o) => o.en && o.cn), JSON.stringify(listenQt.options));

  const stripSrc = fs.readFileSync(path.join(ROOT, 'services', 'api.js'), 'utf8');
  ok('下发题目保留选项的 en / cn（长按提示的数据来源）',
    stripSrc.indexOf('en: o.en || \'\'') > 0 && stripSrc.indexOf('cn: o.cn || \'\'') > 0);

  const panelFile = path.join(ROOT, 'components', 'answer-panel', 'answer-panel.js');
  let panelCfg = null;
  global.Component = (cfg) => {
    panelCfg = cfg;
  };
  delete require.cache[require.resolve(panelFile)];
  require(panelFile);
  ok('答题面板可加载且带长按处理方法',
    !!panelCfg && typeof panelCfg.methods.onPressStart === 'function'
      && typeof panelCfg.methods.onPressEnd === 'function');

  function makePanel(q) {
    const inst = {
      data: {
        selected: '', text: '', letters: [], opts: [], hintId: '', hasHint: false, locked: false,
        tiles: [], slots: [], picked: []
      },
      events: [],
      triggerEvent(name, detail) {
        this.events.push({ name, detail });
      },
      setData(patch) {
        Object.assign(this.data, patch);
      }
    };
    ['pick', 'onPressStart', 'onPressMove', 'onPressEnd', '_faceOf', '_cancelTimer', '_resetPress',
      'pickTile', 'backspace', 'submitSpell', '_spellOf']
      .forEach((m) => {
        inst[m] = panelCfg.methods[m].bind(inst);
      });
    panelCfg.observers.question.call(inst, q);
    return inst;
  }

  const p1 = makePanel(q1);
  eq('选项装饰后数量一致', p1.data.opts.length, 4);
  ok('英文选项的长按提示是中文', p1.data.opts[0].hint === q1.options[0].cn && p1.data.opts[0].hintIsCn === true,
    JSON.stringify(p1.data.opts[0]));
  eq('有可对照内容时显示长按提示引导', p1.data.hasHint, true);

  const p4 = makePanel(q4);
  ok('中文选项的长按提示是英文',
    p4.data.opts[0].hint === q4.options[0].en && p4.data.opts[0].hintIsCn === false,
    JSON.stringify(p4.data.opts[0]));

  const noFace = makePanel({ type: 1, options: [{ id: 'o1', text: '7', letter: 'A', en: '', cn: '' }] });
  eq('无对照内容的选项不挂提示', noFace.data.hasHint, false);
  eq('无提示的选项不拦截长按', noFace._faceOf('o1'), null);

  // 计时器用桩替换：按下 → 到时 → 松手，全流程可断言
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;
  let pressCb = null;
  global.setTimeout = (fn) => {
    pressCb = fn;
    return 1;
  };
  global.clearTimeout = () => {};

  const target = p1.data.opts[1];
  p1.onPressStart({ currentTarget: { dataset: { id: target.id } }, touches: [{ clientX: 10, clientY: 10 }] });
  ok('按下即开始计时（不等原生 350ms）', !!pressCb);
  eq('计时未到时框内还是原文', p1.data.hintId, '');
  pressCb();
  eq('到时后在该选项框内显示提示', p1.data.hintId, target.id);

  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;

  p1.onPressEnd();
  eq('松手后恢复原显示', p1.data.hintId, '');
  p1.pick({ currentTarget: { dataset: { id: target.id } } });
  eq('长按松手补的那次 tap 不当作选择', p1.events.length, 0);
  eq('也不留下选中态', p1.data.selected, '');

  p1.pick({ currentTarget: { dataset: { id: target.id } } });
  eq('普通点击仍照常作答', p1.events.length, 1);
  eq('普通点击带上选项 id', p1.events[0].detail.answer, target.id);

  // 滑动（列表滚动）时撤掉计时器，不在滚动中途闪提示
  let movedCb = null;
  global.setTimeout = (fn) => {
    movedCb = fn;
    return 2;
  };
  global.clearTimeout = () => { movedCb = null; };
  p1.onPressStart({ currentTarget: { dataset: { id: target.id } }, touches: [{ clientX: 10, clientY: 10 }] });
  p1.onPressMove({ touches: [{ clientX: 10, clientY: 60 }] });
  eq('手指滑动后不再触发提示', movedCb, null);
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;

  // 换题要复位，避免上一题的提示串到下一题
  p1.setData({ hintId: target.id });
  panelCfg.observers.question.call(p1, q4);
  eq('换题清掉残留的提示态', p1.data.hintId, '');

  const panelWxmlM = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxml'), 'utf8');
  const panelWxssM = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxss'), 'utf8');
  ok('选项同时接了 tap 与长按触摸事件',
    panelWxmlM.indexOf('bindtap="pick"') > 0
      && panelWxmlM.indexOf('bindtouchstart="onPressStart"') > 0
      && panelWxmlM.indexOf('bindtouchend="onPressEnd"') > 0
      && panelWxmlM.indexOf('bindtouchcancel="onPressEnd"') > 0);
  ok('提示是在选项框内部替换文字（不弹窗、不跳转）',
    panelWxmlM.indexOf("hintId === item.id ? item.hint : item.text") > 0
      && panelWxmlM.indexOf('wx.showModal') < 0 && panelWxmlM.indexOf('navigateTo') < 0);
  ok('长按态有独立的视觉反馈', panelWxssM.indexOf('.option.is-hint') > 0
    && panelWxssM.indexOf('.option__text--hint') > 0);
  ok('给出了长按提示的引导文案', panelWxmlM.indexOf('按住选项可看中文 / 英文') > 0);

  /* -------------------- N 我的词库：级别筛选与字母排序（v1.9.24） -------------------- */
  console.log('\n【N】我的词库：级别筛选与字母排序');

  const libApi = require(path.join(ROOT, 'services', 'api.js'));
  const libCalls = [];
  const libWords = [
    { id: 'W1', word: 'banana', level: 2, status: 1 },
    { id: 'W2', word: 'apple', level: 1, status: 1 },
    { id: 'W3', word: 'cherry', level: 1, status: 0 },
    { id: 'W4', word: 'date', level: 3, status: 1 }
  ];
  libApi.listAllWords = (payload) => {
    libCalls.push(payload || {});
    const p = payload || {};
    const levelCounts = [1, 2, 3].map((lv) => ({
      level: lv,
      count: libWords.filter((w) => w.level === lv).length
    }));
    let list = libWords.filter((w) => !p.level || w.level === p.level);
    if (p.sort === 'alpha-asc') list = list.slice().sort((a, b) => (a.word < b.word ? -1 : 1));
    if (p.sort === 'alpha-desc') list = list.slice().sort((a, b) => (a.word > b.word ? -1 : 1));
    return Promise.resolve({
      code: 0,
      data: {
        list,
        total: list.length,
        levelTotal: libWords.length,
        levelCounts,
        sort: p.sort || '',
        pending: 1,
        published: 3
      }
    });
  };

  const lib2 = loadPage('pages/library/library.js', {});
  lib2.data.tab = 'mine';
  lib2.onLoad();
  lib2.load();
  await flush();
  eq('默认不带级别与排序', libCalls[libCalls.length - 1].level, 0);
  eq('默认排序为空', libCalls[libCalls.length - 1].sort, '');
  eq('级别胶囊按服务端计数渲染', lib2.data.levelOptions.length, 3);
  eq('「全部」显示当前总数', lib2.data.levelTotal, 4);
  eq('列表初次装载', lib2.data.list.length, 4);

  const before = libCalls.length;
  lib2.pickMineLevel({ currentTarget: { dataset: { level: 1 } } });
  await flush();
  eq('点级别立刻重新拉列表', libCalls.length, before + 1);
  eq('请求带上级别', libCalls[libCalls.length - 1].level, 1);
  eq('选中态记在 levelKey', lib2.data.levelKey, 1);
  eq('列表只剩该级别', lib2.data.list.every((w) => w.level === 1), true);
  eq('列表条数随之更新', lib2.data.total, 2);

  lib2.pickMineSort({ currentTarget: { dataset: { sort: 'alpha-desc' } } });
  await flush();
  eq('排序与筛选同时生效（请求两个参数都在）',
    libCalls[libCalls.length - 1].level === 1 && libCalls[libCalls.length - 1].sort === 'alpha-desc', true);
  eq('倒序结果正确', lib2.data.list.map((w) => w.word).join(','), 'cherry,apple');
  eq('排序态记在 sort', lib2.data.sort, 'alpha-desc');

  lib2.pickMineSort({ currentTarget: { dataset: { sort: 'alpha-desc' } } });
  await flush();
  eq('再点已选方向 = 恢复默认顺序', lib2.data.sort, '');
  eq('恢复默认后请求不再带排序', libCalls[libCalls.length - 1].sort, '');
  eq('恢复默认后仍保持级别筛选', libCalls[libCalls.length - 1].level, 1);

  lib2.pickMineLevel({ currentTarget: { dataset: { level: 1 } } });
  await flush();
  eq('再点已选级别 = 回到全部', lib2.data.levelKey, 0);
  eq('回到全部时不再带级别', libCalls[libCalls.length - 1].level, 0);
  eq('回到全部后列表恢复', lib2.data.list.length, 4);

  const mineWxml = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxml'), 'utf8');
  const mineWxss = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.wxss'), 'utf8');
  const mineSrc = fs.readFileSync(path.join(ROOT, 'pages', 'library', 'library.js'), 'utf8');
  const mineApiSrc = fs.readFileSync(path.join(ROOT, 'services', 'api.js'), 'utf8');
  ok('我的词库有级别筛选行与排序行',
    mineWxml.indexOf('data-level="{{item.level}}"') > 0
      && mineWxml.indexOf('bindtap="pickMineLevel"') > 0
      && mineWxml.indexOf('data-sort="alpha-asc"') > 0 && mineWxml.indexOf('data-sort="alpha-desc"') > 0);
  ok('排序行显示当前结果数', mineWxml.indexOf('{{total}} 个词') > 0);
  ok('切筛选/排序后调用 load() 刷新', mineSrc.indexOf("this.setData({ levelKey: next }, () => this.load())") > 0
    && mineSrc.indexOf("this.setData({ sort: next }, () => this.load())") > 0);
  ok('筛选排序参数随请求下发', mineSrc.indexOf('level: this.data.levelKey') > 0
    && mineSrc.indexOf('sort: this.data.sort') > 0);
  ok('接口支持 level + sort 组合并返回级别计数',
    apiSrc.indexOf("const { keyword, level, status, sort } = payload") > 0
      && mineApiSrc.indexOf('levelCounts') > 0 && mineApiSrc.indexOf("sort === 'alpha-asc'") > 0);
  ok('排序行与结果数有独立样式', mineWxss.indexOf('.frow__sum') > 0 && mineWxss.indexOf('.fchip--plain') > 0);

  /* -------------------- O 学词页：查词浮层里的筛选（v1.9.25） -------------------- */
  console.log('\n【O】学词页：查词筛选只作用于搜索结果，与列表 / 预览互不影响');

  const wApi = require(path.join(ROOT, 'services', 'api.js'));
  const wCalls = [];
  const wSearchCalls = [];
  const wWords = [
    { id: 'W1', word: 'apple', cn: '苹果', level: 3, freq: 'high', state: 0, pos: 'n.', us: '/ˈæp.əl/', unit: '三上 U1', stateText: '未学习', stateTag: 'mute' },
    { id: 'W2', word: 'banana', cn: '香蕉', level: 3, freq: 'mid', state: 1, pos: 'n.', us: '/bəˈnɑː.nə/', unit: '三上 U2', stateText: '学习中', stateTag: 'primary' },
    { id: 'W3', word: 'cherry', cn: '樱桃', level: 3, freq: 'high', state: 2, pos: 'n.', us: '/ˈtʃer.i/', unit: '三上 U3', stateText: '待复习', stateTag: 'warn' },
    { id: 'W4', word: 'date', cn: '枣', level: 3, freq: 'low', state: 2, pos: 'n.', us: '/deɪt/', unit: '三上 U4', stateText: '待复习', stateTag: 'warn' },
    { id: 'W5', word: 'egg', cn: '鸡蛋', level: 3, freq: 'mid', state: 3, pos: 'n.', us: '/eɡ/', unit: '三上 U5', stateText: '已掌握', stateTag: 'success' }
  ];
  wApi.getWordBooks = () => Promise.resolve({ code: 0, data: [] });
  wApi.touchWord = () => Promise.resolve({ code: 0 });
  wApi.listMasteredWords = () => Promise.resolve({ code: 0, data: { list: [], total: 0 } });
  wApi.listWords = (p) => {
    wCalls.push(p || {});
    return Promise.resolve({
      code: 0,
      data: {
        list: wWords,
        total: wWords.length,
        scoped: false,
        masteredTotal: 1
      }
    });
  };
  wApi.previewWords = (p) => {
    const q = p || {};
    const list = q.level ? wWords.filter((w) => w.level === q.level) : wWords;
    return Promise.resolve({
      code: 0,
      data: { list, total: list.length, levelTotal: wWords.length, levelCounts: [{ level: 3, count: 5 }], sort: '' }
    });
  };
  wApi.searchWords = (p) => {
    const q = p || {};
    wSearchCalls.push(q);
    const matched = wWords.filter((w) => w.word.indexOf(q.keyword) >= 0 || w.cn.indexOf(q.keyword) >= 0);
    const counts = { all: matched.length, learn: 0, review: 0, mastered: 0, high: 0, mid: 0, low: 0 };
    matched.forEach((w) => {
      if (w.state === 3) counts.mastered += 1;
      else if (w.state === 2) counts.review += 1;
      else counts.learn += 1;
      counts[w.freq] += 1;
    });
    let list = matched;
    if (q.state === 'learn') list = list.filter((w) => w.state <= 1);
    if (q.state === 'review') list = list.filter((w) => w.state === 2);
    if (q.state === 'mastered') list = list.filter((w) => w.state === 3);
    if (q.freq) list = list.filter((w) => w.freq === q.freq);
    return Promise.resolve({
      code: 0,
      data: {
        list,
        total: list.length,
        baseTotal: matched.length,
        filterCounts: counts,
        appliedFilters: { state: q.state || '', freq: q.freq || '' },
        keyword: q.keyword
      }
    });
  };

  const wpage = loadPage('pages/word/word.js', {});
  wpage.onLoad({ level: 3 });
  await flush();
  eq('学词页按级别装载', wpage.data.list.length, 5);
  eq('列表不再携带筛选计数', wpage.data.stateChips.length, 0);
  eq('列表请求不带状态筛选', wCalls[0].state, undefined);

  wpage.openSearch();
  eq('搜索浮层打开', wpage.data.searchVisible, true);
  eq('打开时浮层内筛选为空', wpage.data.filterState + '/' + wpage.data.filterFreq, '/');

  wpage.onSearchInput({ detail: { value: 'a' } });
  await new Promise((r) => setTimeout(r, 320));
  eq('输入即搜（不带筛选）', wSearchCalls[wSearchCalls.length - 1].keyword, 'a');
  eq('搜到 3 条', wpage.data.results.length, 3);
  eq('结果基数是这批结果', wpage.data.resultBaseTotal, 3);
  eq('状态胶囊按结果计数', wpage.data.stateChips[1].count, 2);
  eq('待复习计数', wpage.data.stateChips[2].count, 1);
  eq('已掌握计数为 0', wpage.data.stateChips[3].count, 0);

  const listCallsBefore = wCalls.length;
  wpage.pickFilterState({ currentTarget: { dataset: { key: 'review' } } });
  await flush();
  eq('筛选条件带进查词请求', wSearchCalls[wSearchCalls.length - 1].state, 'review');
  eq('结果只剩待复习', wpage.data.results.map((w) => w.id).join(','), 'W4');
  eq('汇总条数按结果算', wpage.data.resultTotal, 1);
  eq('筛选不再重拉学词列表', wCalls.length, listCallsBefore);
  eq('卡片列表未被筛选', wpage.data.list.length, 5);
  eq('面板保持打开', wpage.data.searchVisible, true);

  wpage.pickFilterFreq({ currentTarget: { dataset: { key: 'low' } } });
  await flush();
  eq('两个条件可叠加',
    wSearchCalls[wSearchCalls.length - 1].state + '/' + wSearchCalls[wSearchCalls.length - 1].freq, 'review/low');
  eq('叠加后仍只有一条', wpage.data.resultTotal, 1);

  wpage.pickFilterFreq({ currentTarget: { dataset: { key: 'low' } } });
  await flush();
  eq('再点已选词频 = 取消该条件', wpage.data.filterFreq, '');
  eq('取消后请求不带词频', wSearchCalls[wSearchCalls.length - 1].freq, '');
  eq('状态条件仍保留', wSearchCalls[wSearchCalls.length - 1].state, 'review');

  wpage.clearFilters();
  await flush();
  eq('清除筛选后回到全部结果', wpage.data.filterState + '/' + wpage.data.filterFreq, '/');
  eq('结果恢复 3 条', wpage.data.resultTotal, 3);

  // 清空关键词 = 没有结果可筛，筛选一并复位
  wpage.pickFilterState({ currentTarget: { dataset: { key: 'mastered' } } });
  await flush();
  wpage.onSearchInput({ detail: { value: '' } });
  eq('清空关键词后筛选复位', wpage.data.filterState + '/' + wpage.data.filterFreq, '/');
  eq('结果清空', wpage.data.results.length, 0);

  // 预览与查词互不影响：查词筛选不改变预览级别与词表
  wpage.togglePreview();
  await flush();
  const pvLevelBefore = wpage.data.previewLevel;
  const pvTotalBefore = wpage.data.previewTotal;
  const pvIdsBefore = wpage.data.previewList.map((w) => w.id).join(',');
  wpage.openSearch();
  wpage.onSearchInput({ detail: { value: 'a' } });
  await new Promise((r) => setTimeout(r, 320));
  wpage.pickFilterState({ currentTarget: { dataset: { key: 'review' } } });
  await flush();
  eq('查词筛选不影响预览级别', wpage.data.previewLevel, pvLevelBefore);
  eq('查词筛选不影响预览条数', wpage.data.previewTotal, pvTotalBefore);
  eq('查词筛选不影响预览词表', wpage.data.previewList.map((w) => w.id).join(','), pvIdsBefore);
  eq('预览态仍然保持', wpage.data.previewMode, true);
  wpage.closeSearch();
  eq('关闭查词后筛选清空', wpage.data.filterState + '/' + wpage.data.filterFreq, '/');
  eq('关闭查词不退出预览', wpage.data.previewMode, true);
  wpage.togglePreview();
  eq('回到卡片列表仍完整', wpage.data.list.length, 5);

  const wfWxml = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxml'), 'utf8');
  const wfWxss = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxss'), 'utf8');
  const wfJs = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.js'), 'utf8');
  ok('筛选控件在查词浮层内部',
    wfWxml.indexOf('title="查词"') > 0
      && wfWxml.indexOf('bindtap="pickFilterState"') > 0
      && wfWxml.indexOf('bindtap="pickFilterFreq"') > 0);
  ok('筛选只在有搜索结果时出现',
    wfWxml.indexOf('wx:if="{{keyword && !searching && resultBaseTotal}}"') > 0);
  ok('汇总行按「结果」计数', wfWxml.indexOf("'已筛选 ' + resultTotal + ' / ' + resultBaseTotal + ' 条结果'") > 0);
  ok('筛选清空时有明确说明与入口',
    wfWxml.indexOf('没有符合筛选条件的结果') > 0 && wfWxml.indexOf('catchtap="clearFilters"') > 0);
  ok('卡片空态不再挂筛选入口',
    wfWxml.indexOf('openFilter') < 0 && wfWxml.indexOf('本级词库还在准备中') > 0);
  ok('搜索按钮不再有「列表被筛过」的角标',
    wfWxml.indexOf('has-filter') < 0 && wfWxss.indexOf('.search-trigger.has-filter') < 0);
  ok('浮层筛选只重查结果，不碰 loadWords',
    wfJs.indexOf('this.runSearch()') > 0
      && wfJs.indexOf('this.setData({ filterState: next }, () => this.runSearch())') > 0
      && wfJs.indexOf('this.setData({ filterFreq: next }, () => this.runSearch())') > 0);
  ok('关闭浮层即清空关键词与筛选', wfJs.indexOf('resetSearchState()') > 0
    && wfJs.indexOf('this.resetSearchState();') > 0);
  ok('查词请求带浮层内筛选参数',
    wfJs.indexOf('state: this.data.filterState') > 0 && wfJs.indexOf('freq: this.data.filterFreq') > 0);
  ok('不再自动弹键盘（否则挡住筛选条）', wfWxml.indexOf('focus="{{searchVisible}}"') < 0);

  /* -------------------- P 一键掌握：并发与即时反馈（v1.9.26） -------------------- */
  console.log('\n【P】一键掌握：并发、即时反馈与不复活');

  const pApi = require(path.join(ROOT, 'services', 'api.js'));
  const pCalls = [];
  const pPending = [];
  pApi.masterWord = (p) => {
    pCalls.push(p.wordId);
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    pPending.push({ wordId: p.wordId, resolve, reject });
    return promise;
  };
  const pQs = [];
  ['WA', 'WB', 'WC', 'WD'].forEach((wid, wi) => {
    [1, 2, 3].forEach((st) => pQs.push({
      id: wid + st, wordId: wid, word: 'w' + wi, type: 2, stage: st,
      stem: '', cn: '', hint: '', options: []
    }));
  });
  pApi.quizResume = () => Promise.resolve({
    code: 0,
    data: { session: { sessionId: 'SP', questions: pQs, summary: {} } }
  });
  pApi.quizFinish = () => Promise.resolve({ code: 0, data: {} });

  const pq = loadPage('pages/quiz/quiz.js', {});
  pq.setup('SP', pQs, null, '');
  eq('起始题是第一个词', pq.data.q.wordId, 'WA');

  const pToasts = [];
  const savedPToast = global.wx.showToast;
  global.wx.showToast = (o) => pToasts.push(o && o.title);

  pq.onMaster();
  eq('确认层锁定当前词', pq.data.masterWordId, 'WA');
  pq.confirmMaster();
  eq('确认后立刻换到下一个词（不等网络）', pq.data.q.wordId, 'WB');
  eq('请求已发出', pCalls.length, 1);
  eq('新题的按钮不处于处理中（可继续点）', pq.data.mastering, false);

  pq.confirmMaster();
  eq('同一个词重复确认不会再发一次请求', pCalls.length, 1);

  pq.onMaster();
  pq.confirmMaster();
  eq('连续掌握第二个词也立即生效', pq.data.q.wordId, 'WC');
  eq('两个词的请求同时在飞', pCalls.length, 2);

  pPending[0].resolve({ code: 0, data: { word: 'w0', removed: 3 } });
  pPending[1].resolve({ code: 0, data: { word: 'w1', removed: 3 } });
  await flush();
  eq('回包不会把已掌握的词拉回来', pq.data.q.wordId, 'WC');

  pq.resyncSession();
  await flush();
  const pQueue = JSON.stringify((pq.flow.state && pq.flow.state.queue) || []);
  ok('与服务端同步时会过滤已掌握的词', pQueue.indexOf('WA') < 0 && pQueue.indexOf('WB') < 0, pQueue);

  pq.onMaster();
  pq.confirmMaster();
  eq('第三个词也立即生效', pq.data.q.wordId, 'WD');
  pPending[2].reject(new Error('boom'));
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  eq('掌握失败后该词回到题目里', pq.data.q.wordId, 'WC');
  ok('失败有明确提示', pToasts.length > 0, pToasts.join('/'));
  eq('失败后按钮复位', pq.data.mastering, false);

  global.wx.showToast = savedPToast;

  /* -------------------- Q 全部掌握后的结算（v1.9.27） -------------------- */
  console.log('\n【Q】全部掌握后：结算排队与空会话');

  const qApi = require(path.join(ROOT, 'services', 'api.js'));
  const qMasterCalls = [];
  const qPending = [];
  qApi.masterWord = (p) => {
    qMasterCalls.push(p.wordId);
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    qPending.push({ wordId: p.wordId, resolve });
    return promise;
  };
  let qFinishCalls = 0;
  qApi.quizFinish = () => {
    qFinishCalls += 1;
    return Promise.resolve({ code: 0, data: { total: 0, answeredCount: 0, rate: 0 } });
  };

  const qQs = [];
  ['QA', 'QB'].forEach((wid, wi) => {
    [1, 2, 3].forEach((st) => qQs.push({
      id: wid + st, wordId: wid, word: 'q' + wi, type: 2, stage: st,
      stem: '', cn: '', hint: '', options: []
    }));
  });

  const qp = loadPage('pages/quiz/quiz.js', {});
  // loadPage 会重建 global.wx，探针必须在它之后挂
  const modalCalls = [];
  const reLaunchUrls = [];
  const redirectUrls = [];
  global.wx.showModal = (o) => { modalCalls.push(o); };
  global.wx.reLaunch = (o) => { reLaunchUrls.push(o.url); };
  global.wx.redirectTo = (o) => { redirectUrls.push(o.url); };
  qp.setup('SQ', qQs, null, '');
  eq('起始题是第一个词', qp.data.q.wordId, 'QA');

  qp.onMaster();
  qp.confirmMaster();
  eq('掌握后立刻换到第二个词', qp.data.q.wordId, 'QB');
  eq('请求已发出', qMasterCalls.length, 1);
  eq('此时还没结算（有掌握请求在飞）', qFinishCalls, 0);

  qp.onMaster();
  qp.confirmMaster();
  eq('第二个词也掌握后题目已做完', qp.flow.info().done, true);
  eq('结算被推迟，不与会话写入并发', qFinishCalls, 0);
  eq('记下待结算标记', qp._finishPending, true);

  qPending[0].resolve({ code: 0, data: { word: 'q0', removed: 3 } });
  qPending[1].resolve({ code: 0, data: { word: 'q1', removed: 3 } });
  await flush();
  eq('掌握请求全部落库后才结算', qFinishCalls, 1);
  eq('0 题结算不跳结果页', redirectUrls.length, 0);
  ok('改为提示「本轮已全部掌握」', modalCalls.length === 1
    && modalCalls[0].title === '本轮已全部掌握', JSON.stringify(modalCalls[0] || {}));
  modalCalls[0].success();
  ok('确认后回首页', reLaunchUrls.indexOf('/pages/home/home') >= 0, reLaunchUrls.join(','));

  // 正常有题的结算仍然走结果页
  qApi.quizFinish = () => Promise.resolve({ code: 0, data: { total: 30, answeredCount: 30, rate: 1 } });
  const qp2 = loadPage('pages/quiz/quiz.js', {});
  global.wx.redirectTo = (o) => { redirectUrls.push(o.url); };
  qp2.setup('SQ2', [{ id: 'X1', wordId: 'WX', word: 'x', type: 2, stage: 1, options: [] }], null, '');
  qp2._answerSeq = 1;
  qp2.finish();
  await flush();
  ok('有题的结算照旧去结果页', redirectUrls.indexOf('/pages/result/result') >= 0, redirectUrls.join(','));

  /* -------------------- R 结果页：正确率与已掌握口径（v1.9.28） -------------------- */
  console.log('\n【R】结果页：双清单与学情报告权限');

  // —— 结果页：不再展示正确率，改为「答错的单词 / 答对的单词」两个清单 ——
  const rp = loadPage('pages/result/result.js', {});
  global.wx.getStorageSync = () => ({
    total: 3, answeredCount: 0, correctCount: 0, wrongCount: 0,
    rate: 0, incomplete: true, durationSec: 60, wrongList: [], correctList: []
  });
  rp.onLoad();
  eq('作答 0 时不再把总数当作答数（不再显示 3 / 3）', rp.data.answered, 0);
  eq('标记为「本轮没有作答」', rp.data.noAnswer, true);
  eq('未作答时不显示已掌握说明', rp.data.masteredSkipped, 0);
  eq('两个清单都是空', rp.data.wrongWords + '/' + rp.data.correctWords, '0/0');
  eq('结果页不再持有正确率字段', rp.data.rate, undefined);

  const rp2 = loadPage('pages/result/result.js', {});
  global.wx.getStorageSync = () => ({
    total: 6, answeredCount: 6, correctCount: 4, wrongCount: 2,
    rate: 0.67, incomplete: false, masteredSkipped: 3, durationSec: 120,
    wrongList: [{ id: 'W1', word: 'apple', cn: '苹果', pos: 'n.', level: 3 }],
    correctList: [
      { id: 'W2', word: 'pear', cn: '梨', pos: 'n.', level: 3 },
      { id: 'W3', word: 'cake', cn: '蛋糕', pos: 'n.', level: 4 }
    ]
  });
  rp2.onLoad();
  eq('部分掌握：作答数照实显示', rp2.data.answered, 6);
  eq('部分掌握：显示被排除的题数', rp2.data.masteredSkipped, 3);
  eq('答错清单条数', rp2.data.wrongWords, 1);
  eq('答对清单条数', rp2.data.correctWords, 2);
  eq('答对清单带单词与级别', rp2.data.correctList[1].word + '/L' + rp2.data.correctList[1].level, 'cake/L4');
  ok('未升级时标题不再提正确率', rp2.data.title === '本轮结果' && rp2.data.desc.indexOf('正确率') < 0,
    rp2.data.title + ' · ' + rp2.data.desc);

  const rw = fs.readFileSync(path.join(ROOT, 'pages', 'result', 'result.wxml'), 'utf8');
  const rj = fs.readFileSync(path.join(ROOT, 'pages', 'result', 'result.js'), 'utf8');
  ok('结果页不再有正确率圆环', rw.indexOf('<ring') < 0 && rw.indexOf('ring__num') < 0
    && rw.indexOf('class="ring') < 0);
  ok('结果页有两个清单标题', rw.indexOf('答错的单词') > 0 && rw.indexOf('答对的单词') > 0);
  ok('两个清单都渲染单词与级别',
    rw.indexOf('wx:for="{{wrongList}}"') > 0 && rw.indexOf('wx:for="{{correctList}}"') > 0
      && rw.indexOf('word-item__lv') > 0);
  ok('清单空态分别说明', rw.indexOf('本轮没有答错的单词') > 0 && rw.indexOf('本轮没有答对的单词') > 0);
  ok('结果页说明「已掌握的词不计入本次清单」', rw.indexOf('因单词已掌握，未计入本次清单') > 0);
  ok('作答数取真实值（不再 || total）', rj.indexOf('const answered = result.answeredCount || 0;') > 0
    && rj.indexOf('answered: result.answeredCount || result.total') < 0);
  ok('结果页不再引用 rate / fmt.percent', rj.indexOf('result.rate') < 0 && rj.indexOf('fmt.percent') < 0);

  // —— 学生端不再有学情报告入口；教师 / 家长保留 ——
  const tabSrc = fs.readFileSync(path.join(ROOT, 'components', 'tab-bar', 'tab-bar.js'), 'utf8');
  const studentTabs = tabSrc.slice(tabSrc.indexOf('1: ['), tabSrc.indexOf('],', tabSrc.indexOf('1: [')));
  ok('学生端底部导航没有「报告」', studentTabs.indexOf('pages/report/report') < 0 && studentTabs.indexOf('错题本') > 0,
    studentTabs.replace(/\s+/g, ' '));
  const parentTabs = tabSrc.slice(tabSrc.indexOf('3: ['), tabSrc.indexOf('];', tabSrc.indexOf('3: [')));
  ok('家长端仍保留「孩子报告」', parentTabs.indexOf('pages/report/report') > 0 && parentTabs.indexOf('孩子报告') > 0);

  // —— 报告页：学生误入时显示无权限，不渲染报告 ——
  const repApi = require(path.join(ROOT, 'services', 'api.js'));
  repApi.getReport = () => Promise.resolve({ code: 3002, message: '学情报告仅教师和家长可查看' });
  const rep = loadPage('pages/report/report.js', {});
  rep.onShow();
  await flush();
  eq('学生误入报告页：标记为无权限', rep.data.forbidden, true);
  eq('不渲染报告数据', rep.data.report, null);
  const repWxml = fs.readFileSync(path.join(ROOT, 'pages', 'report', 'report.wxml'), 'utf8');
  ok('无权限时给出说明与返回入口',
    repWxml.indexOf('学情报告仅教师和家长可查看') > 0 && repWxml.indexOf('bindtap="goHome"') > 0);
  ok('无权限时不渲染内容区与底栏',
    repWxml.indexOf('wx:if="{{!forbidden}}" scroll-y') > 0
      && repWxml.indexOf('wx:if="{{!forbidden}}" role=') > 0);

  /* -------------------- S 学词页：就地预览切换（v1.9.31） -------------------- */
  console.log('\n【S】学词页：就地预览、图标与上下文保持');

  const pvWordJs = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.js'), 'utf8');
  const pvWordWxml = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxml'), 'utf8');
  const pvWordWxss = fs.readFileSync(path.join(ROOT, 'pages', 'word', 'word.wxss'), 'utf8');
  const pvNavWxml = fs.readFileSync(path.join(ROOT, 'components', 'nav-bar', 'nav-bar.wxml'), 'utf8');
  const pvApp = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));

  ok('导航栏提供标题右侧插槽', pvNavWxml.indexOf('<slot name="title-after">') > 0);
  ok('按钮就地在当前页切换预览', pvWordWxml.indexOf('bindtap="togglePreview"') > 0
    && pvWordJs.indexOf('togglePreview()') > 0);
  ok('不再跳转到独立预览页', pvWordJs.indexOf('pages/preview') < 0
    && pvApp.pages.indexOf('pages/preview/preview') < 0);
  ok('按钮无边框', pvWordWxss.indexOf('.preview-btn') > 0 && pvWordWxss.indexOf('border: 0;') > 0);
  ok('预览中按钮有模式提示', pvWordWxss.indexOf('.preview-btn.is-on') > 0
    && pvWordWxml.indexOf("previewMode ? 'is-on'") > 0);
  ok('图标为三行「圆点 + 短条」的列表语义', (pvWordWxml.match(/class="pv-row"/g) || []).length === 3
    && pvWordWxss.indexOf('.pv-row::before') > 0);
  ok('图标颜色跟随 currentColor（换底色不用改图标）',
    pvWordWxss.indexOf('background: currentColor') > 0 && pvWordWxss.indexOf('color: #') > 0);
  ok('图标不使用图片素材 / 旧的双箭头', pvWordWxss.indexOf('url(') < 0
    && pvWordWxss.indexOf('base64') < 0 && pvWordWxss.indexOf('.png') < 0
    && pvWordWxss.indexOf('.pv-arrow') < 0);
  ok('词表与卡片在同一页互斥展示', pvWordWxml.indexOf('wx:if="{{previewMode}}" scroll-y') > 0
    && pvWordWxml.indexOf('wx:if="{{!previewMode && !empty}}"') > 0);
  ok('预览态保留级别条（星云条让位）',
    pvWordWxml.indexOf('wx:if="{{cloudMode && !previewMode}}"') > 0
      && pvWordWxml.indexOf('bindtap="onLevelTap"') > 0
      && pvWordWxml.indexOf('data-level="0"') > 0);
  ok('预览态与空态都隐藏卡片专用工具栏',
    pvWordWxml.indexOf('wx:if="{{!previewMode && !empty}}" class="toolbar"') > 0);

  // —— 页面行为：切换、级别、点词、上下文保持 ——
  const pvApi = require(path.join(ROOT, 'services', 'api.js'));
  const pvPreviewCalls = [];
  const pvListCalls = [];
  const pvWordsByLevel = {
    1: [{ id: 'P1', word: 'apple', cn: '苹果', pos: 'n.', us: '/ˈæp.əl/', uk: '/ˈæp.əl/', en: 'An apple.', level: 1, state: 3, reviewStage: 3, unit: '三上 U1', freqLabel: '高频', stateText: '已掌握', stateTag: 'success' }],
    2: [{ id: 'P3', word: 'cake', cn: '蛋糕', pos: 'n.', us: '/keɪk/', uk: '/keɪk/', en: 'A cake.', level: 2, state: 0, reviewStage: 0, unit: '四上 U1', freqLabel: '低频', stateText: '未学习', stateTag: 'mute' }],
    3: [{ id: 'P2', word: 'bag', cn: '包', pos: 'n.', us: '/bæɡ/', uk: '/bæɡ/', en: 'A bag.', level: 3, state: 2, reviewStage: 1, unit: '五上 U2', freqLabel: '中频', stateText: '待复习', stateTag: 'warn' }]
  };
  pvApi.previewWords = (p) => {
    const q = p || {};
    pvPreviewCalls.push(q);
    const list = q.level
      ? (pvWordsByLevel[q.level] || [])
      : [].concat(pvWordsByLevel[1], pvWordsByLevel[2], pvWordsByLevel[3]);
    return Promise.resolve({
      code: 0,
      data: {
        list,
        total: list.length,
        levelTotal: 3,
        levelCounts: [{ level: 1, count: 1 }, { level: 2, count: 1 }, { level: 3, count: 1 }],
        sort: ''
      }
    });
  };
  pvApi.getWordBooks = () => Promise.resolve({
    code: 0,
    data: [1, 2, 3].map((lv) => ({ level: lv, title: lv + ' 级', locked: false, current: lv === 3 }))
  });
  pvApi.touchWord = () => Promise.resolve({ code: 0 });
  pvApi.listMasteredWords = () => Promise.resolve({ code: 0, data: { list: [], total: 0 } });
  pvApi.listWords = (p) => {
    const q = p || {};
    pvListCalls.push(q);
    const list = pvWordsByLevel[q.level] || pvWordsByLevel[3];
    return Promise.resolve({
      code: 0,
      data: {
        list,
        total: list.length,
        filterCounts: { all: list.length, learn: 1, review: 0, mastered: 0, high: 0, mid: 0, low: 0 },
        baseTotal: list.length,
        scoped: false,
        masteredTotal: 0
      }
    });
  };

  const pvPage = loadPage('pages/word/word.js', {});
  pvPage.onLoad({ level: 3 });
  await flush();
  eq('进入学词页默认是卡片态', pvPage.data.previewMode, false);
  eq('卡片列表已就绪', pvPage.data.list.length, 1);

  pvPage.data.index = 2; // 模拟学生已经翻到第 3 张卡
  pvPage.togglePreview();
  await flush();
  eq('点按钮进入预览态', pvPage.data.previewMode, true);
  eq('预览默认沿用当前级别', pvPreviewCalls[pvPreviewCalls.length - 1].level, 3);
  eq('词表已加载', pvPage.data.previewTotal, 1);
  eq('切换预览不影响卡片位置（上下文保留）', pvPage.data.index, 2);

  pvPage.togglePreview();
  eq('再点一次回到卡片态', pvPage.data.previewMode, false);
  eq('回到卡片仍是原来的词', pvPage.data.index, 2);

  pvPage.togglePreview();
  await flush();
  pvPage.pickPreviewLevel({ currentTarget: { dataset: { level: 0 } } });
  await flush();
  eq('预览态可选「全部」', pvPage.data.previewLevel, 0);
  eq('全部词表条数', pvPage.data.previewTotal, 3);
  eq('「全部」用整库计数', pvPage.data.previewAllTotal, 3);
  pvPage.pickPreviewLevel({ currentTarget: { dataset: { level: 1 } } });
  await flush();
  eq('预览态可切到别的级别', pvPreviewCalls[pvPreviewCalls.length - 1].level, 1);
  eq('切级别后词表更新', pvPage.data.previewList[0].id, 'P1');

  pvPage.pickPreviewWord({ currentTarget: { dataset: { id: 'P3', level: 2 } } });
  await flush();
  eq('点词退出预览', pvPage.data.previewMode, false);
  eq('按该词级别取卡片', pvListCalls[pvListCalls.length - 1].level, 2);
  eq('定位到该词', pvPage.data.index, 0);
  eq('卡片显示的就是点的词', pvPage.data.list[0].id, 'P3');

  // 预览中通过查词浮层选词，同样退出预览
  pvPage.togglePreview();
  await flush();
  pvPage.pickResult({ currentTarget: { dataset: { id: 'P1', level: 1 } } });
  await flush();
  eq('查词选词后退出预览', pvPage.data.previewMode, false);

  // 星云模式：预览仍可切级别，点词后退出星云并按词级别展示
  pvPage.cloudIds = ['P2'];
  pvPage.setData({ cloudMode: true, activeLevel: 3 });
  pvPage.togglePreview();
  await flush();
  eq('星云模式也能进入预览', pvPage.data.previewMode, true);
  eq('星云模式预览沿用当前级别', pvPreviewCalls[pvPreviewCalls.length - 1].level, 3);
  pvPage.pickPreviewWord({ currentTarget: { dataset: { id: 'P1', level: 1 } } });
  await flush();
  eq('点词后退出星云模式', pvPage.data.cloudMode, false);
  eq('点词后不再按星云子集过滤', pvListCalls[pvListCalls.length - 1].ids, undefined);
  eq('按词所在级别展示', pvListCalls[pvListCalls.length - 1].level, 1);

  // 预览是整库视角：星云模式下也能打开查词浮层（卡片态仍受限）
  pvPage.cloudIds = ['P2'];
  pvPage.setData({ cloudMode: true, previewMode: true, searchVisible: false });
  pvPage.openSearch();
  eq('星云模式下预览仍可查词', pvPage.data.searchVisible, true);
  pvPage.closeSearch();

  /* -------------------- T 听力完成页：题清单与结算（v1.9.33） -------------------- */
  console.log('\n【T】听力专练：完成页清单与结算防重入');

  const trWxml = fs.readFileSync(path.join(ROOT, 'pages', 'train', 'train.wxml'), 'utf8');
  const trJs = fs.readFileSync(path.join(ROOT, 'pages', 'train', 'train.js'), 'utf8');
  const listenDoneStart = trWxml.indexOf('<!-- 听力专练：与测试结果页同口径');
  const listenDoneEnd = trWxml.indexOf('<!-- 训练方案：保留正确率环');
  ok('听力完成页存在且与训练完成页分开', listenDoneStart > 0 && listenDoneEnd > listenDoneStart);
  const listenDone = listenDoneStart > 0 && listenDoneEnd > listenDoneStart
    ? trWxml.slice(listenDoneStart, listenDoneEnd)
    : '';
  ok('听力完成页不再展示正确率',
    listenDone.indexOf('ratePercent') < 0 && listenDone.indexOf('本次正确率') < 0
      && listenDone.indexOf('<ring') < 0);
  ok('听力完成页给出答错 / 答对题清单',
    listenDone.indexOf('答错的题') > 0 && listenDone.indexOf('答对的题') > 0
      && listenDone.indexOf('wx:for="{{done.listenWrongList}}"') > 0
      && listenDone.indexOf('wx:for="{{done.listenCorrectList}}"') > 0);
  ok('答错题带题型、题干与正确答案',
    listenDone.indexOf('{{item.subtypeLabel}}') > 0
      && listenDone.indexOf('{{item.stem}}') > 0
      && listenDone.indexOf('答案 {{item.answerLetter}} · {{item.answerText}}') > 0);
  ok('题清单沿用教师端听力题库的行式布局',
    listenDone.indexOf('class="lq"') > 0 && listenDone.indexOf('lq__no') > 0
      && listenDone.indexOf('lq__audio') > 0 && listenDone.indexOf('lq__state') > 0);
  ok('未作答时给出说明（不再出现 10 题只列 4 条却无解释）',
    listenDone.indexOf('done.incomplete') > 0 && listenDone.indexOf('未作答') > 0
      && listenDone.indexOf('done__tip') > 0);
  ok('两份清单都有空态说明',
    listenDone.indexOf('本轮没有答错的题') > 0 && listenDone.indexOf('本轮没有答对的题') > 0);
  ok('训练方案仍保留正确率环（训练反馈）',
    trWxml.indexOf('本次正确率') > 0 && trWxml.indexOf('<ring') > 0);
  ok('结算防重入（连点不会重复结算）', trJs.indexOf('if (this._finishing) return;') > 0);
  ok('结算失败会复位并提示',
    trJs.indexOf('结算失败，请检查网络后重试') > 0 && trJs.indexOf('this._finishing = false;') > 0);

  // 行为：完成态映射清单，重复调用只结算一次
  const trApi = require(path.join(ROOT, 'services', 'api.js'));
  let trFinishCalls = 0;
  trApi.finishSession = () => {
    trFinishCalls += 1;
    return Promise.resolve({
      code: 0,
      data: {
        total: 5, correctCount: 4, wrongCount: 1, rate: 0.8, durationSec: 65,
        stats: { mastered: 3 },
        listenWrongList: [{ id: 'L1', subtypeLabel: '辨音', stem: '听录音，选出你听到的单词', answerText: 'horse', level: 3, difficultyLabel: '进阶' }],
        listenCorrectList: [{ id: 'L2', subtypeLabel: '听音选词', stem: '听录音，选出你听到的单词', answerText: 'apple', level: 3, difficultyLabel: '基础' }]
      }
    });
  };
  const trPage = loadPage('pages/train/train.js', {});
  trPage.setData({ mode: 'listen' });
  trPage.sessionId = 'SL1';
  trPage.finish();
  trPage.finish();
  await flush();
  eq('连点「查看结果」只结算一次', trFinishCalls, 1);
  eq('结算后进入完成态', trPage.data.stage, 'done');
  eq('答错题清单映射到完成态', trPage.data.done.listenWrongList.length, 1);
  eq('答对题清单映射到完成态', trPage.data.done.listenCorrectList.length, 1);
  eq('完成态保留总题数', trPage.data.done.total, 5);
  eq('清单项带正确答案', trPage.data.done.listenWrongList[0].answerText, 'horse');

  // 老会话没有清单字段：兜底为空数组，模板不会报错
  trApi.finishSession = () => Promise.resolve({
    code: 0,
    data: { total: 3, correctCount: 3, wrongCount: 0, rate: 1, durationSec: 30, stats: {} }
  });
  const trPage2 = loadPage('pages/train/train.js', {});
  trPage2.setData({ mode: 'listen' });
  trPage2.sessionId = 'SL2';
  trPage2.finish();
  await flush();
  eq('老会话清单兜底为空',
    trPage2.data.done.listenWrongList.length + trPage2.data.done.listenCorrectList.length, 0);

  /* -------------------- U 听力体验细节：无播放次数、错题本展示（v1.9.34） -------------------- */
  console.log('\n【U】听力：播放次数下线与错题本展示');

  const apWxml = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxml'), 'utf8');
  const dlgWxml = fs.readFileSync(path.join(ROOT, 'components', 'dialog-audio', 'dialog-audio.wxml'), 'utf8');
  const wrongWxml = fs.readFileSync(path.join(ROOT, 'pages', 'wrong', 'wrong.wxml'), 'utf8');
  const wrongJs = fs.readFileSync(path.join(ROOT, 'pages', 'wrong', 'wrong.js'), 'utf8');

  ok('听音题不再显示「第 N 次收听」', apWxml.indexOf('次收听') < 0 && apWxml.indexOf('playCount') < 0);
  ok('对话卡不再显示「已听 N 遍」', dlgWxml.indexOf('已听') < 0 && dlgWxml.indexOf('playCount') < 0);
  ok('播放提示只剩加载 / 播放 / 点击', apWxml.indexOf('正在加载录音…') > 0
    && apWxml.indexOf('正在播放') > 0 && apWxml.indexOf('点击播放录音') > 0);
  ok('错题本列表区分听力错题', wrongWxml.indexOf('item.isListen') > 0
    && wrongWxml.indexOf('{{item.subtypeLabel}}') > 0);
  ok('听力错题详情用题干代替词性释义', wrongWxml.indexOf('detail.isListen ? detail.stem') > 0);
  ok('听力错题不提供按词重练入口', wrongWxml.indexOf('detail.retryable') > 0
    && wrongWxml.indexOf('这是听力错题') > 0);
  ok('重练按钮按「可重练」计数', wrongWxml.indexOf('重练未掌握的 {{retryable}} 个词') > 0
    && wrongJs.indexOf('this.data.retryable') > 0);
  ok('只有听力错题时给出对应提示',
    wrongJs.indexOf('听力错题请在听力专练中继续巩固') > 0);

  /* -------------------- V 错题本两级筛选（v1.9.35） -------------------- */
  console.log('\n【V】错题本：翻译合并与听力题型二级筛选');

  const wgJs = fs.readFileSync(path.join(ROOT, 'pages', 'wrong', 'wrong.js'), 'utf8');
  const wgWxml = fs.readFileSync(path.join(ROOT, 'pages', 'wrong', 'wrong.wxml'), 'utf8');
  const wgWxss = fs.readFileSync(path.join(ROOT, 'pages', 'wrong', 'wrong.wxss'), 'utf8');

  ok('一级题型不再单列中译英 / 英译中', wgJs.indexOf("label: '中译英'") < 0
    && wgJs.indexOf("label: '英译中'") < 0);
  ok('一级出现「翻译」合并项', wgJs.indexOf("{ key: 'trans', label: '翻译' }") > 0);
  ok('翻译的二级给出方向', wgJs.indexOf("label: '中→英'") > 0 && wgJs.indexOf("label: '英→中'") > 0);
  ok('听力二级首项是「全部听音」', wgJs.indexOf("label: '全部听音'") > 0);
  ok('二级行只在展开时渲染', wgWxml.indexOf('wx:if="{{subFilters.length}}"') > 0
    && wgWxml.indexOf('bindtap="pickSub"') > 0 && wgWxml.indexOf('class="subfilters"') > 0);
  ok('二级胶囊用更小号样式', wgWxss.indexOf('.chip--xs') > 0 && wgWxml.indexOf('chip--xs') > 0);
  ok('切换一级会清空二级条件', wgJs.indexOf("const next = { typeKey: key, subKey: '' };") > 0);
  ok('筛空时区分「没有错题」与「筛掉了」',
    wgWxml.indexOf('没有符合条件的错题') > 0 && wgWxml.indexOf('bindtap="resetTypeFilter"') > 0);

  // —— 行为：请求参数与二级行联动 ——
  const wgCalls = [];
  const wgRecords = [
    { id: 'W1', type: 1, typeLabel: '选择', mastered: 0, wrongCount: 1, word: 'apple', cn: '苹果' },
    { id: 'W2', type: 4, typeLabel: '英译中', mastered: 0, wrongCount: 1, word: 'pear', cn: '梨' },
    { id: 'W3', type: 2, typeLabel: '拼写', mastered: 0, wrongCount: 1, word: 'cake', cn: '蛋糕' },
    { id: 'L1', type: 3, typeLabel: '听音', mastered: 0, wrongCount: 1, isListen: true, subtype: 'word', subtypeLabel: '听音选词', word: 'bag', cn: '包' },
    { id: 'L2', type: 3, typeLabel: '听音', mastered: 0, wrongCount: 1, isListen: true, subtype: 'minimal', subtypeLabel: '辨音', word: 'ship', cn: '船' }
  ];
  const wgSubtypes = [
    { key: 'word', label: '听音选词' }, { key: 'meaning', label: '听音选义' },
    { key: 'sentence', label: '听句选词' }, { key: 'dialog', label: '听对话选信息' },
    { key: 'number', label: '听句选数字' }, { key: 'minimal', label: '辨音' }
  ];
  const wgStub = (p) => {
    const q = p || {};
    wgCalls.push(q);
    let list = wgRecords.slice();
    if (q.mastered === 0 || q.mastered === 1) list = list.filter((x) => x.mastered === q.mastered);
    if (Array.isArray(q.types) && q.types.length) list = list.filter((x) => q.types.indexOf(x.type) >= 0);
    else if (q.type) list = list.filter((x) => x.type === q.type);
    if (q.subtype) list = list.filter((x) => x.subtype === q.subtype);
    return Promise.resolve({
      code: 0,
      data: {
        list,
        total: wgRecords.length,
        unmastered: 4,
        retryable: 3,
        masteredTotal: 1,
        listenSubtypes: wgSubtypes
      }
    });
  };

  global.getApp = () => ({ globalData: { role: 1 } });
  const wgPage = loadPage('pages/wrong/wrong.js', { wrongList: wgStub });
  wgPage.onShow();
  await flush();
  eq('默认全部题型', wgPage.data.typeKey, '');
  eq('默认不展开二级行', wgPage.data.subFilters.length, 0);
  eq('首次加载即拿到听力题型清单', wgPage.data.listenSubtypes.length, 6);
  eq('默认列出全部错题', wgPage.data.list.length, 5);
  eq('默认没有题型筛选', wgPage.data.typeFiltered, false);

  wgPage.pickType({ currentTarget: { dataset: { key: 'trans' } } });
  await flush();
  eq('选「翻译」一次查两个方向', JSON.stringify(wgCalls[wgCalls.length - 1].types), '[1,4]');
  eq('翻译展开方向行', wgPage.data.subTitle, '方向');
  eq('方向行有 3 个胶囊', wgPage.data.subFilters.length, 3);
  eq('翻译结果含中→英与英→中', wgPage.data.list.map((x) => x.id).join(','), 'W1,W2');
  eq('标记为题型筛选中', wgPage.data.typeFiltered, true);

  wgPage.pickSub({ currentTarget: { dataset: { key: '4' } } });
  await flush();
  eq('选方向只查该题型', wgCalls[wgCalls.length - 1].type, 4);
  eq('方向收窄后只剩英译中', wgPage.data.list.map((x) => x.id).join(','), 'W2');
  eq('二级条件记在 subKey', wgPage.data.subKey, '4');

  wgPage.pickType({ currentTarget: { dataset: { key: '3' } } });
  await flush();
  eq('切到听音时清掉方向条件', wgPage.data.subKey, '');
  eq('听音请求不带 subtype', wgCalls[wgCalls.length - 1].subtype, undefined);
  eq('听音请求 type=3', wgCalls[wgCalls.length - 1].type, 3);
  eq('听音展开题型行', wgPage.data.subTitle, '听力题型');
  eq('题型行 = 全部听音 + 6 种题型', wgPage.data.subFilters.length, 7);
  eq('题型行首项是全部听音', wgPage.data.subFilters[0].label, '全部听音');
  eq('听音列出两条', wgPage.data.list.length, 2);

  wgPage.pickSub({ currentTarget: { dataset: { key: 'word' } } });
  await flush();
  eq('子题型带进请求', wgCalls[wgCalls.length - 1].subtype, 'word');
  eq('只剩该子题型', wgPage.data.list.map((x) => x.id).join(','), 'L1');

  wgPage.pickMaster({ currentTarget: { dataset: { key: '1' } } });
  await flush();
  eq('掌握状态与题型可叠加', wgCalls[wgCalls.length - 1].mastered, 1);
  eq('切换掌握状态保留题型条件', wgPage.data.subKey, 'word');
  eq('切换掌握状态保留一级题型', wgPage.data.typeKey, '3');

  wgPage.pickType({ currentTarget: { dataset: { key: '2' } } });
  await flush();
  eq('切到拼写收起二级行', wgPage.data.subFilters.length, 0);
  eq('拼写只查 type 2', wgCalls[wgCalls.length - 1].type, 2);

  wgPage.resetTypeFilter();
  await flush();
  eq('清除题型筛选回到全部', wgPage.data.typeKey, '');
  eq('清除后不再带题型参数', wgCalls[wgCalls.length - 1].type, undefined);
  eq('清除只放开题型，掌握状态筛选仍生效', wgCalls[wgCalls.length - 1].mastered, 1);
  wgPage.pickMaster({ currentTarget: { dataset: { key: 'all' } } });
  await flush();
  eq('再放开掌握状态后列出全部', wgPage.data.list.length, 5);

  // 题型清单变化时，已选但不存在的子题型要自动回落
  const wgPage2 = loadPage('pages/wrong/wrong.js', {
    wrongList: (p) => {
      const q = p || {};
      const subs = q.type === 3 ? [{ key: 'word', label: '听音选词' }] : wgSubtypes;
      return Promise.resolve({
        code: 0,
        data: {
          list: wgRecords.slice(), total: 5, unmastered: 4, retryable: 3, masteredTotal: 1,
          listenSubtypes: subs
        }
      });
    }
  });
  wgPage2.setData({ typeKey: '3', subKey: 'minimal', subFilters: [{ key: '', label: '全部听音' }] });
  wgPage2.load();
  await flush();
  eq('题型清单里已没有该题型时自动清空子条件', wgPage2.data.subKey, '');
  eq('二级行同步为新清单', wgPage2.data.subFilters.length, 2);

  delete global.getApp;

  /* -------------------- W 拼写题：字母块作答（v1.9.36） -------------------- */
  console.log('\n【W】拼写题：听发音 + 点字母块');

  const spPanelFile = path.join(ROOT, 'components', 'answer-panel', 'answer-panel.js');
  let spCfg = null;
  global.Component = (cfg) => { spCfg = cfg; };
  delete require.cache[require.resolve(spPanelFile)];
  require(spPanelFile);

  function makeSpellPanel(q) {
    const inst = {
      data: {
        selected: '', text: '', letters: [], opts: [], hintId: '', hasHint: false, locked: false,
        tiles: [], slots: [], picked: []
      },
      events: [],
      triggerEvent(name, detail) { this.events.push({ name, detail }); },
      setData(patch) { Object.assign(this.data, patch); }
    };
    ['pickTile', 'backspace', 'submitSpell', '_spellOf', '_resetPress', '_cancelTimer']
      .forEach((m) => { inst[m] = spCfg.methods[m].bind(inst); });
    spCfg.observers.question.call(inst, q);
    return inst;
  }

  // —— 服务端：字母块 = 该词全部字母，乱序且稳定 ——
  const qSvc = require(path.join(ROOT, 'services', 'question'));
  const { WORDS: ALL_WORDS } = require(path.join(ROOT, 'mock', 'words'));
  const pubWords = ALL_WORDS.filter((w) => w.status === 1);
  const spellQs = qSvc.buildForWords(pubWords.slice(0, 12), pubWords).filter((q) => q.type === 2);
  ok('拼写题都带字母块', spellQs.length > 0 && spellQs.every((q) => q.tiles && q.tiles.length),
    spellQs.length + ' 题');
  ok('字母块数量等于单词字母数',
    spellQs.every((q) => q.tiles.length === q.word.length),
    spellQs.map((q) => q.tiles.length + '/' + q.word.length).join(','));
  ok('字母块正好是该词的全部字母（含重复字母各自成块）',
    spellQs.every((q) => q.tiles.map((t) => t.ch).sort().join('') === q.word.split('').sort().join('')));
  ok('字母块是乱序（不等于单词原序）',
    spellQs.every((q) => q.tiles.map((t) => t.ch).join('') !== q.word),
    spellQs.map((q) => q.word + '→' + q.tiles.map((t) => t.ch).join('')).slice(0, 3).join(' '));
  ok('字母块 id 唯一',
    spellQs.every((q) => new Set(q.tiles.map((t) => t.id)).size === q.tiles.length));
  eq('同一题两次生成顺序一致（重试不会换字母）',
    JSON.stringify(qSvc.spellTiles('banana', 'Q_W1_2')),
    JSON.stringify(qSvc.spellTiles('banana', 'Q_W1_2')));
  ok('拼写题不再提示首字母', spellQs.every((q) => q.hint.indexOf('开头') < 0), spellQs[0].hint);
  ok('拼写题题干说明「听发音 + 点字母」',
    spellQs.every((q) => q.stem.indexOf('听发音') >= 0 && q.stem.indexOf('字母') >= 0), spellQs[0].stem);

  // —— 下发：字母块随题目下发，旧会话也能补算 ——
  const stripSrc2 = fs.readFileSync(path.join(ROOT, 'services', 'api.js'), 'utf8');
  ok('下发拼写题时带字母块',
    stripSrc2.indexOf('tiles: q.type === 2') > 0
      && stripSrc2.indexOf('question.spellTiles(q.word, q.id)') > 0);

  // —— 组件：点字母 → 填槽 → 退格 → 提交 ——
  const spellQ = {
    type: 2, word: 'cat', cn: '猫', hint: '共 3 个字母，按顺序点字母块',
    tiles: [{ id: 't1', ch: 'a' }, { id: 't2', ch: 't' }, { id: 't3', ch: 'c' }]
  };
  const sp = makeSpellPanel(spellQ);
  eq('字母块初始化', sp.data.tiles.length, 3);
  eq('答题槽与字母块等长', sp.data.slots.length, 3);
  eq('答题槽初始为空', sp.data.slots.map((x) => x.ch).join(''), '');
  ok('字母块初始都可用', sp.data.tiles.every((t) => !t.used));

  sp.pickTile({ currentTarget: { dataset: { id: 't2' } } });
  eq('点字母填进第一个槽', sp.data.slots[0].ch, 't');
  eq('拼出的文本跟着变', sp.data.text, 't');
  eq('用过的字母块标记 used', sp.data.tiles.filter((t) => t.id === 't2')[0].used, true);

  sp.pickTile({ currentTarget: { dataset: { id: 't2' } } });
  eq('同一个字母块不能重复使用', sp.data.text, 't');

  sp.pickTile({ currentTarget: { dataset: { id: 't1' } } });
  sp.pickTile({ currentTarget: { dataset: { id: 't3' } } });
  eq('按点击顺序拼出文本', sp.data.text, 'tac');
  eq('槽位全部填满', sp.data.slots.map((x) => x.ch).join(''), 'tac');

  sp.pickTile({ currentTarget: { dataset: { id: 't1' } } });
  eq('槽满后再点不会超出', sp.data.text, 'tac');

  sp.backspace();
  eq('退格撤回最后一个字母', sp.data.text, 'ta');
  eq('退格后槽位清空一格', sp.data.slots[2].ch, '');
  eq('退格后字母块恢复可用', sp.data.tiles.filter((t) => t.id === 't3')[0].used, false);

  sp.submitSpell();
  const spEvent = sp.events[sp.events.length - 1];
  eq('提交把拼出的文本交给页面', spEvent.detail.answer, 'ta');
  eq('提交标记为拼写类型', spEvent.detail.kind, 'spell');

  sp.data.locked = true;
  sp.pickTile({ currentTarget: { dataset: { id: 't3' } } });
  eq('锁定后不能再点字母', sp.data.text, 'ta');
  sp.data.locked = false;

  // 答错重来：result 置空时字母块与槽位一起复位
  spCfg.observers.result.call(sp, null);
  eq('重答时清空已选', sp.data.picked.length, 0);
  eq('重答时槽位清空', sp.data.slots.map((x) => x.ch).join(''), '');
  ok('重答时字母块全部可用', sp.data.tiles.every((t) => !t.used));
  eq('重答时提交文本清空', sp.data.text, '');

  // 非拼写题不产生字母块（模板不会渲染拼写区）
  const notSpell = makeSpellPanel({ type: 1, options: [{ id: 'o1', text: 'apple', letter: 'A', en: '', cn: '苹果' }] });
  eq('选择题没有字母块', notSpell.data.tiles.length, 0);

  // —— 静态接线：不再有键盘输入 ——
  const spWxml = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxml'), 'utf8');
  const spWxss = fs.readFileSync(path.join(ROOT, 'components', 'answer-panel', 'answer-panel.wxss'), 'utf8');
  ok('拼写区不再使用 input（不调系统键盘）',
    spWxml.indexOf('<input') < 0 && spWxml.indexOf('bindinput') < 0 && spWxml.indexOf('spell__input') < 0);
  ok('拼写区渲染答题槽与字母块',
    spWxml.indexOf('class="slots') > 0 && spWxml.indexOf('{{item.ch}}') > 0 && spWxml.indexOf('class="tile ') > 0
      && spWxml.indexOf('bindtap="pickTile"') > 0);
  ok('拼写区带发音按钮（与其它题型同一套 wordplay）',
    spWxml.indexOf('question.type === 2') > 0 && spWxml.indexOf('catchtap="playAudio"') > 0);
  ok('退格与提交按钮都在', spWxml.indexOf('bindtap="backspace"') > 0
    && spWxml.indexOf('bindtap="submitSpell"') > 0);
  ok('字母块与槽位样式齐全',
    spWxss.indexOf('.tile {') > 0 && spWxss.indexOf('.tile.is-used') > 0
      && spWxss.indexOf('.slot {') > 0 && spWxss.indexOf('.slot.is-filled') > 0);

  /* —— 排版（v1.9.37）：换行居中、轴线一致、留白均匀 —— */
  const ruleOf = (sel) => {
    const i = spWxss.indexOf(sel + ' {');
    if (i < 0) return '';
    const end = spWxss.indexOf('}', i);
    return spWxss.slice(i, end);
  };
  const has = (sel, decl) => ruleOf(sel).indexOf(decl) >= 0;
  ok('字母块换行后每行居中', has('.tiles', 'justify-content: center'),
    ruleOf('.tiles').replace(/\s+/g, ' '));
  ok('答题槽换行后每行居中', has('.slots', 'justify-content: center'),
    ruleOf('.slots').replace(/\s+/g, ' '));
  ok('正确拼写对照也居中', has('.compare__letters', 'justify-content: center')
    && has('.compare', 'text-align: center'));
  ok('提示语居中，与字母块同一视觉轴', has('.spell__hint', 'text-align: center'));
  ok('中文释义在面板中轴居中（左侧留出喇叭等宽占位）',
    has('.spell__main', 'text-align: center') && spWxss.indexOf('.spell__head::before') > 0);
  // v1.9.45：中文释义是拼写题唯一的语义线索，字号要压过题干一档
  ok('拼写题中文释义比题干大一档（48rpx > 40rpx）',
    has('.spell__cn', 'font-size: 48rpx')
      && /[.]stem \{\s*font-size: 40rpx/.test(spWxss));
  ok('槽位与字母块高度同一档（76 / 84rpx，行距 12 / 16rpx）',
    has('.slot', 'height: 76rpx') && has('.tile', 'height: 84rpx')
      && has('.slots', 'gap: 12rpx') && has('.tiles', 'gap: 16rpx'));
  ok('选项长文本换行时行高更松、不挤压对错标',
    has('.option__text', 'line-height: 1.4'));

  /* -------------------- X 主题令牌：暖色中性 + 陶土橙（v1.9.38） -------------------- */
  console.log('\n【X】主题令牌与旧配色清理');

  const themeCss = fs.readFileSync(path.join(ROOT, 'app.wxss'), 'utf8');
  const themeJson = fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8');
  ok('主色为陶土橙', themeCss.indexOf('--c-primary: #C96442') > 0);
  ok('新增细边框与米色令牌',
    themeCss.indexOf('--c-border: #E8E2D8') > 0
      && themeCss.indexOf('--c-tint: #F2EDE2') > 0
      && themeCss.indexOf('--c-tint-2: #F5F1E7') > 0);
  ok('页面底色改为平铺暖白', themeCss.indexOf('background: var(--c-bg-bottom)') > 0
    && themeCss.indexOf('background: linear-gradient(180deg, var(--c-bg-top)') < 0);
  ok('卡片带 1rpx 细边框', /[.]card \{[^}]*border: 1rpx solid var[(]--c-border[)]/.test(themeCss));
  ok('主按钮不再使用渐变', themeCss.indexOf('.btn--primary') > 0
    && themeCss.slice(themeCss.indexOf('.btn--primary')).indexOf('linear-gradient') < 0);
  ok('阴影改为暖中性', themeCss.indexOf('rgba(64, 50, 38, 0.05)') > 0
    && themeCss.indexOf('rgba(201, 100, 66, 0.07)') < 0);
  ok('窗口底色同步为暖白', themeJson.indexOf('"backgroundColor": "#FAF9F5"') > 0);
  ok('底部导航用细分割线而非投影',
    fs.readFileSync(path.join(ROOT, 'components', 'tab-bar', 'tab-bar.wxss'), 'utf8')
      .indexOf('border-top: 1rpx solid var(--c-border)') > 0);

  // 旧蓝色（#1F61FE / rgba(31,97,254)）不得再出现在页面与组件里
  const legacy = [];
  ['pages', 'components'].forEach((dir) => {
    const walk = (d) => {
      fs.readdirSync(path.join(ROOT, d)).forEach((f) => {
        const fp = path.join(ROOT, d, f);
        if (fs.statSync(fp).isDirectory()) return walk(path.join(d, f));
        if (!/[.](wxss|wxml|js)$/.test(f)) return;
        const t = fs.readFileSync(fp, 'utf8').toUpperCase();
        // 旧品牌蓝，以及换肤时漏掉的浅蓝底 rgba(241,248,255,…)
        if (t.indexOf('#1F61FE') >= 0 || t.indexOf('RGBA(31, 97, 254') >= 0
          || t.indexOf('RGBA(241, 248, 255') >= 0) legacy.push(fp);
      });
    };
    walk(dir);
  });
  eq('页面与组件里不再有旧品牌蓝与旧浅蓝底', legacy.length, 0, legacy.join(','))

  /* -------------------- Y 字体：中文全站改衬线（v1.9.39） -------------------- */
  console.log('\n【Y】字体栈与中文字体替换');

  const fontCss = themeCss;
  const pageRule = fontCss.slice(fontCss.indexOf('page {'), fontCss.indexOf('view, text, scroll-view'));
  const serifToken = fontCss.slice(fontCss.indexOf('--font-serif:'), fontCss.indexOf('--font-sans:'));
  const sansToken = fontCss.slice(fontCss.indexOf('--font-sans:'), fontCss.indexOf('--font-display:'));

  ok('新增衬线令牌 --font-serif', serifToken.length > 0);
  ok('衬线栈以思源宋体为设计基准',
    serifToken.indexOf('"Source Han Serif SC"') > 0 && serifToken.indexOf('"Noto Serif SC"') > 0);
  ok('覆盖 iOS / 安卓 / Windows 三端系统字体',
    serifToken.indexOf('"Songti SC"') > 0 && serifToken.indexOf('"Noto Serif CJK SC"') > 0
      && serifToken.indexOf('"SimSun"') > 0);
  ok('栈尾有 serif 兜底，不下载字体包（无缺字风险）',
    serifToken.indexOf('serif;') > 0 && serifToken.indexOf('url(') < 0);
  ok('page 的字体改用衬线令牌', pageRule.indexOf('font-family: var(--font-serif)') > 0);
  ok('page 不再直接引用无衬线中文字体', pageRule.indexOf('font-family: -apple-system') < 0);
  ok('无衬线栈保留为 --font-sans（数字密集处可单独回退）',
    sansToken.indexOf('PingFang SC') > 0);
  ok('--font-display 与正文同源', fontCss.indexOf('--font-display: var(--font-serif)') > 0);
  ok('原生 button / input / textarea 显式继承字体',
    /button, input, textarea \{\s*font-family: inherit;/.test(fontCss));

  // 字号 / 字重 / 行高必须保持原值（只换字体，不动排版尺度）
  ok('page 基准字号行高未变', pageRule.indexOf('font-size: 28rpx') > 0
    && pageRule.indexOf('line-height: 1.6') > 0);
  ok('排版工具类尺度未变',
    fontCss.indexOf('.t-display { font-size: 72rpx; font-weight: 700; line-height: 1.1;') > 0
      && fontCss.indexOf('.t-h1 { font-size: 48rpx; font-weight: 700; line-height: 1.25; }') > 0
      && fontCss.indexOf('.t-body { font-size: 28rpx; font-weight: 400; line-height: 1.6; }') > 0
      && fontCss.indexOf('.t-micro { font-size: 20rpx; font-weight: 500; line-height: 1.2;') > 0);

  // 字体只在一处定义：页面与组件不得各自硬编码 font-family
  const fontOwners = [];
  ['pages', 'components'].forEach((dir) => {
    const walk = (d) => {
      fs.readdirSync(path.join(ROOT, d)).forEach((f) => {
        const fp = path.join(ROOT, d, f);
        if (fs.statSync(fp).isDirectory()) return walk(path.join(d, f));
        if (!/[.]wxss$/.test(f)) return;
        const t = fs.readFileSync(fp, 'utf8');
        if (t.indexOf('font-family') < 0) return;
        // 允许：引用令牌
        if (/font-family:\s*var[(]--font-(serif|sans|display)[)]/.test(t)) return;
        fontOwners.push(path.relative(ROOT, fp));
      });
    };
    walk(dir);
  });
  eq('页面与组件只通过令牌引用字体', fontOwners.length, 0, fontOwners.join(','));
  ok('登录品牌名继续用展示字体令牌',
    fs.readFileSync(path.join(ROOT, 'pages', 'login', 'login.wxss'), 'utf8')
      .indexOf('font-family: var(--font-display)') > 0);

  /* -------------------- Z 收藏单词（v1.9.47） -------------------- */
  console.log('\n【Z】收藏入口与收藏夹');

  const favSrc = fs.readFileSync(path.join(ROOT, 'utils', 'fav.js'), 'utf8');
  ok('收藏模块提供 list / has / toggle / count',
    /module[.]exports = \{ list, has, toggle, count/.test(favSrc));
  ok('收藏落本地存储，不进云端表',
    favSrc.indexOf("const KEY = 'pe_fav_v1'") > 0 && favSrc.indexOf('setStorageSync') > 0);

  // v1.9.49：入口回到第一版形态——贴右悬浮的竖排胶囊，不占布局宽度
  ok('星云右侧有悬浮收藏入口',
    homeWxml.indexOf('class="fav-rail"') > 0 && homeWxml.indexOf('bindtap="goFav"') > 0);
  ok('入口显示收藏数', homeWxml.indexOf('class="fav-rail__badge"') > 0
    && homeJs.indexOf('favCount') > 0);
  ok('入口跳学词页收藏模式', /goFav\(\)[\s\S]{0,120}\/pages\/word\/word\?fav=1/.test(homeJs));
  ok('回到首页刷新收藏数', /onShow\(\)[\s\S]{0,160}this[.]refreshFav\(\)/.test(homeJs));
  ok('入口是悬浮层：absolute 定位、不参与布局',
    /[.]fav-rail \{[^}]*position: absolute/.test(homeWxss)
      && /[.]fav-rail \{[^}]*top: 0/.test(homeWxss)
      && /[.]fav-rail \{[^}]*right: 0/.test(homeWxss));
  ok('入口沿用第一版外观（白 72% 底 + 细边 + 投影 + 主色星标）',
    /[.]fav-rail \{[^}]*background: rgba\(255, 255, 255, 0[.]72\)/.test(homeWxss)
      && /[.]fav-rail \{[^}]*border: 1rpx solid var\(--c-border\)/.test(homeWxss)
      && homeWxml.indexOf('name="star" size="38" color="#C96442"') > 0);
  const favIconCss = homeWxss.slice(homeWxss.indexOf('.fav-rail__icon {'), homeWxss.indexOf('.fav-rail__badge'));
  ok('星号不套圆形底（只留图标本身）',
    favIconCss.indexOf('background') < 0 && favIconCss.indexOf('border-radius') < 0);
  ok('页面自上而下：页头 → 收藏 → 星云标题 → 星云 → 词书卡',
    homeWxml.indexOf('class="head"') < homeWxml.indexOf('class="fav-rail"')
      && homeWxml.indexOf('class="fav-rail"') < homeWxml.indexOf('class="globe-cap"')
      && homeWxml.indexOf('class="globe-cap"') < homeWxml.indexOf('id="globe"')
      && homeWxml.indexOf('id="globe"') < homeWxml.indexOf('class="book-card"'));
  ok('星云标题行在画布上方、字号 24rpx',
    homeWxml.indexOf('class="globe-cap"') < homeWxml.indexOf('id="globe"')
      && /[.]globe-cap \{[^}]*font-size: 24rpx/.test(homeWxss));
  ok('画布仍是全宽，靠球心左移让开入口',
    /[.]globe-wrap \{[^}]*flex-direction: column/.test(homeWxss)
      && /insetRight/.test(homeJs)
      && /opts[.]insetRight/.test(fs.readFileSync(path.join(ROOT, 'utils', 'globe.js'), 'utf8')));
  ok('画布高度量的是画布容器而不是整块星云区',
    homeJs.indexOf("query.select('.globe-stage')") > 0);

  ok('学词页识别 fav=1 并读本地收藏',
    /const favMode = options[.]fav === '1'/.test(wordPageJs) && wordPageJs.indexOf('fav.list()') > 0);
  ok('收藏夹为空时不按级别拉全量',
    /if \(this[.]favMode && !scoped[.]length\)[\s\S]{0,200}empty: true/.test(wordPageJs));
  ok('收藏 / 取消收藏真正落本地（不再是演示 toast）',
    wordPageJs.indexOf('fav.toggle(item.id)') > 0 && wordPageJs.indexOf('已收藏（演示）') < 0);
  ok('收藏夹里取消后立刻移出列表',
    /if \(this[.]data[.]favMode && !now\)[\s\S]{0,300}list[.]splice\(idx, 1\)/.test(wordPageJs));
  ok('卡片星标状态来自本地收藏', /fav: fav[.]has\(word[.]id\)/.test(wordPageJs));
  ok('收藏模式复用子集形态（隐藏级别条 / 预览 / 已掌握）',
    wordPageJs.indexOf('cloudMode: favMode || ids.length > 0') > 0
      && wordPageWxml.indexOf('wx:if="{{!favMode}}"') > 0
      && wordPageWxml.indexOf('{{scopedTag}}') > 0);
  ok('收藏夹空态给出去处', wordPageWxml.indexOf('class="btn btn--primary btn--sm mt-32"') > 0
    && wordPageWxml.indexOf('bindtap="exitFav"') > 0);

  // 行为：本地存储读写
  const favStore = {};
  global.wx = {
    getStorageSync: (k) => favStore[k],
    setStorageSync: (k, v) => { favStore[k] = v; }
  };
  delete require.cache[require.resolve(path.join(ROOT, 'utils', 'fav.js'))];
  const favUtil = require(path.join(ROOT, 'utils', 'fav.js'));
  eq('收藏初始为空', favUtil.count(), 0);
  eq('首次收藏返回已收藏', favUtil.toggle('W1'), true);
  eq('收藏后计数为 1', favUtil.count(), 1);
  eq('has 能命中', favUtil.has('W1'), true);
  eq('再次切换变回未收藏', favUtil.toggle('W1'), false);
  eq('取消后计数归零', favUtil.count(), 0);
  favUtil.toggle('W1');
  favUtil.toggle('W2');
  eq('新收藏排在前面', favUtil.list().join(','), 'W2,W1');

  // 行为：收藏模式进页面 → 取消收藏后卡片立刻消失
  const favPage = loadPage('pages/word/word.js', {
    listWords: () => Promise.resolve({
      code: 0,
      message: 'ok',
      data: {
        list: [{ id: 'W1', word: 'apple', cn: '苹果', pos: 'n.', posLabel: '名词',
          us: '/ˈæp.əl/', uk: '/ˈæp.əl/', level: 1, state: 0, stateTag: 'mute', stateText: '待学' }],
        total: 1, masteredTotal: 0, scoped: true
      }
    }),
    getWordBooks: () => Promise.resolve({ code: 0, data: [] }),
    touchWord: () => Promise.resolve({ code: 0, data: null })
  });
  global.wx.getStorageSync = (k) => (k === 'pe_fav_v1' ? ['W1'] : undefined);
  global.wx.setStorageSync = () => {};
  favPage.onLoad({ fav: '1' });
  eq('fav=1 进入收藏模式', favPage.data.favMode, true);
  eq('收藏模式标题换成「我的收藏」', favPage.data.scopedTag, '我的收藏');
  eq('收藏模式按子集形态处理（隐藏级别条）', favPage.data.cloudMode, true);
  await new Promise((r) => setTimeout(r, 0));
  eq('收藏夹只显示收藏的词', favPage.data.list.length, 1);
  eq('卡片星标为已收藏', favPage.data.list[0].fav, true);

  favPage.addFav({ currentTarget: { dataset: { index: 0 } } });
  eq('收藏夹里取消收藏后卡片立即移出', favPage.data.list.length, 0);
  eq('移出后进入空态', favPage.data.empty, true);

  console.log('\n================ 结果 ================');
  if (fail) failures.forEach((f) => console.log('✗ ' + f));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
