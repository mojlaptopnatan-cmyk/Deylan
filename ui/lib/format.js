const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function shortTime(at) {
  if (!at) return '';
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
/** Discord-style timestamp: "Today at 4:05 PM", "Yesterday at …", or a date. */
export function timestamp(at) {
  if (!at) return '';
  const date = new Date(at); const now = new Date();
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, now)) return `Today at ${shortTime(at)}`;
  if (sameDay(date, yesterday)) return `Yesterday at ${shortTime(at)}`;
  return `${date.toLocaleDateString()} ${shortTime(at)}`;
}
export const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(word => [...word][0] || '').join('').toUpperCase() || '?';

/** Stable hue for generated avatars (projects, agents). */
export function hue(text = '') {
  let hash = 0; for (const char of text) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash % 360;
}

/** Maps orchestration node states onto presence-style statuses. */
export function agentPresence(status = '') {
  const value = status.toLowerCase();
  if (value === 'complete') return 'complete';
  if (value === 'failed' || value === 'stopped' || value === 'incomplete') return 'failed';
  if (value === 'needs attention' || value === 'partly complete' || value === 'needs revision' || value === 'needs you' || value === 'needs your input') return 'attention';
  if (value === 'reviewing') return 'reviewing';
  if (value === 'planning') return 'thinking';
  if (value === 'working' || value === 'reworking') return 'working';
  if (value === 'waiting') return 'waiting';
  return 'idle';
}
