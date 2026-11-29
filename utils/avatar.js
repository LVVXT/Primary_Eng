/**
 * utils/avatar.js —— 头像工具（WeChat 头像的获取与保存）
 *
 * 规则（PRD F1.1 / design.md 5.1）：
 *   · 已绑定微信 且 同步过头像 → 用微信头像（`user.avatarUrl`）；
 *   · 其它情况（未绑定 / 未同步 / 图片加载失败）→ 沿用「姓名首字」头像（`user.avatar`）。
 *
 * 微信侧只提供 `open-type="chooseAvatar"` 这一种合规方式读取头像
 * （`wx.getUserProfile` 自 2022-10-25 起只返回匿名信息与灰色默认头像，不能用来做头像）。
 * 拿到的是临时文件，正式环境需要先上传云存储换成 fileID 再落库。
 */

const api = require('../services/api');
const config = require('../services/config');

/** 当前是否具备云存储能力（本地演示模式没有） */
function cloudReady() {
  return !!config.useCloud
    && typeof wx !== 'undefined'
    && wx.cloud
    && typeof wx.cloud.uploadFile === 'function';
}

/** 从临时文件路径里取扩展名，默认 png */
function extOf(filePath) {
  const m = String(filePath || '').match(/\.([a-zA-Z0-9]{2,5})$/);
  return m ? m[1].toLowerCase() : 'png';
}

/**
 * 把临时头像文件上传到云存储，返回可直接放进 <image src> 的地址。
 * 上传失败不抛错，退化为临时路径（本次会话内可用，下次启动失效）。
 * @param {string} tempPath chooseAvatar 返回的临时路径
 * @param {string} userId 用于生成云存储路径，便于排查
 * @returns {Promise<string>}
 */
function upload(tempPath, userId) {
  if (!tempPath) return Promise.resolve('');
  if (!cloudReady()) return Promise.resolve(tempPath);
  const cloudPath = 'avatar/' + (userId || 'u') + '_' + Date.now() + '.' + extOf(tempPath);
  return wx.cloud.uploadFile({ cloudPath, filePath: tempPath })
    .then((res) => (res && res.fileID ? res.fileID : tempPath))
    .catch(() => tempPath);
}

/**
 * 保存微信头像：上传 → 写账号
 * @param {string} tempPath chooseAvatar 返回的临时路径
 * @param {string} userId 当前用户 ID
 * @returns {Promise<{code:number,message:string,data:object}>} 与其它接口同样的返回结构
 */
function saveWechatAvatar(tempPath, userId) {
  if (!tempPath) return Promise.resolve({ code: 1001, message: '没有拿到头像', data: null });
  return upload(tempPath, userId).then((url) => api.saveAvatar({ url }));
}

/**
 * 页面上「该显示哪种头像」的唯一判断口径（两处页面共用，避免各写一套）
 * @param {{avatarUrl?:string, avatar?:string}} user 用户对象
 * @param {boolean} broken 当前页是否已经加载失败
 * @returns {{kind:'image'|'letter', src:string}}
 */
function resolve(user, broken) {
  const u = user || {};
  const url = String(u.avatarUrl || '').trim();
  if (url && !broken) return { kind: 'image', src: url };
  return { kind: 'letter', src: String(u.avatar || '词').slice(0, 1) };
}

module.exports = { upload, saveWechatAvatar, resolve, cloudReady, extOf };
