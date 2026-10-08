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
  const activity = page.locator('.deylan-dev-run');
  await activity.locator('.dev-now-row').getByText('Model is reasoning', { exact: true }).waitFor();
  assert.match(await activity.innerText(), /1m \d+s/);
  assert.match(await activity.innerText(), /No new update for 1m/);
  assert.match(await activity.innerText(), /128 response characters/);
  assert.match(await activity.innerText(), /42 in \/ 6 out tokens/);
  await activity.locator('.dev-timeline > summary').click();
  assert.match(await activity.innerText(), /Planning tasks and selecting specialists/);
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.locator('.deylan-dev-run.full .dev-timeline[open]').waitFor();
  assert.match(await page.locator('.deylan-dev-run.full').innerText(), /Model is reasoning/);
  chat.orchestration.status = 'Incomplete'; chat.orchestration.finishedAt = Date.now(); chat.orchestration.error = 'Director timed out; work is incomplete.';
  chat.orchestration.agents[0].status = 'Failed'; service.agent.changed(chat); service.emitEvent({ type: 'run-end', chatId: chat.id });
  await page.getByText('Director timed out; work is incomplete.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Stop', exact: true }).count(), 0);
  if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT, animations: 'disabled' });
  // A finished run with set-aside work: the team, the reviews, what is open and a way to continue.
  const t0 = Date.now() - 260000; const step = (sec, nodeId, actor, text, kind = 'stage', phase = 'Working') => ({ at: t0 + sec * 1000, nodeId, actor, text, kind, phase, model: 'test-model' });
  chat.messages.push({ id: 'shop-prompt', role: 'user', text: 'Make a shop with a GUI and saving', at: t0 });
  chat.runs = [chat.orchestration];
  chat.orchestration = { id: 'partial', userMessageId: 'shop-prompt', status: 'Partly complete', goal: 'A working shop: server purchases, a phone-friendly GUI and saved coins', architecture: 'ShopService (server) validates purchases; ShopGui (client) calls a RemoteFunction; PlayerData saves coins with retries.', criteria: ['Players can buy items with coins', 'The GUI works on phones', 'Coins are saved between sessions'],
    startedAt: t0, finishedAt: t0 + 250000, calls: 21, maxCalls: 48, maxRevisions: 2, complete: false,
    phases: [{ name: 'Plan', startedAt: t0, endedAt: t0 + 14000 }, { name: 'Build', startedAt: t0 + 14000, endedAt: t0 + 120000 }, { name: 'Review', startedAt: t0 + 120000, endedAt: t0 + 140000 }, { name: 'Build', startedAt: t0 + 140000, endedAt: t0 + 210000 }, { name: 'Review', startedAt: t0 + 210000, endedAt: t0 + 225000 }, { name: 'Integrate', startedAt: t0 + 225000, endedAt: t0 + 250000 }, { name: 'Done', startedAt: t0 + 250000, endedAt: t0 + 250000 }],
    openIssues: [{ taskId: 'data', role: 'Odin · Data Engineer', text: 'Coins are not saved when the server shuts down: add BindToClose with a final save.' }],
    notes: [{ taskId: 'gui', text: 'Add a purchase sound for feedback.' }],
    agents: [
      { id: 'director', role: 'Alex · Lead', member: { name: 'Alex', color: '#5865F2', icon: '🧭' }, status: 'Needs attention', model: 'boss-model', effort: 'medium', task: 'Plan, delegate and verify the original request', tokens: { input: 9200, output: 1400 } },
      { id: 'server', role: 'Kai · Veteran Scripter', member: { name: 'Kai', color: '#3BA55D', icon: '🐉' }, status: 'Complete', model: 'coder-model', effort: 'high', task: 'Write ShopService with server-side price checks.', dependencies: [], toolNames: ['read_file', 'write_file'], acceptance: ['Purchases are validated on the server'], result: 'Created `ShopService.luau` with server price checks.', startedAt: t0 + 14000, finishedAt: t0 + 80000, revisions: 0, tokens: { input: 12000, output: 3100 } },
      { id: 'gui', role: 'Rin · UI Designer', member: { name: 'Rin', color: '#FAA61A', icon: '🎨' }, status: 'Complete', model: 'designer-model', effort: 'medium', task: 'Build ShopGui that scales on phones.', dependencies: ['server'], toolNames: ['write_file'], acceptance: ['Buttons are at least 44px on phones'], revisions: 1, reviewLog: [{ at: t0 + 130000, feedback: 'Buttons are 30px on phones; use UIScale and min 44px.', strategy: 'revise' }], result: 'ShopGui with UIScale.', startedAt: t0 + 80000, finishedAt: t0 + 200000, tokens: { input: 8000, output: 2600 } },
      { id: 'data', role: 'Odin · Data Engineer', member: { name: 'Odin', color: '#ED4245', icon: '🛡️' }, status: 'Needs attention', model: 'coder-model', effort: 'high', task: 'Save coins with PlayerData.', dependencies: ['server'], toolNames: ['read_file', 'write_file'], acceptance: ['Coins survive a server shutdown'], revisions: 2, reviewLog: [{ at: t0 + 135000, feedback: 'No retries on save failure.', strategy: 'revise' }, { at: t0 + 220000, feedback: 'Still no BindToClose.', strategy: 'switch' }], openIssues: ['Coins are not saved when the server shuts down: add BindToClose with a final save.'], startedAt: t0 + 80000, finishedAt: t0 + 215000, tokens: { input: 15000, output: 4000 } },
    ],
    activity: [step(1, 'director', 'Alex · Lead', 'Planning tasks and selecting specialists', 'stage', 'Plan'), step(14, 'director', 'Alex · Lead', 'Plan ready · 3 specialist assignments', 'complete', 'Plan'), step(20, 'server', 'Kai · Veteran Scripter', 'Running write_file', 'stage'), step(130, 'gui', 'Rin · UI Designer', 'Needs revision: Buttons are 30px on phones', 'retry', 'Review'), step(220, 'data', 'Odin · Data Engineer', 'Set aside after 2 revisions: Still no BindToClose.', 'error', 'Review')] };
  chat.messages.push({ id: 'shop-answer', role: 'assistant', partial: true, text: 'The shop and its GUI are done.\n\n**Still open**\n- **Odin · Data Engineer:** Coins are not saved when the server shuts down.', at: t0 + 250000 });
  service.agent.changed(chat);
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  const full = page.locator('.deylan-dev-run.full');
  await full.getByRole('region', { name: 'Still open' }).getByText('1 item still open').waitFor();
  assert.match(await full.innerText(), /Rin · UI Designer/); assert.match(await full.locator('.dev-flow').innerText(), /Step 2/);
  assert.equal(await page.getByLabel('Run').locator('option').count(), 2, 'earlier runs stay selectable');
  if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-full.png'), animations: 'disabled', fullPage: true });
  await full.locator('.dev-agent').filter({ hasText: 'Odin' }).locator('summary').click();
  await full.getByText('Still no BindToClose.').first().waitFor();
  await page.getByRole('button', { name: 'Open chat', exact: true }).click();
  const inline = page.locator('.deylan-dev-run').filter({ hasText: 'A working shop' });
  await inline.getByRole('button', { name: 'Continue the run' }).waitFor();
  if (process.env.DEYLAN_RUN_SCREENSHOT) await inline.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-inline.png'), animations: 'disabled' });
  const sent = []; const original = service.rpc.bind(service); service.rpc = async (method, params) => { if (method === 'send') { sent.push(params); return { ok: true }; } return original(method, params); };
  await inline.getByRole('button', { name: 'Continue the run' }).click();
  for (let i = 0; i < 40 && !sent.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.match(sent[0].text, /Continue the unfinished Dev Mode work[\s\S]*BindToClose/);
  service.rpc = original;
  assert.deepEqual(errors, []);
  console.log('RUN UI PASS: account button order and outline contrast; theme cards, usage, Assets and Agents; live elapsed time, provider wait, response counts, history and errors; partly complete runs with team cards, flow, review feedback, open items, earlier runs and Continue.');
} finally {
  await browser?.close(); await service.close(); await fs.rm(directory, { recursive: true, force: true });
}
