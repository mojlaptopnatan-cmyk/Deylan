// Project history: every file change Deylan or a member made, across all
// chats, newest first. Built from the undo records the chats already keep, so
// any entry can be reverted: one change, everything a member did, or the whole
// project back to a point in time.

const key = undo => `${undo.file}|${undo.at}|${undo.after}`;

/** All recorded changes for a project, newest first. */
export function historyEntries(data, projectId) {
  const seen = new Set(); const entries = [];
  for (const chat of data.chats) {
    for (const message of chat.messages || []) {
      const undo = message.undo;
      if (!undo || undo.projectId !== projectId || seen.has(key(undo))) continue;
      seen.add(key(undo));
      entries.push({ id: `${chat.id}:${message.id}`, chatId: chat.id, chatTitle: chat.title, messageId: message.id, tool: message.name, kind: undo.kind, path: undo.path, fromPath: undo.fromPath || null,
        actor: undo.actor || message.actor || null, memberId: undo.memberId || null, at: undo.at || message.at, undoneAt: undo.undoneAt || null, review: undo.review || null });
    }
  }
  return entries.sort((a, b) => b.at - a.at);
}

/** Which entries a revert covers: chosen ids, one member's changes, or everything since a time. */
export function revertTargets(entries, { ids, memberId, since } = {}) {
  const open = entries.filter(e => !e.undoneAt);
  if (Array.isArray(ids)) { if (!ids.length || ids.length > 500) throw new Error('Choose changes to revert.'); const set = new Set(ids); return open.filter(e => set.has(e.id)); }
  if (typeof memberId === 'string' && memberId) return open.filter(e => e.memberId === memberId);
  if (Number.isFinite(since)) return open.filter(e => e.at >= since);
  throw new Error('Choose changes to revert.');
}
