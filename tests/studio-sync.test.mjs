import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AppService } from '../core/service.mjs';
import { fileFor, instanceFor, containerFolders, defaultProject, ensureProject, buildTree, scanFiles } from '../core/studio-sync/mapping.mjs';
import { SyncEngine } from '../core/studio-sync/engine.mjs';
import { PLUGIN_SOURCE, installPlugin } from '../core/studio-sync/plugin.mjs';
import { robloxClient, playtest } from '../core/playtest.mjs';
import { fixture } from './helpers.mjs';
import { normalizeModel } from '../core/models.mjs';

const folders = containerFolders(defaultProject('Game'));
const read = (dir, file) => fs.readFile(path.join(dir, ...file.split('/')), 'utf8');

test('instances map to Rojo files and back', () => {
  assert.equal(folders['StarterPlayer/StarterPlayerScripts'], 'src/StarterPlayer/StarterPlayerScripts');
  const cases = [
    ['ServerScriptService/Shop/Main', 'Script', false, 'src/ServerScriptService/Shop/Main.server.luau'],
    ['StarterPlayer/StarterPlayerScripts/Hud', 'LocalScript', false, 'src/StarterPlayer/StarterPlayerScripts/Hud.client.luau'],
    ['ReplicatedStorage/Modules/Util', 'ModuleScript', false, 'src/ReplicatedStorage/Modules/Util.luau'],
    ['ReplicatedStorage/Modules/Inventory', 'ModuleScript', true, 'src/ReplicatedStorage/Modules/Inventory/init.luau'],
  ];
  for (const [p, cls, children, file] of cases) {
    assert.equal(fileFor(folders, p, cls, children), file);
    assert.deepEqual(instanceFor(folders, file), { instancePath: p, className: cls });
  }
  assert.equal(fileFor(folders, 'ServerScriptService/../x', 'Script'), null, 'no escaping the folder');
  assert.equal(fileFor(folders, 'Workspace/Thing', 'Script'), null, 'unsynced places are skipped');
  assert.equal(fileFor(folders, 'ServerScriptService', 'Script'), null);
  assert.equal(instanceFor(folders, 'src/ServerScriptService/readme.md'), null);
  const custom = containerFolders({ tree: { ReplicatedStorage: { Shared: { $path: 'shared' } }, ServerScriptService: { $path: 'server' } } });
  assert.deepEqual(custom, { 'ReplicatedStorage/Shared': 'shared', ServerScriptService: 'server' }, 'existing Rojo projects keep their layout');
  assert.equal(fileFor(custom, 'ReplicatedStorage/Shared/Net', 'ModuleScript'), 'shared/Net.luau');
  const tree = buildTree([{ instancePath: 'ServerScriptService/Shop/Main', className: 'Script', file: 'x' }, { instancePath: 'ServerScriptService/Boot', className: 'Script', file: 'y' }], { ServerScriptService: 'src/ServerScriptService' });
  assert.deepEqual(tree[0].children.map(c => [c.name, c.kind]), [['Shop', 'folder'], ['Boot', 'Script']], 'folders first');
});

async function engine(t, folder) {
  const backups = [];
  const e = new SyncEngine({ project: { id: 'p', name: 'Game', folder }, backup: async file => backups.push(file), watch: false });
  await e.start(); t.after(() => e.stop());
  return { e, backups };
}

