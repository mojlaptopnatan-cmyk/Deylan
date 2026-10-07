import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test('a Gemini account connects with a key, lists its models and answers through Auto', async t => {
  const f = await fixture(t); const seen = [];
  const fetchFn = async (url, options) => {
    seen.push({ url, key: options.headers['x-goog-api-key'], body: options.body ? JSON.parse(options.body) : null });
    if (url.includes('/v1beta/models?')) return options.headers['x-goog-api-key'] === 'AIza-good-test-key-123' ? json({ models: [{ name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] }] }) : new Response(JSON.stringify({ error: { message: 'API key not valid.' } }), { status: 400 });
    return json({ candidates: [{ content: { role: 'model', parts: [{ text: 'Hello from Gemini' }] }, finishReason: 'STOP' }] });
  };
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } });
  await s.start(); t.after(() => s.close());
  await assert.rejects(s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-bad-test-key-999' }), /API key not valid/);
  assert.equal(s.state().accounts.gemini, false);
  await assert.rejects(s.rpc('signInAccount', { provider: 'gemini' }), /API key/);
  await s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-good-test-key-123' });
  const state = s.state();
  assert.equal(state.accounts.gemini, true); assert.deepEqual(state.settings.modelCatalog.gemini.map(m => m.id), ['gemini-2.5-flash', 'gemini-2.5-pro']);
  assert.ok(!JSON.stringify(state).includes('AIza-good-test-key-123'));
  // Auto picks a Gemini model and a low reasoning level for a quick question.
  const chat = await s.rpc('createChat', { projectId: null });
  await s.rpc('updateChat', { id: chat.id, model: 'AUTO' });
  await s.rpc('send', { chatId: chat.id, text: 'hi' });
  await new Promise(resolve => { const check = () => s.state().running.length ? setTimeout(check, 10) : resolve(); check(); });
  const reply = s.store.chat(chat.id).messages.find(m => m.role === 'assistant');
  assert.equal(reply.text, 'Hello from Gemini'); assert.equal(reply.provider, 'gemini');
  const call = seen.find(r => r.url.includes(':streamGenerateContent?alt=sse'));
  assert.equal(call.key, 'AIza-good-test-key-123'); assert.deepEqual(call.body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  await s.rpc('disconnectAccount', { provider: 'gemini' });
  assert.equal(s.state().accounts.gemini, false);
});
