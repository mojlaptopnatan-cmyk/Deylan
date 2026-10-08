import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { normalizeModel } from '../core/models.mjs';
import { cleanImproved, improverInput, IMPROVER_SYSTEM } from '../core/prompt-improver.mjs';
import { fixture } from './helpers.mjs';

test('the improver rewrites the draft as data, keeps mentions, and never sends tools', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') });
  await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'gpt-test' })] }; s.store.data.settings.accountMethods.openai = 'api';
  await s.rpc('addMember', { projectId: f.project.id, presetId: 'scripter' });
  let seen;
  s.providers.complete = async o => { seen = o; return { text: 'Improved prompt: "Make a shop GUI for phones.\n\nDone when: buttons are easy to tap."', usage: { input_tokens: 300, output_tokens: 40 } }; };
  const chat = s.store.addChat(f.project.id);
  const result = await s.rpc('improvePrompt', { chatId: chat.id, text: 'make shop gui work on phone @Kai' });
  assert.equal(result.text, 'Make a shop GUI for phones.\n\nDone when: buttons are easy to tap.\n\n@Kai', 'labels and quotes are stripped; a dropped @mention is kept');
  assert.equal(seen.system, IMPROVER_SYSTEM); assert.deepEqual(seen.tools, []);
  assert.match(seen.messages[0].text, /<draft>\nmake shop gui work on phone @Kai\n<\/draft>/); assert.match(seen.messages[0].text, /Project: Fighters RNG/); assert.match(seen.messages[0].text, /Kai \(Veteran Scripter\)/);
  assert.equal(chat.messages.length, 0, 'improving sends nothing to the chat');
  assert.ok(s.store.data.usage, 'the call is counted in usage');
  await assert.rejects(s.rpc('improvePrompt', { chatId: chat.id, text: '   ' }), /Write a prompt/);
  await s.rpc('updateSettings', { autoImprove: true }); assert.equal(s.store.data.settings.autoImprove, true);
  await assert.rejects(s.rpc('updateSettings', { autoImprove: 'yes' }), /Invalid/);
  assert.match(IMPROVER_SYSTEM, /never answer, solve, plan or start the task/);
});

test('cleaning the improved text', () => {
  assert.equal(cleanImproved('```\nBetter prompt\n```', 'x'), 'Better prompt');
  assert.throws(() => cleanImproved('  ', 'x'), /returned nothing/);
  assert.doesNotMatch(improverInput('hi'), /<workspace>\n/);
});
