// The sync engine for one project. It keeps three views of every script —
// what Studio has, what the file has, and the last version both agreed on
// (the base) — and turns differences into "send to Studio", "write the file"
// or a conflict for the user to settle. Nothing is overwritten when both
// sides changed. The base is saved in .deylan/sync-base.json.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ensureProject, fileFor, instanceFor, scanFiles, buildTree, hash, canonicalModel } from './mapping.mjs';

const ONLINE = 12000;

export class SyncEngine {
  constructor({ project, emit = () => {}, backup = null, now = Date.now, watch = true }) {
    Object.assign(this, { project, emit, backup, now, watchFiles: watch });
    this.folder = project.folder; this.base = new Map(); this.files = new Map(); this.studio = new Map();
    this.outbox = []; this.seq = 0; this.waiters = new Set(); this.conflicts = new Map(); this.activity = [];
    this.commands = new Map(); this.commandSeq = 0; this.lastSeen = 0; this.writing = new Set();
    // A new epoch tells the plugin to start over (snapshot, cursor 0), for example after Deylan restarts.
    this.epoch = randomBytes(6).toString('hex');
  }
  baseFile() { return path.join(this.folder, '.deylan', 'sync-base.json'); }
  async start() {
    this.folders = await ensureProject(this.folder, this.project.name);
    try { const saved = JSON.parse(await fs.readFile(this.baseFile(), 'utf8')); for (const [k, v] of Object.entries(saved.base || {})) this.base.set(k, v); } catch { /* First sync. */ }
    await this.rescan(false);
    if (this.watchFiles) this.watch();
    return this;
  }
  async stop() { for (const w of this.watchers || []) w.close(); this.watchers = []; clearTimeout(this.scanTimer); for (const done of this.waiters) done(); this.waiters.clear(); for (const c of this.commands.values()) c.reject(new Error('Studio Sync stopped.')); this.commands.clear(); }
  async saveBase() { await fs.mkdir(path.dirname(this.baseFile()), { recursive: true }); await fs.writeFile(this.baseFile(), JSON.stringify({ base: Object.fromEntries(this.base) })); }
  get connected() { return this.now() - this.lastSeen < ONLINE; }
  note(kind, instancePath, by) { this.activity.unshift({ kind, path: instancePath, by, at: this.now() }); this.activity.length = Math.min(this.activity.length, 60); }
  changed() { this.emit({ type: 'studio-sync', projectId: this.project.id }); }

