import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './helpers.mjs';
import { AppService } from '../core/service.mjs';

async function serviceFixture(t) {
  const f = await fixture(t);
  const service = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await service.start(); t.after(() => service.close());
  service.vault.set('openai', 'test-private-openai-key'); service.vault.set('anthropic', 'test-private-claude-key');
  service.store.data.settings.models = { openai: 'gpt-test', anthropic: 'claude-test' };
  const project = service.store.project(f.project.id); const chat = service.store.addChat(project.id); chat.model = 'openai:gpt-test';
  return { ...f, service, project, chat };
}
test('Agent can edit a real file only after approval and gives the model the tool result', async t => {
  const { service, folder, project, chat } = await serviceFixture(t); project.policies.read_project = 'allow';
  let calls = 0; const approvals = [];
  service.on('event', event => { if (event.type === 'permission') { approvals.push(event.category); service.permissions.respond(event.id, 'once'); } });
  service.providers.complete = async ({ messages, tools }) => {
    calls++; if (calls === 1) { assert.ok(tools.some(t => t.name === 'write_file')); return { text: 'Creating the script.', calls: [{ id: 'c1', name: 'write_file', args: { path: 'inventory.luau', content: 'return {equip = true}' } }] }; }
    assert.equal(messages.at(-1).role, 'tool'); assert.equal(messages.at(-1).result.saved, 'inventory.luau'); return { text: 'Saved inventory.luau. This fixture did not run Studio.', calls: [] };
  };
  await service.agent.send(chat.id, 'Create the inventory file'); assert.equal(await fs.readFile(path.join(folder, 'inventory.luau'), 'utf8'), 'return {equip = true}'); assert.deepEqual(approvals, ['write_project']); assert.equal(service.agent.runs.size, 0);
});
test('the unified assistant answers without tool calls and can perform an approved edit in the same conversation', async t => {
  const { service, folder, project, chat } = await serviceFixture(t); project.policies.read_project = 'allow';
  assert.equal(Object.hasOwn(chat, 'mode'), false);
  const approvals = []; service.on('event', event => { if (event.type === 'permission') { approvals.push(event.category); service.permissions.respond(event.id, 'once'); } });
  let count = 0;
  service.providers.complete = async ({ tools, messages }) => {
    assert.ok(tools.some(tool => tool.name === 'write_file'));
    if (++count === 1) return { text: 'Inventory stores the units you own.', calls: [] };
    if (count === 2) return { text: 'Creating it.', calls: [{ id: 'unified-edit', name: 'write_file', args: { path: 'inventory.luau', content: 'return {}' } }] };
    assert.equal(messages.at(-1).role, 'tool'); return { text: 'Saved.', calls: [] };
  };
  await service.agent.send(chat.id, 'Explain inventory.'); assert.equal(chat.messages.at(-1).text, 'Inventory stores the units you own.'); assert.deepEqual(approvals, []); await assert.rejects(fs.stat(path.join(folder, 'inventory.luau')), /ENOENT/);
  await service.agent.send(chat.id, 'Now create the inventory file.'); assert.equal(await fs.readFile(path.join(folder, 'inventory.luau'), 'utf8'), 'return {}'); assert.deepEqual(approvals, ['write_project']);
});
test('existing chats retain history and settings when their old Chat/Agent distinction is removed', async t => {
  const { service, directory, chat } = await serviceFixture(t);
  chat.mode = 'CHAT'; chat.messages.push({ id: 'old-user', role: 'user', text: 'Keep this history.' }); chat.effort = 'default'; service.store.flush();
  const { Store } = await import('../core/store.mjs'); const migrated = new Store(directory);
  assert.equal(Object.hasOwn(migrated.chat(chat.id), 'mode'), false); assert.equal(migrated.chat(chat.id).messages[0].text, 'Keep this history.'); assert.equal(migrated.chat(chat.id).model, chat.model); assert.equal(migrated.chat(chat.id).effort, 'default');
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(path.join(directory, 'workspace.json'), 'utf8')).chats[0], 'mode'), false);
  await assert.rejects(service.rpc('updateChat', { id: chat.id, mode: 'CHAT', model: 'AUTO' }), /unified assistant/); assert.equal(chat.model, 'openai:gpt-test');
});
test('denied actions are returned as errors and do not execute', async t => {
  const { service, folder, project, chat } = await serviceFixture(t); project.policies.read_project = 'allow'; let calls = 0;
  service.on('event', event => { if (event.type === 'permission') service.permissions.respond(event.id, 'deny'); });
  service.providers.complete = async () => ++calls === 1 ? { text: '', calls: [{ id: 'c1', name: 'write_file', args: { path: 'denied.lua', content: 'no' } }] } : { text: 'The action was denied.', calls: [] };
  await service.agent.send(chat.id, 'Edit a file'); await assert.rejects(fs.stat(path.join(folder, 'denied.lua')), /ENOENT/); assert.match(chat.messages.find(m => m.role === 'tool').result.error, /denied/);
});
test('stopping at an approval repairs unanswered calls so the conversation can continue', async t => {
  const { service, folder, project, chat } = await serviceFixture(t); project.policies.read_project = 'allow';
  service.on('event', event => { if (event.type === 'permission') service.agent.stop(chat.id); });
  service.providers.complete = async () => ({ text: '', calls: [{ id: 'c1', name: 'write_file', args: { path: 'cancelled.lua', content: 'no' } }] });
  await service.agent.send(chat.id, 'Edit a file'); await assert.rejects(fs.stat(path.join(folder, 'cancelled.lua')), /ENOENT/); assert.equal(service.permissions.pending.size, 0); assert.match(chat.messages.find(m => m.role === 'tool').result.error, /interrupted/);
  service.providers.complete = async ({ messages }) => { assert.ok(messages.some(m => m.role === 'tool' && m.callId === 'c1')); return { text: 'Continued safely', calls: [] }; };
  await service.agent.send(chat.id, 'Continue with an explanation'); assert.equal(chat.messages.at(-1).text, 'Continued safely');
});
test('Settings cannot grant persistent permissions for commands or accept arbitrary RPC methods', async t => {
  const { service } = await serviceFixture(t); await assert.rejects(service.rpc('updateSettings', { policies: { command: 'allow' } }), /always requires/); await assert.rejects(service.rpc('readArbitraryFile', { path: '/etc/passwd' }), /not supported/);
});