test('first connection imports the place, then edits flow both ways and real conflicts wait for you', async t => {
  const f = await fixture(t);
  const { e, backups } = await engine(t, f.folder);
  assert.ok(await fs.stat(path.join(f.folder, 'default.project.json')));
  // Studio has scripts; the folder is empty: everything is imported, including a ScreenGui container.
  const result = await e.snapshot([
    { path: 'ServerScriptService/Shop/Main', className: 'Script', source: 'print("shop")' },
    { path: 'StarterGui/HUD/Bar', className: 'LocalScript', source: 'print("bar")', containers: { 'StarterGui/HUD': 'ScreenGui' } },
  ]);
  assert.deepEqual(result.written.sort(), ['ServerScriptService/Shop/Main', 'StarterGui/HUD/Bar']);
  assert.equal(await read(f.folder, 'src/ServerScriptService/Shop/Main.server.luau'), 'print("shop")');
  assert.deepEqual(JSON.parse(await read(f.folder, 'src/StarterGui/HUD/init.meta.json')), { className: 'ScreenGui' });
  // The AI edits a file: it goes to Studio, with the container class for recreating it.
  await fs.writeFile(path.join(f.folder, 'src/StarterGui/HUD/Bar.client.luau'), 'print("bar v2")');
  await fs.writeFile(path.join(f.folder, 'src/ReplicatedStorage/Config.luau'), 'return {}');
  await e.rescan();
  const pulled = await e.pull(0, 0);
  assert.deepEqual(pulled.changes.map(c => [c.path, c.className, c.source]).sort(), [['ReplicatedStorage/Config', 'ModuleScript', 'return {}'], ['StarterGui/HUD/Bar', 'LocalScript', 'print("bar v2")']]);
  assert.deepEqual(pulled.changes.find(c => c.path === 'StarterGui/HUD/Bar').parents, { 'StarterGui/HUD': 'ScreenGui' });
  await e.ack(pulled.changes.map(c => ({ path: c.path, hash: c.hash, className: c.className })));
  assert.equal((await e.pull(pulled.cursor, 0)).changes.length, 0, 'applied changes are not sent again');
  // Studio edits a script: the file follows.
  await e.push([{ path: 'ServerScriptService/Shop/Main', className: 'Script', source: 'print("shop v2")' }]);
  assert.equal(await read(f.folder, 'src/ServerScriptService/Shop/Main.server.luau'), 'print("shop v2")');
  // Both changed the same script before syncing: nothing is overwritten.
  await fs.writeFile(path.join(f.folder, 'src/ServerScriptService/Shop/Main.server.luau'), 'print("file edit")');
  await e.rescan(false);
  await e.push([{ path: 'ServerScriptService/Shop/Main', className: 'Script', source: 'print("studio edit")' }]);
  assert.deepEqual(e.state().conflicts.map(c => c.path), ['ServerScriptService/Shop/Main']);
  assert.equal(await read(f.folder, 'src/ServerScriptService/Shop/Main.server.luau'), 'print("file edit")');
  await e.resolve('ServerScriptService/Shop/Main', 'studio');
  assert.equal(await read(f.folder, 'src/ServerScriptService/Shop/Main.server.luau'), 'print("studio edit")');
  assert.deepEqual(e.state().conflicts, []);
  // A script deleted in Studio is removed as a file (with a recovery copy); empty folders go too.
  await e.push([{ path: 'ServerScriptService/Shop/Main', deleted: true }]);
  await assert.rejects(fs.stat(path.join(f.folder, 'src/ServerScriptService/Shop')));
  assert.ok(backups.some(b => b.endsWith('Main.server.luau')));
  // A script that gains children moves into an init file.
  await e.push([{ path: 'ReplicatedStorage/Config', className: 'ModuleScript', source: 'return { v = 2 }', hasChildren: true }]);
  assert.equal(await read(f.folder, 'src/ReplicatedStorage/Config/init.luau'), 'return { v = 2 }');
  await assert.rejects(fs.stat(path.join(f.folder, 'src/ReplicatedStorage/Config.luau')));
  const tree = e.state().tree; assert.ok(tree.some(n => n.name === 'StarterGui' && n.children[0].name === 'HUD'));
});

