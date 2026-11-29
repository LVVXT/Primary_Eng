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
  version: 'v1.2.0',

  /**
   * 单词发音音源模板（{word} 会被替换为单词）
   * 优先级：单词自带 audio > 本模板 > 模拟播放
   * 需在小程序后台把域名加入 downloadFile 合法域名；换自建音频改这里即可。
   */
  audioBase: 'https://dict.youdao.com/dictvoice?audio={word}&type=2',

  /**
   * 整句发音音源模板（{text} 会被替换为整句，用于听句选词 / 听对话 / 听数字）
   * 单词音源不支持整句（会返回 500），所以听音题按 listenKind 走不同模板。
   * 域名 fanyi.baidu.com 同样需要加入 downloadFile 合法域名。
   */
  audioSentenceBase: 'https://fanyi.baidu.com/gettts?lan=en&text={text}&spd=3&source=web&per={per}',

  // onPlay 超时（毫秒），超时即判失败并降级
  audioTimeout: 4000,

  /**
   * 听力音频本地缓存条数上限（LRU）。
   * 一条听力录音约 15~40KB，120 条约 2~5MB，远低于小程序本地文件额度。
   */
  audioCacheLimit: 120,

  /** 是否在进入听力题 / 切下一题时预取音频（关掉则只在点击时下载） */
  audioPreload: true,

  /**
   * 听力题优先用「固定录音」（mock/audio-map.js 里的云存储 fileID），
   * 命中则不再现场拼 TTS：发音稳定、不再受第三方 TTS 限流影响。
   * 映射缺失或下载失败时自动回退 TTS，所以置 false 可整体退回旧行为。
   */
  audioFixed: true,

  // 云函数调用超时（毫秒）：超时按网络失败处理，页面可重试，不会一直转圈
  callTimeout: 15000
};
