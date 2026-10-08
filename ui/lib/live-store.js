export function createLiveStore() {
  const values = new Map(), listeners = new Map();
  const notify = id => listeners.get(id)?.forEach(fn => fn());
  return {
    set(id, patch) {
      const previous = values.get(id);
      if (previous && Object.keys(patch).every(key => Object.is(previous[key], patch[key]))) return;
      values.set(id, { ...previous, ...patch }); notify(id);
    },
    clear(id) { if (values.delete(id)) notify(id); },
    get: id => values.get(id),
    subscribe(id, fn) {
      if (!listeners.has(id)) listeners.set(id, new Set());
      const group = listeners.get(id); group.add(fn);
      return () => { group.delete(fn); if (!group.size) listeners.delete(id); };
    },
  };
}
