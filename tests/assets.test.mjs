import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { AppService } from '../core/service.mjs';
import { ICON_SETS, IconLibrary, styledSVG, untar } from '../core/icons.mjs';
import { rasterize } from '../core/raster.mjs';
import { fixture, tarball, iconRegistry as registry, GAME_ICONS as GAME } from './helpers.mjs';

test('icon sets install from the registry only when their checksum matches, then search by game words', async t => {
  const f = await fixture(t); const reg = registry(); t.after(reg.restore);
  const lib = new IconLibrary({ directory: f.directory, fetchFn: reg.fetchFn });
  assert.deepEqual(Object.keys(untar(tarball({ 'package/a.json': '1', 'package/b.json': '2' }), ['package/b.json'])), ['package/b.json']);
  assert.deepEqual(await lib.install('game-icons'), { id: 'game-icons', count: 5 });
  assert.match(reg.requests[0], /^https:\/\/registry\.npmjs\.org\/@iconify-json\/game-icons\/-\/game-icons-1\.2\.4\.tgz$/);
  const tampered = ICON_SETS.find(s => s.id === 'lucide'); const good = tampered.integrity; tampered.integrity = 'sha512-wrong';
  await assert.rejects(lib.install('lucide'), /did not match its published checksum/); tampered.integrity = good;
  await lib.install('lucide');
  const coins = await lib.search('coin');
  assert.deepEqual(coins.items.map(i => i.id).sort(), ['game-icons:two-coins', 'lucide:coins'], 'coin finds coins in every set');
  assert.equal((await lib.search('coin', { allowed: s => s.free })).items.length, 1, 'locked sets are skipped');
  assert.equal((await lib.search('swords')).items[0].id, 'game-icons:swords', 'aliases are searchable');
  assert.equal((await lib.icon('game-icons:swords')).body, GAME.icons['crossed-swords'].body);
  await assert.rejects(lib.icon('game-icons:evil-thing'), /does not render/);
  await assert.rejects(lib.icon('../etc:passwd'), /Unknown icon/);
  assert.equal((await lib.status()).find(s => s.id === 'game-icons').count, 5);
});

test('styling and rendering: colour, gradient, outline, shadow and background become a real PNG', async () => {
  const icon = { kind: 'mono', body: '<path fill="currentColor" d="M100 100h312v312H100z"/>', width: 512, height: 512 };
  const svg = styledSVG(icon, { color: '#ff0000', gradientTo: '#0000ff', outline: '#000000', outlineWidth: 20, shadow: true, background: 'circle', backgroundColor: '#00ff00', padding: 10 });
  assert.match(svg, /linearGradient id="deylan-fill"/); assert.match(svg, /fill="url\(#deylan-fill\)"/); assert.match(svg, /feMorphology/); assert.match(svg, /feDropShadow/); assert.match(svg, /<circle cx="256" cy="256" r="256" fill="#00ff00"/);
  assert.match(styledSVG({ ...icon, kind: 'color', body: '<path fill="#123456" d="M0 0h1v1z"/>' }, { color: '#ff0000' }), /#123456/, 'colour icons keep their colours');
  assert.doesNotMatch(styledSVG(icon, { color: 'red;evil' }), /evil/, 'only hex colours get through');
  const png = await rasterize(svg, 128);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 128); assert.equal(png.readUInt32BE(20), 128);
  await assert.rejects(rasterize(svg, 99999), /16 to 2048/);
});

