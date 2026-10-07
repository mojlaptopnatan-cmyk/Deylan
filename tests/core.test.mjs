import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './helpers.mjs';
import { Store } from '../core/store.mjs';
import { Vault } from '../core/vault.mjs';
import { Permissions } from '../core/permissions.mjs';
import { Tools } from '../core/tools.mjs';
import { ContextIndex, compactConversation } from '../core/context.mjs';
import { runProcess, commandSpec } from '../core/process.mjs';
import { routeModel } from '../core/agent.mjs';

test('projects and chat history persist without a Git repository', async t => {
  const { directory, store, project } = await fixture(t); const chat = store.addChat(project.id);
  chat.messages.push({ role: 'user', text: 'Fix equipping' }); project.instructions = 'Use Luau'; store.save(); store.flush();
  const reopened = new Store(directory); assert.equal(reopened.project(project.id).instructions, 'Use Luau'); assert.equal(reopened.chat(chat.id).messages[0].text, 'Fix equipping');
});
test('API keys are encrypted on disk, removable, and unavailable without OS protection', async t => {
  const { directory, vault } = await fixture(t); const key = 'test-private-openai-key'; vault.set('openai', key);
  assert.equal(vault.get('openai'), key); assert.equal((await fs.readFile(vault.file, 'utf8')).includes(key), false); assert.equal(vault.redact(`Oops ${key}`), 'Oops [API key removed]');
  vault.remove('openai'); assert.equal(vault.status().openai, false);
  const unavailable = new Vault(directory, { isEncryptionAvailable: () => false }); assert.throws(() => unavailable.set('openai', key), /No key was saved/);
});
test('denial prevents execution; commands cannot gain persistent grants', async t => {
  const { store, project } = await fixture(t); let event;
  const permissions = new Permissions(store, value => { if (value.type === 'permission') event = value; });
  const denied = permissions.request(project.id, 'write_project', { path: 'game.lua' }); permissions.respond(event.id, 'deny'); await assert.rejects(denied, /denied/);
  const command = permissions.request(project.id, 'command', { command: 'Remove-Item' }); assert.equal(event.alwaysAsk, true);
  assert.throws(() => permissions.respond(event.id, 'always'), /every time/); permissions.respond(event.id, 'once'); await command;
  const read = permissions.request(project.id, 'read_project', {}); permissions.respond(event.id, 'project'); await read;
  await permissions.request(project.id, 'read_project', {}); assert.equal(project.policies.read_project, 'allow'); permissions.close();
});
test('cancelling a pending approval removes it without performing an action', async t => {
  const { store, project } = await fixture(t); const events = []; const permissions = new Permissions(store, e => events.push(e)); const controller = new AbortController();
  const waiting = permissions.request(project.id, 'delete', {}, controller.signal); controller.abort(); await assert.rejects(waiting, /cancelled/); assert.equal(permissions.pending.size, 0); assert.equal(events.at(-1).type, 'permission-closed');
});
async function toolFixture(t) {
  const f = await fixture(t); const approvals = [];
  const permissions = { request: async (_id, category, details) => { approvals.push({ category, details }); } };
  const tools = new Tools({ ...f, permissions, index: new ContextIndex(), mcp: new Map(), bridge: {}, desktop: {}, servers: {} });
  return { ...f, tools, approvals };
}
test('invalid network methods and hidden tool arguments are rejected before approval', async t => {
  const { project, tools, approvals } = await toolFixture(t);
  await assert.rejects(tools.run('http_request', { url: 'http://127.0.0.1', method: 'DELETE' }, { project }), /Unsupported/);
  await assert.rejects(tools.run('write_file', { path: 'bad.lua', content: 'bad', overridePermissions: true }, { project }), /Unknown/);
  assert.equal(approvals.length, 0);
});
test('file tools back up edits, reject ambiguous replacements, and never overwrite moves', async t => {
  const { folder, project, tools } = await toolFixture(t);
  await fs.writeFile(path.join(folder, 'combat.lua'), 'local damage = 10\n');
  const edited = await tools.run('edit_file', { path: 'combat.lua', oldText: '10', newText: '12' }, { project });
  assert.equal(await fs.readFile(path.join(folder, 'combat.lua'), 'utf8'), 'local damage = 12\n'); assert.equal(await fs.readFile(edited.recovery, 'utf8'), 'local damage = 10\n');
  await fs.writeFile(path.join(folder, 'repeat.lua'), 'hit hit'); await assert.rejects(tools.run('edit_file', { path: 'repeat.lua', oldText: 'hit', newText: 'miss' }, { project }), /exactly once/);
  await fs.writeFile(path.join(folder, 'existing.lua'), 'preserve'); await assert.rejects(tools.run('move_file', { source: 'combat.lua', destination: 'existing.lua' }, { project }), /EEXIST/); assert.equal(await fs.readFile(path.join(folder, 'existing.lua'), 'utf8'), 'preserve');
});
test('symlink escapes require an outside-project approval and private credentials remain blocked', async t => {
  const { root, folder, project, tools, approvals, directory } = await toolFixture(t);
  await fs.mkdir(path.join(root, 'outside')); await fs.symlink(path.join(root, 'outside'), path.join(folder, 'link'), 'junction');
  const target = await tools.file(project, 'link/new.lua'); assert.equal(target, path.join(await fs.realpath(path.join(root, 'outside')), 'new.lua')); assert.equal(approvals.at(-1).category, 'outside_project');
  await assert.rejects(tools.file(project, '.env'), /Credential/); await assert.rejects(tools.file(project, path.join(directory, 'workspace.json')), /private/);
});
test('project and app-data aliases use canonical file boundaries', async t => {
  const { root, folder, project, tools, approvals, directory } = await toolFixture(t);
  const projectAlias = path.join(root, 'project-alias'), dataAlias = path.join(root, 'data-alias');
  await fs.symlink(folder, projectAlias, 'junction'); await fs.symlink(directory, dataAlias, 'junction');
  assert.equal(await tools.file({ ...project, folder: projectAlias }, 'new.lua'), path.join(await fs.realpath(folder), 'new.lua'));
  assert.equal(approvals.length, 0, 'An alias of the project must not need outside-project approval');
  await assert.rejects(tools.file(project, path.join(dataAlias, 'workspace.json')), /private/);
});
test('deletion preserves a recovery copy and rejects folders', async t => {
  const { folder, project, tools } = await toolFixture(t); await fs.writeFile(path.join(folder, 'old.lua'), 'old');
  const result = await tools.run('delete_file', { path: 'old.lua' }, { project }); assert.equal(await fs.readFile(result.recovery, 'utf8'), 'old'); await assert.rejects(fs.stat(path.join(folder, 'old.lua')), /ENOENT/);
  await fs.mkdir(path.join(folder, 'systems')); await assert.rejects(tools.run('delete_file', { path: 'systems' }, { project }), /files only/);
});
test('local indexing finds Luau context and excludes credentials and linked folders', async t => {
  const { folder, project } = await fixture(t); await fs.writeFile(path.join(folder, 'inventory.luau'), 'local function equipUnit(id)\n return id\nend'); await fs.writeFile(path.join(folder, '.env'), 'equipUnit=secret');
  const index = new ContextIndex(); const result = await index.index(project); assert.equal(result.files, 1); assert.equal(index.search(project, 'equipUnit')[0].file, 'inventory.luau'); assert.match(index.search(project, 'equipUnit')[0].excerpt, /1: local/);
});
test('compaction retains complete tool turns, including screenshot followups', () => {
  const old = [{ role: 'user', text: 'old'.repeat(1000) }, { role: 'assistant', text: 'old answer' }];
  const current = [{ role: 'user', text: 'new task' }, { role: 'assistant', calls: [{ id: 'c' }] }, { role: 'tool', callId: 'c', result: {} }, { role: 'user', toolCapture: true, text: 'screenshot', images: [{ url: 'image'.repeat(1000) }] }, { role: 'assistant', text: 'inspect image' }];
  const chat = { messages: [...old, ...current], summary: '', summarizedCount: 0 }; const kept = compactConversation(chat, 500); assert.deepEqual(kept, current); assert.match(chat.summary, /old/);
});
test('process runner captures output and stops a timed out child', async () => {
  const result = await runProcess(process.execPath, ['-e', 'console.log("ran")']); assert.equal(result.exitCode, 0); assert.match(result.stdout, /ran/);
  await assert.rejects(runProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeout: 30 }), /timed out/);
  assert.throws(() => commandSpec('npx', ['package;fine', '&echo secret'], 'win32'), /shell syntax/);
  assert.equal(commandSpec('python.exe', ['-c', 'print("safe")'], 'win32').command, 'python.exe');
});
test('manual routing preserves the selected provider/model and cannot bypass account connection', () => {
  const settings = {};
  assert.equal(routeModel('openai:gpt-test', '', settings, { openai: true }).model, 'gpt-test');
  assert.throws(() => routeModel('AUTO', '', settings, { openai: true }), /picks a model for each prompt/);
  assert.throws(() => routeModel('openai:gpt-test', '', settings, { openai: false }), /Connect/);
});
test('chat categories group chats per sidebar, move chats, reorder, and release chats when removed', async t => {
  const { directory, store, project } = await fixture(t);
  const { AppService } = await import('../core/service.mjs');
  const { testCrypto } = await import('./helpers.mjs');
  const s = new AppService({ directory, crypto: testCrypto(), desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  const gameplay = await s.rpc('createCategory', { name: 'Gameplay', projectId: project.id });
  const ui = await s.rpc('createCategory', { name: 'UI', projectId: project.id });
  const home = await s.rpc('createCategory', { name: 'Notes' });
  const chat = await s.rpc('createChat', { projectId: project.id, categoryId: gameplay.id });
  assert.equal(chat.categoryId, gameplay.id);
  await assert.rejects(s.rpc('updateChat', { id: chat.id, categoryId: home.id }), /another sidebar/);
  assert.equal((await s.rpc('updateChat', { id: chat.id, categoryId: ui.id })).categoryId, ui.id);
  await s.rpc('updateCategory', { id: ui.id, position: 0, collapsed: true, name: 'Interface' });
  const ordered = s.state().chatCategories.filter(c => c.projectId === project.id);
  assert.deepEqual(ordered.map(c => c.name), ['Interface', 'Gameplay']); assert.equal(ordered[0].collapsed, true);
  await s.rpc('removeCategory', { id: ui.id });
  assert.equal(s.store.chat(chat.id).categoryId, null);
  await assert.rejects(s.rpc('createCategory', { name: ' ' }), /name/);
  await s.rpc('removeProject', { id: project.id });
  assert.deepEqual(s.state().chatCategories.map(c => c.name), ['Notes']);
});

test('bursts of saves become one compact write, and flush writes immediately', async t => {
  const { directory, store } = await fixture(t); const file = path.join(directory, 'workspace.json');
  const before = (await fs.stat(file)).mtimeMs; const chat = store.addChat(null);
  for (let i = 0; i < 200; i++) { chat.messages.push({ role: 'user', text: `m${i}` }); store.save(); }
  assert.equal((await fs.stat(file)).mtimeMs, before, 'nothing is written while changes keep coming');
  await new Promise(r => setTimeout(r, 400));
  const written = await fs.readFile(file, 'utf8');
  assert.equal(JSON.parse(written).chats[0].messages.length, 200); assert.ok(!written.includes('\n  '), 'compact JSON');
  chat.title = 'Now'; store.save(); store.flush(); assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).chats[0].title, 'Now');
});