test('reconnecting later merges three ways: offline edits on either side win, deletions carry over', async t => {
  const f = await fixture(t);
  let { e } = await engine(t, f.folder);
  await e.snapshot([{ path: 'ServerScriptService/A', className: 'Script', source: 'a1' }, { path: 'ServerScriptService/B', className: 'Script', source: 'b1' }, { path: 'ServerScriptService/C', className: 'Script', source: 'c1' }, { path: 'ServerScriptService/D', className: 'Script', source: 'd1' }]);
  await e.stop();
  // Offline: the file A changed, Studio changed B, the file C was deleted, Studio deleted D.
  await fs.writeFile(path.join(f.folder, 'src/ServerScriptService/A.server.luau'), 'a2');
  await fs.rm(path.join(f.folder, 'src/ServerScriptService/C.server.luau'));
  ({ e } = await engine(t, f.folder));
  const result = await e.snapshot([{ path: 'ServerScriptService/A', className: 'Script', source: 'a1' }, { path: 'ServerScriptService/B', className: 'Script', source: 'b2' }, { path: 'ServerScriptService/C', className: 'Script', source: 'c1' }]);
  assert.deepEqual(result.sent, ['ServerScriptService/A']); assert.deepEqual(result.written, ['ServerScriptService/B']);
  assert.deepEqual(result.removed.sort(), ['ServerScriptService/C', 'ServerScriptService/D']);
  assert.equal(await read(f.folder, 'src/ServerScriptService/B.server.luau'), 'b2');
  await assert.rejects(fs.stat(path.join(f.folder, 'src/ServerScriptService/D.server.luau')));
  assert.deepEqual((await e.pull(0, 0)).changes.map(c => c.deleted ? `delete ${c.path}` : c.path), ['ServerScriptService/A', 'delete ServerScriptService/C']);
  // First connection with different content on both sides and no history: conflicts, unless a side is chosen.
  const g = await fixture(t);
  await fs.mkdir(path.join(g.folder, 'src/ServerScriptService'), { recursive: true }); await fs.writeFile(path.join(g.folder, 'src/ServerScriptService/A.server.luau'), 'file');
  const { e: fresh } = await engine(t, g.folder);
  assert.deepEqual((await fresh.snapshot([{ path: 'ServerScriptService/A', className: 'Script', source: 'studio' }])).conflicts, ['ServerScriptService/A']);
  assert.deepEqual((await fresh.snapshot([{ path: 'ServerScriptService/A', className: 'Script', source: 'studio' }], { prefer: 'files' })).sent, ['ServerScriptService/A']);
});

