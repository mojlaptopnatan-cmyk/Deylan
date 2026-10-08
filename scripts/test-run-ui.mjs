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
  page.setDefaultTimeout(15000);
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
  // In the chat the live run is a link with live numbers; the Agents view has the live details.
  await page.getByRole('group', { name: 'Dev Mode progress' }).getByText(/working now/).waitFor();
  // content-visibility may defer painting for a frame while Settings fades out.
  await page.waitForFunction(() => /1m \d+s/.test(document.querySelector('[aria-label="Dev Mode progress"]')?.innerText || ''));
  assert.match(await page.getByRole('group', { name: 'Dev Mode progress' }).innerText(), /1m \d+s/);
  assert.equal(await page.getByText('Messages 1–1 of 1', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Agents', exact: true }).click(); await page.getByRole('tab', { name: 'Dev Mode runs' }).click();
  const activity = page.locator('.deylan-dev-run.full');
  await activity.locator('.dev-now-row').getByText('Model is reasoning', { exact: true }).waitFor();
  assert.match(await activity.innerText(), /1m \d+s/);
  assert.match(await activity.innerText(), /No new update for 1m/);
  assert.match(await activity.innerText(), /128 response characters/);
  assert.match(await activity.innerText(), /42 in \/ 6 out tokens/);
  await page.locator('.deylan-dev-run.full .dev-timeline[open]').waitFor();
  assert.match(await activity.innerText(), /Planning tasks and selecting specialists/);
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
    feed: [
      { id: 'f1', at: t0 + 14000, author: 'director', name: 'Alex', member: { name: 'Alex', color: '#5865F2', icon: '🧭' }, role: 'Alex · Lead', kind: 'plan', text: '**Plan:** A working shop: server purchases, a phone-friendly GUI and saved coins\n\n@Kai Write ShopService with server-side price checks.\n@Rin Build ShopGui that scales on phones. (after @Kai)\n@Odin Save coins with PlayerData. (after @Kai)\n\n**Done when:** Players can buy items with coins; The GUI works on phones', mentions: ['server', 'gui', 'data'] },
      { id: 'f2', at: t0 + 15000, author: 'server', name: 'Kai', member: { name: 'Kai', color: '#3BA55D', icon: '🐉' }, role: 'Kai · Veteran Scripter', kind: 'status', text: 'On it. Write ShopService with server-side price checks.' },
      { id: 'f3', at: t0 + 20000, author: 'server', name: 'Kai', role: 'Kai · Veteran Scripter', kind: 'action', tool: 'write_file', text: 'write file · src/ServerScriptService/ShopService.server.luau', status: 'done' },
      { id: 'f4', at: t0 + 80000, author: 'server', name: 'Kai', member: { name: 'Kai', color: '#3BA55D', icon: '🐉' }, role: 'Kai · Veteran Scripter', kind: 'result', text: '@Alex done. Created `ShopService.luau`: purchases go through a RemoteFunction and the server checks the price and the player\'s coins before granting the item.\n\n```lua\nlocal ShopService = {}\nreturn ShopService\n```' },
      { id: 'f5', at: t0 + 82000, author: 'director', name: 'Alex', member: { name: 'Alex', color: '#5865F2', icon: '🧭' }, role: 'Alex · Lead', kind: 'review', text: '@Kai looks good. ✅', replyTo: 'f4', verdict: 'approved' },
      { id: 'f6', at: t0 + 120000, author: 'gui', name: 'Rin', member: { name: 'Rin', color: '#FAA61A', icon: '🎨' }, role: 'Rin · UI Designer', kind: 'result', text: '@Alex done. ShopGui is in StarterGui with a scrolling item list.' },
      { id: 'f7', at: t0 + 130000, author: 'director', name: 'Alex', member: { name: 'Alex', color: '#5865F2', icon: '🧭' }, role: 'Alex · Lead', kind: 'review', text: '@Rin Buttons are 30px on phones; use UIScale and min 44px.', replyTo: 'f6', verdict: 'changes' },
      { id: 'f8', at: t0 + 131000, author: 'you', name: 'You', kind: 'user', text: 'Make the buy button green please' },
      { id: 'f9', at: t0 + 132000, author: 'gui', name: 'Rin', member: { name: 'Rin', color: '#FAA61A', icon: '🎨' }, role: 'Rin · UI Designer', kind: 'status', text: 'On it, @Alex. Fixing: Buttons are 30px on phones; use UIScale and min 44px.' },
      { id: 'f10', at: t0 + 220000, author: 'director', name: 'Alex', member: { name: 'Alex', color: '#5865F2', icon: '🧭' }, role: 'Alex · Lead', kind: 'setaside', text: "@Odin let's park this for now. Still open: Coins are not saved when the server shuts down.", verdict: 'changes' },
      { id: 'f11', at: t0 + 250000, author: 'director', name: 'Alex', member: { name: 'Alex', color: '#5865F2', icon: '🧭' }, role: 'Alex · Lead', kind: 'final', text: 'Wrapped up what we could. 1 item is still open; you can continue the run.' },
    ],
    activity: [step(1, 'director', 'Alex · Lead', 'Planning tasks and selecting specialists', 'stage', 'Plan'), step(14, 'director', 'Alex · Lead', 'Plan ready · 3 specialist assignments', 'complete', 'Plan'), step(20, 'server', 'Kai · Veteran Scripter', 'Running write_file', 'stage'), step(130, 'gui', 'Rin · UI Designer', 'Needs revision: Buttons are 30px on phones', 'retry', 'Review'), step(220, 'data', 'Odin · Data Engineer', 'Set aside after 2 revisions: Still no BindToClose.', 'error', 'Review')] };
  chat.messages.push({ id: 'shop-answer', role: 'assistant', partial: true, text: 'The shop and its GUI are done.\n\n**Still open**\n- **Odin · Data Engineer:** Coins are not saved when the server shuts down.', at: t0 + 250000 });
  service.agent.changed(chat);
  await page.getByRole('button', { name: 'Agents', exact: true }).click(); await page.getByRole('tab', { name: 'Dev Mode runs' }).click();
  const full = page.locator('.deylan-dev-run.full');
  await full.getByRole('region', { name: 'Still open' }).getByText('1 item still open').waitFor();
  // The run opens on its team chat: messages by member, mentions, a reply to a result, actions, and the member list.
  const teamChat = full.getByRole('list', { name: 'Team chat' });
  await teamChat.getByText('Buttons are 30px on phones; use UIScale and min 44px.').first().waitFor();
  assert.ok(await teamChat.locator('.dc-mention', { hasText: '@Rin' }).count() >= 2);
  await teamChat.getByText('local ShopService = {}').waitFor(); // code blocks in team messages render (they used to crash the window)
  assert.match(await teamChat.locator('.dc-row.review').filter({ hasText: 'Buttons are 30px' }).locator('.dc-reply').innerText(), /@Rin[\s\S]*ShopGui is in StarterGui/);
  assert.match(await teamChat.locator('.dc-action').first().innerText(), /Kai[\s\S]*ShopService\.server\.luau/);
  assert.equal(await full.getByRole('complementary', { name: 'Team members' }).locator('.dc-member').count(), 4);
  assert.ok(await full.getByLabel('Message #dev-team').isDisabled(), 'notes only while the team works');
  if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-chat.png'), animations: 'disabled', fullPage: true });
  await full.getByRole('tab', { name: /Details/ }).click();
  assert.match(await full.innerText(), /Rin · UI Designer/); assert.match(await full.locator('.dev-flow').innerText(), /Step 2/);
  assert.equal(await page.getByLabel('Run').locator('option').count(), 2, 'earlier runs stay selectable');
  if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-full.png'), animations: 'disabled', fullPage: true });
  await full.locator('.dev-agent').filter({ hasText: 'Odin' }).locator('summary').click();
  await full.getByText('Still no BindToClose.').first().waitFor();
  // The run's own text channel: Discord channel layout, stats pinned under the header while scrolling.
  await page.getByRole('button', { name: 'Open #dev-team channel' }).click();
  const channel = page.getByRole('region', { name: 'Dev team channel' }).or(page.locator('section[aria-label="Dev team channel"]'));
  await channel.getByRole('heading', { name: /^dev-/ }).waitFor();
  const stats = channel.getByRole('region', { name: 'Run stats' });
  assert.match(await stats.innerText(), /Partly complete[\s\S]*Team[\s\S]*2\/3[\s\S]*Calls[\s\S]*21\/48/i);
  await channel.getByText('Make the buy button green please').waitFor();
  await channel.locator('.dch-message.answer').getByText('The shop and its GUI are done.').waitFor();
  assert.equal(await channel.getByRole('complementary', { name: 'Team members' }).locator('.dc-member').count(), 4);
  await page.setViewportSize({ width: 1280, height: 640 });
  const scrollerBox = channel.locator('.dch-scroller');
  const before = await stats.boundingBox();
  await scrollerBox.evaluate(el => { el.scrollTop = 0; }); await scrollerBox.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const after = await stats.boundingBox();
  assert.ok(after && Math.abs(after.y - before.y) < 1 && after.y >= 0, 'the stats stay pinned while the messages scroll');
  await scrollerBox.evaluate(el => { el.scrollTop = Math.floor(el.scrollHeight / 2); });
  assert.ok(await stats.isVisible());
  if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-channel.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 860 });
  await channel.getByRole('button', { name: 'Show run details' }).click();
  await channel.getByRole('complementary', { name: 'Run details' }).getByText('Order of work').waitFor();
  // Continue: the open items go into the message box; sending starts the next run in this channel.
  const sent = []; const original = service.rpc.bind(service); service.rpc = async (method, params) => { if (method === 'send') { sent.push(params); return { ok: true }; } return original(method, params); };
  await channel.getByRole('button', { name: 'Continue the run' }).click();
  await page.waitForFunction(() => document.querySelector('.dch-textarea textarea')?.value.length > 0);
  assert.match(await channel.getByLabel(/^Message #dev-/).inputValue(), /Continue the unfinished work[\s\S]*BindToClose/);
  await channel.getByLabel(/^Message #dev-/).press('Enter');
  for (let i = 0; i < 40 && !sent.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.match(sent[0].text, /BindToClose/); assert.equal(service.store.data.chats[0].team, true, 'the chat stays in Dev Mode');
  service.rpc = original;
  // In the chat, the run is a link to its channel with live numbers.
  await channel.getByRole('button', { name: 'Back to the chat' }).click();
  const link = page.getByRole('group', { name: 'Dev Mode progress' }).filter({ hasText: 'Partly complete' });
  await link.getByRole('button', { name: 'Open channel' }).waitFor();
  assert.match(await link.innerText(), /Team[\s\S]*2\/3[\s\S]*Open[\s\S]*1/i);
  if (process.env.DEYLAN_RUN_SCREENSHOT) await link.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-inline.png'), animations: 'disabled' });
  await page.locator('.deylan-sidebar').getByRole('button', { name: /^dev-/ }).first().click();
  await channel.getByRole('region', { name: 'Run stats' }).waitFor();
  // Themes reach the new screens: a translucent theme's shading, inputs and accent show on the channel, cards and link.
  {
    const css = `/** @name Translucent Test */
:root { --card-shading: rgba(200, 40, 120, 0.35); --input-shading: rgba(40, 200, 120, 0.3); --brand-experiment: rgb(255, 0, 128); --channeltextarea-background: rgba(40, 200, 120, 0.3); }
.bg__960e4 { background: linear-gradient(90deg, #183c66, #56304a); }
.chat_f75fb0, .chatContent_f75fb0, .container_c8ffbb { background: transparent; }`;
    const themed = await service.rpc('importTheme', { fileName: 'Translucent.theme.css', content: css });
    await service.rpc('setTheme', { id: themed.id });
    await page.waitForFunction(id => document.documentElement.dataset.deylanTheme === id, themed.id);
    await page.locator('.deylan-sidebar').getByRole('button', { name: /^dev-/ }).first().click();
    const view = page.locator('section[aria-label="Dev team channel"]'); await view.getByRole('region', { name: 'Run stats' }).waitFor();
    const bg = sel => page.locator(sel).first().evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(await bg('section[aria-label="Dev team channel"]'), 'rgba(0, 0, 0, 0)', 'the channel does not cover the theme backdrop');
    assert.equal(await bg('.dev-statsbar'), 'rgba(200, 40, 120, 0.35)', 'stats bar uses the theme card shading');
    assert.equal(await bg('.dch-textarea'), 'rgba(40, 200, 120, 0.3)', 'message box uses the theme input colour');
    { const details = view.getByRole('button', { name: /run details$/ }); if ((await details.getAttribute('aria-pressed')) !== 'true') await details.click(); }
    assert.equal(await bg('.dch-details .dev-panel'), 'rgba(200, 40, 120, 0.35)');
    if (process.env.DEYLAN_RUN_SCREENSHOT) await page.screenshot({ path: process.env.DEYLAN_RUN_SCREENSHOT.replace(/\.png$/, '-themed.png'), animations: 'disabled' });
    { const list = view.getByRole('button', { name: /member list$/ }); if ((await list.getAttribute('aria-pressed')) !== 'true') await list.click(); }
    await view.getByRole('button', { name: 'Back to the chat' }).click();
    assert.equal(await bg('.dev-link'), 'rgba(200, 40, 120, 0.35)', 'the in-chat link uses the theme card shading');
    await service.rpc('setTheme', { id: 'deylan-default' });
    await page.waitForFunction(() => document.documentElement.dataset.deylanTheme === 'deylan-default');
  }
  // Deleting the channel: the runs go, the chat and its messages stay.
  await page.locator('.deylan-sidebar').getByRole('button', { name: /^dev-/ }).first().click();
  await page.locator('section[aria-label="Dev team channel"]').getByRole('button', { name: 'Delete this channel' }).click();
  const dialog = page.getByRole('dialog', { name: /^Delete #dev-/ }); await dialog.getByText('The chat “').waitFor();
  await dialog.getByRole('button', { name: 'Delete channel' }).click();
  await page.locator('section[aria-label="Dev team channel"]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.deylan-sidebar').getByRole('button', { name: /^dev-/ }).count(), 0, 'the channel is gone from the sidebar');
  assert.equal(service.store.data.chats[0].orchestration, undefined); assert.ok(service.store.data.chats[0].messages.length > 0, 'the chat keeps its messages');
  assert.deepEqual(errors, []);
  console.log('RUN UI PASS: account button order and outline contrast; theme cards, usage, Assets and Agents; live elapsed time, provider wait, response counts, history and errors; partly complete runs in their own #dev- text channel (pinned stats while scrolling, members, details, Continue, sidebar and in-chat link, themed by a translucent theme, deletable) and the #dev-team chat (mentions, replies, actions, members), team cards, flow, review feedback, open items, earlier runs and Continue.');
} finally {
  await browser?.close(); await service.close(); await fs.rm(directory, { recursive: true, force: true });
}
