/**
 * scripts/check-db.js —— 数据库设计说明书一致性自检
 *
 * 校验三件事：
 *   1. 代码里的表/字段/索引是否与说明书第 5、6、8 章逐项一致；
 *   2. 内存快照 ⇄ 表行的双向转换是否无损（WORD / ANSWER_RECORD / WRONG_WORD / TRAIN_PLAN / CLASS / REPORT …）；
 *   3. 说明书第 6 章的字段约束、唯一键、外键式引用与差量写入是否真的生效。
 *
 * 运行：node scripts/check-db.js
 */

const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const S = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'schema.js'));
const repo = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'server', 'repo.js'));
const { createSeed } = require(path.join(ROOT, 'mock', 'seed.js'));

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

/* ---------------------- 说明书原文（用于逐项对照） ---------------------- */

const DOC_TABLES = {
  USER: ['UserID', 'Name', 'Role', 'Phone', 'PhoneEnc', 'Password', 'ClassID', 'ParentID', 'CreateTime', 'Status', 'ConsentTime'],
  CLASS: ['ClassID', 'ClassName', 'Grade', 'TeacherID', 'CreateTime', 'InviteCode'],
  WORD: ['WordID', 'Word', 'Phonetic', 'Meaning', 'PartOfSpeech', 'Level', 'Frequency', 'Example', 'Unit', 'Status', 'AuditNote'],
  QUESTION: ['QuestionID', 'Type', 'Content', 'Options', 'Answer', 'WordID', 'Difficulty', 'CreateTime'],
  ANSWER_RECORD: ['RecordID', 'UserID', 'QuestionID', 'SubmittedAnswer', 'IsCorrect', 'AnswerTime', 'Duration', 'SessionID'],
  WRONG_WORD: ['WrongID', 'UserID', 'WordID', 'WrongCount', 'LastWrongTime', 'FirstWrongTime', 'Mastered'],
  TRAIN_PLAN: ['PlanID', 'UserID', 'CreateTime', 'TrainType', 'QuestionList', 'Status', 'FinishTime'],
  REPORT: ['ReportID', 'UserID', 'CreateTime', 'StartDate', 'EndDate', 'Progress', 'MasteredCount', 'WrongTotal', 'AbilityLevel', 'Warning']
};

const DOC_INDEXES = [
  ['PRIMARY', 'USER', ['UserID'], true],
  ['uk_user_phone', 'USER', ['Phone'], true],
  ['idx_user_class', 'USER', ['ClassID'], false],
  ['idx_user_parent', 'USER', ['ParentID'], false],
  ['idx_word_level', 'WORD', ['Level', 'Frequency'], false],
  ['uk_word_word', 'WORD', ['Word'], true],
  ['idx_question_word', 'QUESTION', ['WordID', 'Difficulty'], false],
  ['idx_answer_user_time', 'ANSWER_RECORD', ['UserID', 'AnswerTime'], false],
  ['idx_answer_question', 'ANSWER_RECORD', ['QuestionID'], false],
  ['uk_wrong_user_word', 'WRONG_WORD', ['UserID', 'WordID'], true],
  ['idx_wrong_mastered', 'WRONG_WORD', ['UserID', 'Mastered'], false],
  ['idx_plan_user_time', 'TRAIN_PLAN', ['UserID', 'CreateTime'], false],
  ['idx_report_user_time', 'REPORT', ['UserID', 'CreateTime'], false]
];

/* ---------------------- 内存数据库（带写入计数） ---------------------- */