  // ---- files ----
  watch() {
    this.watchers = [];
    for (const dir of new Set(Object.values(this.folders))) {
      try { this.watchers.push(fsSync.watch(path.join(this.folder, dir), { recursive: true }, () => this.scheduleScan())); } catch { /* Folder vanished; the next start recreates it. */ }
    }
  }
  scheduleScan() { clearTimeout(this.scanTimer); this.scanTimer = setTimeout(() => this.rescan(true).catch(() => {}), 150); }
  /** Rereads the files; edits made outside Studio go to Studio. */
  async rescan(send = true) {
    const scanned = await scanFiles(this.folder, this.folders);
    const now = new Map(scanned.map(f => [f.instancePath, f]));
    if (send) {
      for (const [p, f] of now) {
        const before = this.files.get(p);
        if (before?.hash === f.hash || f.invalid) { if (f.invalid && before?.hash !== f.hash) this.note('invalid', p, f.invalid); continue; }
        const base = this.base.get(p);
        if (base?.hash === f.hash) continue; // Our own write, or nothing new.
        this.queue(await this.outgoing(p, f));
        this.note('edited', p, this.writerOf(f.file) || 'files');
      }
      for (const [p, f] of this.files) if (!now.has(p) && this.base.has(p)) { this.queue({ path: p, deleted: true }); this.note('deleted', p, this.writerOf(f.file) || 'files'); }
    }
    this.files = now; this.changed();
    return scanned;
  }
  writerOf(file) { const w = this.writes?.get(path.join(this.folder, file)); return w && this.now() - w.at < 10000 ? w.actor : null; }
  /** Container classes from init.meta.json files, so Studio recreates a ScreenGui as a ScreenGui. */
  async parents(instancePath) {
    const out = {}; const parts = instancePath.split('/');
    for (let i = 2; i < parts.length; i++) {
      const at = parts.slice(0, i).join('/'); const dir = this.dirFor(at); if (!dir) continue;
      try { const meta = JSON.parse(await fs.readFile(path.join(this.folder, dir, 'init.meta.json'), 'utf8')); if (typeof meta.className === 'string') out[at] = meta.className; } catch { /* A plain folder. */ }
    }
    return out;
  }
  /** A file's content as a change for Studio. */
  async outgoing(p, f) { return { path: p, className: f.className, source: f.source, hash: f.hash, parents: await this.parents(p), ...(f.model ? { model: true } : {}) }; }
  dirFor(instancePath) {
    const container = Object.keys(this.folders).sort((a, b) => b.length - a.length).find(c => instancePath.startsWith(c + '/'));
    return container ? [this.folders[container], instancePath.slice(container.length + 1)].join('/') : null;
  }
  async writeFile(item) {
    const relative = fileFor(this.folders, item.path, item.className, item.hasChildren, item.model);
    if (!relative) return null;
    const full = path.join(this.folder, ...relative.split('/'));
    // A script that gained children moves into an init file, and back.
    const old = this.files.get(item.path);
    if (old && old.file !== relative) await this.removeFile(old.file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    for (const [at, className] of Object.entries(item.containers || {})) {
      const dir = this.dirFor(at); if (dir && className !== 'Folder') { await fs.mkdir(path.join(this.folder, dir), { recursive: true }); await fs.writeFile(path.join(this.folder, dir, 'init.meta.json'), JSON.stringify({ className }, null, 2) + '\n'); }
    }
    if (this.backup) await this.backup(full).catch(() => {});
    await fs.writeFile(full, item.model ? item.source + '\n' : item.source);
    this.files.set(item.path, { file: relative, instancePath: item.path, className: item.className, source: item.source, hash: hash(item.source), ...(item.model ? { model: true } : {}) });
    return relative;
  }
  async removeFile(relative) {
    const full = path.join(this.folder, ...relative.split('/'));
    if (this.backup) await this.backup(full).catch(() => {});
    await fs.rm(full, { force: true });
    // Leave no empty folders behind.
    let dir = path.dirname(full); const roots = new Set(Object.values(this.folders).map(d => path.join(this.folder, d)));
    while (!roots.has(dir) && dir.startsWith(this.folder)) { const left = await fs.readdir(dir).catch(() => null); if (!left || left.some(n => n !== 'init.meta.json')) break; await fs.rm(dir, { recursive: true, force: true }); dir = path.dirname(dir); }
  }

  // ---- Studio ----
  queue(change) {
    this.outbox = this.outbox.filter(c => c.path !== change.path);
    this.outbox.push({ ...change, seq: ++this.seq });
    for (const done of this.waiters) done(); this.waiters.clear();
  }
  /** Long poll: changes (and commands) after `cursor`, waiting up to `wait` ms. */
  async pull(cursor = 0, wait = 20000) {
    this.lastSeen = this.now();
    const ready = () => this.outbox.some(c => c.seq > cursor) || [...this.commands.values()].some(c => !c.sent);
    if (!ready() && wait > 0) await new Promise(resolve => { const t = setTimeout(resolve, wait); t.unref?.(); this.waiters.add(() => { clearTimeout(t); resolve(); }); });
    this.lastSeen = this.now();
    const commands = [...this.commands.entries()].filter(([, c]) => !c.sent).map(([id, c]) => { c.sent = true; return { id, kind: c.kind, code: c.code, seconds: c.seconds }; });
    return { epoch: this.epoch, cursor: this.seq, resync: cursor > this.seq, changes: this.outbox.filter(c => c.seq > cursor).map(({ seq, ...c }) => c), commands };
  }
  /** Studio applied these changes: they become the base. */
  async ack(applied = []) {
    for (const a of applied) {
      if (a.skipped) { this.outbox = this.outbox.filter(c => c.path !== a.path); this.note('skipped', a.path, `studio: ${a.skipped}`); continue; }
      if (a.deleted) { this.base.delete(a.path); this.studio.delete(a.path); }
      else if (typeof a.hash === 'string') { const f = this.files.get(a.path); this.base.set(a.path, { hash: a.hash, className: a.className || f?.className }); this.studio.set(a.path, { hash: a.hash, className: a.className || f?.className }); }
      this.outbox = this.outbox.filter(c => c.path !== a.path || (c.hash && c.hash !== a.hash));
    }
    await this.saveBase(); this.changed();
  }
  /**
   * Studio's whole state when it connects. `prefer` settles first-time
   * differences ('studio' or 'files'); otherwise they become conflicts.
   */
  async snapshot(scripts, { prefer = null } = {}) {
    this.lastSeen = this.now(); this.problem = null;
    await this.rescan(false);
    const studio = new Map(scripts.map(normalize).filter(Boolean).map(s => [s.path, { ...s, hash: hash(s.source) }]));
    this.studio = new Map([...studio].map(([p, s]) => [p, { hash: s.hash, className: s.className }]));
    const paths = new Set([...studio.keys(), ...this.files.keys()]);
    // Safety net: a place that lacks most of the project's synced scripts is probably the wrong place.
    const vanished = [...this.files.keys()].filter(p => !studio.has(p) && this.base.get(p)?.hash === this.files.get(p).hash);
    if (!prefer && vanished.length >= 5 && vanished.length > this.files.size / 2) throw Object.assign(new Error(`This Studio place is missing ${vanished.length} of the project's ${this.files.size} synced scripts, so Deylan did not delete anything. Open the right place, or choose which side to keep in Deylan.`), { code: 'wrong-place' });
    const sent = [], written = [], removed = [];
    for (const p of paths) {
      const s = studio.get(p), f = this.files.get(p), b = this.base.get(p);
      if (f?.invalid) { this.note('invalid', p, f.invalid); continue; } // Fix the file first; nothing is overwritten meanwhile.
      if (s && f) {
        if (s.hash === f.hash) { this.base.set(p, { hash: s.hash, className: s.className }); continue; }
        const studioSide = b && f.hash === b.hash ? 'studio' : b && s.hash === b.hash ? 'files' : prefer;
        if (studioSide === 'studio') { await this.writeFile(s); this.base.set(p, { hash: s.hash, className: s.className }); written.push(p); }
        else if (studioSide === 'files') { this.queue(await this.outgoing(p, f)); sent.push(p); }
        else this.conflicts.set(p, { path: p, className: s.className, studio: s.source, file: f.source, fileName: f.file, hasChildren: s.hasChildren, containers: s.containers, ...(s.model ? { model: true } : {}) });
      } else if (s) {
        if (b && b.hash === s.hash && !prefer) { this.queue({ path: p, deleted: true }); removed.push(p); } // Deleted as a file.
        else { await this.writeFile(s); this.base.set(p, { hash: s.hash, className: s.className }); written.push(p); }
      } else if (f) {
        if (b && b.hash === f.hash && prefer !== 'files') { await this.removeFile(f.file); this.files.delete(p); this.base.delete(p); removed.push(p); } // Deleted in Studio.
        else { this.queue(await this.outgoing(p, f)); sent.push(p); }
      }
    }
    await this.saveBase(); this.changed();
    return { epoch: this.epoch, sent, written, removed, conflicts: [...this.conflicts.keys()] };
  }
  /** Live edits from Studio. */
  async push(changes = []) {
    this.lastSeen = this.now();
    for (const c of changes) {
      if (typeof c.path !== 'string') continue;
      const f = this.files.get(c.path), b = this.base.get(c.path);
      if (c.deleted) {
        this.studio.delete(c.path);
        if (f && (!b || f.hash === b.hash)) { await this.removeFile(f.file); this.files.delete(c.path); this.base.delete(c.path); this.note('deleted', c.path, 'studio'); }
        else if (f) this.queue(await this.outgoing(c.path, f)); // The file changed: put it back.
        continue;
      }
      const change = normalize(c); if (!change) continue;
      if (f?.invalid) { this.note('invalid', c.path, f.invalid); continue; }
      const h = hash(change.source); this.studio.set(c.path, { hash: h, className: change.className });
      if (change.model) {
        if (f?.hash === h) { this.base.set(c.path, { hash: h, className: change.className }); continue; }
        if (!f || !b || f.hash === b.hash) { await this.writeFile(change); this.base.set(c.path, { hash: h, className: change.className }); this.conflicts.delete(c.path); this.note('edited', c.path, 'studio'); }
        else { this.conflicts.set(c.path, { path: c.path, className: change.className, studio: change.source, file: f.source, fileName: f.file, model: true, containers: change.containers }); this.outbox = this.outbox.filter(o => o.path !== c.path); }
        continue;
      }
      if (f?.hash === h && !(c.hasChildren !== undefined && Boolean(f.file.match(/\/init(\.server|\.client)?\.luau?$/)) !== Boolean(c.hasChildren))) { this.base.set(c.path, { hash: h, className: c.className }); continue; }
      if (!f || !b || f.hash === b.hash) { await this.writeFile(c); this.base.set(c.path, { hash: h, className: c.className }); this.conflicts.delete(c.path); this.note('edited', c.path, 'studio'); }
      else { this.conflicts.set(c.path, { path: c.path, className: c.className, studio: c.source, file: f.source, fileName: f.file, hasChildren: c.hasChildren, containers: c.containers }); this.outbox = this.outbox.filter(o => o.path !== c.path); }
    }
    await this.saveBase(); this.changed();
  }
  async resolve(instancePath, keep) {
    const c = this.conflicts.get(instancePath); if (!c) throw new Error('That conflict is already settled.');
    if (keep === 'studio') { await this.writeFile({ ...c, source: c.studio }); this.base.set(instancePath, { hash: hash(c.studio), className: c.className }); }
    else if (keep === 'files') { const h = hash(c.file); this.queue({ path: instancePath, className: c.className, source: c.file, hash: h, parents: await this.parents(instancePath), ...(c.model ? { model: true } : {}) }); }
    else throw new Error('Keep studio or files.');
    this.conflicts.delete(instancePath); await this.saveBase(); this.changed();
  }

  // ---- commands (run code, run the game) for the Studio connection ----
  command(kind, payload, { timeout = 120000, signal } = {}) {
    if (!this.connected) return Promise.reject(new Error('Roblox Studio is not connected to Deylan Sync.'));
    const id = String(++this.commandSeq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.commands.delete(id); reject(new Error('Roblox Studio did not answer in time.')); }, timeout); timer.unref?.();
      const done = fn => value => { clearTimeout(timer); this.commands.delete(id); fn(value); };
      this.commands.set(id, { kind, ...payload, resolve: done(resolve), reject: done(reject) });
      signal?.addEventListener('abort', () => this.commands.get(id)?.reject(new Error('Task cancelled.')), { once: true });
      for (const w of this.waiters) w(); this.waiters.clear();
    });
  }
  result(id, output) { const c = this.commands.get(String(id)); if (c) c.resolve(output); }

  state() {
    const files = [...this.files.values()];
    return { problem: this.problem || null, connected: this.connected, lastSeen: this.lastSeen || null, tree: buildTree(files, this.folders || {}), scripts: files.length, pending: this.outbox.length, conflicts: [...this.conflicts.values()].map(({ studio, file, ...c }) => c), activity: this.activity.slice(0, 30) };
  }
  conflict(instancePath) { return this.conflicts.get(instancePath) || null; }
  fileOf(instancePath) { return this.files.get(instancePath) || null; }
}
const SCRIPT_CLASS = new Set(['Script', 'LocalScript', 'ModuleScript']);
/** A script or model from Studio, checked; models in canonical form. */
function normalize(item) {
  if (!item || typeof item.path !== 'string' || typeof item.source !== 'string') return null;
  if (!item.model) return SCRIPT_CLASS.has(item.className) ? item : null;
  try { const { source, className } = canonicalModel(item.source); return { ...item, source, className }; } catch { return null; }
}
export { instanceFor };
