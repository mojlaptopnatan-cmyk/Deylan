import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';
import { normalizeModel } from '../core/models.mjs';


test('a Dev Mode run left in the background: an approval that expires never takes the app down', async t => {
  const f = await fixture(t); const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'test-key-openai'); s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'boss', supportedReasoningEfforts: ['low', 'medium', 'high'], capabilities: { coding: 8, reasoning: 9, tools: true } })] }; s.store.data.settings.models = { openai: 'boss' };
  const project = s.store.project(f.project.id); const chat = s.store.addChat(project.id); chat.team = true;
  s.permissions.expiry = 40;
  const stray = []; const onStray = e => stray.push(e); process.on('unhandledRejection', onStray); process.on('uncaughtException', onStray); t.after(() => { process.off('unhandledRejection', onStray); process.off('uncaughtException', onStray); });
  s.providers.complete = async o => {
    if (/MYAI_DEV_LEAD/.test(o.system) && o.messages.at(-1).role !== 'tool') return { text: '', calls: [{ id: 'd', name: 'delegate', args: { tasks: [{ to: 'A', task: 'Save files' }, { to: 'B', task: 'Save files' }] } }] };
    if (/MYAI_DEV_LEAD/.test(o.system)) return { text: 'Summary', calls: [] };
    if (o.messages.at(-1).role === 'tool') return { text: 'Could not save: approval expired.', calls: [] };
    // Several actions at once, all waiting on approvals nobody answers.
    return { text: '', calls: [1, 2, 3].map(n => ({ id: `w${n}-${o.system.length}`, name: 'write_file', args: { path: `f${n}.txt`, content: 'x' } })) };
  };
  await s.agent.send(chat.id, 'save some files');
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(stray.map(e => e.message), [], 'no stray errors');
  assert.equal(chat.messages.at(-1).role, 'assistant');
});
