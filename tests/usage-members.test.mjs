import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { usageBreakdown, costOf, usedToday } from '../core/usage.mjs';
import { normalizeModel } from '../core/models.mjs';
import { fixture } from './helpers.mjs';

test('usage is counted per project and member, priced, and limited per day', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') });
  await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'gpt-test' })] };
  s.store.data.settings.accountMethods.openai = 'api'; s.permissions.setAutoApprove(true);
  s.providers.complete = async () => ({ text: 'ok', calls: [], usage: { input_tokens: 1000, output_tokens: 500 } });
  const kai = await s.rpc('addMember', { projectId: f.project.id, presetId: 'scripter' });
  const chat = s.store.addChat(f.project.id); chat.model = 'openai:gpt-test';
  await s.agent.send(chat.id, '@Kai hello');
  await s.agent.send(chat.id, 'plain question');
  const usage = s.store.data.usage;
  assert.equal(usedToday(usage, { projectId: f.project.id }), 3000);
  assert.equal(usedToday(usage, { projectId: f.project.id, memberId: kai.id }), 1500);
  // Prices set by the user give estimated costs per project and member.
  await s.rpc('setModelPrice', { selection: 'openai:gpt-test', input: 2, output: 8 });
  assert.equal(costOf(s.store.data.settings.prices, 'openai:gpt-test', 1e6, 1e6), 10);
  const breakdown = usageBreakdown(usage, s.store.data.settings.prices);
  assert.equal(breakdown.projects[0].cost, (2000 * 2 + 1000 * 8) / 1e6);
  assert.deepEqual(breakdown.members.map(r => [r.memberId, r.input + r.output, r.cost]), [[kai.id, 1500, (1000 * 2 + 500 * 8) / 1e6]]);
  await assert.rejects(s.rpc('setModelPrice', { selection: 'openai:gpt-test', input: -1 }), /price/);
  // Kai's daily limit stops him before the next call; others keep working.
  await s.rpc('updateMember', { projectId: f.project.id, id: kai.id, member: { dailyTokenLimit: 1500 } });
  await s.agent.send(chat.id, '@Kai again');
  assert.match(chat.messages.at(-1).text, /Kai reached their daily limit of 1,500 tokens/);
  await s.agent.send(chat.id, 'someone else');
  assert.equal(chat.messages.at(-1).role, 'assistant');
  // A project limit stops everyone in the project.
  await s.rpc('updateProject', { id: f.project.id, dailyTokenLimit: 4000 });
  await s.agent.send(chat.id, 'one more');
  assert.match(chat.messages.at(-1).text, /Fighters RNG reached its daily limit/);
});
