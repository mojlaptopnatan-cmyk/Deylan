import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { Subscriptions, agentEnvironment, loginURL, parseAgentOutput } from '../core/subscriptions.mjs';
import { AgentInstaller, extractBinary } from '../core/agent-install.mjs';
import { Providers } from '../core/providers.mjs';
import { AppService } from '../core/service.mjs';
import { testCrypto } from './helpers.mjs';
import { runProcess } from '../core/process.mjs';
import { stopChild } from '../core/agent-rpc.mjs';
const fixture = path.resolve('tests/agent-fixture.cjs');
const codexSpawn = (_command, _args, options) => spawn(process.execPath, [fixture], options);
function installer() { return { ensure: async () => 'fixture-agent', exists: async () => false, binary: () => 'fixture-agent' }; }
const temporary = () => fs.mkdtemp(path.join(os.tmpdir(), 'myai-subscriptions-'));
test('owned-agent shutdown waits for process closure before releasing its workspace', async () => {
  const child = new EventEmitter(); child.exitCode = null; let kills = 0, closed = false;
  child.kill = () => { kills++; setTimeout(() => { child.exitCode = 1; closed = true; child.emit('close', 1); }, 30); };
  const stopped = stopChild(child); assert.equal(closed, false); assert.equal(stopChild(child), stopped);
  assert.equal(await stopped, true); assert.equal(closed, true); assert.equal(kills, 1);
});
function tar(member, bytes, type = '0') {
  const header = Buffer.alloc(512); header.write(member); header.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124); header.write(type, 156);
  return gzipSync(Buffer.concat([header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512 + 1024)]));
}
test('agent profiles exclude API credentials, provider overrides, hooks and Node flags', () => {
  const env = agentEnvironment('/private', 'openai', { PATH: '/bin', OPENAI_API_KEY: 'secret', ANTHROPIC_API_KEY: 'secret', ANTHROPIC_BASE_URL: 'https://bad.test', NODE_OPTIONS: 'bad', CODEX_HOME: '/shared', CLAUDE_CONFIG_DIR: '/shared', CLAUDE_CODE_OAUTH_TOKEN: 'secret' });
  assert.equal(env.PATH, '/bin'); assert.equal(env.CODEX_HOME, path.join('/private', 'account-profiles/openai'));
  for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'NODE_OPTIONS', 'CLAUDE_CODE_OAUTH_TOKEN']) assert.equal(env[key], undefined);
  assert.throws(() => loginURL('https://auth.openai.com.evil.test/login', 'openai')); assert.throws(() => loginURL('javascript:alert(1)', 'anthropic')); assert.throws(() => loginURL('https://user:password@claude.ai/login', 'anthropic'));
});
test('structured subscription actions: invalid arguments are rejected, unknown tools go back to the agent, and a toolless decision ignores actions', () => {
  const tools = [{ name: 'read_file' }]; const good = parseAgentOutput({ text: '', calls: [{ name: 'read_file', arguments: '{"path":"hello.txt"}' }] }, tools);
  assert.deepEqual(good.calls[0].args, { path: 'hello.txt' }); assert.match(good.calls[0].id, /^[a-f0-9-]{36}$/);
  // The agent loop refuses a tool it did not offer and tells the model, rather than ending the whole run.
  assert.equal(parseAgentOutput({ text: '', calls: [{ name: 'Bash', arguments: '{}' }] }, tools).calls[0].name, 'Bash');
  assert.throws(() => parseAgentOutput({ text: '', calls: [{ name: 'read_file', arguments: '[]' }] }, tools));
  assert.throws(() => parseAgentOutput({ text: '', calls: [{ name: 7, arguments: '{}' }] }, tools));
  assert.deepEqual(parseAgentOutput({ text: '{"passed":true}', calls: [{ name: 'read_file', arguments: '{}' }] }, []), { text: '{"passed":true}', calls: [], truncated: false });
});
test('official agent package integrity is checked before installation; exact extraction cannot write archive paths', async () => {
  const dir = await temporary(); const bytes = Buffer.from('fixture binary'); const archive = tar('package/agent.exe', bytes);
  const spec = { version: 'fixture', url: 'https://registry.npmjs.org/fixture.tgz', integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64'), member: 'package/agent.exe' };
  try {
    const i = new AgentInstaller(dir, { platform: 'win32', arch: 'x64', packages: { 'openai:win32:x64': spec }, fetchFn: async () => new Response(archive) });
    assert.deepEqual(await fs.readFile(await i.ensure('openai')), bytes);
    const bad = new AgentInstaller(dir, { platform: 'win32', arch: 'x64', packages: { 'anthropic:win32:x64': spec }, fetchFn: async () => new Response(tar('package/agent.exe', Buffer.from('tampered'))) });
    await assert.rejects(bad.ensure('anthropic'), /damaged/); assert.equal(await bad.exists('anthropic'), false);
    const link = path.join(dir, 'link.tgz'); await fs.writeFile(link, tar('package/agent.exe', bytes, '2')); await assert.rejects(extractBinary(link, 'package/agent.exe', path.join(dir, 'unsafe')), /Unsafe/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('ChatGPT browser login, official model discovery, subscription inference and logout use agent RPC', async () => {
  const dir = await temporary(); const opened = []; const accounts = new Subscriptions(dir, { installer: installer(), spawnFn: codexSpawn, openExternal: async u => opened.push(u) });
  try {
    const connected = once(accounts, 'connected'); assert.deepEqual(accounts.startLogin('openai'), { started: true }); await connected;
    assert.equal(accounts.status().openai.connected, true); assert.equal(accounts.status().openai.url, ''); assert.equal(opened.length, 1);
    assert.equal((await accounts.models('openai'))[0].id, 'fixture-gpt'); assert.deepEqual((await accounts.models('openai'))[0].capabilities.supportedEfforts, ['low', 'high']);
    const output = await accounts.complete({ provider: 'openai', model: 'fixture-gpt', effort: 'high', system: 'Answer only', messages: [{ role: 'user', text: 'Hello' }], tools: [] });
    assert.equal(output.text, 'Fixture subscription reply'); assert.deepEqual(output.calls, []);
    const turns = (await fs.readFile(path.join(dir, 'account-profiles/openai/fixture-turns.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse); assert.equal(turns[0].effort, 'high');
    await accounts.logout('openai'); assert.equal(accounts.status().openai.connected, false);
  } finally { await accounts.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('subscription disconnect never falls back to a saved API key or API billing', async () => {
  const subscriptions = { accounts: { openai: { connected: false } }, complete: () => { throw Error('Sign in'); } };
  const p = new Providers({ status: () => ({ openai: true }), get: () => { throw Error('Must not access API key'); } }, { subscriptions, accountMethods: () => ({ openai: 'subscription' }), fetchFn: () => { throw Error('Must not bill API'); } });
  assert.equal(p.accounts().openai, false); await assert.rejects(p.complete({ provider: 'openai', model: 'fixture-gpt', messages: [] }), /Sign in/);
});
test('Claude runs with subscription auth, no native tools, isolated settings, image stdin and structured action validation', async () => {
  const dir = await temporary(); const seen = []; const account = new Subscriptions(dir, { installer: installer(), run: async (_binary, args, opts) => {
    seen.push({ args, opts });
    if (args[0] === 'auth') return { exitCode: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"fixture@example.test"}' };
    return { exitCode: 0, stdout: JSON.stringify({ type: 'result', structured_output: { text: 'Image received', calls: [] } }) };
  } });
  try {
    await account.refresh('anthropic'); const output = await account.complete({ provider: 'anthropic', model: 'sonnet', effort: 'high', system: 'Answer', tools: [], messages: [{ role: 'user', text: 'Look', images: [{ url: 'data:image/png;base64,aGVsbG8=' }] }] });
    assert.equal(output.text, 'Image received'); const call = seen.at(-1); assert.equal(call.args[call.args.indexOf('--tools') + 1], ''); assert.equal(call.args[call.args.indexOf('--permission-prompts') + 1], 'none');
    assert.equal(call.args.includes('--dangerously-skip-permissions'), false); assert.equal(JSON.parse(call.opts.input).message.content[1].type, 'image'); assert.equal(call.opts.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(call.args[call.args.indexOf('--effort') + 1], 'high'); assert.equal(JSON.parse(call.args[call.args.indexOf('--settings') + 1]).ultracode, false);
    await assert.rejects(fs.access(call.opts.cwd), /ENOENT/);
  } finally { await account.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('Claude browser sign-in codes stay in child stdin and cancellation stops only the owned login', async () => {
  const dir = await temporary(); let child; const opened = [];
  const accounts = new Subscriptions(dir, { installer: installer(), openExternal: async u => opened.push(u), spawnFn: (_binary, args) => {
    assert.deepEqual(args, ['auth', 'login', '--claudeai']); child = new EventEmitter(); child.exitCode = null; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => { child.exitCode = 1; child.emit('close', 1); };
    setImmediate(() => child.stdout.write('Browser login: https://claude.ai/oauth/authorize?state=fixture\n')); return child;
  } });
  try {
    accounts.startLogin('anthropic'); while (!opened.length) await new Promise(r => setTimeout(r, 5));
    let code = ''; child.stdin.on('data', c => code += c); accounts.submitCode('anthropic', 'fixture-code'); assert.equal(code, 'fixture-code\n'); assert.equal(JSON.stringify(accounts.status()).includes('fixture-code'), false);
    await accounts.cancelLogin('anthropic'); assert.equal(child.exitCode, 1); assert.equal(accounts.status().anthropic.url, '');
  } finally { await accounts.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('account sign-in RPC updates routing/models and does not expose or store provider tokens', async () => {
  const dir = await temporary(); const service = new AppService({ directory: dir, crypto: testCrypto(), desktop: {}, integrationsDirectory: path.resolve('integrations'), subscriptionsOptions: { installer: installer(), spawnFn: codexSpawn } });
  try {
    const done = once(service, 'event'); await service.rpc('signInAccount', { provider: 'openai' }); await done;
    while (!service.store.data.settings.models.openai) await new Promise(r => setTimeout(r, 5));
    assert.equal(service.state().accounts.openai, true); assert.equal(service.state().settings.accountMethods.openai, 'subscription');
    const chat = await service.rpc('createChat'); await service.rpc('updateChat', { id: chat.id, model: 'openai:fixture-gpt' }); await service.agent.send(chat.id, 'Hello subscription'); assert.equal(chat.messages.at(-1).text, 'Fixture subscription reply');
    await assert.rejects(service.rpc('signInAccount', { provider: 'evil' }), /Unknown/); service.store.flush(); assert.equal((await fs.readFile(path.join(dir, 'workspace.json'), 'utf8')).includes('access_token'), false);
  } finally { await service.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('process stdin passes a long prompt without command-line quoting or a shell', async () => {
  const input = '$() `backticks` & | long prompt\n'.repeat(3000);
  const r = await runProcess(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { input, timeout: 5000 }); assert.equal(r.stdout, input);
});
test('Claude catalog initialization discovers aliases and exact supported effort without submitting an inference message', async () => {
  const dir = await temporary(); const accounts = new Subscriptions(dir, { installer: installer(), run: async (_binary, args, opts) => {
    assert.equal(args.includes('--tools'), true); const input = JSON.parse(opts.input); assert.equal(input.type, 'control_request'); assert.equal(input.request.subtype, 'initialize');
    return { exitCode: 0, stdout: JSON.stringify({ type: 'control_response', response: { request_id: 'myai-models', response: { models: [{ value: 'sonnet', resolvedModel: 'claude-sonnet-4-6', displayName: 'Sonnet', supportedEffortLevels: ['low', 'high'], supportsAdaptiveThinking: true }] } } }) + '\n' };
  } });
  try { const m = (await accounts.models('anthropic'))[0]; assert.equal(m.id, 'sonnet'); assert.deepEqual(m.capabilities.supportedEfforts, ['low', 'high']); assert.equal(m.capabilities.thinking, 'adaptive'); }
  finally { await accounts.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('reopening restores saved subscription profiles and model preferences without another login', async () => {
  const dir = await temporary(); const opened = []; let service;
  const options = { installer: { ...installer(), exists: async () => true }, spawnFn: codexSpawn, openExternal: async url => opened.push(url), run: async (_binary, args, opts) => {
    if (args[0] === '-p') return { exitCode: 0, stdout: '' }; assert.deepEqual(args, ['auth', 'status']);
    const marker = path.join(opts.env.CLAUDE_CONFIG_DIR, 'fixture-account.json');
    const loggedIn = await fs.access(marker).then(() => true, () => false);
    return { exitCode: loggedIn ? 0 : 1, stdout: JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none', email: 'fixture-claude@example.test' }) };
  } };
  const create = () => new AppService({ directory: dir, crypto: testCrypto(), desktop: {}, subscriptionsOptions: options, integrationsDirectory: path.resolve('integrations') });
  const until = async condition => { for (let i = 0; i < 400; i++) { if (condition()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail('Saved accounts did not restore in time'); };
  try {
    service = create(); await service.rpc('signInAccount', { provider: 'openai' });
    await until(() => service.state().settings.models.openai === 'fixture-gpt');
    const profile = path.join(dir, 'account-profiles/anthropic'); await fs.mkdir(profile, { recursive: true }); await fs.writeFile(path.join(profile, 'fixture-account.json'), '{"fixture":true}');
    await service.rpc('checkAccountConnection', { provider: 'anthropic' });
    const claudeModel = service.state().settings.modelCatalog.anthropic.at(-1).id;
    await service.rpc('updateSettings', { models: { anthropic: claudeModel } });
    await service.close(); service = create(); await service.start();
    await until(() => service.state().accounts.openai && service.state().accounts.anthropic && service.state().settings.modelCatalog.openai.length);
    assert.equal(opened.length, 1, 'Restart must not reopen either sign-in browser');
    assert.equal(service.state().subscriptionAccounts.openai.email, 'fixture@example.test');
    assert.equal(service.state().subscriptionAccounts.anthropic.email, 'fixture-claude@example.test');
    assert.equal(service.state().settings.models.anthropic, claudeModel);
    const chat = await service.rpc('createChat'); await service.rpc('updateChat', { id: chat.id, model: 'openai:fixture-gpt' }); await service.agent.send(chat.id, 'Hello after restart'); assert.equal(chat.messages.at(-1).text, 'Fixture subscription reply');
    service.store.data.settings.accountMethods.openai = 'api'; service.store.save();
    await service.close(); service = create(); await service.start();
    await until(() => service.state().subscriptionAccounts.openai.connected);
    assert.equal(service.state().settings.accountMethods.openai, 'api', 'Restoration must respect an explicitly selected API account');
  } finally { await service?.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
