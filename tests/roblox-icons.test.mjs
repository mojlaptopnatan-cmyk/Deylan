import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AppService } from '../core/service.mjs';
import { searchReady, readyIcon, insertIconScript, iconSnippet, robloxContent, lucideInfo } from '../core/roblox-icons.mjs';
import { fixture, iconRegistry } from './helpers.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a2c40000000049454e44ae426082', 'hex');

test('ready icons carry the asset ID and the spritesheet position', () => {
  assert.ok(lucideInfo.count > 1500);
  const sword = readyIcon('sword');
  assert.match(sword.image, /^rbxassetid:\/\/\d+$/); assert.deepEqual(sword.rectSize, [256, 256]); assert.equal(sword.rectOffset.length, 2);
  assert.deepEqual(readyIcon('sword', 48).rectSize, [48, 48]);
  assert.equal(readyIcon('not-an-icon'), null);
  assert.equal(searchReady('shopping cart').items[0].name, 'shopping-cart');
  assert.match(iconSnippet(sword), /ImageRectOffset = Vector2\.new\(\d+, \d+\)\nimageLabel\.ImageRectSize = Vector2\.new\(256, 256\)/);
  assert.throws(() => insertIconScript({ image: 'http://evil/x.png' }), /not a Roblox image/);
  assert.throws(() => insertIconScript({ image: 'rbxasset://textures/../../x.png"' }), /not a Roblox image/);
  const code = insertIconScript({ ...sword, name: 'Sword"]] print("x' });
  assert.match(code, /label\.Name = "Sword printx"/); assert.match(code, /ImageRectSize = Vector2\.new\(256, 256\)/);
  if (process.env.DEYLAN_LUAU) {
    const file = path.join(os.tmpdir(), `deylan-insert-${process.pid}.luau`);
    return fs.writeFile(file, code).then(() => { const r = spawnSync(path.join(path.dirname(process.env.DEYLAN_LUAU), 'luau-compile'), ['--text', file], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); });
  }
});

test('Creator Store images through Studio, built-in client images, and the agent tool', async t => {
  const f = await fixture(t); const reg = iconRegistry(); t.after(reg.restore);
  const lemon = async url => Response.json(url.endsWith('activate') ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta: { store_id: 1 } } : { valid: true, license_key: { status: 'active' }, meta: { store_id: 1 } });
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon }, assetOptions: { fetchFn: reg.fetchFn } });
  await s.start(); t.after(() => s.close());
  // Ready icons are free and get previews from the Lucide set (downloaded on first use).
  const ready = await s.rpc('robloxIconSearch', { source: 'ready', query: 'coins' });
  assert.equal(ready.items[0].name, 'coins'); assert.match(ready.items[0].svg, /^<svg/);
  await assert.rejects(s.rpc('robloxIconSearch', { source: 'builtin', query: 'x' }), /icon and asset library needs Deylan Pro/);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  // Built-in: the newest Roblox Studio install's textures.
  const versions = path.join(f.root, 'Versions');
  for (const [name, studio] of [['version-old', true], ['version-player', false]]) {
    await fs.mkdir(path.join(versions, name, 'content', 'textures', 'ui', 'Shop'), { recursive: true });
    await fs.writeFile(path.join(versions, name, 'content', 'textures', 'ui', 'Shop', 'coin.png'), PNG);
    if (studio) await fs.writeFile(path.join(versions, name, 'RobloxStudioBeta.exe'), '');
  }
  assert.equal(await robloxContent({ base: versions }), path.join(versions, 'version-old', 'content'), 'Studio installs come first');
  s.robloxContentOptions = { base: versions };
  const builtin = await s.rpc('robloxIconSearch', { source: 'builtin', query: 'shop coin' });
  assert.deepEqual(builtin.items.map(i => i.image), ['rbxasset://textures/ui/Shop/coin.png']); assert.match(builtin.items[0].preview, /^data:image\/png;base64,/);
  const builtinUse = await s.rpc('robloxIconUse', { id: builtin.items[0].id }); assert.match(builtinUse.note, /can change/);
  await assert.rejects(s.rpc('robloxIconUse', { id: 'builtin:../../secret.png' }), /Unknown icon/);
  // Creator Store: Studio searches; the decal becomes an image ID through Studio as well.
  await assert.rejects(s.rpc('robloxIconSearch', { source: 'store', query: 'coin' }), /Connect Roblox Studio/);
  const scripts = [];
  s.mcp.set('roblox', { config: { id: 'roblox', name: 'Roblox Studio', integration: 'roblox', enabledGlobally: true }, status: 'connected', async stop() {},
    tools: [{ name: 'run_code', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }],
    async call(name, input) {
      scripts.push(input.command);
      const reply = /GetFreeDecals/.test(input.command) ? { ok: true, total: 2, items: [{ id: 111, name: 'Gold Coin Icon', creator: 'Artist' }, { id: 'bad' }] } : /LoadAsset/.test(input.command) ? { imageId: '110' } : { path: 'StarterGui.DeylanIcons.coins' };
      return { content: [{ type: 'text', text: 'DEYLAN_JSON:' + JSON.stringify(reply) }] };
    } });
  const store = await s.rpc('robloxIconSearch', { source: 'store', query: 'coin' });
  assert.deepEqual(store.items.map(i => [i.id, i.name, i.creator]), [['store:111', 'Gold Coin Icon', 'Artist']]);
  assert.match(scripts[0], /GetFreeDecals\("coin", 0\)/);
  const storeUse = await s.rpc('robloxIconUse', { id: 'store:111' }); assert.equal(storeUse.image, 'rbxassetid://110');
  const inserted = await s.rpc('robloxIconInsert', { id: 'ready:coins' });
  assert.equal(inserted.path, 'StarterGui.DeylanIcons.coins'); assert.match(scripts.at(-1), /ImageRectOffset = Vector2\.new/);
  // Members can search too; results show in the chat.
  const found = await s.tools.run('find_roblox_icons', { query: 'coins' }, { project: s.store.project(f.project.id) });
  assert.equal(found.results[0].name, 'coins'); assert.match(found.results[0].use, /rbxassetid:\/\/\d+/); assert.equal(found.__ui.kind, 'icons');
  assert.ok(s.tools.definitions(null).some(d => d.name === 'find_roblox_icons'));
});
