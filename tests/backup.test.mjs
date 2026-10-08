import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { createBackup, readBackup } from '../core/backup.mjs';
import { fixture } from './helpers.mjs';

test('backups keep the workspace (not secrets) and restore it, saving the current one first', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') });
  await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456');
  await s.rpc('addMember', { projectId: f.project.id, presetId: 'lead' });
  const chat = await s.rpc('createChat', { projectId: f.project.id }); await s.rpc('updateChat', { id: chat.id, title: 'Shop work' });
  await s.rpc('saveCommand', { command: { name: 'balance', prompt: 'Check {input}' } });
  s.store.data.settings.pro = { status: 'active' };
  // An automatic backup was made on start.
  for (let i = 0; i < 50 && !(await s.rpc('listBackups')).some(b => b.name.startsWith('auto-')); i++) await new Promise(r => setTimeout(r, 20));
  assert.ok((await s.rpc('listBackups')).some(b => b.name.startsWith('auto-')));
  assert.equal(await s.backups.automatic(), null, 'one automatic backup a day');
  const buffer = createBackup(s.store.data);
  assert.doesNotMatch(buffer.toString('latin1'), /sk-test-openai/, 'compressed, and without keys');
  const backup = readBackup(buffer);
  assert.equal(backup.data.settings.pro, undefined, 'license state is not in a backup');
  assert.throws(() => readBackup(Buffer.from('nope')), /not a Deylan backup/);
  const data = buffer.toString('base64');
  const preview = await s.rpc('previewBackup', { data });
  assert.deepEqual(preview.projects.map(p => [p.name, p.members]), [['Fighters RNG', 1]]); assert.equal(preview.commands, 1);
  // Change things, then restore.
  await s.rpc('removeChat', { id: chat.id }); await s.rpc('removeCommand', { name: 'balance' });
  const restored = await s.rpc('restoreBackup', { data });
  assert.match(restored.safetyCopy, /^before-restore-\d+\.deylanbackup$/);
  assert.ok(s.state().chats.some(c => c.title === 'Shop work')); assert.deepEqual(s.state().settings.commands.map(c => c.name), ['balance']);
  assert.equal(s.vault.get('openai'), 'sk-test-openai-key-123456', 'keys on this computer are untouched');
  assert.ok(s.state().settings.pro, 'this computer keeps its own license state');
  // The safety copy brings the changed workspace back.
  await s.rpc('restoreBackup', { name: restored.safetyCopy });
  assert.ok(!s.state().chats.some(c => c.title === 'Shop work'));
  // On another computer the folder is missing: point the project at its new place.
  await fs.rm(f.folder, { recursive: true });
  assert.deepEqual(s.state().missingFolders, [f.project.id]);
  const moved = path.join(f.root, 'moved'); await fs.mkdir(moved);
  await s.rpc('relinkProject', { id: f.project.id, folder: moved });
  assert.deepEqual(s.state().missingFolders, []);
  await assert.rejects(s.rpc('restoreBackup', { name: '../../etc/passwd' }), /Unknown backup/);
});
