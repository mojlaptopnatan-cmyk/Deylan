import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { Store } from '../core/store.mjs';
import { addMemory, memoryPrompt, MEMORY_LIMIT } from '../core/memory.mjs';
import { fixture } from './helpers.mjs';

test('memories dedupe, keep pinned entries past the limit, and fit the prompt budget', () => {
  const list = [];
  const first = addMemory(list, 'Currency is called Gems.'); assert.equal(addMemory(list, 'currency is called gems'), first);
  first.pinned = true;
  for (let i = 0; i < MEMORY_LIMIT + 5; i++) addMemory(list, `Fact ${i}`);
  assert.equal(list.length, MEMORY_LIMIT); assert.ok(list.includes(first), 'pinned memories are never dropped');
  assert.ok(memoryPrompt(list).startsWith('- Currency is called Gems.'));
  assert.ok(memoryPrompt(list, 100).length <= 100);
  assert.throws(() => addMemory(list, 'x'.repeat(600)), /under 500/);
});

test('Deylan remembers across chats in a project, the user can forget, and old notes migrate', async t => {
  const f = await fixture(t);
  f.store.data.projects[0].memory = 'Old note: use Luau types.'; delete f.store.data.projects[0].memories; f.store.flush();
  const migrated = new Store(f.directory); assert.equal(migrated.data.projects[0].memories[0].text, 'Old note: use Luau types.'); migrated.flush();
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456'); s.store.data.settings.models.openai = 'gpt-test';
  s.permissions.setAutoApprove(true);
  const systems = []; let first = true;
  s.providers.complete = async o => { systems.push(o.system); if (first && o.tools.some(t => t.name === 'remember')) { first = false; return { text: '', calls: [{ id: 'm1', name: 'remember', args: { action: 'save', text: 'The shop currency is Gems.' } }] }; } return { text: 'Noted.', calls: [] }; };
  const a = s.store.addChat(f.project.id); a.model = 'openai:gpt-test';
  await s.agent.send(a.id, 'From now on the shop currency is Gems.');
  const memories = s.state().projects[0].memories;
  assert.deepEqual(memories.map(m => [m.text, m.source]), [['The shop currency is Gems.', 'deylan'], ['Old note: use Luau types.', 'user']]);
  assert.equal(a.messages.find(m => m.name === 'remember').result.remembered, 'The shop currency is Gems.');
  // A new chat in the same project starts knowing it; personal chats do not.
  const b = s.store.addChat(f.project.id); b.model = 'openai:gpt-test'; await s.agent.send(b.id, 'What is the currency?');
  assert.match(systems.at(-1), /Project memory[\s\S]*- The shop currency is Gems\./);
  const home = s.store.addChat(null); home.model = 'openai:gpt-test'; await s.agent.send(home.id, 'hi');
  assert.doesNotMatch(systems.at(-1), /Gems/);
  // Settings: add personal memory, pin, edit, forget.
  const personal = await s.rpc('addMemory', { projectId: null, text: 'I like short answers.' });
  await s.rpc('updateMemory', { projectId: null, id: personal.id, pinned: true, text: 'I like short answers with code first.' });
  await s.agent.send(home.id, 'hello again'); assert.match(systems.at(-1), /Personal memory[\s\S]*code first/);
  await s.rpc('removeMemory', { projectId: f.project.id, id: memories[0].id });
  assert.deepEqual(s.state().projects[0].memories.map(m => m.text), ['Old note: use Luau types.']);
  await assert.rejects(s.rpc('removeMemory', { projectId: f.project.id, id: 'nope' }), /no longer exists/);
});
