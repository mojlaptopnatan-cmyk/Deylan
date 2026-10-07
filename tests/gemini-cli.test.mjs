import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Subscriptions } from '../core/subscriptions.mjs';
import { AgentInstaller, extractTree } from '../core/agent-install.mjs';
import { streamParser, extractJSON, nodeCommand, geminiAccount, GEMINI_SETTINGS } from '../core/gemini-cli.mjs';
import { runProcess } from '../core/process.mjs';

const temporary = () => fs.mkdtemp(path.join(os.tmpdir(), 'deylan-gemini-cli-'));
function tarEntry(name, body) { const bytes = Buffer.from(body); const h = Buffer.alloc(512); h.write(name); h.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124); h.write('0', 156); return Buffer.concat([h, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)]); }
const tgz = entries => gzipSync(Buffer.concat([...entries.map(([n, b]) => tarEntry(n, b)), Buffer.alloc(1024)]));

test('stream-json output streams the reply text and reports tokens', () => {
  const texts = []; const usage = [];
  const parser = streamParser({ onText: t => texts.push(t), onUsage: u => usage.push(u) });
  parser.push('{"type":"init","model":"flash"}\n{"type":"message","role":"user","content":"x"}\n{"type":"message","role":"assistant","content":"{\\"text\\": \\"Hel","delta":true}\n');
  parser.push('{"type":"message","role":"assistant","content":"lo\\", \\"calls\\": []}","delta":true}\n{"type":"result","status":"success","stats":{"input_tokens":120,"output_tokens":9}}');
  const out = parser.finish();
  assert.deepEqual(texts, ['Hel', 'Hello']); assert.deepEqual(usage, [{ input_tokens: 120, output_tokens: 9 }]);
  assert.deepEqual(extractJSON(out.text), { text: 'Hello', calls: [] });
  assert.deepEqual(extractJSON('Sure!\n```json\n{"text":"a","calls":[]}\n```'), { text: 'a', calls: [] });
  assert.equal(extractJSON('just words'), null);
  const failed = streamParser({}); failed.push('{"type":"result","status":"error","error":{"message":"Quota exceeded"}}\n'); assert.equal(failed.finish().error, 'Quota exceeded');
});

test('the CLI runs on Electron as Node with browser launch and relaunch off', () => {
  const run = nodeCommand('/agents/gemini.js', { HOME: '/h' }, '/app/Deylan.exe', { electron: '44.0.0' });
  assert.deepEqual(run, { command: '/app/Deylan.exe', args: ['/agents/gemini.js'], env: { HOME: '/h', ELECTRON_RUN_AS_NODE: '1', NO_BROWSER: 'true', GEMINI_CLI_NO_RELAUNCH: 'true', NODE_NO_WARNINGS: '1' } });
  assert.equal(nodeCommand('/a.js', {}, '/usr/bin/node', {}).env.ELECTRON_RUN_AS_NODE, undefined);
  assert.deepEqual(GEMINI_SETTINGS.tools.core, ['deylan_no_tools'], 'every CLI tool is off'); assert.deepEqual(GEMINI_SETTINGS.mcpServers, {});
});

