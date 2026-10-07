import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { ollamaURL, localProfile } from '../core/ollama.mjs';
import { fixture } from './helpers.mjs';

const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const ndjson = chunks => new Response(new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(new TextEncoder().encode(JSON.stringify(chunk) + '\n')); c.close(); } }), { headers: { 'content-type': 'application/x-ndjson' } });

test('Ollama addresses are plain http(s) origins', () => {
  assert.equal(ollamaURL(' http://127.0.0.1:11434/ '), 'http://127.0.0.1:11434');
  assert.equal(ollamaURL(''), 'http://127.0.0.1:11434');
  for (const bad of ['file:///etc', 'http://user:pw@host:1', 'http://host/api?x=1', 'nonsense']) assert.throws(() => ollamaURL(bad), /Ollama address/);
  assert.equal(localProfile('qwen2.5-coder:32b', { parameter_size: '32.8B' }, ['completion', 'tools']).coding, 7);
  assert.equal(localProfile('llama3.2:3b', {}, []).tools, true);
});

test('Ollama connects without a key, streams answers, and Auto uses it for quick replies', async t => {
  const f = await fixture(t); const seen = [];
  const fetchFn = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null; seen.push({ url, body });
    if (!url.startsWith('http://127.0.0.1:11434')) throw new Error('unexpected ' + url);
    if (url.endsWith('/api/tags')) return json({ models: [{ name: 'qwen3:8b', details: { parameter_size: '8.2B', quantization_level: 'Q4_K_M' } }, { name: 'nomic-embed-text:latest', details: { families: ['nomic-bert'] } }] });
    if (url.endsWith('/api/show')) return json({ capabilities: ['completion', 'tools', 'thinking'] });
    if (url.endsWith('/api/chat')) {
      const last = body.messages.at(-1);
      if (last.role === 'user' && /list/.test(last.content)) return ndjson([{ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'list_files', arguments: { path: '.' } } }] }, done: false }, { done: true, done_reason: 'stop', prompt_eval_count: 30, eval_count: 5 }]);
      return ndjson([{ message: { role: 'assistant', content: 'Hel' }, done: false }, { message: { role: 'assistant', content: 'lo locally' }, done: false }, { message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 50, eval_count: 4 }]);
    }
    return new Response('{}', { status: 404 });
  };
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } });
  await s.start(); t.after(() => s.close());
  await assert.rejects(s.rpc('connectAccount', { provider: 'ollama', key: 'whatever-key-123' }), /address/);
  const result = await s.rpc('connectOllama', { url: 'http://127.0.0.1:11434' });
  assert.deepEqual(result.models.map(m => m.id), ['qwen3:8b'], 'embedding models are left out');
  const state = s.state(); assert.equal(state.accounts.ollama, true);
  assert.deepEqual(state.settings.modelCatalog.ollama[0].capabilities.supportedEfforts, ['none', 'low', 'medium', 'high']);
  assert.equal(state.settings.modelCatalog.ollama[0].capabilities.relativeCost, 0);
  const idle = () => new Promise(resolve => { const check = () => s.state().running.length ? setTimeout(check, 10) : resolve(); check(); });
  const events = []; s.on('event', e => events.push(e));
  const chat = await s.rpc('createChat', { projectId: null });
  await s.rpc('send', { chatId: chat.id, text: 'hi' }); await idle();
  const reply = s.store.chat(chat.id).messages.find(m => m.role === 'assistant');
  assert.equal(reply.text, 'Hello locally'); assert.equal(reply.provider, 'ollama'); assert.deepEqual(reply.tokens, { input: 50, output: 4 });
  const request = seen.find(r => r.url.endsWith('/api/chat')).body;
  assert.equal(request.stream, true); assert.equal(request.think, false, 'quick replies turn thinking off'); assert.equal(request.messages[0].role, 'system');
  assert.ok(events.some(e => e.type === 'stream' && e.usage?.input === 50));
  const texts = []; await s.providers.complete({ provider: 'ollama', model: 'qwen3:8b', system: 's', messages: [{ role: 'user', text: 'hi' }], onText: t => texts.push(t) });
  assert.deepEqual(texts, ['Hel', 'Hello locally']);
  // Tool calls come back with arguments as objects.
  const { calls } = await s.providers.complete({ provider: 'ollama', model: 'qwen3:8b', system: 's', messages: [{ role: 'user', text: 'list files' }], tools: [{ name: 'list_files', description: 'd', schema: { type: 'object' } }], onText: () => {} });
  assert.equal(calls[0].name, 'list_files'); assert.deepEqual(calls[0].args, { path: '.' });
  // Turning Auto off for local models, and disconnecting.
  await s.rpc('updateSettings', { ollamaAuto: false }); assert.equal(s.store.data.settings.ollama.auto, false);
  await s.rpc('disconnectAccount', { provider: 'ollama' }); assert.equal(s.state().accounts.ollama, false);
});
