/**
 * utils/format.js —— 时间、数字与文案格式化
 */

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

/** 兼容 iOS 的日期解析（'2026-10-30 16:20:00' → Date） */
function parseDate(input) {
  if (!input) return new Date();
  if (input instanceof Date) return input;
  if (typeof input === 'number') return new Date(input);
  return new Date(String(input).replace(/-/g, '/'));
}

function dateKey(input) {
  const d = parseDate(input);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function shortDate(input) {
  const d = parseDate(input);
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function dateTime(input) {
  const d = parseDate(input);
  return dateKey(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':00';
}

/** 最近 N 天（含今天）的日期序列，用于折线图 */
function recentDays(n) {
  const out = [];
  const today = new Date();
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86400000);
    out.push({ key: dateKey(d), label: pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) });
  }
  return out;
}

function timeAgo(input) {
  const diff = Date.now() - parseDate(input).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const hour = Math.floor(min / 60);
  if (hour < 24) return hour + ' 小时前';
  const day = Math.floor(hour / 24);
  if (day === 1) return '昨天';
  if (day < 30) return day + ' 天前';
  return shortDate(input);
}

function percent(value, digits) {
  const v = Number(value) || 0;
  const d = digits == null ? 0 : digits;
  return (v * 100).toFixed(d) + '%';
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

module.exports = { pad2, parseDate, dateKey, shortDate, dateTime, recentDays, timeAgo, percent, clamp };
