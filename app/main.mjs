import { app, BrowserWindow, ipcMain, dialog, safeStorage, shell, clipboard, Notification } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { AppService } from '../core/service.mjs';
import { setRasterWasm } from '../core/raster.mjs';
import { createBackup } from '../core/backup.mjs';
import { Desktop } from './desktop.mjs';
import { RunNotifier } from '../core/notify.mjs';
import { swapScript } from '../core/updater.mjs';
import { spawn } from 'node:child_process';
import packageInfo from '../package.json' with { type: 'json' };

const root = app.getAppPath();
const applicationId = 'local.myai.desktop.v2';
app.setName('Deylan');
if (process.platform === 'win32') app.setAppUserModelId(applicationId);
if (process.env.MYAI_TEST_DATA_DIR && !app.isPackaged) app.setPath('userData', process.env.MYAI_TEST_DATA_DIR);
// Windows uses the native singleton; Linux source previews can run independently.
if (process.platform === 'win32' && !app.requestSingleInstanceLock()) app.exit(0);
let window; let service; let shuttingDown = false; let recovered = null;
const startupLog = globalThis.myaiStartupLog || (() => {});
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });

// Finish ESM evaluation before waiting for ready: Electron waits for entry
// module evaluation before emitting ready, so top-level await would deadlock.
app.whenReady().then(async () => {
startupLog('Electron ready; opening window');
try {
  const uiURL = pathToFileURL(path.join(root, 'dist/index.html')).href;
  window = new BrowserWindow({ width: 1260, height: 850, minWidth: 900, minHeight: 640, backgroundColor: '#1e1f22', title: 'Deylan', icon: path.join(root, 'assets', 'icon.png'), show: true,
    // Custom title bar: the renderer draws it; the OS keeps native window controls.
    titleBarStyle: 'hidden', ...(process.platform !== 'darwin' ? { titleBarOverlay: { color: '#1e1f22', symbolColor: '#b5bac1', height: 32 } } : {}),
    webPreferences: { preload: path.join(root, 'app/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, devTools: !app.isPackaged } });
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== uiURL) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  // Only the microphone, only for Deylan's own page (voice input); every other permission is refused.
  const microphoneOnly = (contents, permission, mediaTypes, url) => contents === window?.webContents && permission === 'media' && Array.isArray(mediaTypes) && mediaTypes.length > 0 && mediaTypes.every(type => type === 'audio') && String(url || '').split('#')[0] === uiURL;
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details = {}) => callback(microphoneOnly(contents, permission, details.mediaTypes, details.requestingUrl)));
  window.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details = {}) => microphoneOnly(contents, permission, details.mediaType ? [details.mediaType] : [], details.requestingUrl));
  // The window's process can stop (out of memory after a long time in the background, a GPU
  // problem): the work keeps running in the main process, so the window is reloaded instead of
  // closing Deylan. Only repeated failures in a short time end the app.
  const reloads = [];
  window.webContents.on('render-process-gone', (_event, details) => {
    startupLog(`Renderer stopped: ${details.reason} (exit ${details.exitCode})`);
    if (shuttingDown || details.reason === 'clean-exit' || window.isDestroyed()) return;
    const now = Date.now(); while (reloads.length && now - reloads[0] > 10 * 60000) reloads.shift();
    if (reloads.length >= 3) {
      dialog.showErrorBox('Deylan window stopped', `The app window stopped several times (${details.reason}). Close and reopen Deylan. Your projects and runs are saved.`);
      app.quit(); return;
    }
    reloads.push(now); recovered = details.reason;
    setTimeout(() => { if (!window.isDestroyed()) window.webContents.reload(); }, 500);
  });
  window.webContents.on('unresponsive', () => startupLog('Window not responding'));
  window.webContents.on('responsive', () => startupLog('Window responding again'));
  await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{background:#1e1f22;color:#eee;font:18px system-ui;padding:64px}p{color:#aaa}</style><h1>Deylan</h1><p>Starting your workspace…</p>'));
  setRasterWasm(path.join(root, 'app', 'resvg.wasm'));
  service = new AppService({ directory: globalThis.myaiDataDirectory || app.getPath('userData'), crypto: safeStorage, desktop: new Desktop(), integrationsDirectory: path.join(root, 'integrations'), subscriptionsOptions: { openExternal: url => shell.openExternal(url) },
    // Packaged builds update from GitHub Releases; the portable EXE can replace itself.
    // Deylan Pro is sold through Lemon Squeezy; the store and product ids come from package.json.
    proOptions: { config: { ownerKeys: packageInfo.deylan?.ownerKeys || [], storeId: packageInfo.deylan?.store?.lemonSqueezyStoreId || null, productIds: packageInfo.deylan?.store?.productIds || [], checkoutURL: packageInfo.deylan?.store?.checkoutURL || null } },
    updates: app.isPackaged && packageInfo.deylan?.updates ? { repository: packageInfo.deylan.updates, current: app.getVersion(), auto: true, portable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE) && process.platform === 'win32' } : null });
  await service.start();
  startupLog('Workspace started');
  // Long tasks and approvals notify Windows while Deylan is in the background; clicking opens the chat.
  const notifier = new RunNotifier({ store: service.store, focused: () => Boolean(window && !window.isDestroyed() && window.isFocused() && !window.isMinimized()),
    show: ({ title, body, chatId, urgent }) => {
      if (!Notification.isSupported()) return;
      const note = new Notification({ title, body, icon: path.join(root, 'assets', 'icon.png'), urgency: urgent ? 'critical' : 'normal', timeoutType: urgent ? 'never' : 'default' });
      note.on('click', () => { if (!window || window.isDestroyed()) return; if (window.isMinimized()) window.restore(); window.show(); window.focus(); if (chatId) window.webContents.send('myai:event', { type: 'open-chat', chatId }); });
      note.show();
      if (urgent) window?.flashFrame?.(true);
    } });
  window.on('focus', () => window.flashFrame?.(false));
  // While Deylan is in the background, live updates are batched: only the latest state of each
  // chat (and its latest streamed text) is sent, a few times a second at most. A long Dev Mode run
  // then never buries a throttled background window in thousands of full chat copies.
  const queued = new Map(); let flushTimer = null;
  const send = event => { if (window && !window.isDestroyed()) window.webContents.send('myai:event', event); };
  const flush = () => { clearTimeout(flushTimer); flushTimer = null; const events = [...queued.values()]; queued.clear(); for (const event of events) send(event); };
  const background = () => !window || window.isDestroyed() || !window.isVisible() || window.isMinimized() || !window.isFocused();
  for (const name of ['focus', 'show', 'restore']) window.on(name, flush);
  window.webContents.on('did-finish-load', () => { queued.clear(); if (recovered) { send({ type: 'error', text: `The window had a problem (${recovered}) and was reloaded. Your runs kept going.` }); recovered = null; } });
  service.on('event', event => {
    try { notifier.handle(event); } catch { /* Notifications are best effort. */ }
    const key = event.type === 'chat-updated' ? `chat:${event.chat?.id}` : event.type === 'stream' ? `stream:${event.chatId}` : null;
    if (!key || !background()) { if (key) queued.delete(key); else if (event.type === 'run-end' || event.type === 'run-start') flush(); send(event); return; }
    queued.delete(key); queued.set(key, event); // newest last, so a stale stream never follows a newer chat state
    flushTimer ||= setTimeout(flush, window.isVisible() && !window.isMinimized() ? 500 : 2000);
  });
  // A stray error after startup is shown in the window; Deylan keeps running.
  let lastReport = 0;
  globalThis.myaiReportError = error => {
    if (Date.now() - lastReport < 5000) return; lastReport = Date.now();
    const text = String(error?.message || error).replace(/\bsk-[A-Za-z0-9_-]+/g, '[API key removed]').slice(0, 300);
    send({ type: 'error', text: `Something went wrong in the background (${text}). Deylan kept running.` });
  };
  ipcMain.handle('myai:rpc', async (event, method, params = {}) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== uiURL) throw new Error('Untrusted IPC source.');
    try {
      if (method === 'chooseFolder') { const result = await dialog.showOpenDialog(window, { title: 'Choose project folder', properties: ['openDirectory', 'createDirectory'] }); return result.canceled ? null : result.filePaths[0]; }
      if (method === 'revealProject') { const p = service.store.project(params.id); await shell.openPath(p.folder); return { opened: true }; }
      if (method === 'openRecovery') { await fs.mkdir(service.tools.backups, { recursive: true }); await shell.openPath(service.tools.backups); return { opened: true }; }
      if (method === 'revealThemes') { await shell.openPath(service.themes.directory); return { opened: true }; }
      if (method === 'setWindowChrome') {
        const color = /^#[0-9a-f]{6}$/i.test(params.color) ? params.color : null; const symbolColor = /^#[0-9a-f]{6}$/i.test(params.symbolColor) ? params.symbolColor : null;
        if (!color || !symbolColor) throw new Error('Invalid window colors.');
        if (process.platform !== 'darwin') window.setTitleBarOverlay?.({ color, symbolColor, height: 32 }); window.setBackgroundColor(color); return { applied: true };
      }
      // Fixed help pages only; the renderer cannot open arbitrary addresses.
      if (method === 'openLink') { const links = { 'gemini-key': 'https://aistudio.google.com/apikey' }; if (!links[params.link]) throw new Error('Unknown link.'); await shell.openExternal(links[params.link]); return { opened: true }; }
      // Links in messages open in the user's browser; only web addresses are allowed.
      if (method === 'openURL') { let url; try { url = new URL(String(params.url)); } catch { throw new Error('Invalid link.'); } if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Only web links can be opened.'); await shell.openExternal(url.href); return { opened: true }; }
      // Restart into a downloaded, verified update: a helper waits for Deylan to exit, swaps the EXE and starts it.
      if (method === 'installUpdate') {
        const file = service.update.file; const target = process.env.PORTABLE_EXECUTABLE_FILE;
        if (!file || service.update.status !== 'ready') throw new Error('Download the update first.');
        if (process.platform !== 'win32' || !target) { shell.showItemInFolder(file); return { installed: false, shown: true }; }
        const script = path.join(path.dirname(file), 'apply-update.ps1');
        await fs.writeFile(script, swapScript({ pid: process.pid, source: file, target }), 'utf8');
        spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        setTimeout(() => app.quit(), 200); return { installed: true };
      }
      // Export chats as Markdown: one chat to a chosen file, several into a chosen folder.
      if (method === 'exportBackup') {
        const result = await dialog.showSaveDialog(window, { title: 'Back up your Deylan workspace', defaultPath: path.join(app.getPath('documents'), `Deylan backup ${new Date().toISOString().slice(0, 10)}.deylanbackup`), filters: [{ name: 'Deylan backup', extensions: ['deylanbackup'] }] });
        if (result.canceled || !result.filePath) return { saved: false };
        service.store.flush(); await fs.writeFile(result.filePath, createBackup(service.store.data, { version: app.getVersion() })); return { saved: true, file: path.basename(result.filePath) };
      }
      if (method === 'importBackup') {
        const result = await dialog.showOpenDialog(window, { title: 'Restore a Deylan backup', properties: ['openFile'], filters: [{ name: 'Deylan backup', extensions: ['deylanbackup'] }] });
        if (result.canceled || !result.filePaths[0]) return null;
        return { data: (await fs.readFile(result.filePaths[0])).toString('base64'), fileName: path.basename(result.filePaths[0]) };
      }
      if (method === 'savePack') {
        const pack = await service.rpc('exportPack', params);
        const result = await dialog.showSaveDialog(window, { title: 'Share a pack', defaultPath: path.join(app.getPath('documents'), pack.fileName), filters: [{ name: 'Deylan pack', extensions: ['deylanpack'] }] });
        if (result.canceled || !result.filePath) return { saved: false };
        await fs.writeFile(result.filePath, pack.json); return { saved: true, file: path.basename(result.filePath) };
      }
      if (method === 'openPack') {
        const result = await dialog.showOpenDialog(window, { title: 'Import a pack', properties: ['openFile'], filters: [{ name: 'Deylan pack', extensions: ['deylanpack', 'json'] }] });
        if (result.canceled || !result.filePaths[0]) return null;
        const stat = await fs.stat(result.filePaths[0]); if (stat.size > 2_000_000) throw new Error('That file is over 2 MB, so it is not a Deylan pack.');
        return { text: await fs.readFile(result.filePaths[0], 'utf8'), fileName: path.basename(result.filePaths[0]) };
      }
      if (method === 'chooseSyncFolder') {
        const result = await dialog.showOpenDialog(window, { title: 'Choose a folder that syncs (OneDrive, Dropbox, Google Drive)', properties: ['openDirectory', 'createDirectory'] });
        if (result.canceled || !result.filePaths[0]) return service.sync.status();
        return service.rpc('setSyncFolder', { folder: result.filePaths[0] });
      }
      if (method === 'exportChats') {
        const ids = Array.isArray(params.ids) ? params.ids.slice(0, 500) : [];
        if (!ids.length) throw new Error('Choose chats to export.');
        const docs = await Promise.all(ids.map(id => service.rpc('chatMarkdown', { id })));
        if (docs.length === 1) {
          const result = await dialog.showSaveDialog(window, { title: 'Export chat', defaultPath: path.join(app.getPath('documents'), docs[0].fileName), filters: [{ name: 'Markdown', extensions: ['md'] }] });
          if (result.canceled || !result.filePath) return { exported: 0 };
          await fs.writeFile(result.filePath, docs[0].markdown, 'utf8'); shell.showItemInFolder(result.filePath); return { exported: 1 };
        }
        const result = await dialog.showOpenDialog(window, { title: 'Export chats to a folder', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
        if (result.canceled || !result.filePaths[0]) return { exported: 0 };
        const used = new Set();
        for (const doc of docs) { let name = doc.fileName; for (let i = 2; used.has(name.toLowerCase()); i++) name = doc.fileName.replace(/\.md$/, ` (${i}).md`); used.add(name.toLowerCase()); await fs.writeFile(path.join(result.filePaths[0], name), doc.markdown, { encoding: 'utf8', flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; return fs.writeFile(path.join(result.filePaths[0], name.replace(/\.md$/, ` ${Date.now()}.md`)), doc.markdown, 'utf8'); }); }
        await shell.openPath(result.filePaths[0]); return { exported: docs.length };
      }
      if (method === 'copyText') { if (typeof params.text !== 'string' || params.text.length > 2000000) throw new Error('Invalid clipboard text.'); clipboard.writeText(params.text); return { copied: true }; }
      return await service.rpc(method, params);
    } catch (error) { throw new Error(service.vault.redact(error.message)); }
  });
  await window.loadURL(uiURL);
  if (!window.isDestroyed()) window.show();
  globalThis.myaiStartupComplete = true;
  startupLog('Window loaded and shown');
} catch (error) {
  startupLog(`Startup failed: ${error.stack || error.message}`);
  dialog.showErrorBox('Deylan could not start', `${error.message}\n\nExisting project data has been preserved.`); app.quit();
}
}).catch(error => {
  startupLog(`Electron initialization failed: ${error.stack || error.message}`);
  dialog.showErrorBox('Deylan could not start', error.message); app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (shuttingDown || !service) return;
  event.preventDefault(); shuttingDown = true;
  service.close().catch(() => {}).finally(() => app.quit());
});
