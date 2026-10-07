import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ThemeManager } from '../core/themes.mjs';
import { ThemeStore, storeEntry } from '../core/theme-store.mjs';
import { themeOptions, validateOption } from '../core/theme-options.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a1d6b8a50000000049454e44ae426082', 'hex');
const THEME = `/**
 * @name Sakura
 * @author Someone
 * @version 2.0.0
 */
:root {
  /* Accent color */
  --accent: #ff77aa;
  /* Background image */
  --background-image: url("https://images.example.com/bg.png");
  --blur: 8px;
  --font: "gg sans", sans-serif;
}
.theme-dark { --background-primary: rgba(0, 0, 0, .4); }
body { background: var(--background-image); }`;
const STORE = [
  { id: 101, type: 'theme', name: 'Sakura', file_name: 'Sakura.theme.css', description: 'Pink anime theme', author: { display_name: 'Someone', github_id: 1 }, likes: 50, downloads: 900, tags: ['anime'], version: '2.0.0', thumbnail_url: '/resources/thumbnails/101.png', latest_source_url: 'https://raw.githubusercontent.com/someone/themes/abc/Sakura.theme.css', latest_release_date: '2026-01-02T00:00:00Z', initial_release_date: '2025-01-01T00:00:00Z' },
  { id: 102, type: 'plugin', name: 'NotATheme', latest_source_url: 'https://raw.githubusercontent.com/a/b/c/x.plugin.js' },
  { id: 103, type: 'theme', name: 'Sneaky', latest_source_url: 'https://evil.example.com/x.css' },
];

test('store entries are validated: themes only, from GitHub, with safe thumbnail paths', () => {
  assert.equal(storeEntry(STORE[1]), null); assert.equal(storeEntry(STORE[2]), null);
  const entry = storeEntry({ ...STORE[0], thumbnail_url: 'javascript:alert(1)' });
  assert.equal(entry.thumbnail, null); assert.equal(entry.author, 'Someone'); assert.deepEqual(entry.tags, ['anime']);
});

test('themes are browsed, installed, updated and adjusted through their options', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-store-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  let version = '2.0.0'; const fetched = [];
  const fetchImpl = async href => {
    fetched.push(href);
    if (href === 'https://api.betterdiscord.app/v3/store/themes') return new Response(JSON.stringify(STORE.map(s => s.id === 101 ? { ...s, version } : s)), { headers: { 'content-type': 'application/json' } });
    if (href === 'https://betterdiscord.app/resources/thumbnails/101.png' || href === 'https://images.example.com/bg.png') return new Response(PNG, { headers: { 'content-type': 'image/png' } });
    if (href === STORE[0].latest_source_url) return new Response(THEME.replace('2.0.0', version), { headers: { 'content-type': 'text/plain' } });
    return new Response('missing', { status: 404 });
  };
  const themes = new ThemeManager({ directory: root, fetchImpl, lookup: async () => [{ address: '93.184.216.34' }] }); await themes.start();
  const store = new ThemeStore(themes);
  const list = await store.themes();
  assert.deepEqual(list.map(t => t.id), [101]);
  await store.themes(); assert.equal(fetched.filter(h => h.includes('/v3/store/themes')).length, 1, 'the list is cached');
  assert.match(await store.thumbnail(101), /^data:image\/png;base64,/);
  const installed = await store.install(101);
  assert.equal(installed.storeId, 101); assert.equal(installed.storeVersion, '2.0.0'); assert.equal(installed.name, 'Sakura');

  const options = themes.options(installed.id);
  assert.deepEqual(options.map(o => [o.name, o.type, o.label]), [['--accent', 'color', 'Accent color'], ['--background-image', 'image', 'Background image'], ['--blur', 'number', ''], ['--font', 'text', ''], ['--background-primary', 'color', '']]);
  await themes.setOption(installed.id, { name: '--accent', value: '#00ff00' });
  await themes.setOption(installed.id, { name: '--background-image', image: `data:image/png;base64,${PNG.toString('base64')}` });
  await assert.rejects(themes.setOption(installed.id, { name: '--blur', value: '8px; } body { display: none' }), /cannot be used/);
  await assert.rejects(themes.setOption(installed.id, { name: '--accent', value: 'url(https://x.example/a.png)' }), /image/);
  await assert.rejects(themes.setOption(installed.id, { name: '--nope', value: '1px' }), /does not exist/);
  themes.setActive(installed.id);
  const css = themes.styles().theme;
  assert.match(css, /:root:root:root\{--accent:#00ff00;--background-image:url\("deylan-asset:[0-9a-f]{64}\.png"\)\}/);
  assert.ok(Object.keys(themes.styles().assets).length >= 1);

  // A new store version updates the same theme and keeps the user's options.
  version = '2.1.0'; await store.themes({ refresh: true });
  const updated = await store.install(101);
  assert.equal(updated.id, installed.id); assert.equal(updated.storeVersion, '2.1.0'); assert.equal(updated.version, '2.1.0');
  assert.equal(themes.options(installed.id).find(o => o.name === '--accent').override, '#00ff00');
  themes.resetOptions(installed.id); assert.doesNotMatch(themes.styles().theme, /:root:root:root/);
});

test('option parsing ignores selectors that are not root-like and validates values', () => {
  assert.deepEqual(themeOptions('.message { --x: 1px; } :root { --y: red }').map(o => o.name), ['--y']);
  assert.equal(validateOption('number', '1.5rem'), '1.5rem');
  assert.throws(() => validateOption('color', 'red; x'), /cannot/);
  assert.throws(() => validateOption('text', 'a /* b'), /cannot/);
});
