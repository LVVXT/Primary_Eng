/**
 * mock/config.js —— 分级规则与全局参数（模拟数据）
 * 对应 PRD 6.8 可配置参数总表：全部外置，页面不硬编码。
 */

const GRADE_CONFIG = {
  version: 'v1.3',
  updatedAt: '2026-10-28 14:20',
  updatedBy: '陈教研',
  // 三级权重，合计必须为 1（P10 校验）
  weights: { diff: 0.5, freq: 0.3, course: 0.2 },
  // 频率系数
  freqCoef: { high: 1.0, mid: 0.7, low: 0.4 },
  // 分级公式归一化修正（PRD 6.1 校验发现 / R2，默认关闭，由教研确认后开启）
  normalize: false,
  // 分数理论上下界，用于归一化
  scoreRange: { min: 1.9, max: 9.2 },
  // 课标等级映射：教材单元 → 课标等级
  courseMap: [
    { unit: '三年级', rank: 1 },
    { unit: '四年级', rank: 3 },
    { unit: '五年级', rank: 4 },
    { unit: '六年级', rank: 6 }
  ],
  // 级别上下限
  levelRange: { min: 1, max: 6 }
};

/** 业务阈值（PRD 6.4 / 6.7） */
const RULE_CONFIG = {
  quizCount: 10,
  upgradeLine: 0.8,
  trainMax: 10,
  trainWeight: { wrong: 0.6, decay: 0.4 },
  decayDays: 7,
  ability: { A: 0.9, B: 0.75, C: 0.6 },
  abilityProgress: 0.8,
  warningRate: 0.6,
  reportRange: 7,
  sessionHours: 24,
  wrongMasteredCount: 1
};

/** 配置变更记录（P10 展示最近三次 + 回滚） */
const CONFIG_VERSIONS = [
  { version: 'v1.3', at: '2026-10-28 14:20', by: '陈教研', note: '调整低频系数 0.45 → 0.40' },
  { version: 'v1.2', at: '2026-10-14 10:05', by: '陈教研', note: '课标映射：五年级 3 → 4 级' },
  { version: 'v1.1', at: '2026-09-20 09:12', by: '王雅静', note: '首次配置分级权重 0.5 / 0.3 / 0.2' }
];

/** 能力等级文案（P08） */
const ABILITY_TEXT = {
  A: { name: '优秀', color: 'success', tip: '掌握扎实，可以挑战下一级' },
  B: { name: '良好', color: 'primary', tip: '基本掌握，继续本级巩固' },
  C: { name: '合格', color: 'warn', tip: '有薄弱点，建议先练错题' },
  D: { name: '待提升', color: 'danger', tip: '需要重点辅导，已通知老师' }
};

/** 音频能力开关：当前演示环境未接入真人发音，听音题降级为「音标 + 播放按钮」 */
const FEATURE_FLAGS = {
  audioAvailable: false,
  subscribeMessage: false,
  exportFile: false
};

module.exports = {
  GRADE_CONFIG,
  RULE_CONFIG,
  CONFIG_VERSIONS,
  ABILITY_TEXT,
  FEATURE_FLAGS
};
