/**
 * scripts/check-auth.js —— 登录能力离线自检
 *
 * 用一个内存版「数据库」跑 cloudfunctions/pe-api/server/auth.js 的真实逻辑，
 * 覆盖口令存储、登录校验、令牌生命周期、退出失效、微信绑定与角色白名单。
 * 不依赖网络与真实云环境，可反复执行：node scripts/check-auth.js
 */

const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const auth = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'auth.js'));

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

function eq(name, actual, expect, extra) {
  ok(name, actual === expect, extra || ('实际 ' + actual + ' / 期望 ' + expect));
}

/* ---------------------- 内存数据库（对齐 wx-server-sdk 用法） ---------------------- */

function createDb() {
  const docs = new Map();
  const collections = new Set();

  function matches(doc, cond) {
    return Object.keys(cond).every((k) => doc[k] === cond[k]);
  }

  function requireColl(name) {
    if (!collections.has(name)) throw new Error('collection not exists: ' + name);
  }

  function query(cond) {
    const st = { skip: 0, limit: 100 };
    const api = {
      orderBy() {
        return api;
      },
      skip(n) {
        st.skip = n || 0;
        return api;
      },
      limit(n) {
        if (n !== undefined) st.limit = n;
        return api;
      },
      async get() {
        const list = Array.from(docs.values()).filter((d) => matches(d, cond));
        return { data: list.slice(st.skip, st.skip + st.limit) };
      },
      async count() {
        return { total: Array.from(docs.values()).filter((d) => matches(d, cond)).length };
      }
    };
    return api;
  }

  return {
    async createCollection(name) {
      collections.add(name);
    },
    collection(name) {
      requireColl(name);
      return {
        doc(id) {
          return {
            async get() {
              if (!docs.has(id)) throw new Error('document not found');
              return { data: Object.assign({}, docs.get(id)) };
            },
            async update({ data }) {
              if (!docs.has(id)) return { stats: { updated: 0 } };
              Object.assign(docs.get(id), data);
              return { stats: { updated: 1 } };
            },
            async set({ data }) {
              docs.set(id, Object.assign({ _id: id }, data));
              return { stats: { updated: 1 } };
            }
          };
        },
        async add({ data }) {
          const id = data._id || 'auto_' + (docs.size + 1);
          if (docs.has(id)) throw new Error('duplicate _id: ' + id);
          docs.set(id, Object.assign({}, data, { _id: id }));
          return { _id: id };
        },
        where(cond) {
          return query(cond);
        },
        async count() {
          return { total: docs.size };
        }
      };
    },
    _docs: docs
  };
}

function codeOf(fn) {
  return fn().then(
    () => 0,
    (e) => (e && e.code) || -1
  );
}

