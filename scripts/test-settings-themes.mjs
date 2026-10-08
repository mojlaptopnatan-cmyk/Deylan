// Focused real-renderer regression: translucent themes must reach Settings
// through both Discord settings layouts, without altering the chat behind it.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { AppService } from '../core/service.mjs';
import { testCrypto } from '../tests/helpers.mjs';

const require = createRequire(path.resolve(process.env.MYAI_TEST_MODULES || 'package.json'));
const { chromium } = require('playwright');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-settings-theme-'));
const service = new AppService({ directory, crypto: testCrypto(), desktop: {}, subscriptionsOptions: { installer: { exists: async () => false, binary: () => 'unused' } },
  themesOptions: { fetchImpl: async () => new Response('Offline test: no remote assets', { status: 404 }), lookup: async () => [{ address: '93.184.216.34' }] } });
const runtime = path.dirname(process.env.MYAI_BROWSER_EXE || '');
let browser;
try {
  await service.start();
  browser = await chromium.launch({ ...(process.env.MYAI_BROWSER_EXE ? { executablePath: process.env.MYAI_BROWSER_EXE } : {}), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    env: { ...process.env, ...(runtime ? { LD_LIBRARY_PATH: runtime, FONTCONFIG_PATH: path.join(runtime, 'fonts') } : {}) } });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.exposeFunction('nativeCall', (method, params) => method === 'setWindowChrome' ? { ok: true } : service.rpc(method, params));
  await page.addInitScript(() => {
    const listeners = new Set();
    window.myai = { call: (method, params) => window.nativeCall(method, params), onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn); } };
    window.testThemeEvent = event => listeners.forEach(fn => fn(event));
  });
  service.on('event', event => page.evaluate(e => window.testThemeEvent?.(e), event).catch(() => {}));
  await page.goto(pathToFileURL(path.resolve('dist/index.html')).href);
  await page.getByRole('heading', { name: 'What are we working on?' }).waitFor();
  const color = selector => page.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor);
  const transparent = 'rgba(0, 0, 0, 0)';
  const open = () => page.getByRole('button', { name: 'Settings', exact: true }).click();
  const close = () => page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await open();
  const defaults = { nav: await color('.deylan-settings-nav'), content: await color('.deylan-settings-content-region'), card: await color('.settings-group:first-of-type') };
  await close();

  for (const [name, rules] of [
    ['Legacy', `.layer__960e4, .standardSidebarView__23e6b { background: transparent; }
      .sidebarRegionScroller__23e6b { background: rgba(10, 20, 30, .3); }
      .contentRegion__23e6b { background: rgba(20, 30, 40, .4); }
      .contentRegionScroller__23e6b { background: transparent; }`],
    ['Modern', `.modalContentInner_e44912, .sidebar__409aa { background: transparent; }
      .navScroller__409aa { background: rgba(10, 20, 30, .3); }
      .content_e9e3ed { background: rgba(20, 30, 40, .4); }
      .cardPrimary_b5dd01 { background: rgba(40, 50, 60, .5); }
      .item_caf372.active_caf372 { background: rgb(200, 40, 120); }
      .sectionLabel__409aa .label__409aa { color: rgb(200, 40, 120); }`],
  ]) {
    const theme = await service.rpc('importTheme', { fileName: `${name}.theme.css`, content: `/** @name ${name} Settings */\n.bg__960e4 { background: linear-gradient(90deg, #183c66, #56304a); }\n${rules}` });
    await service.rpc('setTheme', { id: theme.id });
    await page.waitForFunction(id => document.documentElement.dataset.deylanTheme === id, theme.id);
    const chat = await color('.chat_f75fb0');
    await open();
    await page.getByRole('heading', { name: 'Accounts', exact: true }).waitFor();
    assert.equal(await color('.deylan-settings-view'), transparent, `${name}: the view must not cover the theme backdrop`);
    assert.equal(await color('.deylan-settings-sidebar-region'), transparent, `${name}: the sidebar wrapper must not cover the theme backdrop`);
    assert.equal(await color('.deylan-settings-nav'), 'rgba(10, 20, 30, 0.3)');
    assert.equal(await color('.deylan-settings-content-region'), 'rgba(20, 30, 40, 0.4)');
    if (name === 'Modern') {
      assert.equal(await color('.nav-item.selected'), 'rgb(200, 40, 120)');
      assert.equal(await color('.settings-group:first-of-type'), 'rgba(40, 50, 60, 0.5)');
      await page.getByRole('button', { name: 'Models', exact: true }).click();
      await page.getByRole('heading', { name: 'Models', exact: true }).waitFor();
      assert.equal(await color('.settings-group:first-of-type'), 'rgba(40, 50, 60, 0.5)');
      await page.getByRole('button', { name: 'Connections', exact: true }).click();
      await page.getByRole('heading', { name: 'Connections', exact: true }).waitFor();
      assert.equal(await color('.connection-card:first-of-type'), 'rgba(40, 50, 60, 0.5)');
    }
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.getByRole('heading', { name: 'Appearance', exact: true }).waitFor();
    assert.equal(await color('.deylan-settings-content-region'), 'rgba(20, 30, 40, 0.4)');
    await close();
    assert.equal(await color('.chat_f75fb0'), chat, 'Opening Settings must preserve main chat styling');
  }

  // Custom CSS remains the last layer, including changes made with Settings open.
  await open();
  await service.rpc('setCustomCSS', { enabled: true, source: '.deylan-settings-content-region { background: rgb(1, 2, 3); }' });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.deylan-settings-content-region')).backgroundColor === 'rgb(1, 2, 3)');
  await service.rpc('setCustomCSS', { enabled: false });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.deylan-settings-content-region')).backgroundColor === 'rgba(20, 30, 40, 0.4)');
  await service.rpc('setTheme', { id: 'deylan-default' });
  await page.waitForFunction(() => document.documentElement.dataset.deylanTheme === 'deylan-default');
  assert.equal(await color('.deylan-settings-nav'), defaults.nav);
  assert.equal(await color('.deylan-settings-content-region'), defaults.content);
  assert.notEqual(defaults.nav, transparent);
  // An optional upstream stylesheet can be supplied for visual QA without
  // vendoring third-party themes or depending on their network assets.
  if (process.env.DEYLAN_THEME_REFERENCE_FILE) {
    const theme = await service.rpc('importTheme', { fileName: 'reference.theme.css', content: await fs.readFile(process.env.DEYLAN_THEME_REFERENCE_FILE, 'utf8') });
    await service.rpc('setTheme', { id: theme.id });
    await page.waitForFunction(id => document.documentElement.dataset.deylanTheme === id, theme.id);
    assert.equal(await color('.deylan-settings-view'), transparent);
    assert.equal(await color('.deylan-settings-sidebar-region'), transparent);
    assert.notEqual(await color('.deylan-settings-nav'), defaults.nav);
    assert.notEqual(await color('.deylan-settings-content-region'), defaults.content);
    assert.notEqual(await color('.nav-item.selected'), transparent);
    await page.getByRole('button', { name: /^Accounts/ }).click();
    await page.getByRole('heading', { name: 'Accounts', exact: true }).waitFor();
    assert.notEqual(await color('.settings-group:first-of-type'), defaults.card);
    if (process.env.DEYLAN_THEME_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_THEME_SCREENSHOT, animations: 'disabled' });
    console.log('Upstream theme Settings surfaces:', await color('.deylan-settings-nav'), await color('.deylan-settings-content-region'));
  }
  assert.deepEqual(errors, []);
  console.log('SETTINGS THEMES PASS: default palette, legacy/modern translucent themes, navigation, live Custom CSS, reset, and unchanged chat styling.');
} finally {
  await browser?.close(); await service.close(); await fs.rm(directory, { recursive: true, force: true });
}
