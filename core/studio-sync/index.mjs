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
  constructor(sync) {
    this.sync = sync; this.healthReady = true; this.error = '';
    this.config = { id: 'deylan-sync', name: 'Roblox Studio (Deylan Sync)', integration: 'roblox', enabledGlobally: true, transport: 'deylan-sync' };
    this.tools = [
      { name: 'run_code', description: 'Run Luau in Roblox Studio (edit mode) and return what it printed.', inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'Luau code' } }, required: ['command'] } },
      { name: 'start_stop_play', description: 'Run the game in Studio (mode "start_play" or "run_server") or stop it ("stop").', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['start_play', 'run_server', 'stop'] } }, required: ['mode'] } },
      { name: 'get_console_output', description: "Read Roblox Studio's output window.", inputSchema: { type: 'object', properties: {} } },
    ];
  }
  get status() { return this.sync.engine?.connected ? 'connected' : 'disconnected'; }
  async call(name, input = {}, signal, timeout = 120000) {
    const engine = this.sync.engine; if (!engine) throw new Error('Deylan Sync is off.');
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
    this.engine = null; this.server = null; this.port = null; this.pairing = null; this.client = new SyncStudioClient(this);
  }
  get settings() { return this.store.data.settings; }
  token() { try { return this.vault.getConnection('studio-sync').headers?.token || null; } catch { return null; } }
  async start(projectId) {
    this.license.require('studioSync');
    const project = this.store.project(projectId);
    if (this.engine?.project.id !== project.id) {
      await this.engine?.stop();
      this.engine = new SyncEngine({ project, emit: this.emit, backup: this.backup, now: this.now, watch: this.watch !== false }); this.engine.writes = this.writes; await this.engine.start();
    }
    this.settings.studioSync = { projectId: project.id }; this.store.save();
    await this.listen();
    this.mcp.set(this.client.config.id, this.client);
    this.pairing = { code: String(randomInt(100000, 1000000)), until: this.now() + CODE_LIFETIME };
    this.emit({ type: 'studio-sync', projectId: project.id });
    return this.state(project.id);
  }
  async stop() {
    await this.engine?.stop(); this.engine = null; this.pairing = null;
    this.mcp.delete(this.client.config.id);
    this.settings.studioSync = { projectId: null }; this.store.save();
    await new Promise(resolve => this.server ? this.server.close(() => resolve()) : resolve()); this.server = null; this.port = null;
    this.emit({ type: 'studio-sync', projectId: null });
    return { stopped: true };
  }
  /** Turns sync back on for the project it was on when Deylan closed (Pro only). */
  async resume() { const id = this.settings.studioSync?.projectId; if (id && this.license.active && this.store.data.projects.some(p => p.id === id)) { await this.start(id); this.pairing = null; } }
  state(projectId) {
    const active = this.engine && (!projectId || this.engine.project.id === projectId);
    return { active: Boolean(active), projectId: this.engine?.project.id || null, port: this.port, pluginVersion: PLUGIN_VERSION, paired: Boolean(this.token()),
      pairingCode: active && this.pairing && this.pairing.until > this.now() ? this.pairing.code : null, ...(active ? this.engine.state() : { connected: false, tree: [], scripts: 0, pending: 0, conflicts: [], activity: [] }) };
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
  binding() { try { const c = this.vault.getConnection('studio-sync'); return { place: c.place || null, projectId: c.projectId || null }; } catch { return {}; } }
  async snapshot(body) {
    const prefer = ['studio', 'files'].includes(body.prefer) ? body.prefer : this.engine.nextPrefer || null; this.engine.nextPrefer = null;
    try { return await this.engine.snapshot(Array.isArray(body.scripts) ? body.scripts.filter(valid) : [], { prefer }); }
    catch (error) { if (error.code === 'wrong-place') { this.engine.problem = error.message; this.emit({ type: 'studio-sync', projectId: this.engine.project.id }); return { refused: error.message }; } throw error; }
  }
  authorized(req) {
    const token = this.token(); const given = String(req.headers['x-deylan-token'] || '');
    return Boolean(token) && given.length === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token));
  }
  async handle(req, res) {
    // Browsers send Origin; the Studio plugin does not. Nothing here is for web pages.
    if (req.headers.origin) return this.send(res, 403, { error: 'Not allowed.' });
    const url = new URL(req.url, 'http://localhost'); const route = url.pathname.replace(/^\/deylan\//, '');
    if (req.method === 'GET' && route === 'hello') return this.send(res, 200, { app: 'Deylan', version: PLUGIN_VERSION });
    if (!this.license.active) return this.send(res, 402, { error: 'Deylan Sync needs Deylan Pro.' });
    if (!this.engine) return this.send(res, 409, { error: 'Turn on Studio Sync for a project in Deylan.' });
    if (req.method === 'POST' && route === 'pair') {
      const { code, place } = await this.body(req);
      if (typeof place !== 'string' || !/^[\w{}-]{6,80}$/.test(place)) return this.send(res, 400, { error: 'Update the Deylan Sync plugin.' });
      if (!this.pairing || this.pairing.until < this.now() || String(code) !== this.pairing.code) return this.send(res, 403, { error: 'That code is wrong or expired. Get a new one in Deylan.' });
      const token = randomBytes(24).toString('hex'); this.vault.setConnection('studio-sync', { headers: { token }, place, projectId: this.engine.project.id }); this.pairing = null;
      this.emit({ type: 'studio-sync', projectId: this.engine.project.id });
      return this.send(res, 200, { token, project: this.engine.project.name });
    }
    if (!this.authorized(req)) return this.send(res, 401, { error: 'Pair again: the token is not valid.' });
    // A token belongs to one place and one project: another place (or another Studio window) cannot touch these files.
    const bound = this.binding();
    if (bound.projectId !== this.engine.project.id) return this.send(res, 409, { error: 'Studio is paired with another project. Get a new code in Deylan to pair this one.' });
    if (String(req.headers['x-deylan-place'] || '') !== bound.place) return this.send(res, 409, { error: 'This place is not the one paired with the project. Open the paired place, or pair this one with a new code.' });
    if (req.method === 'GET' && route === 'pull') return this.send(res, 200, await this.engine.pull(Number(url.searchParams.get('cursor')) || 0, Math.min(Number(url.searchParams.get('wait') ?? 20000), 25000)));
    if (req.method !== 'POST') return this.send(res, 404, { error: 'Unknown request.' });
    const body = await this.body(req);
    if (route === 'snapshot') return this.send(res, 200, await this.snapshot(body));
    if (route === 'push') { await this.engine.push(Array.isArray(body.changes) ? body.changes.filter(c => c && typeof c.path === 'string') : []); return this.send(res, 200, { ok: true }); }
    if (route === 'ack') { await this.engine.ack(Array.isArray(body.applied) ? body.applied : []); return this.send(res, 200, { ok: true }); }
    if (route === 'result') { this.engine.result(body.id, { output: String(body.output ?? '').slice(0, 200000), error: Boolean(body.error) }); return this.send(res, 200, { ok: true }); }
    return this.send(res, 404, { error: 'Unknown request.' });
  }
}
const valid = s => s && typeof s.path === 'string' && typeof s.source === 'string' && ['Script', 'LocalScript', 'ModuleScript'].includes(s.className);
