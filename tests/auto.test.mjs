import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { recordAutoFeedback, learnedBias, needsJudge, judgeModel, judgePrompt } from '../core/auto.mjs';
import { rankModels, normalizeModel } from '../core/models.mjs';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

const model = (provider, id, ratings) => ({ ...normalizeModel(provider, { id, capabilities: ratings }), provider, model: id, selection: `${provider}:${id}` });

test('Auto learns from retries and switches, and lets old evidence fade', () => {
  const settings = {};
  const a = model('openai', 'a', { reasoning: 6, coding: 6, speed: 8, relativeCost: 2 }); const b = model('gemini', 'b', { reasoning: 6, coding: 6, speed: 7, relativeCost: 2 });
  assert.equal(rankModels([a, b], { difficulty: 2, bias: s => learnedBias(settings, 2, s) })[0].selection, 'openai:a');
  recordAutoFeedback(settings, { difficulty: 2, selection: 'openai:a' }, 'retry');
  recordAutoFeedback(settings, { difficulty: 2, selection: 'openai:a' }, 'switch');
  assert.equal(rankModels([a, b], { difficulty: 2, bias: s => learnedBias(settings, 2, s) })[0].selection, 'gemini:b');
  assert.ok(learnedBias(settings, 3, 'openai:a') < 0, 'neighbouring difficulties are affected a little');
  for (let i = 0; i < 40; i++) recordAutoFeedback(settings, { difficulty: 2, selection: 'openai:a' }, 'retry');
  assert.equal(settings.autoLearning['2|openai:a'], -6, 'scores stay bounded');
  recordAutoFeedback(settings, { difficulty: 2, selection: 'openai:a' }, 'nonsense'); assert.equal(settings.autoLearning['2|openai:a'], -6);
});

test('the judge refines borderline prompts and never blocks Auto', async () => {
  assert.equal(needsJudge('hi', { difficulty: 1, signals: ['short message'] }), false);
  assert.equal(needsJudge('Write a full multiplayer framework for my whole game with datastores and a custom networking layer please', { difficulty: 5 }), false);
  assert.equal(needsJudge('Can you look at how my inventory saves and tell me whether it can lose items when players leave?', { difficulty: 3 }), true);
  const cheap = model('ollama', 'tiny', { speed: 9, relativeCost: 0 }); const big = model('anthropic', 'big', { speed: 4, relativeCost: 8 });
  assert.equal(judgeModel([big, cheap]).selection, 'ollama:tiny');
  const providers = reply => ({ complete: async ({ system }) => { assert.match(system, /Rate how demanding/); return typeof reply === 'function' ? reply() : { text: reply, usage: { input_tokens: 80, output_tokens: 20 } }; } });
  assert.deepEqual((await judgePrompt(providers('Sure: {"difficulty": 5, "coding": 3, "reasoning": 2, "design": 0}'), cheap, 'x')).skills, { coding: 3, reasoning: 2, design: 0 });
  assert.equal(await judgePrompt(providers('no idea'), cheap, 'x'), null);
  assert.equal(await judgePrompt(providers(() => { throw new Error('offline'); }), cheap, 'x'), null);
  assert.equal(await judgePrompt(providers(() => new Promise(() => {})), cheap, 'x', { timeout: 30 }), null, 'a slow judge times out');
});

test('a retried Auto answer is remembered, and the judge can move a prompt to a stronger model', async t => {
  const f = await fixture(t); const asked = [];
  const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  const fetchFn = async (url, options) => {
    if (url.includes('/v1beta/models?')) return json({ models: ['gemini-2.5-flash-lite', 'gemini-2.5-pro'].map(id => ({ name: `models/${id}`, displayName: id, supportedGenerationMethods: ['generateContent'] })) });
    const body = JSON.parse(options.body); const id = /models\/([^:]+):/.exec(url)[1];
    const judging = /Rate how demanding/.test(body.systemInstruction?.parts?.[0]?.text || '');
    asked.push({ id, judging });
    return json({ candidates: [{ content: { role: 'model', parts: [{ text: judging ? '{"difficulty": 5, "coding": 3, "reasoning": 3, "design": 0}' : `answer from ${id}` }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
  };
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } });
  await s.start(); t.after(() => s.close());
  await s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-good-test-key-123' });
  const idle = () => new Promise(resolve => { const check = () => s.state().running.length ? setTimeout(check, 10) : resolve(); check(); });
  const chat = await s.rpc('createChat', { projectId: null });
  await s.rpc('send', { chatId: chat.id, text: 'Could you check whether my inventory saving can lose items when players leave the server?' }); await idle();
  assert.deepEqual(asked[0], { id: 'gemini-2.5-flash-lite', judging: true });
  const answer = s.store.chat(chat.id).messages.at(-1);
  assert.equal(answer.model, 'gemini-2.5-pro', 'the judge rated it hard, so Auto used the strongest model');
  assert.equal(answer.auto.difficulty, 5);
  await s.rpc('retryMessage', { chatId: chat.id, messageId: answer.id }); await idle();
  assert.ok(s.store.data.settings.autoLearning['5|gemini:gemini-2.5-pro'] < 0);
  await s.rpc('updateSettings', { resetAutoLearning: true }); assert.deepEqual(s.store.data.settings.autoLearning, {});
});
