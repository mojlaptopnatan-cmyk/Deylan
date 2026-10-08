import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { canonicalModel } from '../core/studio-sync/mapping.mjs';
import { SyncEngine } from '../core/studio-sync/engine.mjs';
import { PLUGIN_SOURCE } from '../core/studio-sync/plugin.mjs';
import { fixture } from './helpers.mjs';

const STAND = { className: 'Model', tags: ['DeylanSync'], properties: { WorldPivot: { CFrame: { position: [0, 2.5, -10], orientation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } } }, children: [
  { name: 'Counter', className: 'Part', properties: { Size: { Vector3: [6, 1, 2] }, Anchored: true, Color: { Color3uint8: [163, 75, 40] }, Material: 'WoodPlanks', Transparency: 0.25 }, attributes: { Price: 50, Label: 'Shop "A"\n' },
    children: [{ name: 'Buy', className: 'ProximityPrompt', properties: { ActionText: 'Buy', HoldDuration: 0.5 } }] },
  { name: 'Awning', className: 'Part', properties: { Size: { Vector3: [6.03125, 0.2, 3] } } },
] };

test('model files are canonical JSON, sync both ways, and broken files are never taken as deletions', async t => {
  const f = await fixture(t);
  const e = new SyncEngine({ project: { id: 'p', name: 'Game', folder: f.folder }, watch: false }); await e.start(); t.after(() => e.stop());
  const studio = canonicalModel(STAND).source;
  assert.equal(canonicalModel(JSON.parse(studio)).source, studio, 'canonical text is stable');
  assert.match(studio, /"Size": \{\n\s+"Vector3": \[6\.0313, 0\.2, 3\]/, 'numbers keep 4 decimals, on one line');
  assert.ok(studio.indexOf('"Awning"') < studio.indexOf('"Counter"'), 'children sorted by name');
  // Studio connects with a tagged model in Workspace: it becomes a file.
  const result = await e.snapshot([{ path: 'Workspace/Shop/Stand', className: 'Model', source: studio, model: true }, { path: 'ServerScriptService/Main', className: 'Script', source: 'print(1)' }]);
  assert.deepEqual(result.written.sort(), ['ServerScriptService/Main', 'Workspace/Shop/Stand']);
  const file = path.join(f.folder, 'src/Workspace/Shop/Stand.model.json');
  assert.equal(await fs.readFile(file, 'utf8'), studio + '\n');
  assert.deepEqual(e.state().tree.find(r => r.name === 'Workspace').children[0].children.map(c => [c.name, c.kind, c.model]), [['Stand', 'Model', true]]);
  // The AI edits the file (any formatting): Studio gets the canonical form.
  const edited = structuredClone(STAND); edited.children[0].properties.Transparency = 0; edited.children.push({ name: 'Sign', className: 'Part', properties: { Size: { Vector3: [2, 2, 0.2] } } });
  await fs.writeFile(file, JSON.stringify(edited));
  await e.rescan(true);
  const sent = (await e.pull(0, 0)).changes.find(c => c.path === 'Workspace/Shop/Stand');
  assert.equal(sent.model, true); assert.equal(sent.source, canonicalModel(edited).source); assert.equal(sent.className, 'Model');
  await e.ack([{ path: sent.path, hash: sent.hash, className: 'Model' }]);
  // Studio changes the model: the file follows; a different key order from Studio is the same model.
  const moved = structuredClone(edited); moved.children[0].properties.Size.Vector3 = [8, 1, 2];
  await e.push([{ path: 'Workspace/Shop/Stand', className: 'Model', source: JSON.stringify(moved), model: true }]);
  assert.equal(await fs.readFile(file, 'utf8'), canonicalModel(moved).source + '\n');
  // A broken file stays put and nothing is deleted in Studio.
  await fs.writeFile(file, '{ "className": "Model", oops');
  await e.rescan(true);
  assert.equal((await e.pull(1e9, 0)).changes.length, 0);
  assert.ok(!(await e.pull(0, 0)).changes.some(c => c.deleted), 'no deletion queued');
  assert.equal(e.state().tree.find(r => r.name === 'Workspace').children[0].children[0].invalid !== undefined, true);
  await e.push([{ path: 'Workspace/Shop/Stand', className: 'Model', source: studio, model: true }]);
  assert.match(await fs.readFile(file, 'utf8'), /oops/, 'Studio does not overwrite a file you are fixing');
  // Deleting the file removes it from Studio.
  await fs.writeFile(file, studio); await e.rescan(true); await fs.rm(file); await e.rescan(true);
  assert.ok((await e.pull(0, 0)).changes.some(c => c.path === 'Workspace/Shop/Stand' && c.deleted));
  // Scripts placed in Workspace are not synced: only tagged models live there.
  await fs.writeFile(path.join(f.folder, 'src/Workspace/Loose.server.luau'), 'print(2)'); await e.rescan(true);
  assert.ok(!e.files.has('Workspace/Loose'));
});

// With DEYLAN_LUAU, the plugin's JSON writer must produce exactly what Deylan writes.
test('the plugin writes the same JSON as Deylan', { skip: !process.env.DEYLAN_LUAU }, async t => {
  const f = await fixture(t);
  const start = PLUGIN_SOURCE.indexOf('local ESCAPES'); const end = PLUGIN_SOURCE.indexOf('local warnedBig');
  const luaTable = value => Array.isArray(value) ? `{ ${value.map(luaTable).join(', ')} }` : value && typeof value === 'object' ? `{ ${Object.entries(value).map(([k, v]) => `[${JSON.stringify(k)}] = ${luaTable(v)}`).join(', ')} }` : typeof value === 'string' ? JSON.stringify(value) : String(value);
  const sample = { ...STAND, children: [...STAND.children, { name: 'Tiny', className: 'Part', properties: { Size: { Vector3: [0.03125, -0.00001, 1e-9] }, Transparency: 1 / 3 } }] };
  const clean = canonicalModel(sample); const node = JSON.parse(clean.source);
  const script = `${PLUGIN_SOURCE.slice(start, end)}\nio = nil\nprint(encodeJSON(${luaTable(node)}, ""))`;
  const file = path.join(f.root, 'json.luau'); await fs.writeFile(file, script);
  const r = spawnSync(process.env.DEYLAN_LUAU, [file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.replace(/\n$/, ''), clean.source);
});
