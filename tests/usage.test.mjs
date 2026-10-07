import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { recordUsage, summarizeUsage, dayKey, dayTotal } from '../core/usage.mjs';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

test('usage is kept per day, model and chat, and warns once past the daily budget', () => {
  const data = { settings: { dailyTokenLimit: 1000 } }; const now = new Date(2026, 9, 7, 12).getTime();
  assert.deepEqual(recordUsage(data, { provider: 'openai', model: 'gpt-a', chatId: 'c1', input: 400, output: 100, at: now }), {});
  assert.deepEqual(recordUsage(data, { provider: 'gemini', model: 'flash', chatId: 'c2', input: 450, output: 100, at: now }), { crossed: { limit: 1000, used: 1050 } });
  assert.deepEqual(recordUsage(data, { provider: 'gemini', model: 'flash', chatId: 'c2', input: 1, output: 1, at: now }), {}, 'only the crossing warns');
  recordUsage(data, { provider: 'openai', model: 'gpt-a', chatId: 'c1', input: 10, output: 5, at: now - 86400000 * 3 });
  assert.deepEqual(recordUsage(data, { provider: 'openai', model: 'gpt-a', input: 0, output: 0, at: now }), {});
  assert.equal(dayTotal(data.usage, dayKey(now)), 1052);
  assert.deepEqual(data.usage.chats.c1, { input: 410, output: 105, calls: 2 });
  const week = summarizeUsage(data.usage, { days: 7, now });
  assert.equal(week.perDay.length, 7); assert.equal(week.perDay.at(-1).input, 851);
  assert.deepEqual(week.total, { input: 861, output: 206, calls: 4 });
  assert.equal(week.models[0].selection, 'gemini:flash');
  assert.equal(summarizeUsage(data.usage, { days: 1, now }).total.calls, 3);
});

test('answers record their tokens in the usage ledger', async t => {
  const f = await fixture(t);
  const fetchFn = async url => url.includes('/v1beta/models?') ? new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] }] }))
    : new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 7 } }), { headers: { 'content-type': 'application/json' } });
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } });
  await s.start(); t.after(() => s.close());
  await s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-good-test-key-123' });
  await s.rpc('updateSettings', { dailyTokenLimit: 100 });
  const events = []; s.on('event', e => events.push(e));
  const chat = await s.rpc('createChat', { projectId: null }); await s.rpc('updateChat', { id: chat.id, model: 'gemini:gemini-2.5-flash' });
  await s.rpc('send', { chatId: chat.id, text: 'hi' });
  await new Promise(resolve => { const check = () => s.state().running.length ? setTimeout(check, 10) : resolve(); check(); });
  assert.deepEqual(s.state().usage.chats[chat.id], { input: 120, output: 7, calls: 1 });
  assert.ok(events.some(e => e.type === 'usage-warning' && e.limit === 100));
  await s.rpc('removeChat', { id: chat.id }); assert.equal(s.state().usage.chats[chat.id], undefined);
  await s.rpc('resetUsage'); assert.deepEqual(s.state().usage, { days: {}, chats: {} });
});
