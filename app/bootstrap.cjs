// Synchronous entry lets Electron finish module loading and emit ready.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.setName('Deylan');
const directory = process.env.MYAI_TEST_DATA_DIR && !app.isPackaged
  ? process.env.MYAI_TEST_DATA_DIR : path.join(app.getPath('appData'), 'MyAI');
// Separate Chromium's runtime/instance lock from older background-only builds.
// Workspace files remain at the existing directory.
globalThis.myaiDataDirectory = directory;
const runtimeDirectory = process.env.MYAI_TEST_DATA_DIR && !app.isPackaged
  ? directory : path.join(directory, 'desktop-runtime-v2');
fs.mkdirSync(runtimeDirectory, { recursive: true });
app.setPath('userData', runtimeDirectory);
// GPU rendering keeps blur, transparency and animations in themes smooth. If the
// GPU process ever fails, Deylan remembers it and uses software rendering.
const softwareMarker = path.join(runtimeDirectory, 'software-rendering');
if (fs.existsSync(softwareMarker) || process.env.DEYLAN_SOFTWARE_RENDERING === '1') app.disableHardwareAcceleration();
app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU' && ['crashed', 'launch-failed', 'integrity-failure', 'abnormal-exit'].includes(details.reason)) { try { fs.writeFileSync(softwareMarker, `${new Date().toISOString()} ${details.reason}\n`); } catch { /* Next start tries the GPU again. */ } }
});
const logFile = path.join(directory, 'startup.log');
function log(message) {
  try {
    fs.mkdirSync(directory, { recursive: true });
    const safe = String(message).replace(/\bsk-[A-Za-z0-9_-]+/g, '[API key removed]');
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${safe}\n`);
  } catch { /* Diagnostics must not prevent startup. */ }
}
globalThis.myaiStartupLog = log;
log(`Starting Deylan ${app.getVersion()} on ${process.platform}/${process.arch}`);
app.on('child-process-gone', (_event, details) => log(`Child process stopped: ${details.type} ${details.reason}`));
function fail(error) {
  log(`Startup failed: ${error.stack || error.message}`);
  const message = String(error.message || error).replace(/\bsk-[A-Za-z0-9_-]+/g, '[API key removed]');
  dialog.showErrorBox('Deylan could not start', `${message}\n\nYour existing projects have been preserved.`);
  app.exit(1);
}
// Before startup finishes an error stops Deylan with a message. After that, a stray
// error (a background run, an expired approval, a dropped connection) is logged and
// reported in the window: it never closes the app.
function stray(error) {
  if (!globalThis.myaiStartupComplete) return fail(error);
  log(`Background error (Deylan kept running): ${error?.stack || error?.message || error}`);
  try { globalThis.myaiReportError?.(error); } catch { /* Reporting is best effort. */ }
}
process.on('uncaughtException', stray);
process.on('unhandledRejection', stray);
const watchdog = setTimeout(() => {
  if (!globalThis.myaiStartupComplete) fail(new Error('Startup did not finish within 30 seconds. Deylan has stopped instead of remaining hidden in the background.'));
}, 30000);
watchdog.unref();
try {
  require('./main.cjs');
  log('Bundled startup module loaded');
} catch (error) { fail(error); }
