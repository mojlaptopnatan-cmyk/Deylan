import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkScripts, checkPlace, summarize, publishCheck } from '../core/publish-check.mjs';
import { KITS, kitFiles, instancePath, writeKitToProject } from '../core/kits.mjs';
import { fixture } from './helpers.mjs';

const ids = findings => findings.map(f => f.id).sort();

test('script rules catch backdoors, unchecked remotes, client-side stats and unsafe saving', () => {
  const findings = checkScripts([
    { path: 'ServerScriptService.Shop', kind: 'server', source: 'Remote.OnServerEvent:Connect(function(p, price) p.leaderstats.Coins.Value -= price end)' },
    { path: 'Workspace.FreeModel.Script', kind: 'server', source: 'require(4410293)\nloadstring(x)()' },
    { path: 'StarterPlayer.Hack', kind: 'client', source: 'player.leaderstats.Coins.Value = 1e9' },
    { path: 'ServerScriptService.Save', kind: 'server', source: 'local ds = DataStoreService:GetDataStore("x")\nPlayers.PlayerRemoving:Connect(function(p) ds:SetAsync(p.UserId, 1) end)' },
    { path: 'ServerScriptService.Loop', kind: 'server', source: 'while true do\n  part.Color = Color3.new(math.random(), 0, 0)\nend' },
    { path: 'ServerScriptService.Old', kind: 'server', source: 'wait(1) spawn(f)' },
    { path: 'ServerScriptService.Off', kind: 'server', source: 'loadstring("")', disabled: true },
  ]);
  assert.deepEqual(ids(findings), ['client-stats', 'datastore-no-pcall', 'deprecated-wait', 'loadstring', 'no-bindtoclose', 'remote-unchecked', 'require-id', 'setasync', 'while-true-no-wait']);
  assert.deepEqual(findings.find(f => f.id === 'loadstring').where, ['Workspace.FreeModel.Script'], 'disabled scripts are skipped');
  const report = summarize(findings, { tests: { failed: 1 } });
  assert.equal(report.ready, false); assert.equal(report.findings[0].severity, 'blocker'); assert.equal(report.blockers, 6);
  assert.deepEqual(ids(checkPlace({ published: false, parts: 9000, streaming: false, unanchored: 10, bigOffsetGuis: 2, tinyText: 0, smallButtons: 1, screenGuis: 2, insetGuis: 2 }, [])), ['streaming', 'ui-buttons', 'ui-offset', 'unpublished']);
});

test('every starter kit passes the publish check without blockers or warnings', () => {
  for (const kit of KITS) {
    const scripts = kitFiles(kit).map(f => ({ path: f.path, kind: { Script: 'server', LocalScript: 'client', ModuleScript: 'module' }[instancePath(f.path).className], source: f.code }));
    const serious = checkScripts(scripts).filter(f => f.severity !== 'info');
    assert.deepEqual(serious, [], `${kit.id}: ${serious.map(f => `${f.title} in ${f.where}`).join('; ')}`);
  }
});

test('the check scans a Rojo project, or the open place in Studio with tests and a playtest; Pro only', async t => {
  const { AppService } = await import('../core/service.mjs');
  const f = await fixture(t);
  const lemon = async url => Response.json(url.endsWith('activate') ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta: { store_id: 1 } } : { valid: true, license_key: { status: 'active' }, meta: { store_id: 1 } });
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon } });
  await s.start(); t.after(() => s.close());
  await assert.rejects(s.rpc('publishCheck', { projectId: f.project.id }), /publish check needs Deylan Pro/);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  await assert.rejects(s.rpc('publishCheck', { projectId: f.project.id }), /No Luau files/);
  await writeKitToProject(f.folder, KITS[2]);
  await fs.writeFile(path.join(f.folder, 'src', 'ServerScriptService', 'Bad.server.luau'), 'Remote.OnServerEvent:Connect(function(p, n) end)');
  const local = await s.rpc('publishCheck', { projectId: f.project.id });
  assert.equal(local.source, 'project'); assert.equal(local.ready, false); assert.deepEqual(local.findings.find(x => x.id === 'remote-unchecked').where, ['src/ServerScriptService/Bad.server.luau']);
  assert.equal(s.store.project(f.project.id).lastPublishCheck.blockers, 1);
  // Studio: the scan, the saved tests and the playtest each run through the MCP server.
  const scan = { scripts: [{ path: 'ServerScriptService.Main', kind: 'server', source: 'print(1)' }], remotes: ['ReplicatedStorage.Buy'], stats: { published: true, studioApi: true, parts: 10, unanchored: 0, streaming: true, bigOffsetGuis: 0, tinyText: 0, smallButtons: 0, screenGuis: 1, insetGuis: 1 } };
  const calls = [];
  const client = { config: { id: 'roblox', name: 'Roblox Studio', integration: 'roblox', enabledGlobally: true }, status: 'connected', async stop() {},
    tools: [{ name: 'run_code', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }, { name: 'run_script_in_play_mode', inputSchema: {} }],
    async call(name, input) {
      calls.push(name);
      if (name === 'run_code') return { content: [{ type: 'text', text: 'DEYLAN_JSON:' + JSON.stringify(scan) }] };
      const testRun = /DEYLAN_TEST/.test(input.code);
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, logs: testRun ? [{ message: 'DEYLAN_TEST|simulator_economy|pass|' }] : [], errors: [] }) }] };
    } };
  s.mcp.set('roblox', client);
  const progress = []; s.on('event', e => { if (e.type === 'publish-progress') progress.push(e.text); });
  const studio = await s.rpc('publishCheck', { projectId: f.project.id });
  assert.equal(studio.source, 'studio'); assert.equal(studio.ready, true); assert.deepEqual(studio.tests, { ran: 1, passed: 1, failed: 0, results: [] }); assert.equal(studio.playtest.passed, true);
  assert.deepEqual(calls, ['run_code', 'run_script_in_play_mode', 'run_script_in_play_mode']);
  assert.equal(progress.length, 3);
});
