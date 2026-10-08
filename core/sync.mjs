// Sync across computers through a folder the user already syncs (OneDrive,
// Dropbox, Google Drive): members, custom skills and commands are merged into
// Deylan/sync.json there, newest change winning, deletions included. Projects
// are matched by name, since their folders differ between computers.
// Nothing secret is synced: no keys, no chats, no license.
import fs from 'node:fs/promises';
import path from 'node:path';
import { freeName } from './members.mjs';

export const SYNC_FORMAT = 'deylan-sync';
const DELETED_LIMIT = 1000;

/** Notes a deletion so other computers remove the item too. */
export function recordDeleted(settings, kind, key, scope = null) {
  const list = settings.syncDeleted ||= [];
  list.push({ kind, key, scope, at: Date.now() });
  if (list.length > DELETED_LIMIT) list.splice(0, list.length - DELETED_LIMIT);
}

const keyOf = d => `${d.kind}|${d.scope || ''}|${d.key}`;
/** Newest version of each item by key, without items deleted after their last change. */
function mergeItems(a = [], b = [], key, deleted, kind, scope = null) {
  const byKey = new Map();
  for (const item of [...a, ...b]) { const k = key(item); const have = byKey.get(k); if (!have || (item.updatedAt || 0) > (have.updatedAt || 0)) byKey.set(k, item); }
  return [...byKey.values()].filter(item => { const gone = deleted.get(keyOf({ kind, scope, key: key(item) })); return !gone || gone < (item.updatedAt || 0); });
}

/** Merges this computer's data with the sync file's; both end up the same. */
export function mergeSync(local, remote) {
  const deletedList = [...(local.deleted || []), ...(remote?.deleted || [])];
  const deleted = new Map(); for (const d of deletedList) deleted.set(keyOf(d), Math.max(deleted.get(keyOf(d)) || 0, d.at));
  const projects = new Set([...Object.keys(local.members || {}), ...Object.keys(remote?.members || {})]);
  const members = {};
  for (const name of projects) members[name] = mergeItems(local.members?.[name], remote?.members?.[name], m => m.id, deleted, 'member', name);
  const uniqueDeleted = [...new Map(deletedList.map(d => [keyOf(d) + d.at, d])).values()].sort((a, b) => a.at - b.at).slice(-DELETED_LIMIT);
  return {
    format: SYNC_FORMAT, version: 1, savedAt: new Date().toISOString(),
    skills: mergeItems(local.skills, remote?.skills, s => s.id, deleted, 'skill'),
    commands: mergeItems(local.commands, remote?.commands, c => c.name, deleted, 'command'),
    members, deleted: uniqueDeleted,
  };
}

export class Sync {
  constructor({ store, license, emit, now = Date.now, interval = 5 * 60 * 1000 }) { Object.assign(this, { store, license, emit, now, interval }); this.timer = null; this.debounce = null; this.running = null; }
  get settings() { return this.store.data.settings; }
  file() { return this.settings.sync?.folder ? path.join(this.settings.sync.folder, 'Deylan', 'sync.json') : null; }
  start() { if (this.file() && this.license.active) this.run().catch(() => {}); this.timer = setInterval(() => { if (this.file() && this.license.active) this.run().catch(() => {}); }, this.interval); this.timer.unref?.(); }
  stop() { clearInterval(this.timer); clearTimeout(this.debounce); return this.running; }
  /** Runs shortly after a change, once for a burst of changes. */
  schedule() { if (!this.file() || !this.license.active) return; clearTimeout(this.debounce); this.debounce = setTimeout(() => this.run().catch(() => {}), 2000); this.debounce.unref?.(); }
  async configure(folder) {
    this.license.require('sync');
    if (folder === null) { this.settings.sync = { folder: null }; this.store.save(); return this.status(); }
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder.');
    const stat = await fs.stat(folder).catch(() => null); if (!stat?.isDirectory()) throw new Error('That folder does not exist.');
    this.settings.sync = { folder, lastSync: null, error: null }; this.store.save();
    await this.run(); return this.status();
  }
  status() { const s = this.settings.sync || {}; return { folder: s.folder || null, lastSync: s.lastSync || null, error: s.error || null }; }
  localData() {
    const members = {}; for (const project of this.store.data.projects) if (project.members?.length || members[project.name]) members[project.name] = project.members || [];
    return { skills: this.settings.skills || [], commands: this.settings.commands || [], members, deleted: this.settings.syncDeleted || [] };
  }
  async run() {
    if (this.running) return this.running;
    this.running = (async () => {
      const file = this.file(); if (!file) return this.status();
      try {
        let remote = null;
        try { remote = JSON.parse(await fs.readFile(file, 'utf8')); if (remote?.format !== SYNC_FORMAT) throw new Error('The sync file belongs to something else.'); }
        catch (error) { if (error.code !== 'ENOENT') { if (error instanceof SyntaxError) throw new Error('The sync file is damaged (or still syncing); Deylan will try again.'); throw error; } }
        const merged = mergeSync(this.localData(), remote);
        this.apply(merged);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file + '.tmp', JSON.stringify(merged, null, 1)); await fs.rename(file + '.tmp', file);
        this.settings.sync = { ...this.settings.sync, lastSync: this.now(), error: null };
      } catch (error) { this.settings.sync = { ...this.settings.sync, error: error.message }; }
      this.store.save(); this.emit({ type: 'sync-updated' });
      return this.status();
    })().finally(() => { this.running = null; });
    return this.running;
  }
  apply(merged) {
    this.settings.skills = merged.skills; this.settings.commands = merged.commands; this.settings.syncDeleted = merged.deleted;
    for (const project of this.store.data.projects) {
      const list = merged.members[project.name]; if (!list) continue;
      // Two computers can create the same name independently; the second gets a number.
      const members = [];
      for (const m of list) members.push({ ...m, name: freeName(m.name, members) });
      project.members = members;
    }
  }
}
