/**
 * 云函数侧请求适配器：与客户端 services/request.js 同签名，
 * 区别是没有网络延迟、不做 Promise 包装，直接同步执行业务处理函数。
 */

const store = require('../utils/store');

function bizError(code, message, data) {
  const err = new Error(message || '请求失败');
  err.code = code;
  err.data = data || null;
  return err;
}

function request(handler) {
  const state = store.get();
  try {
    const data = handler(state);
    return { code: 0, message: 'ok', data: data === undefined ? null : data };
  } catch (e) {
    return {
      code: e.code || 2001,
      message: e.message || '服务异常，请稍后重试',
      data: e.data || null
    };
  }
}

module.exports = { request, bizError };
