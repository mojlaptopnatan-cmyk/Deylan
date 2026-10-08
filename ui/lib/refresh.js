// One IPC snapshot in flight; replay events received after it was requested.
export function createRefresh(load, commit) {
  let pending = null, requested = 0, patches = null, disposed = false;
  const refresh = () => {
    requested++;
    if (!pending) pending = Promise.resolve().then(async () => {
      let value, version;
      do {
        version = requested; patches = [];
        value = await load();
        for (const patch of patches) value = patch(value);
        patches = null;
        if (!disposed) commit(value);
      } while (!disposed && version !== requested);
      return value;
    }).finally(() => { pending = null; patches = null; });
    return pending;
  };
  return { refresh, record: patch => patches?.push(patch), dispose: () => { disposed = true; } };
}
