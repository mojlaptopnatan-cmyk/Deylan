// Deylan Sync (Pro): a small HTTP server on this computer (127.0.0.1) that
// the Studio plugin talks to. Pairing with a short code gives the plugin a
// secret token; requests from web pages are refused (they carry an Origin
// header and cannot set the token header without a preflight we never allow).
import http from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { SyncEngine } from './engine.mjs';
import { PORTS, PLUGIN_VERSION, installPlugin } from './plugin.mjs';

const BODY_LIMIT = 30_000_000;
const CODE_LIFETIME = 10 * 60 * 1000;

/** Makes Deylan Sync look like a Roblox Studio connection to the rest of Deylan (playtests, run code). */
export class SyncStudioClient {
  constructor(sync, project) {
    this.sync = sync; this.projectId = project.id; this.healthReady = true; this.error = '';
    // syncProjectId keeps this Studio to its own project: other projects' chats never see or use it.
    this.config = { id: `deylan-sync:${project.id}`, name: `Roblox Studio · ${project.name} (Deylan Sync)`, integration: 'roblox', enabledGlobally: true, transport: 'deylan-sync', syncProjectId: project.id };
    this.tools = [
      { name: 'run_code', description: 'Run Luau in Roblox Studio (edit mode) and return what it printed.', inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'Luau code' } }, required: ['command'] } },
      { name: 'start_stop_play', description: 'Run the game in Studio (mode "start_play" or "run_server") or stop it ("stop").', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['start_play', 'run_server', 'stop'] } }, required: ['mode'] } },
      { name: 'get_console_output', description: "Read Roblox Studio's output window.", inputSchema: { type: 'object', properties: {} } },
    ];
  }
  get engine() { return this.sync.engines.get(this.projectId) || null; }
  get status() { return this.engine?.connected ? 'connected' : 'disconnected'; }
  async call(name, input = {}, signal, timeout = 120000) {
    const engine = this.engine; if (!engine) throw new Error('Deylan Sync is off for this project.');
    const kind = name === 'run_code' ? 'run' : name === 'get_console_output' ? 'output' : name === 'start_stop_play' ? (input.mode === 'stop' ? 'stop' : 'play') : null;
    if (!kind) throw new Error('Unknown Studio action.');
    const result = await engine.command(kind, { code: kind === 'run' ? String(input.command || '') : undefined }, { timeout, signal });
    return { content: [{ type: 'text', text: String(result?.output ?? '') }], isError: Boolean(result?.error) };
  }
  async stop() {}
}

export class StudioSync {
  constructor({ store, license, vault, mcp, emit, backup, ports = PORTS, now = Date.now }) {
    Object.assign(this, { store, license, vault, mcp, emit, backup, ports, now });
    // One engine, one Studio connection and one pairing code per project: several Studios sync at once.
    this.engines = new Map(); this.clients = new Map(); this.pairings = new Map(); this.server = null; this.port = null;
  }
  get settings() { return this.store.data.settings; }
  engineFor(projectId) { return this.engines.get(projectId) || null; }
  /** Pairings: each token belongs to one Studio place and one project. */
  bindings() {
    let record = {}; try { record = this.vault.getConnection('studio-sync'); } catch { /* None yet. */ }
    if (Array.isArray(record.bindings)) return record.bindings;
    return record.headers?.token ? [{ token: record.headers.token, place: record.place, projectId: record.projectId }] : [];
  }
  saveBindings(list) { this.vault.setConnection('studio-sync', { headers: Object.fromEntries(list.map((b, i) => [`token${i}`, b.token])), bindings: list }); }
  activeIds() { return [...this.engines.keys()]; }
  remember() { this.settings.studioSync = { projectIds: this.activeIds() }; this.store.save(); }
  async start(projectId, { code = true } = {}) {
    this.license.require('studioSync');
    const project = this.store.project(projectId);
    if (!this.engines.has(project.id)) {
      const engine = new SyncEngine({ project, emit: this.emit, backup: this.backup, now: this.now, watch: this.watch !== false }); engine.writes = this.writes;
      await engine.start(); this.engines.set(project.id, engine);
      const client = new SyncStudioClient(this, project); this.clients.set(project.id, client); this.mcp.set(client.config.id, client);
    }
    this.remember();
    await this.listen();
    if (code) {
      for (const [c, pairing] of this.pairings) if (pairing.projectId === project.id) this.pairings.delete(c);
      let next; do next = String(randomInt(100000, 1000000)); while (this.pairings.has(next));
      this.pairings.set(next, { projectId: project.id, until: this.now() + CODE_LIFETIME });
    }
    this.emit({ type: 'studio-sync', projectId: project.id });
    return this.state(project.id);
  }
  async stop(projectId) {
    const ids = projectId ? [projectId] : this.activeIds();
    for (const id of ids) {
      await this.engines.get(id)?.stop(); this.engines.delete(id);
      const client = this.clients.get(id); if (client) this.mcp.delete(client.config.id); this.clients.delete(id);
      for (const [c, pairing] of this.pairings) if (pairing.projectId === id) this.pairings.delete(c);
      this.emit({ type: 'studio-sync', projectId: id });
    }
    this.remember();
    if (!this.engines.size) await this.close();
    return { stopped: true };
  }
  async close() { for (const engine of this.engines.values()) await engine.stop(); if (this.server) await new Promise(resolve => this.server.close(() => resolve())); this.server = null; this.port = null; }
  /** Turns sync back on for the projects it was on when Deylan closed (Pro only). */
  async resume() {
    const saved = this.settings.studioSync || {}; const ids = saved.projectIds || (saved.projectId ? [saved.projectId] : []);
    if (!this.license.active) return;
    for (const id of ids) if (this.store.data.projects.some(p => p.id === id)) await this.start(id, { code: false }).catch(() => {});
  }
  state(projectId) {
    const engine = this.engines.get(projectId);
    const code = [...this.pairings].find(([, p]) => p.projectId === projectId && p.until > this.now())?.[0] || null;
    return { active: Boolean(engine), projectId, port: this.port, pluginVersion: PLUGIN_VERSION, paired: this.bindings().some(b => b.projectId === projectId), syncing: this.activeIds().length,
      pairingCode: engine ? code : null, ...(engine ? engine.state() : { connected: false, tree: [], scripts: 0, pending: 0, conflicts: [], activity: [] }) };
  }
  installPlugin(folder) { this.license.require('studioSync'); return installPlugin(folder); }

