// Native Electron startup/IPC smoke test. Requires a display (Xvfb on Linux).
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(path.resolve(process.env.MYAI_TEST_MODULES || 'package.json'));
const { _electron: electron } = require('playwright');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myai-electron-')); const folder = path.join(directory, 'RobloxProject'); await fs.mkdir(folder); await fs.mkdir(path.join(directory, 'data'));
const application = await electron.launch({ timeout: 20000, executablePath: path.resolve('node_modules/electron/dist/electron'), args: ['--no-sandbox', path.resolve(process.env.MYAI_TEST_APP_ENTRY || '.')], env: { ...process.env, MYAI_TEST_DATA_DIR: path.join(directory, 'data') } });
try {
  const page = await application.firstWindow({ timeout: 15000 }); page.setDefaultTimeout(15000); await page.getByRole('heading', { name: 'What are we working on?' }).waitFor();
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.isVisible())), true, 'The native app window must actually be visible.');
  assert.equal(await page.getByRole('button', { name: 'Chat', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Agent', exact: true }).count(), 0);
  const state = await page.evaluate(() => window.myai.call('state'));
  assert.equal(state.projects.length, 0); assert.equal(state.accounts.openai, false);
  await page.screenshot({ path: path.resolve('../MyAI-UI-Preview.png') });
  await page.getByRole('button', { name: 'AI model', exact: true }).click();
  const menu = page.getByRole('listbox', { name: 'AI model choices' }); await menu.waitFor();
  const bounds = await menu.boundingBox(); const trigger = await page.getByRole('button', { name: 'AI model', exact: true }).boundingBox();
  assert.ok(bounds.y + bounds.height < trigger.y, 'The model menu must open above the prompt bar');
  await page.screenshot({ path: path.resolve('../MyAI-Model-Menu.png') });
  await menu.press('Escape');
  const project = await page.evaluate(folder => window.myai.call('createProject', { name: 'Native IPC project', folder }), folder);
  const chat = await page.evaluate(id => window.myai.call('createChat', { projectId: id }), project.id);
  assert.equal(chat.projectId, project.id);
  await assert.rejects(page.evaluate(() => window.myai.call('arbitrary-execution', {})), /not supported/);
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  await page.screenshot({ path: path.resolve('../MyAI-Electron-Smoke.png') });
  // Saves are batched for a moment, so wait for the write to land.
  const saved = async () => JSON.parse(await fs.readFile(path.join(directory, 'data/workspace.json'), 'utf8').catch(() => '{}')).projects?.[0]?.name;
  for (let i = 0; i < 50 && await saved() !== 'Native IPC project'; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(await saved(), 'Native IPC project');
  console.log('ELECTRON PASS: real window opens, sandboxed preload/IPC work, unknown operations are rejected, projects/chats persist. Tested on Linux, not Windows.');
} finally { await application.close(); await fs.rm(directory, { recursive: true, force: true }); }
