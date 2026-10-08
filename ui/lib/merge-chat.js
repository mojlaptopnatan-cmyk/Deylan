// Live updates bring a fresh copy of the whole chat. Messages that did not change
// keep their previous objects, so memoized message components skip re-rendering
// and a long chat stays responsive while a run is going.
const signature = m => [m.role, m.text?.length ?? -1, m.calls?.length ?? 0, m.result ? (m.result.error ? 'e' : 'r') : '', m.undo?.undoneAt || '', Array.isArray(m.versions) ? m.versions.length : m.versions ? JSON.stringify(m.versions).length : '', m.version ?? '', m.partial ? 1 : 0, m.images?.length ?? 0, m.edited ? 1 : 0, m.ui ? 1 : 0, m.files?.length ?? 0, m.member?.id || '', m.model || '', m.tokens?.output ?? '', m.at ?? ''].join('|');

export function mergeChat(previous, next) {
  if (!previous || previous.id !== next.id || !Array.isArray(previous.messages) || !Array.isArray(next.messages)) return next;
  const old = new Map(previous.messages.map(m => [m.id, m]));
  let unchanged = previous.messages.length === next.messages.length;
  const messages = next.messages.map((m, i) => {
    const before = old.get(m.id);
    if (before && before.text === m.text && signature(before) === signature(m)) { if (previous.messages[i] !== before) unchanged = false; return before; }
    unchanged = false; return m;
  });
  return { ...next, messages: unchanged ? previous.messages : messages };
}
