// Workspace backup: projects, chats, members, skills, commands, memories,
// schedules and settings in one gzip file. API keys, sign-ins and the
// license stay out (they are tied to this computer). Restoring first saves
// the current workspace, and projects whose folder is missing can be
// pointed at their new place.
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';

export const BACKUP_FORMAT = 'deylan-backup';
const KEEP_AUTOMATIC = 7;
const DAY = 86400000;
// Settings that belong to this computer, not to the workspace.
const MACHINE_SETTINGS = ['pro', 'studioSync', 'sync', 'creditLocked'];

export function createBackup(data, { version = null, now = Date.now() } = {}) {
  const copy = structuredClone(data);
  for (const key of MACHINE_SETTINGS) delete copy.settings?.[key];
  return gzipSync(Buffer.from(JSON.stringify({ format: BACKUP_FORMAT, version: 1, app: version, createdAt: new Date(now).toISOString(), data: copy })));
}

export function readBackup(buffer) {
  let parsed;
  try { parsed = JSON.parse(gunzipSync(buffer, { maxOutputLength: 500_000_000 }).toString('utf8')); } catch { throw new Error('That file is not a Deylan backup.'); }
  if (parsed?.format !== BACKUP_FORMAT || parsed.version !== 1) throw new Error('That file is not a Deylan backup this version can read.');
  const data = parsed.data;
  if (!data || data.version !== 1 || !Array.isArray(data.projects) || !Array.isArray(data.chats) || typeof data.settings !== 'object') throw new Error('The backup is damaged.');
  return { createdAt: parsed.createdAt, app: parsed.app, data };
}

export function summarize(backup) {
  const d = backup.data;
  return { createdAt: backup.createdAt, app: backup.app, projects: d.projects.map(p => ({ name: p.name, folder: p.folder, members: (p.members || []).length })), chats: d.chats.length,
    skills: (d.settings.skills || []).length, commands: (d.settings.commands || []).length, schedules: (d.settings.schedules || []).length };
}

export class Backups {
  constructor({ store, version = null, now = Date.now }) { Object.assign(this, { store, version, now }); this.folder = path.join(store.directory, 'backups'); }
  async write(name) {
    this.store.flush?.();
    await fs.mkdir(this.folder, { recursive: true });
    const file = path.join(this.folder, name); await fs.writeFile(file, createBackup(this.store.data, { version: this.version, now: this.now() })); return file;
  }
  /** One automatic backup a day; the last few are kept. */
  async automatic() {
    if (this.store.data.settings.autoBackup === false) return null;
    await fs.mkdir(this.folder, { recursive: true });
    const autos = (await fs.readdir(this.folder)).filter(n => /^auto-\d+\.deylanbackup$/.test(n)).sort();
    const last = autos.length ? Number(/\d+/.exec(autos.at(-1))[0]) : 0;
    if (this.now() - last < DAY) return null;
    const file = await this.write(`auto-${this.now()}.deylanbackup`);
    for (const old of [...autos, path.basename(file)].sort().slice(0, -KEEP_AUTOMATIC)) await fs.rm(path.join(this.folder, old), { force: true });
    return file;
  }
  async list() {
    try { return (await fs.readdir(this.folder)).filter(n => n.endsWith('.deylanbackup')).sort().reverse().map(name => ({ name, at: Number(/\d{10,}/.exec(name)?.[0]) || null })); } catch { return []; }
  }
  /** Replaces the workspace with a backup, after saving the current one. */
  async restore(buffer) {
    const backup = readBackup(buffer);
    const saved = await this.write(`before-restore-${this.now()}.deylanbackup`);
    const machine = Object.fromEntries(MACHINE_SETTINGS.map(k => [k, this.store.data.settings[k]]).filter(([, v]) => v !== undefined));
    this.store.data = { ...backup.data, settings: { ...this.store.data.settings, ...backup.data.settings, ...machine } };
    this.store.save(); this.store.flush?.();
    return { restored: summarize(backup), safetyCopy: path.basename(saved) };
  }
}

/** Projects whose folder is not on this computer (for example after restoring elsewhere). */
export function missingFolders(projects, exists) {
  return projects.filter(p => !exists(p.folder)).map(p => p.id);
}