async function main() {
  console.log('\n================ 登录与鉴权自检 ================');
  console.log('\n【A】账号初始化与口令存储');

  const db = createDb();
  const seeded = await auth.ensureSeed(db);
  eq('首次调用创建 4 个测试账号', seeded.created, 4);
  eq('账号总数为 4', db._docs.size, 4);

  const again = await auth.ensureSeed(db);
  eq('重复调用不重复建号', again.created, 0, 'created=' + again.created);

  // USER 表按 UserID 存主键，按 Username 找行
  const rowOf = (username) => Array.from(db._docs.values()).find((d) => d.Username === username);
  const stu = rowOf('stu001');
  ok('口令不以明文落库', !!stu && !!stu.Password && String(stu.Password).indexOf('Stu@2026') < 0 && !stu.password);
  ok('每个账号有独立随机盐', !!stu.Extra && !!stu.Extra.Salt && stu.Extra.Salt.length === 32, 'salt ' + String(stu.Extra.Salt).slice(0, 8) + '…');
  const samePwd = rowOf('stu999');
  ok('相同口令因盐不同而摘要不同', stu.Password !== samePwd.Password);
  ok('USER 行字段与说明书一致', !!stu.UserID && !!stu.Name && !!stu.Role && stu.Status === 1 && typeof stu.CreateTime === 'number');

  console.log('\n【B】登录校验');

  const acc = await auth.loginWithPassword(db, { accountId: 'stu001', password: 'Stu@2026' });
  eq('正确口令登录成功', acc.accountId, 'stu001');
  eq('登录返回角色为学生', acc.role, 1);
  ok('记录最近登录时间', !!rowOf('stu001').Extra.LastLoginAt);

  eq('错误口令返回 3004', await codeOf(() => auth.loginWithPassword(db, { accountId: 'stu001', password: 'wrong' })), 3004);
  const missMsg = await auth
    .loginWithPassword(db, { accountId: 'nobody', password: 'x' })
    .then(() => '')
    .catch((e) => e.message);
  const wrongMsg = await auth
    .loginWithPassword(db, { accountId: 'stu001', password: 'x' })
    .then(() => '')
    .catch((e) => e.message);
  ok('账号不存在与密码错误提示一致（防枚举）', missMsg === wrongMsg && !!missMsg, missMsg);

  eq('空账号返回 1001', await codeOf(() => auth.loginWithPassword(db, { accountId: '', password: '' })), 1001);
  eq('停用账号返回 3003', await codeOf(() => auth.loginWithPassword(db, { accountId: 'stu999', password: 'Stu@2026' })), 3003);
  eq('账号标识不区分大小写', (await auth.loginWithPassword(db, { accountId: 'STU001', password: 'Stu@2026' })).accountId, 'stu001');

  const tea = await auth.loginWithPassword(db, { accountId: 'tea001', password: 'Tea@2026' });
  const par = await auth.loginWithPassword(db, { accountId: 'par001', password: 'Par@2026' });
  eq('教师账号登录成功', tea.role, 2);
  eq('家长账号登录成功', par.role, 3);

  console.log('\n【C】令牌签发与校验');

  const signed = auth.sign(acc);
  ok('令牌为三段式签名串', /^v1\.[\w-]+\.[\w-]+$/.test(signed.token), signed.token.slice(0, 18) + '…');
  eq('访问令牌有效期 2 小时（说明书 3.1）', signed.expiresIn, 2 * 3600);
  const decoded = auth.verifyToken(signed.token);
  eq('令牌主题为 UserID（说明书主键）', decoded && decoded.sub, 'U202610130001');
  eq('令牌携带角色', decoded.role, 1);
  ok('令牌过期时间 = 现在 + 2 小时', Math.abs(decoded.exp * 1000 - (Date.now() + 2 * 3600 * 1000)) < 5000);

  const tampered = signed.token.slice(0, -2) + (signed.token.endsWith('AA') ? 'BB' : 'AA');
  eq('篡改签名被拒绝', auth.verifyToken(tampered), null);
  const withOtherSecret = auth.verifyToken('v1.' + signed.token.split('.')[1] + '.AAAA');
  eq('伪造签名被拒绝', withOtherSecret, null);
  eq('空令牌被拒绝', auth.verifyToken(''), null);

  const expired = auth.sign(acc, -10);
  eq('过期令牌被拒绝', auth.verifyToken(expired.token), null);

  const authed = await auth.authenticate(db, signed.token);
  eq('有效令牌可换取账号', authed.accountId, 'stu001');

  // 刷新令牌：只能换新访问令牌，不能当访问令牌用
  const pair = auth.issueTokens(authed);
  ok('同时签发访问令牌与刷新令牌', !!pair.token && !!pair.refreshToken && pair.refreshExpiresIn === 7 * 24 * 3600);
  eq('刷新令牌不能直接访问接口', await codeOf(() => auth.authenticate(db, pair.refreshToken)), 3001);
  const renewed = await auth.refreshTokens(db, pair.refreshToken);
  eq('刷新成功返回新访问令牌', renewed.expiresIn, 2 * 3600);
  eq('新访问令牌可用', (await auth.authenticate(db, renewed.token)).accountId, 'stu001');
  eq('拿访问令牌去刷新被拒', await codeOf(() => auth.refreshTokens(db, renewed.token)), 3001);
  eq('刷新令牌为空时被拒', await codeOf(() => auth.refreshTokens(db, '')), 3001);

  console.log('\n【D】退出登录与令牌失效');

  const beforeLogout = signed.token;
  await auth.revoke(db, authed);
  eq('退出后旧令牌立即失效', await codeOf(() => auth.authenticate(db, beforeLogout)), 3001);
  const relogin = await auth.loginWithPassword(db, { accountId: 'stu001', password: 'Stu@2026' });
  const fresh = auth.sign(relogin).token;
  eq('重新登录签发的新令牌可用', (await auth.authenticate(db, fresh)).accountId, 'stu001');

  console.log('\n【E】微信绑定与一键登录');

  eq('未绑定微信时一键登录返回 3005', await codeOf(() => auth.loginWithOpenid(db, 'openid_unknown')), 3005);
  const bind = await auth.bindOpenid(db, 'stu001', 'openid_A');
  eq('绑定当前微信', bind.reboundFrom, '');
  const wxAcc = await auth.loginWithOpenid(db, 'openid_A');
  eq('绑定后微信一键登录成功', wxAcc.accountId, 'stu001');

  const rebind = await auth.bindOpenid(db, 'par001', 'openid_A');
  eq('同一微信换绑到家长账号', rebind.reboundFrom, 'stu001');
  eq('原账号已解绑', (await auth.findByAccountId(db, 'stu001')).openid, '');
  eq('换绑后一键登录到新账号', (await auth.loginWithOpenid(db, 'openid_A')).accountId, 'par001');
  await auth.bindOpenid(db, 'stu001', 'openid_A');

  console.log('\n【F】对外字段与凭据');

  const pub = auth.sanitize(await auth.findByAccountId(db, 'stu001'));
  ok('对外字段不含盐与摘要', pub && pub.salt === undefined && pub.hash === undefined && pub.accountId === 'stu001');
  ok('对外字段标记微信已绑定', pub.wxBound === true);
  ok('对外字段不含口令', pub.password === undefined && pub.hash === undefined);
  ok('不再提供「下发测试账号」能力', auth.testAccounts === undefined);

  console.log('\n【G】角色访问白名单');

  ok('学生可做测试', auth.canAccess(1, 'quizStart') === true);
  ok('学生不可看班级学情', auth.canAccess(1, 'classReport') === false);
  ok('学生不可改词库', auth.canAccess(1, 'saveWord') === false);
  ok('教师不可做学生测试', auth.canAccess(2, 'quizStart') === false);
  ok('教师可维护词库', auth.canAccess(2, 'saveWord') === true);
  ok('教师可浏览内置题库', auth.canAccess(2, 'listBank') === true);
  ok('教师可批量加入题库词', auth.canAccess(2, 'importBankWords') === true);
  ok('学生不可批量加入词库', auth.canAccess(1, 'importBankWords') === false);
  ok('家长不可访问题库', auth.canAccess(3, 'listBank') === false);
  ok('教师可看班级学情', auth.canAccess(2, 'classReport') === true);
  ok('家长可看报告', auth.canAccess(3, 'getReport') === true);
  ok('教师可看报告', auth.canAccess(2, 'getReport') === true);
  ok('学生不可看报告（v1.9.29 起仅教师/家长）', auth.canAccess(1, 'getReport') === false);
  ok('学生可用单词预览（v1.9.30）', auth.canAccess(1, 'previewWords') === true);
  ok('教师也可用单词预览', auth.canAccess(2, 'previewWords') === true);
  ok('家长不可用单词预览', auth.canAccess(3, 'previewWords') === false);
  ok('家长不可取消掌握', auth.canAccess(3, 'unmasterWord') === false);
  ok('家长可看错题', auth.canAccess(3, 'wrongList') === true);
  ok('未登记的 action 默认放行（需登录）', auth.canAccess(3, 'getProfile') === true);

  console.log('\n【H】注册：校验、唯一性与建号');

  const v = require(path.join(ROOT, 'utils', 'validate.js'));
  ok('用户名规则：字母开头 3～20 位', v.checkUsername('newkid').ok === true && v.checkUsername('1abc').ok === false && v.checkUsername('ab').ok === false);
  ok('用户名允许下划线', v.checkUsername('lin_xiaoman').ok === true);
  ok('邮箱规则拦截缺域名', v.checkEmail('a@b').ok === false && v.checkEmail('a@b.com').ok === true);
  ok('密码需字母+数字', v.checkPassword('abcdefgh').ok === false && v.checkPassword('Abc12345').ok === true);
  ok('密码不能等于用户名', v.checkPassword('newkid123', { username: 'newkid123' }).ok === false);
  const st1 = v.strength('Abc12345');
  const st3 = v.strength('Abc12345!x');
  ok('强度分级：普通口令为中/弱，复杂口令更强', st1.level >= 1 && st3.level >= st1.level, 'Abc12345=' + st1.label + ' / Abc12345!x=' + st3.label);

  const avail = await auth.checkAvailability(db, { username: 'stu001', email: 'newkid@example.com' });
  ok('可用性：已存在用户名不可用', avail.username.available === false && !!avail.username.message, avail.username.message);
  ok('可用性：新邮箱可用', avail.email.available === true);
  eq('可用性：非法用户名给出格式提示', (await auth.checkAvailability(db, { username: '1' })).username.available, false);

  const created = await auth.registerAccount(db, {
    username: 'NewKid',
    email: 'NewKid@Example.com',
    password: 'Abc12345',
    confirm: 'Abc12345'
  });
  eq('注册成功返回用户名（小写归一）', created.username, 'newkid');
  eq('注册默认学生角色', created.role, 1);
  eq('注册账号状态正常', created.status, 1);
  eq('注册来源标记', created.source, 'register');
  eq('邮箱按小写存储', created.email, 'newkid@example.com');
  ok('注册口令同样加盐摘要', created.hash && String(created.hash).indexOf('Abc12345') < 0 && created.salt.length === 32);
  eq('账号总数 4 → 5', Array.from(db._docs.values()).filter((d) => d.Username).length, 5);

  const pubNew = auth.sanitize(created);
  ok('对外字段含用户名与邮箱、不含口令摘要', pubNew.username === 'newkid' && pubNew.email === 'newkid@example.com' && pubNew.hash === undefined && pubNew.salt === undefined);

  const loginByName = await auth.loginWithPassword(db, { accountId: 'newkid', password: 'Abc12345' });
  eq('新账号可用用户名登录', loginByName.accountId, 'newkid');
  const loginByMail = await auth.loginWithPassword(db, { accountId: 'NEWKID@example.com', password: 'Abc12345' });
  eq('新账号可用邮箱登录（不区分大小写）', loginByMail.accountId, 'newkid');

  const signedNew = auth.sign(loginByMail);
  eq('注册账号可签发并使用令牌', (await auth.authenticate(db, signedNew.token)).accountId, 'newkid');

  console.log('\n【I】注册的拒绝分支');

  eq('重复用户名 → 3006', await codeOf(() => auth.registerAccount(db, { username: 'stu001', email: 'other@example.com', password: 'Abc12345', confirm: 'Abc12345' })), 3006);
  eq('重复用户名大小写不敏感 → 3006', await codeOf(() => auth.registerAccount(db, { username: 'Stu001', email: 'other2@example.com', password: 'Abc12345', confirm: 'Abc12345' })), 3006);
  eq('重复邮箱 → 3007', await codeOf(() => auth.registerAccount(db, { username: 'newkid2', email: 'NEWKID@example.com', password: 'Abc12345', confirm: 'Abc12345' })), 3007);
  eq('弱口令 → 1001', await codeOf(() => auth.registerAccount(db, { username: 'newkid3', email: 'n3@example.com', password: 'abcdefgh', confirm: 'abcdefgh' })), 1001);
  eq('两次密码不一致 → 1001', await codeOf(() => auth.registerAccount(db, { username: 'newkid4', email: 'n4@example.com', password: 'Abc12345', confirm: 'Abc12346' })), 1001);
  eq('用户名格式非法 → 1001', await codeOf(() => auth.registerAccount(db, { username: '1abc', email: 'n5@example.com', password: 'Abc12345', confirm: 'Abc12345' })), 1001);
  eq('邮箱格式非法 → 1001', await codeOf(() => auth.registerAccount(db, { username: 'newkid6', email: 'bad@mail', password: 'Abc12345', confirm: 'Abc12345' })), 1001);
  eq('缺字段 → 1001', await codeOf(() => auth.registerAccount(db, {})), 1001);
  eq('被拒后账号数不变（仍为 5）', Array.from(db._docs.values()).filter((d) => d.Username).length, 5);

  console.log('\n【J】按角色注册与绑定码（说明书 M1-1）');

  // 班级邀请码表：说明书 3.7.5 学生/教师都用班级邀请码绑定
  await db.createCollection('CLASS');
  await db.collection('CLASS').add({
    data: { _id: 'C302', ClassID: 'C302', ClassName: '三（2）班', Grade: '三年级', TeacherID: 'U202609010002', InviteCode: 'A7K2P9QX', CreateTime: Date.now(), Extra: {} }
  });
  const classRow = () => db._docs.get('C302');

  eq('角色非法 → 1001', await codeOf(() => auth.registerAccount(db, { username: 'role9', email: 'r9@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 9 })), 1001);
  eq('学生邀请码无效 → 1002', await codeOf(() => auth.registerAccount(db, { username: 'kidbad', email: 'kb@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 1, bindCode: 'WRONG-1' })), 1002);
  eq('教师未填邀请码 → 1001', await codeOf(() => auth.registerAccount(db, { username: 'teabad', email: 'tb@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 2 })), 1001);
  eq('家长绑定码无效 → 1002', await codeOf(() => auth.registerAccount(db, { username: 'parbad', email: 'pb@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 3, bindCode: 'STU-0000' })), 1002);

  const kid = await auth.registerAccount(db, { username: 'kid01', email: 'kid01@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 1, bindCode: 'a7k2p9qx' });
  eq('学生按邀请码入班', kid.classId, 'C302');
  eq('学生角色', kid.role, 1);
  ok('学生自动获得家长绑定码', /^STU-\d{4}$/.test(kid.bindCode), kid.bindCode);

  const tea2 = await auth.registerAccount(db, { username: 'tea002', email: 'tea002@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 2, bindCode: 'A7K2P9QX' });
  eq('教师注册后接管班级', tea2.teacherBound, true);
  eq('CLASS.TeacherID 指向新教师', classRow().TeacherID, tea2.userId);
  eq('教师角色', tea2.role, 2);

  const par2 = await auth.registerAccount(db, { username: 'par002', email: 'par002@example.com', password: 'Abc12345', confirm: 'Abc12345', role: 3, bindCode: kid.bindCode });
  eq('家长按绑定码关联孩子', par2.parentId, kid.userId);
  eq('家长继承孩子班级', par2.classId, 'C302');
  eq('家长角色', par2.role, 3);

  const kidNoCode = await auth.registerAccount(db, { username: 'kid02', email: 'kid02@example.com', password: 'Abc12345', confirm: 'Abc12345' });
  eq('学生不填邀请码仍可建号（不入班）', kidNoCode.classId, '');

  const parRows = Array.from(db._docs.values()).filter((d) => d.ParentID === kid.userId);
  eq('USER.ParentID 落库正确', parRows.length, 1);
  eq('教师行 ClassID 落库正确', Array.from(db._docs.values()).find((d) => d.Username === 'tea002').ClassID, 'C302');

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