test('the Studio plugin connects over localhost with a pairing code; Deylan runs code and playtests through it; Pro only', async t => {
  const f = await fixture(t);
  const lemon = async url => Response.json(url.endsWith('activate') ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta: { store_id: 1 } } : { valid: true, license_key: { status: 'active' }, meta: { store_id: 1 } });
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon }, studioSyncOptions: { ports: [34990, 34991, 34992] } });
  await s.start(); t.after(() => s.close());
  await assert.rejects(s.rpc('studioSyncStart', { projectId: f.project.id }), /Deylan Sync .* needs Deylan Pro/);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  const started = await s.rpc('studioSyncStart', { projectId: f.project.id });
  assert.match(started.pairingCode, /^\d{6}$/); assert.equal(started.connected, false);
  const base = `http://127.0.0.1:${started.port}/deylan/`;
  let token = ''; let place = 'place-guid-123456';
  const call = (route, body, extra = {}) => fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Deylan-Token': token, 'X-Deylan-Place': place, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  assert.deepEqual(await (await call('hello')).json(), { app: 'Deylan', version: 1 });
  assert.equal((await call('hello', undefined, { Origin: 'https://evil.example' })).status, 403, 'web pages are refused');
  assert.equal((await call('pull?wait=0')).status, 401, 'no token, no access');
  assert.equal((await call('pair', { code: '000000', place })).status, 403);
  assert.equal((await call('pair', { code: started.pairingCode })).status, 400, 'an old plugin without a place id is told to update');
  const paired = await (await call('pair', { code: started.pairingCode, place })).json();
  token = paired.token; assert.equal(paired.project, 'Fighters RNG');
  assert.equal((await call('pair', { code: started.pairingCode, place })).status, 403, 'a code works once');
  place = 'another-place-999'; assert.equal((await call('snapshot', { scripts: [] })).status, 409, 'another place cannot use the token'); place = 'place-guid-123456';
  assert.ok((await call('snapshot', { scripts: [{ path: 'ServerScriptService/Main', className: 'Script', source: 'print(1)' }] })).ok);
  assert.equal(await read(f.folder, 'src/ServerScriptService/Main.server.luau'), 'print(1)');
  // Wrong place safety net: a place missing most scripts deletes nothing until you choose.
  for (const n of ['A', 'B', 'C', 'D', 'E']) await call('push', { changes: [{ path: `ServerScriptService/${n}`, className: 'Script', source: n }] });
  const refused = await (await call('snapshot', { scripts: [] })).json();
  assert.match(refused.refused, /missing 6 of the project's 6 synced scripts/);
  assert.ok(await fs.stat(path.join(f.folder, 'src/ServerScriptService/A.server.luau')));
  assert.match((await s.rpc('studioSyncState', { projectId: f.project.id })).problem, /did not delete anything/);
  await s.rpc('studioSyncPrefer', { projectId: f.project.id, prefer: 'files' });
  const resent = await (await call('snapshot', { scripts: [] })).json();
  assert.equal(resent.sent.length, 6, 'choosing the files sends them to Studio');
  const first = await (await call('pull?cursor=0&wait=0')).json();
  assert.match(first.epoch, /^[0-9a-f]{12}$/); assert.equal((await (await call('pull?cursor=999&wait=0')).json()).resync, true, 'a cursor from before a restart asks for a resync');
  await call('ack', { applied: [...first.changes.filter(c => c.path !== 'ServerScriptService/A').map(c => ({ path: c.path, hash: c.hash, className: c.className })), { path: 'ServerScriptService/A', skipped: 'two items share the name A' }] });
  assert.equal((await (await call(`pull?cursor=${first.cursor}&wait=0`)).json()).changes.length, 0, 'skipped changes are not resent forever');
  const state = await s.rpc('studioSyncState', { projectId: f.project.id });
  assert.ok(state.activity.some(a => a.kind === 'skipped'));
  assert.equal(state.connected, true); assert.ok(state.tree[0].children.some(c => c.name === 'Main'));
  // A fake plugin: answers commands like the real one.
  let running = true;
  const plugin = (async () => {
    let cursor = 0;
    while (running) {
      const data = await (await call(`pull?cursor=${cursor}&wait=300`)).json(); cursor = data.cursor;
      for (const c of data.commands) {
        const output = c.kind === 'run' ? (c.code.includes('DEYLAN_JSON') ? 'DEYLAN_JSON:{"ok":true}' : 'hello') : c.kind === 'output' ? (c.id > 2 ? 'old\nError: Shop.lua:3: attempt to index nil' : 'old') : c.kind;
        await call('result', { id: c.id, output });
      }
    }
  })();
  t.after(() => { running = false; return plugin; });
  const client = robloxClient(s.mcp, f.project.id); assert.equal(client.config.id, `deylan-sync:${f.project.id}`, 'the plugin replaces the MCP connection');
  assert.equal(robloxClient(s.mcp, null), null, 'chats outside the project never reach its Studio');
  assert.equal((await client.call('run_code', { command: 'print("hello")' })).content[0].text, 'hello');
  const result = await playtest(client, { seconds: 3 }, {});
  assert.equal(result.passed, false); assert.deepEqual(result.errors, ['Error: Shop.lua:3: attempt to index nil']);
  // The agent knows the project is synced.
  assert.ok(s.agent.studioSync.engineFor(f.project.id));
  running = false; await plugin;
  await s.rpc('studioSyncStop', { projectId: f.project.id });
  assert.equal(robloxClient(s.mcp, f.project.id), null);
});