function createDb() {
  const cols = new Map();
  const stats = { set: {}, remove: {} };

  function store(name) {
    if (!cols.has(name)) cols.set(name, new Map());
    return cols.get(name);
  }

  function mark(kind, name) {
    stats[kind][name] = (stats[kind][name] || 0) + 1;
  }

  function query(docs, cond) {
    const st = { skip: 0, limit: 100, order: null };
    const api = {
      orderBy(f, d) {
        st.order = [f, d === 'desc' ? -1 : 1];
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
        let list = Array.from(docs.values()).filter((x) => Object.keys(cond).every((k) => x[k] === cond[k]));
        if (st.order) {
          const [f, dir] = st.order;
          list.sort((a, b) => (a[f] > b[f] ? dir : a[f] < b[f] ? -dir : 0));
        }
        return { data: list.slice(st.skip, st.skip + st.limit) };
      },
      async count() {
        return { total: Array.from(docs.values()).filter((x) => Object.keys(cond).every((k) => x[k] === cond[k])).length };
      }
    };
    return api;
  }

  return {
    cols,
    stats,
    async createCollection() {},
    collection(name) {
      const docs = store(name);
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
              mark('set', name);
              docs.set(id, Object.assign({ _id: id }, data));
              return { stats: { updated: 1 } };
            },
            async remove() {
              mark('remove', name);
              docs.delete(id);
              return { stats: { removed: 1 } };
            }
          };
        },
        async add({ data }) {
          const id = data._id || 'auto_' + docs.size;
          if (docs.has(id)) throw new Error('duplicate _id');
          docs.set(id, Object.assign({}, data, { _id: id }));
          return { _id: id };
        },
        where(cond) {
          return query(docs, cond);
        },
        orderBy(f, d) {
          return query(docs, {}).orderBy(f, d);
        },
        async count() {
          return { total: docs.size };
        }
      };
    }
  };
}

function rowsOf(db, name) {
  const m = db.cols.get(name);
  return m ? Array.from(m.values()) : [];
}

