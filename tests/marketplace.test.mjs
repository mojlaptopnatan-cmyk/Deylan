import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { searchMarketplace, insertAsset, searchScript, insertScript, luaString, codeRunner } from '../core/marketplace.mjs';
import { testHarness } from '../core/playtest.mjs';
import { Tools } from '../core/tools.mjs';

const reply = text => ({ content: [{ type: 'text', text }] });
function studio(responses) {
  const calls = [];
  return { calls, config: { id: 'roblox', name: 'Roblox Studio', integration: 'roblox', enabledGlobally: true }, status: 'connected',
    tools: [{ name: 'run_code', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }, { name: 'start_stop_play', inputSchema: {} }],
    async call(name, input) { calls.push(input.command); return reply(responses.shift()); } };
}
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

test('search returns results with thumbnails for the chat only', async () => {
  const client = studio(['noise\nDEYLAN_JSON:{"total":40,"items":[{"id":11,"name":"Sword","creator":"Roblox"},{"id":"bad","name":"x"}]}']);
  const fetchFn = async url => url.includes('thumbnails.roblox.com') ? new Response(JSON.stringify({ data: [{ targetId: 11, state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/abc/150/150/Image/Png' }] })) : new Response(PNG);
  const r = await searchMarketplace(client, { query: 'sword' }, { fetchFn });
  assert.deepEqual(r.results, [{ id: 11, name: 'Sword', creator: 'Roblox' }]); assert.equal(r.total, 40);
  assert.match(r.__ui.items[0].thumbnail, /^data:image\/png;base64,/);
  assert.match(client.calls[0], /GetFreeModels\("sword", 0\)/);
  assert.equal(codeRunner(client).arg, 'command');
});

test('insert reports scripts and flags possible backdoors', async () => {
  const client = studio(['DEYLAN_JSON:{"inserted":"Sword","path":"Workspace.Sword","class":"Model","parts":3,"scripts":[{"path":"Workspace.Sword.Run","class":"Script","lines":4,"flags":["require(<number>)"],"disabled":true}]}']);
  const r = await insertAsset(client, { assetId: 11 });
  assert.equal(r.flagged, 1); assert.equal(r.scriptsDisabled, true); assert.match(r.next, /backdoors/);
  await assert.rejects(insertAsset(client, { assetId: -1 }), /asset id/);
  await assert.rejects(insertAsset(studio(['Error: HTTP 403']), { assetId: 5 }), /Studio could not do that: Error: HTTP 403/);
  assert.equal(luaString('a"b\\c\nd'), '"a\\"b\\\\c d"');
});

test('search is offered without approval; inserting asks first', async () => {
  const client = studio(['DEYLAN_JSON:{"total":0,"items":[]}', 'DEYLAN_JSON:{"inserted":"Axe","parts":1,"scripts":[]}']); const asked = [];
  const tools = new Tools({ store: { directory: '/tmp/x', data: { settings: {} } }, permissions: { request: async (p, c, d) => asked.push(d.tool) }, mcp: new Map([['roblox', client]]), desktop: {}, servers: {}, index: {}, semantic: {}, vault: null });
  const names = tools.definitions(null).map(d => d.name); assert.ok(names.includes('roblox_marketplace_search') && names.includes('roblox_insert_asset'));
  await tools.run('roblox_marketplace_search', { query: 'axe' }, {}); assert.deepEqual(asked, []);
  await tools.run('roblox_insert_asset', { assetId: 7 }, {}); assert.deepEqual(asked, ['Insert a Creator Store model']);
});

// With DEYLAN_LUAU pointing at the Luau CLI, run the generated scripts against stand-ins for Roblox's API.
test('the generated Luau runs: search, insert with scripts disabled and flagged, test harness', { skip: !process.env.DEYLAN_LUAU }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-luau-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const mock = await fs.readFile('tests/fixtures/roblox-mock.luau', 'utf8');
  const run = async (name, code) => { const file = path.join(dir, name + '.luau'); await fs.writeFile(file, mock + '\n' + code); const r = spawnSync(process.env.DEYLAN_LUAU, [file], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const json = out => JSON.parse(out.split('\n').find(l => l.startsWith('DEYLAN_JSON:')).slice(12));
  assert.deepEqual(json(await run('search', searchScript('red "sword"'))).items.map(i => i.name), ['Sword', 'Axe']);
  const inserted = json(await run('insert', insertScript(12345, { name: 'Blade' })));
  assert.equal(inserted.inserted, 'Blade'); assert.deepEqual(inserted.scripts.map(s => [s.class, s.disabled, s.flags.length > 0]), [['Script', true, true], ['LocalScript', true, false], ['ModuleScript', false, false]]);
  const out = await run('harness', testHarness([{ name: 'ok', code: 'assert(true)' }, { name: 'bad', code: 'assert(false, "nope")' }]));
  assert.match(out, /DEYLAN_TEST\|ok\|pass\|/); assert.match(out, /DEYLAN_TEST\|bad\|fail\|.*nope/);
});
