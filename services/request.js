/**
 * services/request.js —— 统一请求适配器
 *
 * 演示环境走 mockAdapter（本地状态 + 人工延迟）；
 * 接入真实后端时，仅需把 mockAdapter 替换为 wx.request 实现，
 * 响应包结构保持 { code, message, data }，页面零改动。
 */

const store = require('../utils/store');

const LATENCY = { min: 120, max: 260 };

function delay() {
  const ms = LATENCY.min + Math.random() * (LATENCY.max - LATENCY.min);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 业务异常：code 参考 PRD 9.4 错误码表 */
function bizError(code, message, data) {
  const err = new Error(message || '请求失败');
  err.code = code;
  err.data = data || null;
  return err;
}

/**
 * 发起一次模拟请求
 * @param {(state:object)=>any} handler 业务处理函数，入参为状态快照
 * @param {{latency?:boolean}} option
 * @returns {Promise<{code:number,message:string,data:any}>}
 */
function request(handler, option) {
  const opt = option || {};
  const run = () => {
    const state = store.get();
    try {
      const data = handler(state);
      return { code: 0, message: 'ok', data: data === undefined ? null : data };
    } catch (e) {
      return { code: e.code || 2001, message: e.message || '服务异常，请稍后重试', data: e.data || null };
    }
  };

  if (opt.latency === false) {
    return Promise.resolve(run());
  }
  return delay().then(run);
}

module.exports = { request, bizError };
