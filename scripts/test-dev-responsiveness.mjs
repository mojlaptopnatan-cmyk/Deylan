// Sustained native UI acceptance: keep Dev Mode busy past the reported 30s
// freeze, inject malformed provider Markdown, and exercise real click/IPC paths.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
const require = createRequire(path.resolve(process.env.MYAI_TEST_MODULES || 'package.json'));
const { _electron: electron } = require('playwright');
const seconds = Number(process.env.DEYLAN_DEV_STRESS_SECONDS || 75);
assert.ok(seconds >= 40, 'The fixture must continue beyond the reported 30-second freeze.');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-dev-ui-'));
let application;
const interactions = [], errors = [];
try {
  application = await electron.launch({ executablePath: path.resolve('node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'), args: ['--no-sandbox', path.resolve('tests/dev-ui-fixture.cjs')], env: { ...process.env, MYAI_TEST_DATA_DIR: directory }, timeout: 30000 });
  const page = await application.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: 'Settings', exact: true }).waitFor();
  await page.evaluate(() => { window.devHeartbeat = { last: performance.now(), count: 0, maxDelayMs: 0 }; window.devHeartbeatTimer = setInterval(() => { const now = performance.now(), value = window.devHeartbeat; value.maxDelayMs = Math.max(value.maxDelayMs, now - value.last - 50); value.last = now; value.count++; }, 50); });
  const started = performance.now(); await application.evaluate(() => globalThis.devFixture.start());
  await page.getByRole('group', { name: 'Dev Mode progress' }).getByRole('button', { name: /^Open #/ }).click();
  await page.getByRole('region', { name: 'Run stats' }).waitFor();
  while (performance.now() - started < seconds * 1000) {
    await page.waitForTimeout(4000);
    const atSeconds = (performance.now() - started) / 1000;
    const click = performance.now();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Close settings', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close settings', exact: true }).click();
    await page.getByRole('region', { name: 'Run stats' }).waitFor();
    const clickMs = performance.now() - click;
    const heartbeat = await page.evaluate(() => ({ ...window.devHeartbeat }));
    interactions.push({ atSeconds, clickMs, heartbeat });
    assert.ok(clickMs < 5000, `Settings interaction blocked for ${clickMs.toFixed(0)} ms at ${atSeconds.toFixed(1)} s.`);
    if (interactions.length % 4 === 0) {
      await page.getByRole('button', { name: 'Show run details', exact: true }).click();
      await page.getByRole('complementary', { name: 'Run details' }).waitFor();
      await page.getByRole('button', { name: 'Hide run details', exact: true }).click();
    }
    console.log(JSON.stringify({ atSeconds, clickMs }));
  }
  const beforeStop = await application.evaluate(() => globalThis.devFixture.stats());
  console.log(JSON.stringify({ beforeStop }));
  assert.equal(beforeStop.peak, 3); assert.ok(beforeStop.feedEntries > 100); assert.ok(beforeStop.modelCalls > 30);
  assert.equal(beforeStop.failure, undefined);
  assert.ok(await page.getByText('The response must remain readable.', { exact: false }).count() > 0, 'Malformed provider text must remain present.');
  const stop = performance.now(); await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Run stats"]')?.textContent.includes('Stopped'));
  const stopMs = performance.now() - stop;
  await application.evaluate(() => globalThis.devFixture.settle());
  assert.deepEqual(errors, []);
  const result = { durationSeconds: (performance.now() - started) / 1000, interactions, stopMs, beforeStop, errors };
  await fs.mkdir('.audit', { recursive: true }); await fs.writeFile('.audit/dev-responsiveness.json', JSON.stringify(result, null, 2));
  await page.screenshot({ path: '.audit/dev-responsiveness.png' });
  console.log('DEV RESPONSIVENESS PASS: three real orchestrator teammates, native encrypted vault and IPC, malformed provider Markdown after 30s, repeated Settings/details clicks, and Stop.');
} finally { await application?.close(); await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 }); }
