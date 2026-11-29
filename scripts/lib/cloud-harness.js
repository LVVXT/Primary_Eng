/**
 * scripts/lib/cloud-harness.js —— 联调自检用的最小运行环境
 *
 * 把「客户端 services/api.js → services/cloud.js → wx.cloud.callFunction →
 * 云函数 index.main → 鉴权 → 业务 → 内存分表库」串起来跑，
 * 并暴露调用次数 / 失败注入 / store 句柄，便于验证缓存、超时与会话恢复。
 */

const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');

function createDb() {
  const cols = new Map();

  function store(name) {
    if (!cols.has(name)) cols.set(name, new Map());
    return cols.get(name);
  }

  function matches(doc, cond) {
    return Object.keys(cond).every((k) => doc[k] === cond[k]);
  }

  function query(docs, cond) {
    const st = { skip: 0, limit: 100, order: null };
    const api = {
      orderBy(field, dir) {
        st.order = [field, dir === 'desc' ? -1 : 1];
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
        let list = Array.from(docs.values()).filter((d) => matches(d, cond));
        if (st.order) {
          const f = st.order[0];
          const dir = st.order[1];
          list.sort((a, b) => (a[f] > b[f] ? dir : a[f] < b[f] ? -dir : 0));
        }
        return { data: list.slice(st.skip, st.skip + st.limit) };
      },
      async count() {
        return { total: Array.from(docs.values()).filter((d) => matches(d, cond)).length };
      }
    };
    return api;
  }

  return {
    _cols: cols,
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
              docs.set(id, Object.assign({ _id: id }, data));
              return { stats: { updated: 1 } };
            },
            async remove() {
              docs.delete(id);
              return { stats: { removed: 1 } };
            }
          };
        },
        async add({ data }) {
          const id = data._id || 'auto_' + (docs.size + 1);
          if (docs.has(id)) throw new Error('duplicate _id');
          docs.set(id, Object.assign({}, data, { _id: id }));
          return { _id: id };
        },
        where(cond) {
          return query(docs, cond);
        },
        orderBy(field, dir) {
          return query(docs, {}).orderBy(field, dir);
        },
        async count() {
          return { total: docs.size };
        }
      };
    }
  };
}

/**
 * @param {{failAction?:string, hangAction?:string}} options
 *   failAction：该 action 直接走网络失败；hangAction：该 action 永不返回（验证超时）
 */
function createHarness(options) {
  const opts = options || {};
  const db = createDb();
  const calls = [];
  let openid = '';

  const fakeSdk = {
    DYNAMIC_CURRENT_ENV: 'test-env',
    init() {},
    database() {
      return db;
    },
    getWXContext() {
      return { OPENID: openid, APPID: 'wx_test' };
    }
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'wx-server-sdk') return fakeSdk;
    return origLoad.apply(this, arguments);
  };

  const storage = new Map();
  const nav = { reLaunch: [], toast: [], redirect: [] };

  global.wx = {
    getSystemInfoSync() {
      return { statusBarHeight: 20, windowWidth: 375, windowHeight: 667, screenWidth: 375, screenHeight: 667 };
    },
    getStorageSync(key) {
      return storage.has(key) ? storage.get(key) : '';
    },
    setStorageSync(key, val) {
      storage.set(key, val);
    },
    removeStorageSync(key) {
      storage.delete(key);
    },
    reLaunch(opt) {
      nav.reLaunch.push(opt.url);
    },
    redirectTo(opt) {
      nav.redirect.push(opt.url);
    },
    showToast(opt) {
      nav.toast.push(opt.title);
    },
    cloud: {
      callFunction({ name, data }) {
        calls.push(data.action);
        if (opts.failAction === data.action) {
          return Promise.reject({ errMsg: 'request:fail mock network error' });
        }
        if (opts.hangAction === data.action) {
          return new Promise(() => {});
        }
        return Promise.resolve().then(async () => {
          const main = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'index.js')).main;
          const result = await main(data, { request_id: 'test' });
          return { result };
        });
      }
    }
  };

  global.getCurrentPages = () => [{ route: 'pages/home/home' }];

  // 先按「小程序形态」加载客户端代码，再标记云函数运行时，
  // 否则 api.js 会把自身判定为云函数环境而走本地实现
  const api = require(path.join(ROOT, 'services', 'api.js'));
  const session = require(path.join(ROOT, 'services', 'session.js'));
  const cloud = require(path.join(ROOT, 'services', 'cloud.js'));
  const config = require(path.join(ROOT, 'services', 'config.js'));
  // 与云函数内部 require('./lib/utils/store') 是同一个模块实例
  const store = require(path.join(ROOT, 'cloudfunctions', 'pe-api', 'lib', 'utils', 'store.js'));
  process.env.SCF_NAMESPACE = 'test-env';

  async function login(accountId, password) {
    const res = await api.loginByPassword({ accountId, password });
    if (res.code === 0) session.save(res.data);
    return res;
  }

  async function register(payload) {
    const res = await api.register(payload);
    if (res.code === 0) session.save(res.data);
    return res;
  }

  function setOpenid(v) {
    openid = String(v || '');
    return openid;
  }

  return { db, api, session, cloud, config, store, calls, nav, opts, login, register, setOpenid, openid: () => openid };
}

module.exports = { createHarness };
