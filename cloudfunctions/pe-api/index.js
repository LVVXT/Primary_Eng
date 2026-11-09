/**
 * 云函数 pe-api —— 「词阶」小程序后端唯一入口
 *
 * 调用：wx.cloud.callFunction({ name: 'pe-api', data: { action, payload } })
 * 返回：{ code, message, data, action, ts }
 *
 * 业务逻辑复用小程序端 services/api.js（通过 scripts/sync-cloud.js 同步到 lib/），
 * 存储层替换为 CloudBase NoSQL 集合 pe_state（见 server/store.js）。
 */

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const store = require('./lib/utils/store');
const api = require('./lib/services/api');

const ENV_ID = process.env.TCB_ENV || process.env.SCF_NAMESPACE || '';
const ACTIONS = Object.keys(api).filter((k) => typeof api[k] === 'function');

exports.main = async (event, context) => {
  const started = Date.now();
  const action = String((event && event.action) || '').trim();

  if (action === 'ping') {
    return {
      code: 0,
      message: 'ok',
      action,
      ts: started,
      data: {
        service: 'pe-api',
        env: ENV_ID,
        version: '1.1.0',
        actionCount: ACTIONS.length,
        serverTime: new Date().toISOString(),
        requestId: (context && context.request_id) || ''
      }
    };
  }

  if (!action || ACTIONS.indexOf(action) < 0) {
    return {
      code: 1001,
      message: '未知 action：' + (action || '(空)'),
      data: null,
      action,
      ts: started
    };
  }

  try {
    await store.load(db);
    const payload = (event && (event.payload || event.data)) || {};
    const res = await api[action](payload);
    await store.flush();
    return Object.assign({ action, ts: started }, res);
  } catch (e) {
    console.error('[pe-api]', action, e && e.message, e && e.stack);
    return {
      code: e.code || 2001,
      message: e.message || '云函数执行失败',
      data: null,
      action,
      ts: started
    };
  }
};
