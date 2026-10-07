import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { forkPrompt, switchVersion, branchChat, promptIndex } from '../core/history.mjs';
import { publicChat } from '../core/orchestrator.mjs';
import { compactConversation } from '../core/context.mjs';
import { fixture } from './helpers.mjs';

const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const chatOf = () => ({ id: 'c', title: 'Chat', summary: '', summarizedCount: 0, messages: [
  { id: 'u1', role: 'user', text: 'first', at: 1 }, { id: 'a1', role: 'assistant', text: 'one', model: 'm1', at: 2 },
  { id: 'u2', role: 'user', text: 'second', at: 3 }, { id: 'a2', role: 'assistant', text: 'two', model: 'm1', at: 4 },
] });

test('retrying keeps the earlier answer as a version, and switching restores it', () => {
  const chat = chatOf();
  assert.equal(promptIndex(chat, 'a2'), 2);
  forkPrompt(chat, 2);
  assert.deepEqual(chat.messages.map(m => m.id), ['u1', 'a1', 'u2']);
  chat.messages.push({ id: 'a3', role: 'assistant', text: 'two again', model: 'm2' });
  const prompt = chat.messages[2];
  assert.equal(prompt.versions.length, 2); assert.equal(prompt.activeVersion, 1);
  switchVersion(chat, 'u2', 0);
  assert.deepEqual(chat.messages.map(m => m.text), ['first', 'one', 'second', 'two']);
  switchVersion(chat, 'u2', 1);
  assert.deepEqual(chat.messages.map(m => m.text), ['first', 'one', 'second', 'two again']);
  // An edit replaces the prompt text; the old text comes back with its version.
  forkPrompt(chat, 2, { text: 'second, edited' });
  assert.equal(chat.messages.at(-1).text, 'second, edited'); assert.equal(prompt.versions.length, 3);
  switchVersion(chat, 'u2', 0);
  assert.equal(chat.messages[2].text, 'second'); assert.equal(chat.messages.at(-1).text, 'two');
  // Models and the renderer never see stored versions.
  assert.ok(!JSON.stringify(compactConversation(chat, 100000)).includes('two again'));
  const pub = publicChat(chat).messages[2];
  assert.deepEqual(pub.versions, { count: 3, active: 0, labels: ['m1', 'm2', null] });
  assert.ok(chat.messages[2].versions[0].tail === null);
  // Branching copies the conversation up to a message into a new chat.
  const branch = branchChat(chat, 'a1');
  assert.notEqual(branch.id, chat.id); assert.equal(branch.messages.length, 2); assert.match(branch.title, /branch/);
  assert.throws(() => switchVersion(chat, 'u2', 7), /does not exist/);
});

test('edit, retry with another model, switch and branch through the service', async t => {
  const f = await fixture(t); let n = 0;
  const fetchFn = async url => {
    if (url.includes('/v1beta/models?')) return json({ models: [{ name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] }] });
    const model = /models\/([^:]+):/.exec(url)[1];
    return json({ candidates: [{ content: { role: 'model', parts: [{ text: `answer ${++n} from ${model}` }] }, finishReason: 'STOP' }] });
  };
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } });
  await s.start(); t.after(() => s.close());
  await s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-good-test-key-123' });
  const idle = () => new Promise(resolve => { const check = () => s.state().running.length ? setTimeout(check, 10) : resolve(); check(); });
  const chat = await s.rpc('createChat', { projectId: null });
  await s.rpc('updateChat', { id: chat.id, model: 'gemini:gemini-2.5-flash' });
  await s.rpc('send', { chatId: chat.id, text: 'hello' }); await idle();
  const stored = () => s.store.chat(chat.id);
  const answer = stored().messages.find(m => m.role === 'assistant');
  assert.equal(answer.text, 'answer 1 from gemini-2.5-flash');
  await s.rpc('retryMessage', { chatId: chat.id, messageId: answer.id, model: 'gemini:gemini-2.5-pro' }); await idle();
  assert.deepEqual(stored().messages.map(m => m.text), ['hello', 'answer 2 from gemini-2.5-pro']);
  assert.equal(stored().model, 'gemini:gemini-2.5-flash', 'a one-off retry does not change the chat model');
  const prompt = stored().messages[0];
  await s.rpc('editMessage', { chatId: chat.id, messageId: prompt.id, text: 'hello again' }); await idle();
  assert.deepEqual(stored().messages.map(m => m.text), ['hello again', 'answer 3 from gemini-2.5-flash']);
  const pub = s.state().chats.find(c => c.id === chat.id).messages[0];
  assert.equal(pub.versions.count, 3); assert.equal(pub.edited, true);
  await s.rpc('switchVersion', { chatId: chat.id, messageId: prompt.id, index: 1 });
  assert.deepEqual(stored().messages.map(m => m.text), ['hello', 'answer 2 from gemini-2.5-pro']);
  const branch = await s.rpc('branchChat', { chatId: chat.id, messageId: stored().messages[1].id });
  assert.deepEqual(s.store.chat(branch.id).messages.map(m => m.text), ['hello', 'answer 2 from gemini-2.5-pro']);
  assert.equal(s.store.chat(branch.id).messages[0].versions, undefined);
});
