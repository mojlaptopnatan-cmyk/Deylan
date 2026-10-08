import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chatToMarkdown, exportFileName, renamePattern } from '../core/export.mjs';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

test('a chat exports as readable Markdown', () => {
  const md = chatToMarkdown({ title: 'Shop fix', createdAt: Date.UTC(2026, 9, 8, 10, 0), messages: [
    { role: 'user', text: 'Fix the shop', at: Date.UTC(2026, 9, 8, 10, 1), images: [{ url: 'data:image/png;base64,AAAA' }], edited: true },
    { role: 'assistant', model: 'gpt-5', text: 'Here:\n```lua\nprint("```")\n```', calls: [{ name: 'edit_file' }], at: 1 },
    { role: 'tool', name: 'edit_file', result: { saved: 'Shop.lua', note: '```' }, undo: { kind: 'edited', path: 'Shop.lua', undoneAt: 5 }, at: 2 },
    { role: 'notice', text: 'Stopped.' },
  ] }, { projectName: 'Fighters RNG' });
  assert.match(md, /^# Shop fix\n\n> Project: Fighters RNG {2}\n> Created: 2026-10-08 10:00 UTC/);
  assert.match(md, /## You · 2026-10-08 10:01 UTC \(edited\)\n\nFix the shop\n\n\*1 image attached\*/);
  assert.match(md, /## Deylan \(gpt-5\)/); assert.match(md, /- Requested `edit_file`/);
  assert.match(md, /<summary>edited Shop.lua \(undone\)<\/summary>\n\n````json/, 'fences grow past backticks in the content');
  assert.ok(!md.includes('base64'), 'images are noted, not embedded'); assert.match(md, /> ℹ️ Stopped\./);
  assert.equal(exportFileName('a/b: c?'), 'a b c.md'); assert.equal(exportFileName('CON'), 'CON_.md'); assert.equal(exportFileName('...'), 'Chat.md');
  assert.equal(renamePattern('Shop {n} – {title}', 'old', 1), 'Shop 2 – old'); assert.throws(() => renamePattern('   ', 'x', 0), /1–120/);
});

test('chats can be pinned, moved, renamed and deleted together', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  const chats = [s.store.addChat(f.project.id), s.store.addChat(f.project.id), s.store.addChat(null)];
  chats.forEach((c, i) => { c.title = `Chat ${'abc'[i]}`; });
  const category = await s.rpc('createCategory', { name: 'Shop', projectId: f.project.id });
  const ids = chats.slice(0, 2).map(c => c.id);
  await s.rpc('updateChats', { ids, pinned: true, categoryId: category.id, renamePattern: 'Shop {n}' });
  assert.deepEqual(chats.slice(0, 2).map(c => [c.title, c.pinned, c.categoryId]), [['Shop 1', true, category.id], ['Shop 2', true, category.id]]);
  await assert.rejects(s.rpc('updateChats', { ids: [chats[2].id], categoryId: category.id }), /another sidebar/);
  await s.rpc('updateChat', { id: chats[0].id, pinned: false }); assert.equal(chats[0].pinned, false);
  const md = await s.rpc('chatMarkdown', { id: chats[1].id }); assert.equal(md.fileName, 'Shop 2.md'); assert.match(md.markdown, /^# Shop 2/);
  await s.rpc('removeChats', { ids }); assert.deepEqual(s.state().chats.map(c => c.title), ['Chat c']);
});
