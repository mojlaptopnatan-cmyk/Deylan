import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';
import { normalizeModel } from '../core/models.mjs';

const json = d => ({ text: JSON.stringify(d), calls: [] });
const phase = system => /MYAI_DIRECTOR_([A-Z_]+)/.exec(system)?.[1];

test('a Dev Mode run left in the background: an approval that expires never takes the app down', async t => {
  const f = await fixture(t); const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'test-key-openai'); s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'boss', supportedReasoningEfforts: ['low', 'medium', 'high'], capabilities: { coding: 8, reasoning: 9, tools: true } })] }; s.store.data.settings.models = { openai: 'boss' };
  const project = s.store.project(f.project.id); const chat = s.store.addChat(project.id); chat.team = true;
  s.permissions.expiry = 40;
  const stray = []; const onStray = e => stray.push(e); process.on('unhandledRejection', onStray); process.on('uncaughtException', onStray); t.after(() => { process.off('unhandledRejection', onStray); process.off('uncaughtException', onStray); });
  const task = id => ({ id, role: id, task: `Write ${id}`, dependencies: [], difficulty: 2, access: 'work', toolNames: ['write_file'], acceptance: ['saved'] });
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json({ goal: 'g', architecture: 'a', criteria: ['c'], tasks: [task('a'), task('b')] });
    if (p === 'INTEGRATION') return json({ text: 'Summary' });
    if (p) return json({ passed: true, issues: [] });
    if (o.messages.at(-1).role === 'tool') return { text: 'Could not save: approval expired.', calls: [] };
    // Several actions at once, all waiting on approvals nobody answers.
    return { text: '', calls: [1, 2, 3].map(n => ({ id: `w${n}-${o.system.length}`, name: 'write_file', args: { path: `f${n}.txt`, content: 'x' } })) };
  };
  await s.agent.send(chat.id, 'save some files');
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(stray.map(e => e.message), [], 'no stray errors');
  assert.equal(chat.messages.at(-1).role, 'assistant');
});