async function main() {
  console.log('\n================ 数据库设计一致性自检 ================');

  console.log('\n【A】表与字段（对照说明书第 8 章）');
  Object.keys(DOC_TABLES).forEach((t) => {
    const def = S.TABLES[t];
    ok('表 ' + t + ' 已定义', !!def, def ? def.collection : '缺失');
    if (!def) return;
    const names = def.fields.map((f) => f.name);
    const missing = DOC_TABLES[t].filter((f) => names.indexOf(f) < 0);
    eq('  ' + t + ' 说明书字段齐全', missing.length, 0, missing.length ? '缺 ' + missing.join(',') : DOC_TABLES[t].length + ' 个字段');
  });

  console.log('\n【B】索引（对照说明书 5-2）');
  eq('索引总数（说明书 13 + 扩展 3 + 审计 2）', S.INDEXES.length, 18);
  DOC_INDEXES.forEach(([name, table, fields, unique]) => {
    const hit = S.INDEXES.find((i) => i.name === name);
    ok('索引 ' + name, !!hit && hit.table === table && hit.unique === !!unique
      && hit.fields.join(',') === fields.join(','),
    hit ? hit.table + '(' + hit.fields.join(',') + ')' : '缺失');
  });

  console.log('\n【C】快照 → 表行');
  const state = createSeed();
  const rows = repo.toRows(state);
  eq('CLASS 1 行', rows.CLASS.length, 1);
  eq('WORD 行数 = 词库条数', rows.WORD.length, state.words.length, state.words.length + ' 个词');
  eq('ANSWER_RECORD 行数 = 答题记录数', rows.ANSWER_RECORD.length, state.answers.length, state.answers.length + ' 条');
  eq('WRONG_WORD 行数 = 错题数', rows.WRONG_WORD.length, state.wrongWords.length, state.wrongWords.length + ' 条');
  eq('TRAIN_PLAN 行数 = 方案数', rows.TRAIN_PLAN.length, state.plans.length);
  eq('USER_WORD_STATE 行数 = 词数', rows.USER_WORD_STATE.length, state.words.length);
  eq('QUESTION 行数 = 方案内题目数', rows.QUESTION.length, state.plans[0].questions.length);
  eq('CONFIG 单文档', rows.CONFIG.length, 1);

  const w = rows.WORD.find((x) => x.WordID === 'W025');
  eq('WORD.Frequency 由 high/mid/low 映射为 1/2/3', w.Frequency, 2, 'mid → ' + w.Frequency);
  ok('WORD.Extra 保留音标/词根/例句译文', !!w.Extra.Roots && !!w.Extra.UKPhonetic && !!w.Extra.ExampleCN);
  const ans = rows.ANSWER_RECORD[0];
  ok('ANSWER_RECORD 含 SubmittedAnswer 字段', Object.prototype.hasOwnProperty.call(ans, 'SubmittedAnswer'));
  ok('ANSWER_RECORD.Duration 在 0~3600', ans.Duration >= 0 && ans.Duration <= 3600, ans.Duration + 's');
  eq('WRONG_WORD 主键前缀 X/W', rows.WRONG_WORD[0].WrongID.slice(0, 2), 'WW');
  eq('TRAIN_PLAN.TrainType 由 wrong 映射为 1', rows.TRAIN_PLAN[0].TrainType, 1);
  eq('CLASS.TeacherID 指向教师 UserID', rows.CLASS[0].TeacherID, 'U202609010002');

  console.log('\n【D】表行 → 快照（往返一致）');
  const back = repo.fromRows(rows);
  eq('词汇数往返一致', back.words.length, state.words.length);
  eq('词义往返一致', back.words.find((x) => x.id === 'W025').cn, state.words.find((x) => x.id === 'W025').cn);
  eq('词性往返一致', back.words.find((x) => x.id === 'W025').pos, state.words.find((x) => x.id === 'W025').pos);
  eq('频率往返一致', back.words.find((x) => x.id === 'W025').freq, 'mid');
  eq('答题记录往返一致', back.answers.length, state.answers.length);
  eq('错题次数往返一致', back.wrongWords.length, state.wrongWords.length);
  eq('班级名称往返一致', back.classInfo.name, state.classInfo.name);
  ok('学习状态往返一致', JSON.stringify(Object.keys(back.wordStates)) === JSON.stringify(Object.keys(state.wordStates)));

  console.log('\n【E】字段约束（说明书 6-3）');
  const bad = (t, patch) => S.validateRow(t, Object.assign({}, rows[t][0], patch)).ok;
  ok('WORD.Level 越界（7）被拒', bad('WORD', { Level: 7 }) === false);
  ok('WORD.Level 合法（1~6）通过', bad('WORD', { Level: 6 }) === true);
  ok('WORD.Frequency 越界（4）被拒', bad('WORD', { Frequency: 4 }) === false);
  ok('WORD.Status 非法（9）被拒', bad('WORD', { Status: 9 }) === false);
  ok('QUESTION.Difficulty 越界（6）被拒', bad('QUESTION', { Difficulty: 6 }) === false);
  ok('ANSWER_RECORD.Duration 超上限（3601）被拒', bad('ANSWER_RECORD', { Duration: 3601 }) === false);
  ok('ANSWER_RECORD.IsCorrect 非法（2）被拒', bad('ANSWER_RECORD', { IsCorrect: 2 }) === false);
  ok('WRONG_WORD.WrongCount 小于 1 被拒', bad('WRONG_WORD', { WrongCount: 0 }) === false);
  ok('REPORT.Progress 超 100 被拒', bad('REPORT', { Progress: 101 }) === false);
  ok('REPORT.AbilityLevel 非 A~D 被拒', bad('REPORT', { AbilityLevel: 'E' }) === false);
  ok('TRAIN_PLAN.Status 非法（3）被拒', bad('TRAIN_PLAN', { Status: 3 }) === false);
  ok('USER.Role 非法（4）被拒', S.validateRow('USER', { UserID: 'U1', Name: 'x', Role: 4, CreateTime: Date.now(), Status: 1, Username: 'x' }).ok === false);

  console.log('\n【F】唯一键（说明书 5-2 / 6-2）');
  const dupWords = rows.WORD.slice(0, 2).map((x) => Object.assign({}, x, { Word: 'apple' }));
  ok('WORD.Word 重复被拒', S.checkUnique('WORD', dupWords).ok === false);
  const dupWrong = [
    { WrongID: 'WW1', UserID: 'U1', WordID: 'W1', WrongCount: 1, Mastered: 0 },
    { WrongID: 'WW2', UserID: 'U1', WordID: 'W1', WrongCount: 2, Mastered: 0 }
  ];
  ok('WRONG_WORD(UserID,WordID) 重复被拒', S.checkUnique('WRONG_WORD', dupWrong).ok === false);
  ok('正常错题数据通过唯一键检查', S.checkUnique('WRONG_WORD', rows.WRONG_WORD).ok === true);

  console.log('\n【G】写入与差量（首次落库 + 只写变化行）');
  const db = createDb();
  const init = await repo.init(db, createSeed);
  eq('首次初始化来源为种子', init.source, 'seed');
  eq('WORD 落库行数', rowsOf(db, 'WORD').length, rows.WORD.length);
  eq('USER_WORD_STATE 落库行数', rowsOf(db, 'USER_WORD_STATE').length, rows.WORD.length);
  eq('CONFIG 落库行数', rowsOf(db, 'CONFIG').length, 1);

  const again = await repo.init(db, createSeed);
  eq('二次初始化命中已有表', again.source, 'existing');

  // 只改一个词，差量应只写 1 行
  const s2 = JSON.parse(JSON.stringify(init.state));
  s2.words.find((x) => x.id === 'W025').cn = '雨伞（改）';
  const r2 = repo.toRows(s2);
  db.stats.set = {};
  await repo.writeDiff(db, init.rows, r2);
  eq('只更新变化的一行 WORD', db.stats.set.WORD || 0, 1);
  eq('未变化的表不写', (db.stats.set.ANSWER_RECORD || 0) + (db.stats.set.WRONG_WORD || 0), 0);

  // 删除一个词，差量应删除 1 行
  const s3 = JSON.parse(JSON.stringify(s2));
  s3.words = s3.words.filter((x) => x.id !== 'W025');
  s3.wordStates = s3.wordStates;
  const r3 = repo.toRows(s3);
  db.stats.remove = {};
  await repo.writeDiff(db, r2, r3);
  eq('删除消失的 WORD 行', db.stats.remove.WORD || 0, 1);

  console.log('\n【G2】历史脏数据：CONFIG.Rules 为空时不能崩');
  const dbBad = createDb();
  const badRows = repo.toRows(createSeed());
  badRows.CONFIG[0].Rules = {}; // 模拟早期版本把 Rules 写成空对象
  await repo.writeAll(dbBad, badRows);

  const badInit = await repo.init(dbBad, createSeed);
  eq('脏数据也能正常读出状态', badInit.source, 'existing');
  ok('Rules 为空 → ability 补默认值', badInit.state.rules.ability && badInit.state.rules.ability.A === 0.9,
    JSON.stringify(badInit.state.rules.ability));
  ok('Rules 为空 → 其它阈值也补齐',
    badInit.state.rules.trainMax === 10 && badInit.state.rules.reportRange === 7
      && badInit.state.rules.upgradeLine === 0.8);
  ok('缺字段能被识别（触发自愈写入）', repo.rulesIncomplete(badInit.rows.CONFIG[0].Rules) === true);
  ok('完整规则不会被误判为缺字段', repo.rulesIncomplete(repo.normalizeRules(badInit.rows.CONFIG[0].Rules)) === false);

  // 模拟 store.repairConfig 的自愈：补全后写回一次
  const fixedRow = Object.assign({}, badInit.rows.CONFIG[0], { Rules: repo.normalizeRules(badInit.rows.CONFIG[0].Rules) });
  await repo.writeDiff(dbBad, {}, { CONFIG: [fixedRow] }, { deleteAllow: [] });
  const reread = await repo.init(dbBad, createSeed);
  ok('自愈后数据库里的 Rules 已完整', repo.rulesIncomplete(reread.rows.CONFIG[0].Rules) === false);
  eq('自愈后 ability.A 落库为 0.9', reread.rows.CONFIG[0].Rules.ability.A, 0.9);
  ok('自愈不会影响其它配置', reread.rows.CONFIG[0].GradeConfig && !!reread.rows.CONFIG[0].GradeConfig.weights);

  console.log('\n【H】旧快照迁移（pe_state → 分表）');
  const db2 = createDb();
  const legacyState = createSeed();
  await db2.collection('pe_state').doc('main').set({ data: Object.assign({}, legacyState) });
  const migrated = await repo.init(db2, createSeed);
  eq('迁移来源标记为 legacy', migrated.source, 'legacy');
  eq('迁移后 WORD 行数', rowsOf(db2, 'WORD').length, legacyState.words.length);
  eq('迁移后答题记录行数', rowsOf(db2, 'ANSWER_RECORD').length, legacyState.answers.length);
  ok('迁移后快照可用（含词汇与状态）', migrated.state.words.length === legacyState.words.length
    && Object.keys(migrated.state.wordStates).length === Object.keys(legacyState.wordStates).length);

  console.log('\n【I】学生状态归属不受角色影响');
  const teacherView = JSON.parse(JSON.stringify(init.state));
  teacherView.savedStudent = { id: 'U202610130001', name: '林小满', role: 1, level: 3 };
  teacherView.user = { id: 'U202609010002', name: '王雅静', role: 2 };
  const tr = repo.toRows(teacherView);
  eq('教师视角下学习状态仍挂在学生 UserID', tr.USER_WORD_STATE[0].UserID, 'U202610130001');

  console.log('\n【J】唯一索引冲突时按业务键合并（多实例内存快照不一致）');
  const existing = { _id: 'WW-old-id', WrongID: 'WW-old-id', UserID: 'U1', WordID: 'W1', WrongCount: 2, Mastered: 0 };
  const calls = [];
  const fakeDb = {
    collection() {
      return {
        doc() {
          return {
            set: async () => { calls.push('set'); throw new Error('E11000 duplicate key error uk_wrong_user_word'); },
            update: async (arg) => { calls.push('update'); Object.assign(existing, arg.data); }
          };
        },
        where() {
          return { limit() { return { get: async () => ({ data: [existing] }) }; } };
        },
        add: async () => { calls.push('add'); throw new Error('should not add'); }
      };
    }
  };
  let threw = '';
  try {
    await repo.writeRows(fakeDb, 'WRONG_WORD', [
      { _id: 'WWnew', WrongID: 'WWnew', UserID: 'U1', WordID: 'W1', WrongCount: 1, Mastered: 0 }
    ]);
  } catch (e) {
    threw = e.message || String(e);
  }
  eq('唯一索引冲突不再抛 2001', threw, '');
  ok('冲突时走 update 而不是新增', calls.indexOf('update') >= 0 && calls.indexOf('add') < 0, calls.join(','));
  eq('计数器取较大值，不被覆盖回 1', existing.WrongCount, 2);

  console.log('\n【K】按用户读逐词状态（跨实例掌握可见）');
  const allStates = [
    { _id: 'U1:W001', UserID: 'U1', WordID: 'W001', State: 3 },
    { _id: 'U1:W002', UserID: 'U1', WordID: 'W002', State: 1 },
    { _id: 'U2:W001', UserID: 'U2', WordID: 'W001', State: 3 }
  ];
  const stateDb = {
    collection() {
      return {
        where(w) {
          const rows = allStates.filter((r) => r.UserID === w.UserID);
          const page = (n, m) => ({ get: async () => ({ data: rows.slice(n, n + m) }) });
          return {
            skip(n) { return { limit(m) { return page(n, m); } }; },
            limit(m) { return page(0, m); }
          };
        }
      };
    }
  };
  const mine = await repo.readWordStatesByUser(stateDb, 'U1');
  eq('只读当前学生的逐词状态', mine.length, 2);
  ok('能看到刚掌握的那一行', mine.some((r) => r.WordID === 'W001' && r.State === 3));
  eq('空 userId 直接返回空', (await repo.readWordStatesByUser(stateDb, '')).length, 0);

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
