import { spawn } from 'node:child_process';
// Real React UI + AppService. Provider responses and native dialogs are test fixtures.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { AppService } from '../core/service.mjs';
import { testCrypto } from '../tests/helpers.mjs';

const require = createRequire(path.resolve(process.env.MYAI_TEST_MODULES || 'package.json'));
const { chromium } = require('playwright');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'myai-ui-'));
const folder = path.join(temporary, 'FightersRNG'); await fs.mkdir(folder);
let nextCall = 0;
const provider = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  res.setHeader('Content-Type', 'application/json');
  if (req.url.startsWith('/v1beta/models?')) { res.end(JSON.stringify({ models: [{ name: 'models/gemini-ui-test', displayName: 'Gemini UI Test', supportedGenerationMethods: ['generateContent'] }] })); return; }
  if (req.url.startsWith('/v1/models')) { res.end(JSON.stringify({ data: [{ id: req.headers['x-api-key'] ? 'claude-ui-test' : 'gpt-ui-test', supportedReasoningEfforts: ['low', 'high'], capabilities: { coding: 8, reasoning: 8, design: 8, tools: true, vision: true } }] })); return; }
  const body = JSON.parse(raw); const end = body.input?.at(-1) || body.messages?.at(-1);
  let output;
  const decision = /MYAI_DIRECTOR_([A-Z_]+)/.exec(body.instructions || body.system || '')?.[1];
  if (decision) {
    let answer;
    if (decision === 'PLAN') answer = { goal: 'Complete the user task', architecture: 'Preserve existing systems.', criteria: ['Requested output is complete'], tasks: [{ id: 'worker', role: 'Programming', task: 'Complete the original user task', dependencies: [], difficulty: 3, skills: { coding: 2 }, access: 'work', toolNames:['write_file'], needsImages: false, model: 'openai:gpt-ui-test', effort: 'high', acceptance: ['Complete the requested task and report actual validation'] }] };
    else if (decision === 'INTEGRATION') {
      const payload = JSON.parse(end.content.at(-1).text); answer = { text: payload.tasks[0].result };
    } else answer = { passed: true, issues: [] };
    output = [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }];
  } else if (end?.type === 'function_call_output') {
    const result = JSON.parse(end.output);
    output = [{ type: 'message', content: [{ type: 'output_text', text: result.error ? 'The write was denied. No file was created.' : 'Saved inventory.luau after approval. Studio testing has not run.' }] }];
  } else if (body.tools?.some(t => t.name === 'write_file') && [...(body.input || [])].reverse().find(m => m.role === 'user')?.content?.[0]?.text?.includes('Create ')) {
    nextCall++; const latest = [...body.input].reverse().find(m => m.role === 'user');
    const text = latest?.content?.[0]?.text || '';
    output = [{ type: 'function_call', call_id: 'ui_call_' + nextCall, name: 'write_file', arguments: JSON.stringify({ path: text.includes('denied') ? 'denied.luau' : 'inventory.luau', content: 'return { equipped = true }' }) }];
  } else output = [{ type: 'message', content: [{ type: 'output_text', text: 'I can help you inspect your inventory system. This is a mocked provider reply for the interface test.' }] }];
  if (req.url.includes('enerateContent')) { res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: output.filter(m => m.type === 'message').flatMap(m => m.content.map(c => ({ text: c.text }))) }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 42, candidatesTokenCount: 10 } })); return; }
  res.end(JSON.stringify(req.headers['x-api-key'] ? { content: output.filter(m => m.type === 'message').flatMap(m => m.content.map(c => ({ type: 'text', text: c.text }))), usage: { input_tokens: 42, output_tokens: 10 } } : { output, usage: { input_tokens: 42, output_tokens: 10 } }));
});
await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${provider.address().port}`;
let claudeSignedIn = false;
const subscriptionFixtures = { installer: { ensure: async () => 'fixture', exists: async () => false, binary: () => 'fixture' }, openExternal: async () => {}, spawnFn: (_binary, args, options) => { const isCodex = args[0] === 'app-server'; const child = spawn(process.execPath, [path.resolve(isCodex ? 'tests/agent-fixture.cjs' : 'tests/claude-login-fixture.cjs')], options); if (!isCodex) child.on('close', code => { if (code === 0) claudeSignedIn = true; }); return child; }, run: async (_binary, args) => { if (args[1] === 'logout') claudeSignedIn = false; return { exitCode: claudeSignedIn || args[1] === 'logout' ? 0 : 1, stdout: JSON.stringify({ loggedIn: claudeSignedIn, authMethod: claudeSignedIn ? 'claude.ai' : 'none', email: 'claude-fixture@example.test' }) }; } };
// A stand-in for the BetterDiscord store: list, screenshot and theme file.
const STORE_PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000010000000090802000000b4483b650000010549444154789c0dcba1b1a5300000c0eb0f13878cc0870298684c1c3202bf14c04463e2288002288002febdf5fbef2ff8823778823bb8823338823dd8823558823998823118827f7fd117bdd113ddd1159dd111edd116add112cdd1148dd1107f21f9923779923bb9923339923dd9923559923999923119d22f645ff6664f766757766647b6675bb6664b366753366643fe85e22bdee229eee22acee228f6622bd66229e6622ac66228bf507dd55b3dd55d5dd5591dd55e6dd55a2dd55c4dd5580df517f87879b8b93839d8d9585998991819fc42f3356ff3347773356773347bb3356bb3347333356333b45fe8beeeed9eeeeeaeeeec8e6eefb66eed966eeea66eec86ee3f18c40b40dc6b7afa0000000049454e44ae426082', 'hex');
const STORE_THEME = '/**\n * @name Sakura Store\n * @author Store Author\n * @version 1.2.0\n */\n:root {\n  /* Accent color */\n  --accent: #ff77aa;\n  --panel-blur: 6px;\n}\n.theme-dark { --background-primary: #3a1f2b; }\n.sidebar_a4d4d9 { border-left: 3px solid var(--accent); }';
const storeFetch = async href => {
  if (href === 'https://api.betterdiscord.app/v3/store/themes') return new Response(JSON.stringify(['Sakura Store', 'Night Owl', 'Forest Glass'].map((name, i) => ({ id: 900 + i, type: 'theme', name, file_name: `${name.replace(/ /g, '')}.theme.css`, description: `${name} for Discord with soft colors and rounded panels.`, author: { display_name: 'Store Author', github_id: 1 }, likes: 1200 - i * 300, downloads: 54000 - i * 9000, tags: ['dark', i ? 'nature' : 'anime'], version: '1.2.0', thumbnail_url: `/resources/thumbnails/${900 + i}.png`, latest_source_url: `https://raw.githubusercontent.com/author/themes/abc/${name.replace(/ /g, '')}.theme.css`, latest_release_date: '2026-09-01T00:00:00Z', initial_release_date: '2025-01-01T00:00:00Z' }))), { headers: { 'content-type': 'application/json' } });
  if (/^https:\/\/betterdiscord\.app\/resources\/thumbnails\//.test(href)) return new Response(STORE_PNG, { headers: { 'content-type': 'image/png' } });
  if (href.startsWith('https://raw.githubusercontent.com/author/themes/')) return new Response(STORE_THEME, { headers: { 'content-type': 'text/plain' } });
  return new Response('missing', { status: 404 });
};
const service = new AppService({ themesOptions: { fetchImpl: storeFetch, lookup: async () => [{ address: '93.184.216.34' }] }, subscriptionsOptions: subscriptionFixtures, directory: path.join(temporary, 'data'), crypto: testCrypto(), desktop: {}, providersOptions: { origins: { openai: origin, anthropic: origin, gemini: origin } }, integrationsDirectory: path.resolve('integrations') });
await service.start();
const runtime = path.dirname(process.env.MYAI_BROWSER_EXE || '');
const browser = await chromium.launch({ ...(process.env.MYAI_BROWSER_EXE ? { executablePath: process.env.MYAI_BROWSER_EXE } : {}), headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, ...(process.env.MYAI_BROWSER_EXE ? { LD_LIBRARY_PATH: runtime, FONTCONFIG_PATH: path.join(runtime, 'fonts') } : {}) } });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = []; page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|violates.*policy/i.test(m.text())) errors.push(m.text()); });
await page.exposeFunction('nativeCall', async (method, params) => {
  if (method === 'chooseFolder') return folder;
  if (['copyText', 'revealProject', 'openRecovery', 'revealThemes', 'setWindowChrome', 'openLink', 'openURL', 'installUpdate', 'exportChats'].includes(method)) return { ok: true };

  return service.rpc(method, params);
});
await page.addInitScript(() => {
  const listeners = new Set();
  window.myai = { call: (method, params) => window.nativeCall(method, params), onEvent: callback => { listeners.add(callback); return () => listeners.delete(callback); } };
  window.testMyAIEvent = event => listeners.forEach(fn => fn(event));
});
service.on('event', event => page.evaluate(event => window.testMyAIEvent?.(event), event).catch(() => {}));
try {
  await page.goto(pathToFileURL(path.resolve('dist/index.html')).href);
  await page.getByRole('heading', { name: 'What are we working on?' }).waitFor();
  await page.screenshot({ path: path.resolve('../Deylan-Welcome.png'), animations: 'disabled', timeout: 10000 }).catch(() => console.log('Optional UI screenshot unavailable.'));
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await page.getByLabel('Project name').fill('Fighters RNG'); await page.getByRole('button', { name: 'Browse', exact: true }).click(); await page.getByRole('button', { name: 'Create project', exact: true }).click();
  service.store.data.projects[0].policies.read_project = 'allow';
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in with ChatGPT', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Sign in with Claude', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Sign in with ChatGPT', exact: true }).click();
  await page.getByText('fixture@example.test · plus', { exact: true }).waitFor();
  assert.equal(service.state().settings.accountMethods.openai, 'subscription');
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in with Claude', exact: true }).click();
  await page.getByLabel('Claude sign-in code', { exact: true }).fill('fixture-code');
  await page.getByRole('button', { name: 'Finish sign-in', exact: true }).click();
  await page.locator('.deylan-settings').getByText('claude-fixture@example.test', { exact: true }).waitFor();
  assert.equal(service.state().settings.accountMethods.anthropic, 'subscription');
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.locator('summary').filter({ hasText: 'Optional API key' }).first().click();
  await page.getByLabel('OpenAI API key').fill('test-ui-private-openai-key'); await page.getByRole('button', { name: 'Connect account', exact: true }).first().click();
  await page.getByText('API account connected.', { exact: true }).waitFor(); assert.equal(await page.getByLabel('OpenAI API key').inputValue(), '');
  await page.locator('summary').filter({ hasText: 'Optional API key' }).last().click();
  await page.getByLabel('Anthropic API key').fill('test-ui-private-anthropic-key'); await page.getByRole('button', { name: 'Connect account', exact: true }).last().click(); await page.getByText('API account connected.', { exact: true }).waitFor();
  // Gemini offers Google sign-in, or a Google AI Studio key.
  await page.getByRole('region', { name: 'Gemini' }).getByRole('button', { name: 'Sign in with Google', exact: true }).waitFor();
  await page.locator('summary').filter({ hasText: 'Gemini API key' }).click();
  await page.getByRole('button', { name: 'Get a Gemini API key', exact: true }).waitFor();
  await page.getByLabel('Gemini API key').fill('test-ui-private-gemini-key'); await page.getByRole('button', { name: 'Connect Gemini', exact: true }).click();
  await page.getByText('Gemini connected.', { exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Gemini connected.' }).getByLabel('Dismiss notification').click();
  assert.equal((await service.rpc('state')).accounts.gemini, true); assert.equal(await page.getByLabel('Gemini API key').inputValue(), '');
  await page.getByRole('button', { name: 'Models', exact: true }).click();
  await page.getByRole('region', { name: 'Gemini models' }).waitFor();
  await page.getByRole('button', { name: 'ChatGPT default model', exact: true }).click();
  await page.getByRole('listbox', { name: 'ChatGPT default model choices' }).getByRole('option', { name: 'gpt-ui-test', exact: true }).click();
  await page.getByRole('button', { name: 'ChatGPT default reasoning', exact: true }).click();
  await page.getByRole('listbox', { name: 'ChatGPT default reasoning choices' }).getByRole('option', { name: 'High', exact: true }).click();
  assert.equal((await service.rpc('state')).settings.modelEfforts['openai:gpt-ui-test'], 'high');
  await page.getByRole('button', { name: 'Claude default model', exact: true }).click();
  await page.getByRole('listbox', { name: 'Claude default model choices' }).getByRole('option', { name: 'claude-ui-test', exact: true }).click();
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  assert.equal(await page.locator('.composer-controls').getByRole('button', { name: 'AI model', exact: true }).count(), 1);
  assert.equal(await page.locator('.topbar').getByRole('button', { name: 'AI model', exact: true }).count(), 0);
  // Auto chooses the reasoning level itself: no separate effort control or "Auto effort" chip.
  assert.equal(await page.locator('.composer-controls').getByText('Auto effort').count(), 0);
  const modelButton = page.getByRole('button', { name: 'AI model', exact: true });
  await modelButton.click();
  await page.getByRole('listbox', { name: 'AI model choices' }).waitFor();
  await page.getByRole('option', { name: 'gpt-ui-test', exact: true }).click();
  assert.equal((await service.rpc('state')).projects[0].defaultModel, 'openai:gpt-ui-test');
  await page.getByRole('button', { name: 'Reasoning effort', exact: true }).click();
  assert.equal(await page.getByRole('listbox', { name: 'Reasoning effort choices' }).getByRole('option').count(), 3);
  await page.getByRole('option', { name: 'High', exact: true }).click();
  assert.equal((await service.rpc('state')).projects[0].defaultEffort, 'high');
  await modelButton.press('ArrowDown'); await page.getByRole('listbox').press('Escape');
  assert.equal(await modelButton.evaluate(e => e === document.activeElement), true);
  await modelButton.click(); await page.getByRole('listbox').press('Home'); await page.getByRole('listbox').press('Enter');
  assert.equal((await service.rpc('state')).projects[0].defaultModel, 'AUTO');
  const originalCatalog = structuredClone(service.store.data.settings.modelCatalog.openai);
  service.store.data.settings.modelCatalog.openai.push(...Array.from({ length: 24 }, (_, i) => ({ id: `gpt-overflow-${i}`, label: `Example model ${i + 1}` })));
  service.emitEvent({ type: 'accounts-updated' });
  await page.setViewportSize({ width: 900, height: 640 }); await modelButton.click();
  const list = page.getByRole('listbox'); await list.getByRole('option', { name: 'Example model 24', exact: true }).waitFor();
  const menuRect = await list.boundingBox(); const buttonRect = await modelButton.boundingBox();
  assert.ok(menuRect.x >= 0 && menuRect.y >= 0 && menuRect.x + menuRect.width <= 900 && menuRect.y + menuRect.height < buttonRect.y, 'The composer menu must open above its button without leaving the window');
  assert.equal(await list.locator('.choice-options').evaluate(e => e.scrollHeight > e.clientHeight), true);
  // Last options: ChatGPT overflow, Claude, then Gemini.
  await list.press('End'); await list.press('ArrowUp'); await list.press('ArrowUp'); await list.press('Enter');
  assert.equal((await service.rpc('state')).projects[0].defaultModel, 'openai:gpt-overflow-23');
  await modelButton.click(); await page.getByRole('option', { name: /^Auto/ }).click();
  service.store.data.settings.modelCatalog.openai = originalCatalog; service.emitEvent({ type: 'accounts-updated' });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.getByRole('button', { name: /^New chat/ }).click();
  await page.getByRole('button', { name: 'Dev Mode', exact: true }).click();
  await page.getByLabel('Message', { exact: true }).fill('Explain the inventory system.'); await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByText(/This is a mocked provider reply/).waitFor();
  await page.getByRole('region', { name: 'Dev Mode progress' }).waitFor();
  assert.equal(service.store.data.chats[0].orchestration.complete, true);
  assert.equal(await page.getByRole('region', { name: 'Dev Mode progress' }).getByText('Programming', { exact: true }).count(), 1);
  await page.getByRole('region', { name: 'Dev Mode progress' }).screenshot({ path: path.resolve('../Deylan-Auto-Team.png') });
  assert.equal(await page.getByRole('button', { name: 'Chat', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Agent', exact: true }).count(), 0);
  await page.getByLabel('Message', { exact: true }).fill('Create denied file'); await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('dialog', { name: 'Action approval' }).waitFor();
  await page.getByRole('heading', { name: 'Create or edit project files' }).waitFor(); await page.getByRole('button', { name: 'Deny action', exact: true }).click();
  await page.getByText('The write was denied. No file was created.', { exact: true }).waitFor(); await assert.rejects(fs.stat(path.join(folder, 'denied.luau')), /ENOENT/);
  await page.getByLabel('Message', { exact: true }).fill('Create inventory file'); await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('heading', { name: 'Create or edit project files' }).waitFor(); await page.getByRole('button', { name: 'Allow once', exact: true }).click();
  await page.getByText('Saved inventory.luau after approval. Studio testing has not run.', { exact: true }).waitFor(); assert.equal(await fs.readFile(path.join(folder, 'inventory.luau'), 'utf8'), 'return { equipped = true }');
  // Undo all the file changes of that reply (a Dev Mode specialist made them).
  await page.getByRole('group', { name: 'File changes in this reply' }).last().getByRole('button', { name: 'Undo all', exact: true }).click();
  await page.getByText(/Undid 1 file change/).first().waitFor(); await assert.rejects(fs.stat(path.join(folder, 'inventory.luau')), /ENOENT/);
  await page.getByText(/Undid Deylan's file changes: removed inventory.luau/).first().waitFor();
  // Retry keeps both answers as versions; edit resends; branch opens a copy.
  await page.getByRole('button', { name: /^New chat/ }).click();
  await page.getByLabel('Message', { exact: true }).fill('Tell me about inventories'); await page.getByRole('button', { name: 'Send message', exact: true }).click();
  const reply = page.locator('.deylan-message.assistant').last(); await reply.getByText(/This is a mocked provider reply/).waitFor();
  await page.getByRole('button', { name: 'Send message', exact: true }).waitFor();
  await reply.hover(); await reply.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByRole('group', { name: 'Versions of this prompt' }).getByText('2 / 2', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Send message', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Previous version', exact: true }).click();
  await page.getByRole('group', { name: 'Versions of this prompt' }).getByText('1 / 2', { exact: true }).waitFor();
  const prompt = page.locator('.deylan-message.user').last(); await prompt.hover(); await prompt.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Edit message', { exact: true }).fill('Tell me about saving inventories'); await page.getByLabel('Edit message', { exact: true }).press('Enter');
  await page.getByRole('group', { name: 'Versions of this prompt' }).getByText('3 / 3', { exact: true }).waitFor();
  await page.getByText('(edited)', { exact: true }).waitFor(); await page.getByRole('button', { name: 'Send message', exact: true }).waitFor();
  const before = service.store.data.chats.length;
  await reply.hover(); await reply.getByRole('button', { name: 'More message actions', exact: true }).click(); await page.getByRole('menuitem', { name: 'Branch from here' }).click();
  await page.getByText('Branched into a new chat').first().waitFor(); assert.equal(service.store.data.chats.length, before + 1);
  await page.getByRole('status').filter({ hasText: 'Branched into a new chat' }).getByLabel('Dismiss notification').click();
  // Voice input records from the microphone and adds the transcript to the draft.
  // Files: @ suggests project files; dropped text files attach; both show as chips.
  await fs.writeFile(path.join(folder, 'Shop.lua'), 'local price = 10');
  await page.getByLabel('Message', { exact: true }).fill('Why is @Sh'); await page.getByLabel('Message', { exact: true }).press('End');
  await page.getByRole('listbox', { name: /Project files matching/ }).getByRole('option', { name: /Shop\.lua/ }).waitFor();
  await page.getByLabel('Message', { exact: true }).press('Enter');
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Why is @Shop.lua ');
  await page.getByLabel('Message', { exact: true }).pressSequentially('cheap?');
  await page.locator('.deylan-composer input[type=file]').setInputFiles({ name: 'error-log.txt', mimeType: 'text/plain', buffer: Buffer.from('Error: price is nil') });
  await page.getByLabel('Attached files').getByText('error-log.txt').waitFor();
  // Dropping on the conversation (not just the composer) attaches too.
  const transfer = await page.evaluateHandle(() => { const t = new DataTransfer(); t.items.add(new File(['# Notes'], 'notes.md', { type: 'text/markdown' })); return t; });
  await page.locator('.deylan-message-list').dispatchEvent('dragover', { dataTransfer: transfer }); await page.locator('.deylan-drop-overlay').waitFor();
  await page.locator('.deylan-message-list').dispatchEvent('drop', { dataTransfer: transfer }); await page.getByLabel('Attached files').getByText('notes.md').waitFor();
  await page.getByRole('button', { name: 'Send message', exact: true }).click(); await page.getByRole('button', { name: 'Send message', exact: true }).waitFor();
  const sentMessage = page.locator('.deylan-message.user').last();
  await sentMessage.locator('.message-files').getByText('error-log.txt').waitFor(); await sentMessage.locator('.message-files').getByText('Shop.lua').waitFor();
  // Commands: the Commands button explains them; / autocompletes; prompt and action commands work.
  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  const commandsDialog = page.getByRole('dialog', { name: 'Commands' }); await commandsDialog.getByText('Find the cause of an error and fix it.').waitFor();
  await commandsDialog.locator('.command-row').filter({ hasText: '/fix' }).getByRole('button', { name: 'Use' }).click();
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '/fix ');
  await page.getByLabel('Message', { exact: true }).pressSequentially('price is nil'); await page.getByRole('button', { name: 'Send message', exact: true }).click(); await page.getByRole('button', { name: 'Send message', exact: true }).waitFor();
  for (let i = 0; i < 100 && !service.store.data.chats.some(c => c.messages.some(m => m.role === 'user' && /root cause[\s\S]*price is nil$/.test(m.text || ''))); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(service.store.data.chats.some(c => c.messages.some(m => m.role === 'user' && /root cause[\s\S]*price is nil$/.test(m.text || ''))), 'the /fix prompt was expanded and sent');
  await page.getByLabel('Message', { exact: true }).fill('/rem'); await page.getByLabel('Message', { exact: true }).press('End');
  await page.getByRole('listbox', { name: 'Commands' }).getByRole('option', { name: /\/remember/ }).waitFor(); await page.getByLabel('Message', { exact: true }).press('Enter');
  await page.getByLabel('Message', { exact: true }).pressSequentially('Shops close at night'); await page.getByLabel('Message', { exact: true }).press('Enter');
  await page.getByRole('status').filter({ hasText: 'Remembered' }).getByLabel('Dismiss notification').click();
  assert.ok((await service.rpc('state')).projects[0].memories.some(m => m.text === 'Shops close at night')); assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '');
  await service.rpc('saveCommand', { command: { name: 'balance', description: 'Check the economy', prompt: 'Check the economy of {input}' } }); await page.evaluate(() => window.testMyAIEvent({ type: 'settings-updated' }));
  await page.getByLabel('Message', { exact: true }).fill('/bal'); await page.getByLabel('Message', { exact: true }).press('End');
  await page.getByRole('listbox', { name: 'Commands' }).getByRole('option', { name: /\/balance/ }).waitFor(); await page.getByLabel('Message', { exact: true }).fill('');
  // The mic lines up with the send button, idle and recording.
  const centre = async name => { const box = await page.getByRole('button', { name, exact: true }).boundingBox(); return box.y + box.height / 2; };
  assert.ok(Math.abs(await centre('Voice input') - await centre('Send message')) < 1, 'mic and send button share a centre line');
  await page.getByRole('button', { name: 'Voice input', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording', exact: true }).waitFor(); await page.waitForTimeout(1300);
  assert.ok(Math.abs(await centre('Stop recording') - await centre('Send message')) < 1, 'recording state stays aligned');
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await page.waitForFunction(() => /mocked provider reply/.test(document.querySelector('textarea[aria-label="Message"]')?.value || ''));
  await page.getByLabel('Message', { exact: true }).fill('');
  // Ctrl F searches every chat and jumps to the message.
  await page.keyboard.press('Control+f'); await page.keyboard.type('denied file');
  const results = page.getByRole('listbox', { name: 'Search results' }); await results.getByRole('option').first().waitFor();
  await page.keyboard.press('Enter'); await page.locator('.deylan-flash').first().waitFor();
  assert.equal(await page.locator('.deylan-flash').first().innerText().then(t => /denied/.test(t)), true);
  await page.getByLabel('Search all chats').fill(''); await page.getByLabel('Search all chats').press('Escape');
  // Chat management: pin one, select two with Ctrl, rename both, export, clear.
  const sidebarChats = page.locator('.deylan-sidebar [data-chat-id]');
  const pinTarget = sidebarChats.filter({ hasText: 'Explain the inventory system' }); const firstTitle = await pinTarget.innerText();
  await pinTarget.click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Pin to top' }).click();
  await page.getByRole('region', { name: 'Pinned' }).getByText(firstTitle.trim()).waitFor();
  const chatCount = service.store.data.chats.length;
  const others = page.locator('.deylan-sidebar section:not([aria-label="Pinned"]) [data-chat-id]').filter({ hasNotText: 'Explain the inventory system' });
  await others.nth(0).click({ modifiers: ['Control'] }); await others.nth(1).click({ modifiers: ['Control'] });
  const bar = page.getByRole('toolbar', { name: '2 chats selected' }); await bar.waitFor();
  await bar.getByRole('button', { name: 'Rename' }).click(); await page.getByLabel('New names').fill('Batch {n}');
  await page.getByRole('list', { name: 'Preview' }).getByText('Batch 2').waitFor(); await page.getByRole('button', { name: 'Rename', exact: true }).last().click();
  await page.locator('.deylan-sidebar').getByText('Batch 1', { exact: true }).waitFor();
  assert.equal(service.store.data.chats.filter(c => /^Batch [12]$/.test(c.title)).length, 2); assert.equal(service.store.data.chats.length, chatCount);
  await bar.getByRole('button', { name: 'Export as Markdown' }).click();
  await page.keyboard.press('Escape'); await bar.waitFor({ state: 'detached' });
  await page.getByRole('status').filter({ hasText: 'chats renamed' }).getByLabel('Dismiss notification').click();
  // Memory: add, pin, edit and forget from Settings.
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.getByLabel('New memory').fill('Currency is called Gems'); await page.getByRole('button', { name: 'Remember', exact: true }).click();
  const memories = page.getByRole('list', { name: 'Memories' }); await memories.getByText('Currency is called Gems', { exact: true }).waitFor();
  await memories.getByRole('listitem').filter({ hasText: 'Currency is called Gems' }).getByRole('button', { name: 'Edit memory' }).click(); await page.getByLabel('Memory text').fill('Currency is called Gems, never Coins'); await page.getByLabel('Memory text').press('Enter');
  await memories.getByText('Currency is called Gems, never Coins', { exact: true }).waitFor();
  assert.equal((await service.rpc('state')).projects[0].memories[0].text, 'Currency is called Gems, never Coins');
  await memories.getByRole('listitem').filter({ hasText: 'Currency is called Gems' }).getByRole('button', { name: 'Forget' }).click(); await memories.getByText('Currency is called Gems', { exact: false }).waitFor({ state: 'detached' });
  for (const text of ['Remembered', 'Forgotten']) await page.getByRole('status').filter({ hasText: text }).getByLabel('Dismiss notification').click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Usage', exact: true }).click();
  await page.getByRole('img', { name: /Tokens per day/ }).waitFor(); assert.ok(await page.locator('.deylan-usage-table tbody tr').count() >= 1);
  await page.locator('.deylan-settings-content, [data-deylan-region=settings]').first().screenshot({ path: path.resolve('../Deylan-Usage.png') }).catch(() => {});
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Permissions', exact: true }).click();
  assert.equal(await page.getByLabel('Run a command', { exact: true }).locator('option').count(), 2);
  await page.getByRole('button',{name:'Connections',exact:true}).click();
  await page.getByRole('heading',{name:'Roblox Studio',exact:true}).waitFor();
  assert.equal(await page.getByText('Local bridge URL',{exact:true}).count(),0);
  await page.getByRole('button',{name:'+ Add',exact:true}).click();
  await page.getByRole('tab',{name:'Local',exact:true}).click();
  await page.getByLabel('Connection name',{exact:true}).fill('Test MCP');
  await page.getByLabel('Executable',{exact:true}).fill(process.execPath);
  await page.getByLabel('Arguments · one per line').fill(path.resolve('tests/mcp-fixture.cjs'));
  await page.getByRole('button',{name:'Add & connect',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('.mcp-add-form'));
  assert.equal(service.state().mcpStatus[service.state().settings.mcp[0].id].tools.length,2);
  await page.screenshot({path:path.resolve('../Deylan-Connections.png'),animations:'disabled'});
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  if(await page.getByRole('button',{name:'Dismiss notification'}).count())await page.getByRole('button',{name:'Dismiss notification'}).click();
  await page.getByRole('button',{name:'Auto Approve',exact:true}).click();
  assert.equal(service.permissions.autoApprove,true);
  await page.getByLabel('Message',{exact:true}).fill('Create inventory file automatically');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('button[aria-label="Stop task"]'));
  assert.equal(service.permissions.pending.size,0);
  await page.getByText('Approve everything is ON · All Deylan action approvals are automatic this session',{exact:true}).waitFor();
  assert.equal(await page.title(),'Deylan');
  assert.equal(await page.locator('.brand .deylan-mark').count(),1);
  await page.locator('.conversation').evaluate(el => el.scrollTop = el.scrollHeight);
  await page.screenshot({ path: path.resolve('../Deylan-UI-Preview.png'), animations: 'disabled', timeout: 10000 }).catch(() => console.log('Optional UI screenshot unavailable.'));
  await page.reload(); await page.getByRole('button', { name: 'Fighters RNG', exact: true }).click(); await page.getByRole('button', { name: /^Explain the inventory system/ }).first().click(); await page.getByText('Saved inventory.luau after approval. Studio testing has not run.', { exact: true }).last().waitFor();
  await page.getByRole('button',{name:'AI model',exact:true}).click();
  await page.screenshot({path:path.resolve('../Deylan-Model-Menu.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  // Themes: import an inline BetterDiscord-style fixture, switch live, Custom CSS on top, then reset.
  const rootVar = name => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  const defaultBackground = await rootVar('--background-primary');
  await page.getByRole('button',{name:'Themes',exact:true}).click();
  await page.locator('.deylan-settings input[type=file]').setInputFiles({ name: 'ui-fixture.theme.css', mimeType: 'text/css', buffer: Buffer.from('/**\n * @name UI Fixture\n * @author Tests\n * @version 1.0\n */\n.theme-dark { --background-primary: #123456; --background-secondary: #234567; --background-tertiary: #010203; --text-normal: #fefefe; --header-primary: #ffffff; --brand-experiment: #ff00aa; --custom-guild-list-width: 90px; }\n.sidebar_a4d4d9 { border-right: 2px solid rgb(255, 0, 170); }\n.panels__5e434 { background: rgb(9, 8, 7); }\n#app-mount .guilds__5e434 .listItem__650eb .wrapper__8436d { border-radius: 3px; }\n.onlyDiscord_abc123 { color: red; }') });
  await page.getByRole('switch',{name:'Use UI Fixture',exact:true}).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--background-primary').trim().toLowerCase() === '#123456');
  assert.equal(await page.locator('.deylan-sidebar').evaluate(el => getComputedStyle(el).borderRightColor), 'rgb(255, 0, 170)');
  // The theme reaches Deylan through Discord's own classes, ids and variables, and wins over Deylan's styles.
  assert.equal(await page.locator('.deylan-panels').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(9, 8, 7)');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.deylan-rail-button')).borderTopLeftRadius === '3px');
  assert.equal(await page.locator('.deylan-app-rail').evaluate(el => el.offsetWidth), 90);
  assert.equal(await page.locator('.chat_f75fb0').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(18, 52, 86)');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('#app-mount .layerContainer__59d0d') && document.documentElement.classList.contains('theme-dark'))), true);
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length > 0), true);
  await page.getByLabel('Discord appearance').selectOption('light');
  await page.waitForFunction(() => document.documentElement.classList.contains('theme-light') && !document.documentElement.classList.contains('theme-dark'));
  await page.getByLabel('Discord appearance').selectOption('dark');
  await page.waitForFunction(() => document.documentElement.classList.contains('theme-dark'));
  // Browse the store, use a theme, then adjust one of its options.
  await page.getByRole('tab',{name:'Browse',exact:true}).click();
  const storeCard = page.getByRole('article',{name:'Sakura Store'}); await storeCard.locator('img').waitFor();
  await page.locator('.deylan-settings-content, [data-deylan-region=settings]').first().screenshot({ path: path.resolve('../Deylan-Theme-Store.png') }).catch(() => {});
  await storeCard.getByRole('button',{name:'Use',exact:true}).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--background-primary').trim().toLowerCase() === '#3a1f2b');
  await storeCard.getByText('Installed',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'Installed',exact:true}).click();
  await page.getByRole('button',{name:'Sakura Store theme options',exact:true}).click();
  await page.getByRole('textbox',{name:'Accent color',exact:true}).fill('#00ff00'); await page.getByRole('textbox',{name:'Accent color',exact:true}).press('Enter');
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase() === '#00ff00');
  assert.equal(await page.locator('.deylan-sidebar').evaluate(el => getComputedStyle(el).borderLeftColor), 'rgb(0, 255, 0)');
  await page.getByRole('region',{name:'Sakura Store'}).screenshot({ path: path.resolve('../Deylan-Theme-Options.png') }).catch(() => {});
  await page.getByRole('switch',{name:'Use Midnight',exact:true}).click();
  await page.waitForFunction(v => getComputedStyle(document.documentElement).getPropertyValue('--background-primary').trim().toLowerCase() !== '#123456', null);
  await page.getByRole('tab',{name:'Custom CSS',exact:true}).click();
  await page.getByLabel('Custom CSS',{exact:true}).fill('.deylan-titlebar { border-bottom: 3px solid rgb(1, 2, 3); }');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.deylan-titlebar')).borderBottomColor === 'rgb(1, 2, 3)');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.waitForFunction(() => document.querySelector('.css-status')?.textContent.includes('valid') && !document.querySelector('.css-status').textContent.includes('unsaved'));
  assert.equal(service.themes.publicState().custom.enabled, true);
  await page.getByLabel('Custom CSS',{exact:true}).fill('.broken { color: red;');
  await page.getByText(/error.*fix before saving/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isDisabled(), true);
  await page.getByRole('button',{name:'Revert',exact:true}).click();
  await page.getByRole('switch',{name:'Enable Custom CSS',exact:true}).click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.deylan-titlebar')).borderBottomColor !== 'rgb(1, 2, 3)');
  await page.getByRole('button',{name:'Close settings',exact:true}).click();
  await page.keyboard.press('Control+Shift+Backspace');
  await page.waitForFunction(v => getComputedStyle(document.documentElement).getPropertyValue('--background-primary').trim() === v, defaultBackground);
  assert.equal(service.themes.publicState().activeId, 'deylan-default');
  assert.deepEqual(errors, []); console.log('UI PASS: account sign-in fixtures; disconnect; both optional API accounts; Gemini Google sign-in or key; settings/composer model menus and supported effort persistence; Dev Mode progress and completion; Auto per-prompt routing; keyboard/focus/selection; long model list scrolling and 900x640 bounds; unified answers and actions without mode switches; retry/edit versions and branching; undo file changes; memory; search across chats; pin, multi-select, bulk rename and export chats; usage view; voice input; @ file mentions and file attachments; slash commands and the Commands panel; project/chat; denial and approval; file creation; command policies; standard MCP; approve-everything; Deylan SVG branding; history reload; BetterDiscord theme import onto Discord classes, #app-mount, variables and Light mode, live switching, store browsing and theme options, Custom CSS preview/validation and emergency reset under the strict content policy. Provider responses and native dialogs were mocked.');
} finally { await browser.close(); await service.close(); await new Promise(resolve => provider.close(resolve)); await fs.rm(temporary, { recursive: true, force: true }); }
