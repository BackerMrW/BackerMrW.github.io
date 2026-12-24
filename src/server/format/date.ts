const timeZone = 'Asia/Shanghai';
const date = new Intl.DateTimeFormat('zh-CN', {
  timeZone,
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export function formatDate(d: Date) {
  return date.format(d);
}
export function formatDateTime(d: Date) {
  return formatDate(d) + ' ' + clock.format(d);
}