/** A stand-in for apis.roblox.com. */
function roblox({ status = 200 } = {}) {
  const calls = []; let polls = 0;
  const fetchFn = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', headers: options.headers, body: options.body });
    if (status !== 200) return new Response(JSON.stringify({ message: 'Invalid API Key' }), { status });
    if (url.endsWith('/assets/v1/assets')) return Response.json({ path: 'operations/op-1', done: false });
    if (url.endsWith('/assets/v1/operations/op-1')) { polls++; return Response.json(polls < 2 ? { path: 'operations/op-1', done: false } : { path: 'operations/op-1', done: true, response: { assetId: '987654321', moderationResult: { moderationState: 'Approved' } } }); }
    if (url.includes('/places/')) return Response.json({ versionNumber: 42 });
    if (url.includes('/standard-datastores/datastore/entries/entry')) return options.method === 'POST' ? Response.json({ version: '1' }) : Response.json({ Coins: 5 });
    if (url.includes('/standard-datastores/datastore/entries')) return Response.json({ keys: [{ key: 'Player_1' }] });
    if (url.includes('/standard-datastores')) return Response.json({ datastores: [{ name: 'PlayerData_v1' }] });
    return new Response('{}', { status: 404 });
  };
  return { fetchFn, calls };
}
async function service(t, cloud = roblox()) {
  const f = await fixture(t); const reg = registry(); t.after(reg.restore);
  const lemon = async (url, o) => { const action = url.split('/').at(-1); const meta = { store_id: 1, product_id: 2 }; return Response.json(action === 'activate' ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta } : { valid: true, license_key: { status: 'active' }, meta }); };
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon }, assetOptions: { fetchFn: reg.fetchFn, openCloudFetch: cloud.fetchFn, sleep: async () => {} } });
  await s.start(); t.after(() => s.close());
  return { ...f, s, cloud };
}

test('icons save into projects with credits and undo, and the free version is limited to Lucide', async t => {
  const { s, project, folder } = await service(t);
  await s.rpc('installIconSet', { id: 'lucide' });
  await assert.rejects(s.rpc('installIconSet', { id: 'game-icons' }), /icon and asset library needs Deylan Pro/);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  await s.rpc('installIconSet', { id: 'game-icons' });
  const preview = await s.rpc('renderIcon', { id: 'game-icons:crossed-swords', style: { color: '#ffd166', outline: '#000000' }, size: 64 });
  assert.match(preview.url, /^data:image\/png;base64,/);
  const saved = await s.rpc('saveIcon', { projectId: project.id, id: 'game-icons:crossed-swords', style: {}, size: 128 });
  assert.equal(saved.saved, 'assets/icons/crossed-swords.png');
  assert.equal((await fs.readFile(path.join(folder, saved.saved))).readUInt32BE(16), 128);
  assert.match(await fs.readFile(path.join(folder, 'CREDITS.md'), 'utf8'), /Game Icons by Lorc, Delapouite and contributors, https:\/\/game-icons\.net, licensed CC BY 3\.0/);
  await s.rpc('saveIcon', { projectId: project.id, id: 'game-icons:two-coins', style: {}, size: 64 });
  assert.equal((await fs.readFile(path.join(folder, 'CREDITS.md'), 'utf8')).match(/game-icons\.net/g).length, 1, 'credited once');
  await assert.rejects(s.rpc('saveIcon', { projectId: project.id, id: 'game-icons:two-coins', path: '../outside.png' }), /inside the project/);
  // The agent's tools: find shows previews in the chat; save asks first and can be undone.
  s.permissions.setAutoApprove(true);
  const found = await s.tools.run('find_icons', { query: 'potion' }, { project });
  assert.deepEqual(found.results.map(r => r.id), ['game-icons:health-potion']); assert.match(found.__ui.items[0].svg, /^<svg/);
  const icon = await s.tools.run('save_icon', { id: 'game-icons:health-potion', color: '#ff0000', background: 'circle', size: 64 }, { project });
  assert.equal(icon.saved, 'assets/icons/health-potion.png'); assert.equal(icon.__undo.kind, 'created'); assert.match(icon.image.url, /^data:image\/png/);
  const names = s.tools.definitions(project).map(t => t.name);
  assert.ok(names.includes('find_icons') && names.includes('save_icon')); assert.ok(!names.includes('opencloud_upload_image'), 'Open Cloud tools need a key');
});