  async listen() {
    if (this.server) return;
    for (const port of this.ports) {
      const server = http.createServer((req, res) => this.handle(req, res).catch(error => this.send(res, 500, { error: error.message })));
      const ok = await new Promise(resolve => { server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => resolve(true)); });
      if (ok) { this.server = server; this.port = port; server.unref?.(); return; }
    }
    throw new Error(`Deylan Sync could not open a local port (${this.ports[0]}–${this.ports.at(-1)} are busy).`);
  }
  send(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); }
  async body(req) {
    let size = 0; const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > BODY_LIMIT) throw new Error('Request too large.'); chunks.push(chunk); }
    try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw new Error('Invalid JSON.'); }
  }
  async snapshot(engine, body) {
    const prefer = ['studio', 'files'].includes(body.prefer) ? body.prefer : engine.nextPrefer || null; engine.nextPrefer = null;
    try { return await engine.snapshot(Array.isArray(body.scripts) ? body.scripts.filter(valid) : [], { prefer }); }
    catch (error) { if (error.code === 'wrong-place') { engine.problem = error.message; this.emit({ type: 'studio-sync', projectId: engine.project.id }); return { refused: error.message }; } throw error; }
  }
  /** The pairing a request's token belongs to (compared in constant time), or null. */
  bindingFor(req) {
    const given = Buffer.from(String(req.headers['x-deylan-token'] || ''));
    return this.bindings().find(b => { const token = Buffer.from(String(b.token)); return token.length === given.length && timingSafeEqual(token, given); }) || null;
  }
  async handle(req, res) {
    // Browsers send Origin; the Studio plugin does not. Nothing here is for web pages.
    if (req.headers.origin) return this.send(res, 403, { error: 'Not allowed.' });
    const url = new URL(req.url, 'http://localhost'); const route = url.pathname.replace(/^\/deylan\//, '');
    if (req.method === 'GET' && route === 'hello') return this.send(res, 200, { app: 'Deylan', version: PLUGIN_VERSION });
    if (!this.license.active) return this.send(res, 402, { error: 'Deylan Sync needs Deylan Pro.' });
    if (req.method === 'POST' && route === 'pair') {
      const { code, place } = await this.body(req);
      if (typeof place !== 'string' || !/^[\w{}-]{6,80}$/.test(place)) return this.send(res, 400, { error: 'Update the Deylan Sync plugin.' });
      const pairing = this.pairings.get(String(code)); const engine = pairing && this.engines.get(pairing.projectId);
      if (!pairing || pairing.until < this.now() || !engine) return this.send(res, 403, { error: 'That code is wrong or expired. Get a new one in Deylan.' });
      this.pairings.delete(String(code));
      // One pairing per place: pairing a place again replaces its old pairing.
      const token = randomBytes(24).toString('hex');
      this.saveBindings([...this.bindings().filter(b => b.place !== place), { token, place, projectId: pairing.projectId }].slice(-50));
      this.emit({ type: 'studio-sync', projectId: pairing.projectId });
      return this.send(res, 200, { token, project: engine.project.name });
    }
    const bound = this.bindingFor(req);
    if (!bound) return this.send(res, 401, { error: 'Pair again: the token is not valid.' });
    // A token belongs to one place and one project: another place (or another Studio window) cannot touch these files.
    if (String(req.headers['x-deylan-place'] || '') !== bound.place) return this.send(res, 409, { error: 'This place is not the one paired with the project. Open the paired place, or pair this one with a new code.' });
    const engine = this.engines.get(bound.projectId);
    if (!engine) return this.send(res, 409, { error: `Studio Sync is off for ${this.store.data.projects.find(p => p.id === bound.projectId)?.name || 'this project'}. Turn it on in Deylan.` });
    if (req.method === 'GET' && route === 'pull') return this.send(res, 200, await engine.pull(Number(url.searchParams.get('cursor')) || 0, Math.min(Number(url.searchParams.get('wait') ?? 20000), 25000)));
    if (req.method !== 'POST') return this.send(res, 404, { error: 'Unknown request.' });
    const body = await this.body(req);
    if (route === 'snapshot') return this.send(res, 200, await this.snapshot(engine, body));
    if (route === 'push') { await engine.push(Array.isArray(body.changes) ? body.changes.filter(c => c && typeof c.path === 'string') : []); return this.send(res, 200, { ok: true }); }
    if (route === 'ack') { await engine.ack(Array.isArray(body.applied) ? body.applied : []); return this.send(res, 200, { ok: true }); }
    if (route === 'result') { engine.result(body.id, { output: String(body.output ?? '').slice(0, 200000), error: Boolean(body.error) }); return this.send(res, 200, { ok: true }); }
    return this.send(res, 404, { error: 'Unknown request.' });
  }
}
const valid = s => s && typeof s.path === 'string' && typeof s.source === 'string' && (s.model === true ? typeof s.className === 'string' : ['Script', 'LocalScript', 'ModuleScript'].includes(s.className));
