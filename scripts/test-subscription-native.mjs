// Actual official agent handshake and flags; no account or model request is used.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { Subscriptions, CODEX_CONFIG, ACTION_SCHEMA } from '../core/subscriptions.mjs';
import { runProcess } from '../core/process.mjs';
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myai-official-'));
const binaries = { openai: process.env.MYAI_CODEX_BINARY, anthropic: process.env.MYAI_CLAUDE_BINARY };
if (!binaries.openai || !binaries.anthropic) throw new Error('Provide full native binaries for this test.');
const accounts = new Subscriptions(directory, { installer: { ensure: async p => binaries[p], exists: async () => true, binary: p => binaries[p] } });
try {
  const codex = await accounts.codexClient(); const read = await codex.request('account/read', { refreshToken: false }); assert.equal(read.account, null);
  const models = await accounts.models('openai'); assert.ok(models.length);
  const thread = await codex.request('thread/start', { ephemeral: true, environments: [], selectedCapabilityRoots: [], sandbox: 'read-only', approvalPolicy: 'untrusted', config: CODEX_CONFIG, cwd: (await accounts.environment('openai')).cwd }); assert.ok(thread.thread.id);
  await codex.request('thread/unsubscribe', { threadId: thread.thread.id });
  const auth = await codex.request('account/login/start', { type: 'chatgpt' }); assert.equal(new URL(auth.authUrl).hostname, 'auth.openai.com'); await codex.request('account/login/cancel', { loginId: auth.loginId });
  const claudeModels = await accounts.models('anthropic'); assert.ok(claudeModels.some(m => m.capabilities.supportedEfforts.includes('high')));
  const claude = await accounts.refresh('anthropic'); assert.equal(claude.connected, false);
  accounts.startLogin('anthropic');
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { accounts.off('change', listener); reject(new Error('Claude browser sign-in URL did not appear.')); }, 30000);
    const listener = event => { if (event.provider === 'anthropic' && event.account.url) { clearTimeout(timer); accounts.off('change', listener); resolve(); } else if (event.provider === 'anthropic' && event.account.phase === 'error') { clearTimeout(timer); accounts.off('change', listener); reject(new Error(event.account.error)); } };
    accounts.on('change', listener);
  });
  assert.ok(['claude.ai', 'claude.com'].includes(new URL(accounts.status().anthropic.url).hostname)); await accounts.cancelLogin('anthropic');
  const opts = await accounts.environment('anthropic'); const system = path.join(opts.cwd, 'system.txt'); await fs.writeFile(system, 'Reply with structured JSON.');
  const r = await runProcess(binaries.anthropic, ['-p', '--effort', 'high', '--disable-slash-commands', '--settings', '{"disableAllHooks":true,"enabledPlugins":{},"autoMemoryEnabled":false}', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--no-chrome', '--no-session-persistence', '--permission-prompts', 'none', '--system-prompt-file', system, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(ACTION_SCHEMA), '--max-turns', '3'], { ...opts, input: JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Hello' }] } }) + '\n', timeout: 45000 });
  assert.match(r.stdout + r.stderr, /Not logged in|authentication|login|API key/i); assert.doesNotMatch(r.stdout + r.stderr, /unknown option|not a valid option/i);
  console.log('NATIVE AGENTS PASS: real Codex JSON-RPC initialization, account/model discovery, environment-free thread, browser login URL/cancel; real Claude auth status and inference flags accepted. No sign-in or paid inference performed.');
} finally { accounts.close(); await fs.rm(directory, { recursive: true, force: true }); }