test('the plugin compiles and installs into the Plugins folder', async t => {
  const f = await fixture(t);
  const { installed } = await installPlugin(path.join(f.root, 'Plugins'));
  assert.equal(await fs.readFile(installed, 'utf8'), PLUGIN_SOURCE);
  if (process.env.DEYLAN_LUAU) {
    const r = spawnSync(path.join(path.dirname(process.env.DEYLAN_LUAU), 'luau-compile'), ['--text', installed], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
});

test('three Studios, three projects, three chats at once: each works only in its own game', async t => {
  const f = await fixture(t);
  const lemon = async url => Response.json(url.endsWith('activate') ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta: { store_id: 1 } } : { valid: true, license_key: { status: 'active' }, meta: { store_id: 1 } });
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon }, studioSyncOptions: { ports: [34993, 34994] } });
  await s.start(); t.after(() => s.close());
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  const projects = [s.store.project(f.project.id)];
  for (const name of ['Obby World', 'Pet Sim']) { const folder = path.join(f.root, name.replace(' ', '')); await fs.mkdir(folder); projects.push(await s.rpc('createProject', { name, folder })); }
  const studios = [];
  for (const [i, project] of projects.entries()) {
    project.policies.read_project = 'allow';
    const { pairingCode, port } = await s.rpc('studioSyncStart', { projectId: project.id });
    const place = `place-${i}-guid`; let token = '';
    const call = (route, body) => fetch(`http://127.0.0.1:${port}/deylan/${route}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Deylan-Token': token, 'X-Deylan-Place': place }, body: body === undefined ? undefined : JSON.stringify(body) }).then(r => r.json());
    token = (await call('pair', { code: pairingCode, place })).token;
    await call('snapshot', { scripts: [{ path: 'ServerScriptService/Main', className: 'Script', source: `print("${project.name}")` }] });
    const studio = { project, call, received: [], ran: [], running: true };
    studio.loop = (async () => { let cursor = 0; while (studio.running) { const data = await call(`pull?cursor=${cursor}&wait=200`).catch(() => ({})); if (!data.changes) break; cursor = data.cursor; studio.received.push(...data.changes.map(c => c.path)); if (data.changes.length) await call('ack', { applied: data.changes.map(c => ({ path: c.path, hash: c.hash, className: c.className })) }); for (const c of data.commands) { studio.ran.push(c.code); await call('result', { id: c.id, output: `ran in ${project.name}` }); } } })();
    studios.push(studio);
  }
  const stopStudios = async () => { for (const studio of studios) studio.running = false; await Promise.all(studios.map(x => x.loop.catch(() => {}))); };
  assert.equal(new Set(studios.map(x => x.project.id)).size, 3);
  assert.deepEqual(projects.map(p => s.studioSync.state(p.id).connected), [true, true, true]);
  // Each project's chat sees only its own Studio.
  for (const p of projects) {
    const names = s.tools.definitions(s.store.project(p.id)).filter(d => d.description?.includes('Deylan Sync')).map(d => d.description);
    assert.ok(names.every(d => d.includes(p.name)), `${p.name} sees only its own Studio`);
  }
  // Three chats with different prompts run at the same time.
  s.vault.set('openai', 'sk-test-openai-key-123456');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'gpt-test', capabilities: { tools: true } })] };
  s.permissions.setAutoApprove(true);
  s.providers.complete = async o => {
    const prompt = o.messages.findLast(m => m.role === 'user').text; const last = o.messages.at(-1);
    if (last.role === 'tool') return { text: 'Done.', calls: [] };
    const name = /make (\w+)/.exec(prompt)[1];
    const run = o.tools.find(x => x.description?.includes('run_code'));
    await new Promise(r => setTimeout(r, 30));
    return { text: '', calls: [{ id: `w-${name}`, name: 'write_file', args: { path: `src/ServerScriptService/${name}.server.luau`, content: `print("${name}")` } }, { id: `r-${name}`, name: run.name, args: { command: `print("${name}")` } }] };
  };
  const chats = projects.map(p => { const c = s.store.addChat(p.id); c.model = 'openai:gpt-test'; return c; });
  const prompts = ['make Shop', 'make Checkpoints', 'make Pets'];
  await Promise.all(chats.map((c, i) => s.agent.send(c.id, prompts[i])));
  for (const [i, studio] of studios.entries()) {
    const name = prompts[i].split(' ')[1];
    assert.ok(await fs.readFile(path.join(studio.project.folder, `src/ServerScriptService/${name}.server.luau`), 'utf8'));
    assert.deepEqual(studio.ran, [`print("${name}")`], `${studio.project.name}'s Studio ran only its own code`);
    assert.equal(chats[i].messages.find(m => m.role === 'tool' && m.callId === `r-${name}`).result.content[0].text, `ran in ${studio.project.name}`);
  }
  // Each Studio receives only its own project's file changes.
  await new Promise(r => setTimeout(r, 600));
  for (const [i, studio] of studios.entries()) assert.deepEqual(studio.received.filter(p => p !== 'ServerScriptService/Main'), [`ServerScriptService/${prompts[i].split(' ')[1]}`]);
  // Turning one off leaves the others running.
  await stopStudios();
  await s.rpc('studioSyncStop', { projectId: projects[1].id });
  assert.deepEqual(projects.map(p => s.studioSync.state(p.id).active), [true, false, true]);
  assert.equal(robloxClient(s.mcp, projects[1].id), null);
});
