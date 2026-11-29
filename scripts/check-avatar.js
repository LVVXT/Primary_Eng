/**
 * scripts/check-avatar.js —— 头像显示与保存自检
 *
 * 对应需求：首页「连续签到」与头像互换位置后，头像要支持两种状态——
 *   · 已绑定微信 → 显示微信头像（`user.avatarUrl`）；
 *   · 未绑定 / 未同步 / 图片加载失败 → 保持原来的姓名首字头像（`user.avatar`）。
 *
 * 覆盖：显示口径、接口校验、落库与重新登录后仍生效、页面结构顺序。
 *
 * 运行：node scripts/check-avatar.js
 */

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const { createHarness } = require('./lib/cloud-harness');

// 注意顺序：先建 harness（会装好 global.wx），再加载 utils/avatar.js。
// 否则 services/api.js 会在「没有 wx」时被加载，判定为本地模式而不再转发云函数。
const h = createHarness();
const avatarUtil = require(path.join(ROOT, 'utils', 'avatar.js'));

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

(async () => {
  /* -------------------- A 显示口径（两处页面共用） -------------------- */
  section('A 头像显示口径');

  eq('有微信头像 → 用图片',
    avatarUtil.resolve({ avatarUrl: 'cloud://a.png', avatar: '林' }, false).kind, 'image');
  eq('图片地址为空 → 首字母', avatarUtil.resolve({ avatarUrl: '', avatar: '林' }, false).kind, 'letter');
  eq('没有该字段 → 首字母', avatarUtil.resolve({ avatar: '林' }, false).kind, 'letter');
  eq('加载失败 → 首字母', avatarUtil.resolve({ avatarUrl: 'cloud://a.png', avatar: '林' }, true).kind, 'letter');
  eq('首字母取姓名第一个字', avatarUtil.resolve({ avatar: '林' }, false).src, '林');
  eq('没有头像也没有姓名 → 兜底「词」', avatarUtil.resolve({}, false).src, '词');
  eq('图片地址前后空格不影响判断',
    avatarUtil.resolve({ avatarUrl: '  https://x/y.png  ', avatar: '林' }, false).src, 'https://x/y.png');

  /* -------------------- B 上传工具 -------------------- */
  section('B 上传工具');
  eq('取扩展名（png）', avatarUtil.extOf('wxfile://tmp_abc.png'), 'png');
  eq('取扩展名（jpg）', avatarUtil.extOf('/tmp/a.JPG'), 'jpg');
  eq('无扩展名默认 png', avatarUtil.extOf('wxfile://tmp_abc'), 'png');
  eq('空路径直接返回空串', await avatarUtil.upload(''), '');
  // 本测试环境没有 wx.cloud.uploadFile → 不上传，直接用临时路径
  eq('无云存储时退化为临时路径', await avatarUtil.upload('wxfile://tmp_a.png', 'U1'), 'wxfile://tmp_a.png');

  /* -------------------- C 云端：两种状态与持久化 -------------------- */
  section('C 账号侧保存');
  const api = h.api;

  let r = await h.login('stu001', 'Stu@2026');
  eq('学生登录成功', r.code, 0);

  let profile = await api.getProfile();
  eq('未绑定微信：wxBound=false', profile.data.user.wxBound, false);
  eq('未绑定微信：没有头像地址', profile.data.user.avatarUrl, '');
  ok('未绑定微信：仍有首字母头像', !!profile.data.user.avatar, JSON.stringify(profile.data.user.avatar));

  // 未绑定就设置微信头像 → 拒绝
  r = await api.saveAvatar({ url: 'ftp://evil/a.png' });
  eq('未绑定时先报格式错误（1001 优先于 1002）', r.code, 1001);
  r = await api.saveAvatar({ url: 'cloud://env.abc/avatar/a.png' });
  eq('未绑定微信时保存头像被拒绝（1002）', r.code, 1002);
  profile = await api.getProfile();
  eq('被拒绝后头像地址仍为空', profile.data.user.avatarUrl, '');

  // 绑定微信（云函数上下文里的 openid）
  h.setOpenid('o_avatar_test_1');
  r = await api.bindWx();
  eq('绑定微信成功', r.code, 0);
  profile = await api.getProfile();
  eq('绑定后 wxBound=true', profile.data.user.wxBound, true);

  // 非法地址
  r = await api.saveAvatar({ url: 'ftp://evil/a.png' });
  eq('非 http/cloud/wxfile 协议 → 1001', r.code, 1001);
  r = await api.saveAvatar({ url: 'data:image/png;base64,AAAA' });
  eq('data: 协议 → 1001', r.code, 1001);
  r = await api.saveAvatar({ url: 'cloud://' + 'a'.repeat(600) + '.png' });
  eq('地址过长 → 1001', r.code, 1001);
  r = await api.saveAvatar({ url: 'javascript:alert(1)' });
  eq('javascript: 协议 → 1001', r.code, 1001);

  // 正常保存
  const fileId = 'cloud://pri-eng1.6c69-pri-eng1/avatar/U202610130001_1.png';
  r = await api.saveAvatar({ url: fileId });
  eq('保存云存储头像成功', r.code, 0);
  eq('返回的 avatarUrl 一致', r.data.avatarUrl, fileId);

  profile = await api.getProfile();
  eq('个人中心读到微信头像', profile.data.user.avatarUrl, fileId);
  eq('个人中心仍保留首字母头像（回退用）', profile.data.user.avatar, '林');

  let home = await api.getHome();
  eq('首页读到同一个头像', home.data.user.avatarUrl, fileId);

  // 重新登录（新令牌、重新从 USER 表装配）后仍然存在
  r = await h.login('stu001', 'Stu@2026');
  eq('重新登录成功', r.code, 0);
  profile = await api.getProfile();
  eq('重新登录后头像仍生效（已落库）', profile.data.user.avatarUrl, fileId);

  // 清空 → 回到首字母
  r = await api.saveAvatar({ url: '' });
  eq('清空头像成功', r.code, 0);
  profile = await api.getProfile();
  eq('清空后回到首字母头像', profile.data.user.avatarUrl, '');
  eq('清空后仍可渲染首字母', avatarUtil.resolve(profile.data.user, false).kind, 'letter');

  // 角色：教师 / 家长也能保存
  h.setOpenid('o_avatar_test_tea');
  r = await h.login('tea001', 'Tea@2026');
  eq('教师登录成功', r.code, 0);
  r = await api.bindWx();
  ok('教师绑定微信', r.code === 0, r.message);
  r = await api.saveAvatar({ url: 'https://cdn.example.com/t.png' });
  eq('教师可保存 https 头像', r.code, 0);

  /* -------------------- D 页面结构：头像在左 -------------------- */
  section('D 页面结构');
  const homeWxml = fs.readFileSync(path.join(ROOT, 'pages', 'home', 'home.wxml'), 'utf8');
  const headBlock = (homeWxml.match(/<view class="head"[\s\S]*?<\/view>\s*<\/view>/) || [''])[0];
  const avatarPos = headBlock.indexOf('class="avatar');
  const streakPos = headBlock.indexOf('class="streak"');
  ok('首页头部：头像在「连续 N 天」之前', avatarPos >= 0 && streakPos >= 0 && avatarPos < streakPos,
    'avatar@' + avatarPos + ' streak@' + streakPos);
  ok('首页头像有图片分支与失败回退', homeWxml.indexOf('avatar--img') >= 0 && homeWxml.indexOf('binderror="onAvatarError"') >= 0);
  ok('首页点头像仍进「我的」', /class="avatar[^"]*"[\s\S]{0,200}bindtap="goMine"/.test(homeWxml));
  ok('连续天数点击仍进学习日历', /class="streak"[\s\S]{0,80}bindtap="goCalendar"/.test(homeWxml));

  const homeCss = fs.readFileSync(path.join(ROOT, 'pages', 'home', 'home.wxss'), 'utf8');
  ok('图片头像与字母头像同尺寸（72rpx 圆形）', /\.avatar\s*\{[^}]*width:\s*72rpx[^}]*height:\s*72rpx[^}]*border-radius:\s*50%/.test(homeCss));

  const mineWxml = fs.readFileSync(path.join(ROOT, 'pages', 'mine', 'mine.wxml'), 'utf8');
  ok('我的页也支持微信头像显示', mineWxml.indexOf('profile__avatar--img') >= 0);
  ok('我的页有「同步微信头像」入口（chooseAvatar）',
    mineWxml.indexOf('open-type="chooseAvatar"') >= 0 && mineWxml.indexOf('bindchooseavatar="onChooseAvatar"') >= 0);
  ok('未绑定时不出现头像入口', /wx:if="\{\{account\.wxBound\}\}"[\s\S]{0,400}avatar-pick/.test(mineWxml));

  console.log('\n================ 结果 ================');
  if (fail) failures.forEach((f) => console.log('✗ ' + f));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
