/**
 * services/config.js —— 运行形态开关
 *
 * useCloud = true  ：调用 CloudBase 云函数 pe-api（线上形态，本文件默认）
 * useCloud = false ：使用本地 mock（断网演示 / 离线开发，数据存 wx storage）
 *
 * 部署新环境时只改 envId；接自建后端时改 functionName 或替换 services/cloud.js。
 */

module.exports = {
  useCloud: true,
  envId: 'pri-eng1-d5gujvaghe0a24986',
  functionName: 'pe-api',
  version: 'v1.1.0'
};
