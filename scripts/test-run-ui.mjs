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
  // Connected account fixture: credentials and native sign-in are not needed.
  service.subscriptions.accounts.openai = { connected: true, phase: 'connected', email: 'test@example.com', plan: 'Plus' };
  service.store.data.settings.accountMethods.openai = 'subscription';
  service.emitEvent({ type: 'settings-updated' });
  const defaults = { welcome: await color('.welcome-action:first-child') };
  const checkAccounts = async () => {
    await open();
    const row = page.locator('section[aria-label="ChatGPT"] .button-row').first();
    await row.getByRole('button', { name: 'Disconnect', exact: true }).waitFor();
    assert.deepEqual(await row.locator('button').allTextContents(), ['Switch account', 'Disconnect', 'Check connection']);
    const disconnect = row.getByRole('button', { name: 'Disconnect', exact: true });
    assert.ok(await disconnect.evaluate(el => el.classList.contains('lookOutlined__201d5') && !el.classList.contains('lookFilled__201d5')));
    assert.notEqual(await disconnect.evaluate(el => getComputedStyle(el).color), await disconnect.evaluate(el => getComputedStyle(el).backgroundColor));
    await page.getByRole('button', { name: 'Deylan Pro', exact: true }).click();
    const proCard = await color('.deylan-pro-features li:first-child');
    await page.getByRole('button', { name: 'Usage', exact: true }).click();
    assert.equal(await color('.deylan-usage-stats > div:first-child'), proCard);
    assert.equal(await color('.deylan-usage-chart'), proCard);
    await close();
  };
  await checkAccounts();

  for (const reference of [process.env.DEYLAN_CLEARVISION_FILE, process.env.DEYLAN_GGO_FILE].filter(Boolean)) {
    const theme = await service.rpc('importTheme', { fileName: path.basename(reference) + '.theme.css', content: await fs.readFile(reference, 'utf8') });
    await service.rpc('setTheme', { id: theme.id });
    await page.waitForFunction(id => document.documentElement.dataset.deylanTheme === id, theme.id);
    const surface = await color('.welcome-action:first-child');
    assert.notEqual(surface, defaults.welcome, reference + ': welcome cards adopt theme shading');
    await checkAccounts();
    await page.getByRole('button', { name: 'Asset library', exact: true }).click();
    await page.getByRole('heading', { name: 'Asset library', exact: true }).waitFor();
    assert.equal(await color('.deylan-assets'), transparent, reference + ': Assets do not cover the theme backdrop');
    await page.getByRole('button', { name: 'Agents', exact: true }).click();
    assert.equal(await color('section[aria-label="Agents"]'), transparent);
    await page.getByRole('button', { name: 'Home', exact: true }).click();
  }
  await service.rpc('setTheme', { id: 'deylan-default' });
  await page.waitForFunction(() => document.documentElement.dataset.deylanTheme === 'deylan-default');
  await page.waitForFunction(expected => getComputedStyle(document.querySelector('.welcome-action')).backgroundColor === expected, defaults.welcome);

  // Rendering a live run with an old last-update timestamp verifies that the
  // clock, provider wait, current activity and history remain visible in both views.
  const chat = service.store.data.chats[0];
  chat.messages = [{ id: 'block-prompt', role: 'user', text: 'Build a block placing system', at: Date.now() }];
  const startedAt = Date.now() - 66000;
  chat.orchestration = { id: 'live-test', userMessageId: 'block-prompt', status: 'Plan', goal: '', startedAt, calls: 1, maxCalls: 48, maxRevisions: 2, complete: false,
    lastActivityAt: startedAt, agents: [{ id: 'director', role: 'Director', status: 'Planning', model: 'test-model', effort: 'low', task: 'Plan the task', activity: 'Model is reasoning', lastActivityAt: startedAt, responseChars: 128, tokens: { input: 42, output: 6 } }],
    activity: [{ at: startedAt, nodeId: 'director', actor: 'Director', text: 'Planning tasks and selecting specialists', kind: 'stage', phase: 'Plan', model: 'test-model' }] };
  service.agent.changed(chat); service.emitEvent({ type: 'run-start', chatId: chat.id, model: 'test-model', reason: 'Dev Mode' });
  const activity = page.locator('.deylan-run-activity');
  await activity.getByText('Model is reasoning', { exact: true }).waitFor();
  assert.match(await activity.innerText(), /Running · 1m/);
  assert.match(await activity.innerText(), /No new update for 1m/);
  assert.match(await activity.innerText(), /128 response characters/);
  assert.match(await activity.innerText(), /42 in \/ 6 out tokens/);
  await activity.locator('.run-history summary').click();
  assert.match(await activity.innerText(), /Planning tasks and selecting specialists/);
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.locator('.run-history[open]').waitFor();
  assert.match(await page.locator('.deylan-run-activity').innerText(), /Model is reasoning/);
  chat.orchestration.status = 'Incomplete'; chat.orchestration.finishedAt = Date.now(); chat.orchestration.error = 'Director timed out; work is incomplete.';
  chat.orchestration.agents[0].status = 'Failed'; service.agent.changed(chat); service.emitEvent({ type: 'run-end', chatId: chat.id });
  await page.getByText('Director timed out; work is incomplete.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Stop run' }).count(), 0);
  if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT, animations: 'disabled' });
  assert.deepEqual(errors, []);
  console.log('RUN UI PASS: account button order and outline contrast; theme cards, usage, Assets and Agents; live elapsed time, provider wait, response counts, history and errors.');
} finally {
  await browser?.close(); await service.close(); await fs.rm(directory, { recursive: true, force: true });
}
