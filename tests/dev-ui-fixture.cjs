// Native Electron fixture: real service, orchestration, IPC and encrypted vault;
// provider work and project files are isolated and never contact a live account.
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const root = path.resolve(process.env.DEYLAN_DEV_FIXTURE_ROOT || path.join(__dirname, '..'));
const directory = process.env.MYAI_TEST_DATA_DIR;
if (!directory) throw new Error('A temporary test data directory is required.');
app.setPath('userData', directory); app.setName('Deylan responsiveness fixture');
let service, window, quitting = false;
app.whenReady().then(async () => {
  const { AppService } = await import(pathToFileURL(path.join(root, 'core/service.mjs')).href);
  const { normalizeModel } = await import(pathToFileURL(path.join(root, 'core/models.mjs')).href);
  service = new AppService({ directory, crypto: safeStorage, desktop: {}, subscriptionsOptions: { installer: { exists: async () => false, binary: () => 'unused' } } });
  await service.start();
  for (const provider of ['openai', 'anthropic', 'gemini']) service.vault.set(provider, 'fixture-' + provider + '-private-key');
  service.vault.setConnection('fixture-server', { env: { TOKEN: 'fixture-env-secret' }, headers: { Authorization: 'Bearer fixture-mcp-secret' } });
  service.store.data.settings.modelCatalog.openai = [normalizeModel('openai', { id: 'fixture-model', supportedReasoningEfforts: ['low', 'high'], capabilities: { coding: 10, reasoning: 10, tools: true } })];
  service.store.data.settings.models.openai = 'fixture-model';
  service.store.data.settings.accountMethods.openai = 'api';
  const folder = path.join(directory, 'project'); await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'fixture.lua'), 'local value = 1\n'.repeat(500));
  const project = service.store.addProject('Responsiveness project', folder); project.policies.read_project = 'allow';
  const chat = service.store.addChat(project.id); chat.title = 'Sustained Dev Mode'; chat.team = true;
  const delay = (ms, signal) => new Promise((resolve, reject) => {
    const finish = error => { clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(); };
    const abort = () => finish(new Error('Fixture request cancelled.'));
    const timer = setTimeout(() => finish(), ms); signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
  const counts = new Map(); let peak = 0, pending = 0;
  service.providers.complete = async options => {
    options.signal?.throwIfAborted();
    if (/MYAI_DEV_LEAD/.test(options.system)) {
      if (options.messages.at(-1)?.role === 'tool') return { text: 'Fixture work checked.', calls: [] };
      // An already populated run exercises large event redaction from the
      // start, rather than assuming a user's Dev Mode history is empty.
      chat.orchestration.feed.push(...Array.from({ length: 200 }, (_, i) => ({ id: 'checkpoint-' + i, at: Date.now(), author: 'director', name: 'Lead', kind: 'status', text: 'Existing fixture checkpoint with **formatted text**.\n'.repeat(16) })));
      return { text: 'Delegating three independent inspections.', calls: [{ id: 'delegate', name: 'delegate', args: { tasks: ['Server Scripter', 'UI Designer', 'QA Tester'].map(to => ({ to, task: 'Inspect fixture.lua repeatedly and report progress.', readOnly: true })) } }] };
    }
    const role = /Role: ([^.]+)\./.exec(options.system)?.[1] || 'Teammate';
    const count = (counts.get(role) || 0) + 1; counts.set(role, count);
    pending++; peak = Math.max(peak, pending);
    const malformed = count >= 11 ? '\n```lua `partial fence\nThe response must remain readable.' : '';
    const text = `${role}, inspection ${count}.\n` + 'Measured fixture work with **formatted text** and project context.\n'.repeat(16) + malformed;
    const stream = setInterval(() => { options.onText?.(text); options.onProgress?.('Fixture provider working ' + Date.now()); }, 100);
    try { await delay(3000, options.signal); }
    finally { pending--; clearInterval(stream); }
    const finishAt = role === 'QA Tester' ? 12 : 30;
    return { text, calls: count < finishAt ? [{ id: `${role}-${count}`, name: 'read_file', args: { path: 'fixture.lua' } }] : [] };
  };
  let eventBytes = 0, events = 0, runTask, failure;
  const delayStats = monitorEventLoopDelay({ resolution: 10 });
  globalThis.devFixture = {
    chatId: chat.id,
    start() { delayStats.enable(); runTask = service.agent.send(chat.id, 'Inspect this fixture project with three teammates.'); runTask.catch(error => { failure = error.message; }); return chat.id; },
    stats() { return { peak, pending, events, eventBytes, failure, running: service.agent.runs.size, feedEntries: chat.orchestration?.feed?.length || 0, modelCalls: chat.orchestration?.calls || 0, eventLoopP99Ms: delayStats.percentile(99) / 1e6, eventLoopMaxMs: delayStats.max / 1e6 }; },
    async settle() { await runTask; return this.stats(); },
  };
  window = new BrowserWindow({ width: 1280, height: 860, show: false, webPreferences: { preload: path.join(root, 'app/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  service.on('event', event => { if (!window.isDestroyed()) { events++; eventBytes += Buffer.byteLength(JSON.stringify(event)); window.webContents.send('myai:event', event); } });
  ipcMain.handle('myai:rpc', (_event, method, params = {}) => {
    if (['setWindowChrome', 'copyText', 'openURL'].includes(method)) return {};
    return service.rpc(method, params);
  });
  await window.loadURL(pathToFileURL(path.join(root, 'dist/index.html')).href); window.show();
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => { if (quitting || !service) return; event.preventDefault(); quitting = true; service.close().finally(() => app.quit()); });
