import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

async function setup(t, calls) {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456'); s.store.data.settings.models.openai = 'gpt-test';
  s.permissions.setAutoApprove(true);
  const chat = s.store.addChat(f.project.id); chat.model = 'openai:gpt-test';
  let step = 0; const seen = [];
  s.providers.complete = async o => { seen.push(o.messages); const next = calls[step++]; return next ? { text: '', calls: [{ id: 'c' + step, name: next[0], args: next[1] }] } : { text: 'Done.', calls: [] }; };
  return { ...f, s, chat, seen };
}
const read = (folder, file) => fs.readFile(path.join(folder, file), 'utf8').catch(e => e.code);

test('file changes from a reply can be undone, newest first, and the model is told', async t => {
  const { s, chat, folder, seen } = await setup(t, [['write_file', { path: 'a.lua', content: 'v2' }], ['write_file', { path: 'new.lua', content: 'fresh' }], ['edit_file', { path: 'a.lua', oldText: 'v2', newText: 'v3' }], ['move_file', { source: 'b.lua', destination: 'moved/b.lua' }], ['delete_file', { path: 'c.lua' }]]);
  await fs.writeFile(path.join(folder, 'a.lua'), 'v1'); await fs.writeFile(path.join(folder, 'b.lua'), 'bee'); await fs.writeFile(path.join(folder, 'c.lua'), 'sea');
  await s.agent.send(chat.id, 'Change the files');
  assert.equal(await read(folder, 'a.lua'), 'v3'); assert.equal(await read(folder, 'moved/b.lua'), 'bee'); assert.equal(await read(folder, 'c.lua'), 'ENOENT');
  const tools = chat.messages.filter(m => m.undo);
  assert.equal(tools.length, 5); assert.ok(!JSON.stringify(seen).includes('__undo') && !JSON.stringify(seen).includes('"undo"'), 'the model never sees undo records');
  const pub = s.state().chats.find(c => c.id === chat.id).messages.find(m => m.undo);
  assert.deepEqual(Object.keys(pub.undo).sort(), ['fromPath', 'kind', 'path', 'undoneAt'], 'no recovery paths in the window');
  const result = await s.rpc('undoChanges', { chatId: chat.id, messageIds: tools.map(m => m.id) });
  assert.equal(result.undone, 5);
  assert.equal(await read(folder, 'a.lua'), 'v1'); assert.equal(await read(folder, 'new.lua'), 'ENOENT'); assert.equal(await read(folder, 'b.lua'), 'bee'); assert.equal(await read(folder, 'moved/b.lua'), 'ENOENT'); assert.equal(await read(folder, 'c.lua'), 'sea');
  assert.match(chat.messages.at(-1).text, /Undid Deylan's file changes/);
  await assert.rejects(s.rpc('undoChanges', { chatId: chat.id, messageIds: tools.map(m => m.id) }), /already undone/);
  // The next prompt carries a note so the model knows the files went back.
  await s.agent.send(chat.id, 'What happened?');
  assert.ok(JSON.stringify(seen.at(-1)).includes('[Deylan note, not from the user] Undid'));
});

test('undo asks before overwriting edits made after Deylan, and keeps them recoverable', async t => {
  const { s, chat, folder } = await setup(t, [['write_file', { path: 'a.lua', content: 'deylan' }]]);
  await fs.writeFile(path.join(folder, 'a.lua'), 'original');
  await s.agent.send(chat.id, 'Edit a.lua');
  await fs.writeFile(path.join(folder, 'a.lua'), 'my own later edit');
  const id = chat.messages.find(m => m.undo).id;
  const first = await s.rpc('undoChanges', { chatId: chat.id, messageIds: [id] });
  assert.equal(first.needsConfirm, true); assert.match(first.message, /changed after Deylan edited it/); assert.equal(await read(folder, 'a.lua'), 'my own later edit');
  await s.rpc('undoChanges', { chatId: chat.id, messageIds: [id], force: true });
  assert.equal(await read(folder, 'a.lua'), 'original');
  const copies = await fs.readdir(s.tools.backups);
  const contents = await Promise.all(copies.filter(f => !f.endsWith('.json')).map(f => fs.readFile(path.join(s.tools.backups, f), 'utf8')));
  assert.ok(contents.includes('my own later edit'), 'the overwritten edit is kept as a recovery copy');
});