test('multi-file agent packages are verified, extracted without escaping, and checked on reuse', async t => {
  const dir = await temporary(); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const archive = tgz([['package/package.json', '{}'], ['package/bundle/gemini.js', 'console.log(1)'], ['package/bundle/chunk-a.js', 'a'], ['package/bundle/docs/big.md', 'docs'], ['package/bundle/sub/x.wasm', 'w']]);
  const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
  const packages = { 'gemini:any': { version: '1.0.0', url: 'https://registry.npmjs.org/@google/gemini-cli/-/gemini-cli-1.0.0.tgz', integrity, tree: 'package/bundle/', entry: 'gemini.js', exclude: ['docs/'] } };
  let downloads = 0; const fetchFn = async () => { downloads++; return new Response(archive); };
  const installer = new AgentInstaller(dir, { fetchFn, packages, platform: 'win32', arch: 'x64' });
  const entry = await installer.ensure('gemini');
  assert.equal(entry, path.join(dir, 'agents', 'gemini', '1.0.0', 'package', 'gemini.js'));
  assert.equal(await fs.readFile(path.join(path.dirname(entry), 'sub', 'x.wasm'), 'utf8'), 'w');
  await assert.rejects(fs.stat(path.join(path.dirname(entry), 'docs')), /ENOENT/);
  assert.equal(await installer.exists('gemini'), true); await installer.ensure('gemini'); assert.equal(downloads, 1);
  await fs.writeFile(entry, 'tampered'); assert.equal(await installer.exists('gemini'), false);
  await installer.ensure('gemini'); assert.equal(await fs.readFile(entry, 'utf8'), 'console.log(1)');
  const bad = path.join(dir, 'bad.tgz'); await fs.writeFile(bad, tgz([['package/bundle/../../evil.js', 'x']]));
  await assert.rejects(extractTree(bad, 'package/bundle/', path.join(dir, 'out')), /Unsafe/);
  const damaged = new AgentInstaller(path.join(dir, 'd'), { fetchFn: async () => new Response(Buffer.from('nope')), packages, platform: 'linux', arch: 'x64' });
  await assert.rejects(damaged.ensure('gemini'), /damaged/);
});

function fakeCLI(home, { acceptCode = 'good-code' } = {}) {
  const spawned = [];
  const spawnFn = (command, args, options) => {
    const child = new EventEmitter(); child.exitCode = null; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => { child.exitCode = 1; child.emit('close', 1); }; spawned.push({ command, args, options, child });
    let input = '';
    child.stdin.on('data', async chunk => {
      input += chunk; let end;
      while ((end = input.indexOf('\n')) >= 0) {
        const line = input.slice(0, end); input = input.slice(end + 1);
        if (line.startsWith('{')) {
          const m = JSON.parse(line);
          if (m.method === 'initialize') child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, authMethods: [{ id: 'oauth-personal' }] } }) + '\n');
          if (m.method === 'authenticate') child.stdout.write('\x1b[?1049hPlease visit the following URL to authorize the application:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?state=one\n\nEnter the authorization code: ');
        } else if (line === acceptCode) {
          await fs.mkdir(path.join(home, '.gemini'), { recursive: true });
          await fs.writeFile(path.join(home, '.gemini', 'oauth_creds.json'), JSON.stringify({ refresh_token: 'secret-refresh' }));
          await fs.writeFile(path.join(home, '.gemini', 'google_accounts.json'), JSON.stringify({ active: 'me@gmail.com' }));
          child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: {} }) + '\n');
        } else child.stdout.write('\nFailed to authenticate with user code. Retrying...\nPlease visit the following URL to authorize the application:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?state=two\n\nEnter the authorization code: ');
      }
    });
    return child;
  };
  return { spawnFn, spawned };
}

test('Google sign-in opens Google, takes the pasted code, and never exposes tokens', async t => {
  const dir = await temporary(); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'account-profiles', 'gemini'); const { spawnFn, spawned } = fakeCLI(home); const opened = []; const events = [];
  const accounts = new Subscriptions(dir, { installer: { ensure: async () => '/agents/gemini.js', exists: async () => true, binary: () => '/agents/gemini.js' }, openExternal: async u => opened.push(u), spawnFn });
  accounts.on('connected', p => events.push(p)); t.after(() => accounts.close());
  accounts.startLogin('gemini');
  while (!opened.length) await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(opened, ['https://accounts.google.com/o/oauth2/v2/auth?state=one']);
  assert.deepEqual(spawned[0].args.slice(1), ['--acp', '--skip-trust']); assert.equal(spawned[0].options.env.NO_BROWSER, 'true'); assert.equal(spawned[0].options.env.HOME, home);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(home, '.gemini', 'settings.json'), 'utf8')).tools.core, ['deylan_no_tools']);
  accounts.submitCode('gemini', 'wrong-code');
  while (opened.length < 2) await new Promise(r => setTimeout(r, 5));
  assert.match(accounts.status().gemini.error, /did not accept/); assert.equal(accounts.status().gemini.url, 'https://accounts.google.com/o/oauth2/v2/auth?state=two');
  accounts.submitCode('gemini', 'good-code');
  while (!events.length) await new Promise(r => setTimeout(r, 5));
  const status = accounts.status().gemini;
  assert.equal(status.connected, true); assert.equal(status.email, 'me@gmail.com'); assert.equal(status.error, '');
  assert.ok(!JSON.stringify(accounts.status()).includes('secret-refresh'));
  assert.deepEqual((await accounts.models('gemini')).map(m => m.id), ['pro', 'flash', 'flash-lite']);
  await accounts.logout('gemini'); assert.deepEqual(await geminiAccount(home), { connected: false, email: '' });
});

