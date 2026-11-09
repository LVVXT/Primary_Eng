/**
 * services/cloud.js —— 云函数调用适配层
 *
 * 把 { action, payload } 发给云函数 pe-api，并把返回值规范成
 * { code, message, data }。页面与 services/api.js 无需感知云开发细节。
 */

const config = require('./config');

function supported() {
  return !!(wx && wx.cloud && typeof wx.cloud.callFunction === 'function');
}

/**
 * @param {string} action 业务 action（与 services/api.js 方法名一致）
 * @param {object} payload 入参
 * @returns {Promise<{code:number,message:string,data:any}>}
 */
function call(action, payload) {
  return new Promise((resolve) => {
    if (!config.useCloud) {
      resolve({ code: 2001, message: '当前为本地模式', data: null });
      return;
    }
    if (!supported()) {
      resolve({ code: 2001, message: '当前基础库不支持云开发，请升级微信', data: null });
      return;
    }
    wx.cloud.callFunction({
      name: config.functionName,
      data: { action, payload: payload || {} }
    }).then((res) => {
      const r = res && res.result;
      if (r && typeof r === 'object' && typeof r.code === 'number') {
        resolve(r);
        return;
      }
      resolve({ code: 2001, message: '接口返回格式异常', data: r || null });
    }).catch((err) => {
      const msg = (err && (err.errMsg || err.message)) || '网络异常，请稍后重试';
      resolve({
        code: 2001,
        message: msg.indexOf('FunctionName') >= 0 || msg.indexOf('not found') >= 0
          ? '后端函数未部署，请先部署 pe-api'
          : msg,
        data: null
      });
    });
  });
}

module.exports = { call, supported };