test('Open Cloud uploads decals, publishes places and reads or changes DataStores, always asking first', async t => {
  const { s, project, folder, cloud } = await service(t);
  await assert.rejects(s.rpc('setOpenCloud', { key: 'x'.repeat(40) }), /Open Cloud tools needs Deylan Pro/);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' }); await s.rpc('installIconSet', { id: 'game-icons' });
  await assert.rejects(s.rpc('setOpenCloud', { key: 'short' }), /Paste the API key/);
  await assert.rejects(s.rpc('setOpenCloud', { creatorId: 'abc' }), /creator ID is the number/);
  const apiKey = 'roblox-open-cloud-key-' + 'z'.repeat(30);
  assert.deepEqual(await s.rpc('setOpenCloud', { key: apiKey, creatorType: 'group', creatorId: '5551234' }), { connected: true, creatorType: 'group', creatorId: '5551234' });
  assert.doesNotMatch(JSON.stringify(s.state()), new RegExp(apiKey), 'the key never reaches the window');
  const uploaded = await s.rpc('uploadIcon', { id: 'game-icons:two-coins', style: { color: '#ffd166' }, size: 128, name: 'Coins' });
  assert.equal(uploaded.decalId, '987654321'); assert.equal(uploaded.moderation, 'Approved');
  const upload = cloud.calls[0]; assert.equal(upload.headers['x-api-key'], apiKey);
  const request = JSON.parse(upload.body.get('request')); assert.deepEqual(request.creationContext, { creator: { groupId: '5551234' } }); assert.equal(request.assetType, 'Decal');
  assert.equal(upload.body.get('fileContent').type, 'image/png');
  // Tools: offered with a key; publishing and changing live data always ask, even after "allow for the session".
  await s.rpc('setProjectPlace', { projectId: project.id, universeId: '111', placeId: '222' });
  const names = s.tools.definitions(s.store.project(project.id)).map(t => t.name); assert.ok(names.includes('opencloud_publish_place'));
  await fs.writeFile(path.join(folder, 'game.rbxlx'), '<roblox/>');
  const asked = []; s.on('event', e => { if (e.type === 'permission') { asked.push(e.category); s.permissions.respond(e.id, e.category === 'publish' ? 'once' : 'session'); } });
  const published = await s.tools.run('opencloud_publish_place', { path: 'game.rbxlx', versionType: 'Published' }, { project: s.store.project(project.id) });
  assert.deepEqual(published, { versionNumber: 42, versionType: 'Published' });
  const publish = cloud.calls.find(c => c.url.includes('/places/'));
  assert.equal(publish.url, 'https://apis.roblox.com/universes/v1/111/places/222/versions?versionType=Published'); assert.equal(publish.headers['Content-Type'], 'application/xml');
  await s.tools.run('opencloud_publish_place', { path: 'game.rbxlx', versionType: 'Saved' }, { project: s.store.project(project.id) });
  assert.deepEqual(asked, ['publish', 'publish'], 'publishing asks every time');
  assert.deepEqual(await s.tools.run('opencloud_datastore', { action: 'get', store: 'PlayerData_v1', key: 'Player_1' }, { project: s.store.project(project.id) }), { key: 'Player_1', value: { Coins: 5 } });
  await s.tools.run('opencloud_datastore', { action: 'set', store: 'PlayerData_v1', key: 'Player_1', value: { Coins: 6 } }, { project: s.store.project(project.id) });
  const set = cloud.calls.at(-1); assert.equal(set.method, 'POST'); assert.equal(set.headers['content-md5'], createHash('md5').update('{"Coins":6}').digest('base64'));
  assert.deepEqual(asked, ['publish', 'publish', 'network', 'publish']);
  // Clear errors when Roblox refuses.
  const denied = await service(t, roblox({ status: 403 }));
  await denied.s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' }); await denied.s.rpc('installIconSet', { id: 'game-icons' });
  await denied.s.rpc('setOpenCloud', { key: apiKey, creatorId: '1' });
  await assert.rejects(denied.s.rpc('uploadIcon', { id: 'game-icons:two-coins', size: 64 }), /Roblox refused the request: Invalid API Key\. Check the API key has the asset:read and asset:write permission/);
});
