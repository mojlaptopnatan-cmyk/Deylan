// Live updates bring a fresh copy of the whole chat. Messages that did not change
// keep their previous objects, so memoized message components skip re-rendering
// and a long chat stays responsive while a run is going.
// Public messages are JSON values. Compare every field: lengths alone hide edits.
function equal(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

export function mergeChat(previous, next) {
  if (!previous || previous.id !== next.id || !Array.isArray(previous.messages) || !Array.isArray(next.messages)) return next;
  const old = new Map(previous.messages.map(m => [m.id, m]));
  let unchanged = previous.messages.length === next.messages.length;
  const messages = next.messages.map((m, i) => {
    const before = old.get(m.id);
    if (before && equal(before, m)) { if (previous.messages[i] !== before) unchanged = false; return before; }
    unchanged = false; return m;
  });
  return { ...next, messages: unchanged ? previous.messages : messages };
}