test('answers run headless through the CLI with Deylan instructions, no tools, and streamed text', async t => {
  const dir = await temporary(); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args, options, system: await fs.readFile(options.env.GEMINI_SYSTEM_MD, 'utf8') });
    options.onStdout('{"type":"message","role":"assistant","content":"{\\"text\\": \\"Opening the file\\", \\"calls\\": [{\\"name\\": \\"read_file\\", \\"arguments\\": \\"{\\\\\\"path\\\\\\": \\\\\\"main.lua\\\\\\"}\\"}]}","delta":true}\n');
    options.onStdout('{"type":"result","status":"success","stats":{"input_tokens":300,"output_tokens":20}}\n');
    return { exitCode: 0, stdout: '', stderr: '' };
  };
  const accounts = new Subscriptions(dir, { installer: { binary: () => '/agents/gemini.js', exists: async () => true }, run });
  accounts.accounts.gemini.connected = true; t.after(() => accounts.close());
  const texts = []; const usage = [];
  const result = await accounts.complete({ provider: 'gemini', model: 'flash', system: 'Be Deylan.', messages: [{ role: 'user', text: 'open main.lua' }], tools: [{ name: 'read_file', description: 'Read', schema: {} }], onText: t => texts.push(t), onUsage: u => usage.push(u) });
  assert.equal(result.text, 'Opening the file'); assert.deepEqual(result.calls.map(c => [c.name, c.args]), [['read_file', { path: 'main.lua' }]]);
  assert.deepEqual(result.usage, { input_tokens: 300, output_tokens: 20 }); assert.deepEqual(texts, ['Opening the file']);
  const call = calls[0];
  assert.deepEqual(call.args.slice(1), ['-p', '', '-m', 'flash', '--output-format', 'stream-json', '--skip-trust']);
  assert.match(call.options.input, /Be Deylan\./); assert.match(call.system, /only one JSON object/);
  // Plain answers without the action format still arrive, and a lost sign-in says so.
  const plain = new Subscriptions(dir, { installer: { binary: () => '/g.js' }, run: async (_c, _a, o) => { o.onStdout('{"type":"message","role":"assistant","content":"Hi there!","delta":true}\n'); return { exitCode: 0 }; } });
  plain.accounts.gemini.connected = true; t.after(() => plain.close());
  assert.equal((await plain.complete({ provider: 'gemini', model: 'pro', system: '', messages: [] })).text, 'Hi there!');
  const expired = new Subscriptions(dir, { installer: { binary: () => '/g.js' }, run: async () => ({ exitCode: 41 }) });
  expired.accounts.gemini.connected = true; t.after(() => expired.close());
  await assert.rejects(expired.complete({ provider: 'gemini', model: 'pro', system: '', messages: [] }), /sign-in has expired/);
});

// With DEYLAN_GEMINI_CLI set to an installed gemini.js, check Deylan's settings and flags against the real CLI.
test('the real Gemini CLI accepts Deylan settings and flags', { skip: !process.env.DEYLAN_GEMINI_CLI }, async t => {
  const dir = await temporary(); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const accounts = new Subscriptions(dir, { installer: { binary: () => process.env.DEYLAN_GEMINI_CLI, exists: async () => true }, run: runProcess });
  accounts.accounts.gemini.connected = true; t.after(() => accounts.close());
  await assert.rejects(accounts.complete({ provider: 'gemini', model: 'flash', system: 'x', messages: [{ role: 'user', text: 'hi' }] }), /sign-in has expired/);
});
