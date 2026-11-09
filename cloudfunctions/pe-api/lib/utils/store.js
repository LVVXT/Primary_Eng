/**
 * 云函数侧状态容器：把整份业务快照读写到 CloudBase NoSQL 集合 pe_state
 *
 * 与小程序端 utils/store.js 保持同一套接口（init/get/save/reset），
 * 因此 services/api.js 的业务代码可以原样复用：
 *   load() → 业务处理（同步）→ flush() 写回
 */

const { createSeed } = require('../mock/seed');

const COLLECTION = 'pe_state';
const DOC_ID = 'main';
const SCHEMA = 4;

let state = null;
let dirty = false;
let database = null;

function strip(doc) {
  const out = Object.assign({}, doc);
  delete out._id;
  delete out._openid;
  return out;
}

async function load(db) {
  database = db || database;
  if (!database) throw new Error('database not ready');
  if (state) return state;

  try {
    const res = await database.collection(COLLECTION).doc(DOC_ID).get();
    const doc = res && res.data;
    if (doc && doc.schema === SCHEMA) {
      state = strip(doc);
      return state;
    }
  } catch (e) {
    // 集合或文档不存在：走种子初始化
  }

  state = createSeed();
  dirty = true;
  await flush();
  return state;
}

function get() {
  return state;
}

function save() {
  dirty = true;
  return state;
}

async function flush() {
  if (!dirty || !state || !database) return;
  const data = strip(state);
  try {
    await database.collection(COLLECTION).doc(DOC_ID).set({ data });
    dirty = false;
  } catch (e) {
    // 文档不存在时 set 会失败，改为 add（带固定 _id）
    try {
      await database.collection(COLLECTION).add({ data: Object.assign({ _id: DOC_ID }, data) });
      dirty = false;
    } catch (e2) {
      throw e2;
    }
  }
}

function reset() {
  state = createSeed();
  dirty = true;
  return state;
}

module.exports = { init: load, load, get, save, flush, reset, COLLECTION, DOC_ID };
