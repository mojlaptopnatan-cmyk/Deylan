// Google sign-in for Gemini through the official Gemini CLI. Deylan installs the
// pinned CLI bundle and runs it on its own runtime (Electron as Node) with a
// private home folder: the CLI's own Google sign-in ("Log in with Google")
// stores its credentials there, and answers run headless with every CLI tool,
// extension and MCP server switched off. Deylan never reads the tokens.
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeModel } from './models.mjs';
import { partialJSONText } from './streaming.mjs';

/** The CLI's settings: Google sign-in, no tools, no telemetry, no updates. */
export const GEMINI_SETTINGS = {
  security: { auth: { selectedType: 'oauth-personal' }, folderTrust: { enabled: false } },
  tools: { core: ['deylan_no_tools'] }, mcpServers: {},
  privacy: { usageStatisticsEnabled: false }, telemetry: { enabled: false },
  general: { disableAutoUpdate: true, disableUpdateNag: true, checkpointing: { enabled: false } },
  ui: { hideBanner: true, hideTips: true }, context: { fileName: 'DEYLAN_NO_CONTEXT.md' },
};

/** The CLI's model aliases; it resolves them to the current Gemini versions. */
export const GEMINI_CLI_MODELS = [
  { id: 'pro', label: 'Gemini Pro (latest)', description: 'Strongest Gemini for your Google account.' },
  { id: 'flash', label: 'Gemini Flash (latest)', description: 'Fast Gemini for everyday tasks.' },
  { id: 'flash-lite', label: 'Gemini Flash-Lite (latest)', description: 'Fastest, lightest Gemini.' },
];
export const geminiCLIModels = () => GEMINI_CLI_MODELS.map(m => normalizeModel('gemini', { ...m, capabilities: { vision: false, tools: true } }, 'subscription'));

/** Command and environment to run the CLI script on this runtime. */
export function nodeCommand(script, env, execPath = process.execPath, versions = process.versions) {
  return { command: execPath, args: [script], env: { ...env, ...(versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}), NO_BROWSER: 'true', GEMINI_CLI_NO_RELAUNCH: 'true', NODE_NO_WARNINGS: '1' } };
}

export async function writeSettings(home) {
  const folder = path.join(home, '.gemini'); await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(folder, 'settings.json'), JSON.stringify(GEMINI_SETTINGS, null, 2), { mode: 0o600 });
}

/** Signed-in state from the CLI's files: { connected, email }. */
export async function geminiAccount(home) {
  const folder = path.join(home, '.gemini');
  let connected = false; let email = '';
  try { const creds = JSON.parse(await fs.readFile(path.join(folder, 'oauth_creds.json'), 'utf8')); connected = Boolean(creds.refresh_token || creds.access_token); } catch {}
  try { const accounts = JSON.parse(await fs.readFile(path.join(folder, 'google_accounts.json'), 'utf8')); email = typeof accounts.active === 'string' ? accounts.active : ''; } catch {}
  return { connected, email };
}

export async function forgetAccount(home) {
  for (const file of ['oauth_creds.json', 'google_accounts.json']) await fs.rm(path.join(home, '.gemini', file), { force: true });
}

/** Folds the CLI's stream-json output: { text, usage, error }. */
export function streamParser({ onText, onUsage }) {
  let pending = ''; let text = ''; let shown = ''; let usage = null; let error = null;
  const line = raw => {
    let event; try { event = JSON.parse(raw); } catch { return; }
    if (event.type === 'message' && event.role === 'assistant' && typeof event.content === 'string') {
      text = event.delta ? text + event.content : event.content;
      const visible = partialJSONText(text) || (/^\s*[{`]/.test(text) ? '' : text);
      if (visible && visible !== shown) { shown = visible; onText?.(visible); }
    } else if (event.type === 'result') {
      if (event.stats) { usage = { input_tokens: event.stats.input_tokens || 0, output_tokens: event.stats.output_tokens || 0 }; onUsage?.(usage); }
      if (event.status === 'error') error = event.error?.message || 'Gemini could not answer.';
    } else if (event.type === 'error') error = event.message || event.error?.message || error;
  };
  return {
    push(chunk) { pending += chunk; let end; while ((end = pending.indexOf('\n')) >= 0) { line(pending.slice(0, end)); pending = pending.slice(end + 1); } },
    finish() { if (pending.trim()) line(pending); pending = ''; return { text, usage, error }; },
  };
}

/** The structured reply in the model's text, tolerating code fences and prose around it. */
export function extractJSON(text) {
  const value = String(text || '').trim();
  try { return JSON.parse(value); } catch {}
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(value)?.[1];
  if (fenced) { try { return JSON.parse(fenced); } catch {} }
  const start = value.indexOf('{'); const end = value.lastIndexOf('}');
  if (start >= 0 && end > start) { try { return JSON.parse(value.slice(start, end + 1)); } catch {} }
  return null;
}
