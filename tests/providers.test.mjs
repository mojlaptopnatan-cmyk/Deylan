import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Providers } from '../core/providers.mjs';
import { fakeVault } from './helpers.mjs';

async function endpoint(t, handler) {
  const server = http.createServer(async (req, res) => { let raw = ''; for await (const chunk of req) raw += chunk; res.setHeader('Content-Type', 'application/json'); handler(req, raw ? JSON.parse(raw) : undefined, res); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`; return new Providers(fakeVault, { origins: { openai: origin, anthropic: origin, gemini: origin } });
}
test('OpenAI Responses protocol preserves function calls, outputs, and reasoning items', async t => {
  const providers = await endpoint(t, (req, body, res) => {
    assert.equal(req.url, '/v1/responses'); assert.equal(req.headers.authorization, 'Bearer test-private-api-key'); assert.equal(body.store, false);
    assert.equal(body.tools[0].strict, false); assert.equal(body.parallel_tool_calls, false);
    assert.ok(body.input.some(x => x.type === 'function_call_output' && x.call_id === 'call_1'));
    assert.ok(body.input.some(x => x.type === 'reasoning'));
    res.end(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Fixed' }] }], usage: { input_tokens: 20 } }));
  });
  const result = await providers.complete({ provider: 'openai', model: 'gpt-test', system: 'instructions', messages: [{ role: 'user', text: 'Fix it' }, { role: 'assistant', openaiOutput: [{ type: 'reasoning', id: 'r1', summary: [] }, { type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{}' }] }, { role: 'tool', callId: 'call_1', result: { text: 'source' } }], tools: [{ name: 'read_file', description: 'Read', schema: { type: 'object' } }] }); assert.equal(result.text, 'Fixed');
});
test('Anthropic protocol merges tool results and decodes tool-use blocks', async t => {
  const providers = await endpoint(t, (req, body, res) => {
    assert.equal(req.headers['anthropic-version'], '2023-06-01'); assert.equal(req.headers['x-api-key'], 'test-private-api-key');
    const last = body.messages.at(-1); assert.equal(last.role, 'user'); assert.equal(last.content.length, 2); assert.equal(last.content[0].type, 'tool_result');
    res.end(JSON.stringify({ content: [{ type: 'text', text: 'Inspecting' }, { type: 'tool_use', id: 'call_3', name: 'search_files', input: { query: 'equip' } }], stop_reason: 'tool_use' }));
  });
  const result = await providers.complete({ provider: 'anthropic', model: 'claude-test', system: 'instructions', messages: [{ role: 'user', text: 'Fix it' }, { role: 'assistant', calls: [{ id: 'c1', name: 'read_file', args: {} }, { id: 'c2', name: 'read_file', args: {} }] }, { role: 'tool', callId: 'c1', result: { text: 'one' } }, { role: 'tool', callId: 'c2', result: { error: 'denied' } }] }); assert.equal(result.calls[0].args.query, 'equip');
});
test('provider error messages redact keys, and malformed tool arguments execute nothing', async t => {
  const providers = await endpoint(t, (_req, _body, res) => { res.writeHead(401); res.end(JSON.stringify({ error: { message: 'Bad test-private-api-key' } })); });
  await assert.rejects(providers.models('openai'), error => !error.message.includes('test-private-api-key') && error.message.includes('401'));
  const malformed = new Providers(fakeVault, { fetchFn: async () => ({ ok: true, json: async () => ({ output: [{ type: 'function_call', call_id: 'c', name: 'delete_file', arguments: 'not json' }] }) }) });
  await assert.rejects(malformed.complete({ provider: 'openai', model: 'gpt-test', messages: [], system: '' }), /No tool was executed/);
});
test('OpenAI model discovery filters non-chat endpoints; Anthropic follows pagination', async t => {
  const providers = await endpoint(t, (req, _body, res) => {
    if (req.headers.authorization) return res.end(JSON.stringify({ data: [{ id: 'gpt-test' }, { id: 'text-embedding-test' }] }));
    if (req.url.includes('after_id')) return res.end(JSON.stringify({ data: [{ id: 'claude-two', display_name: 'Claude Two' }], has_more: false }));
    res.end(JSON.stringify({ data: [{ id: 'claude-one' }], has_more: true, last_id: 'claude-one' }));
  });
  assert.deepEqual((await providers.models('openai')).map(m => m.id), ['gpt-test']); assert.equal((await providers.models('anthropic')).length, 2);
});
test('effort selections reach OpenAI reasoning and Claude output_config/adaptive thinking; unsupported values are rejected', async t => {
  const seen = []; const p = await endpoint(t, (req, body, res) => { seen.push(body); res.end(JSON.stringify(req.headers.authorization ? { output: [] } : { content: [] })); });
  const base = { messages: [{ role: 'user', text: 'Reason about this' }], system: 'Answer accurately' };
  await p.complete({ ...base, provider: 'openai', model: 'gpt-6.1-sol', effort: 'high' }); assert.deepEqual(seen[0].reasoning, { effort: 'high' });
  await p.complete({ ...base, provider: 'anthropic', model: 'claude-sonnet-4-6', effort: 'max' }); assert.deepEqual(seen[1].output_config, { effort: 'max' }); assert.deepEqual(seen[1].thinking, { type: 'adaptive' });
  await p.complete({ ...base, provider: 'anthropic', model: 'claude-haiku-4-5', effort: 'thinking', maxTokens: 5000 }); assert.deepEqual(seen[2].thinking, { type: 'enabled', budget_tokens: 4096 });
  await assert.rejects(p.complete({ ...base, provider: 'openai', model: 'gpt-6.1-sol', effort: 'none' }), /not support/);
  await assert.rejects(p.complete({ ...base, provider: 'anthropic', model: 'claude-sonnet-4-6', effort: 'xhigh' }), /not support/);
  await assert.rejects(p.complete({ ...base, provider: 'anthropic', model: 'claude-haiku-4-5', effort: 'thinking', maxTokens: 512 }), /1,025/); assert.equal(seen.length, 3);
});

test('Gemini lists chat models only and maps their reasoning levels', async t => {
  const providers = await endpoint(t, (req, body, res) => {
    assert.equal(req.headers['x-goog-api-key'], 'test-private-api-key'); assert.match(req.url, /^\/v1beta\/models\?pageSize=1000/);
    res.end(JSON.stringify({ models: [
      { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1048576, thinking: true },
      { name: 'models/gemini-3-flash-preview', displayName: 'Gemini 3 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/imagen-4.0', supportedGenerationMethods: ['predict'] },
    ] }));
  });
  const models = await providers.models('gemini');
  assert.deepEqual(models.map(m => m.id), ['gemini-2.5-pro', 'gemini-3-flash-preview']);
  assert.equal(models[0].label, 'Gemini 2.5 Pro'); assert.equal(models[0].capabilities.contextWindow, 1048576);
  assert.deepEqual(models[0].capabilities.supportedEfforts, ['low', 'medium', 'high']);
  assert.deepEqual(models[1].capabilities.supportedEfforts, ['minimal', 'low', 'medium', 'high']);
  assert.equal(models[1].capabilities.vision, true); assert.ok(models[1].capabilities.coding > 0);
});

test('Gemini protocol sends tools, images and thinking, and returns calls with their content for the next turn', async t => {
  const requests = [];
  const providers = await endpoint(t, (req, body, res) => {
    requests.push({ url: req.url, body });
    if (requests.length === 1) return res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'thinking…', thought: true }, { text: 'Reading it.' }, { functionCall: { id: 'fc1', name: 'read_file', args: { path: 'a.lua' } }, thoughtSignature: 'sig' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 } }));
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Done' }] }, finishReason: 'STOP' }] }));
  });
  const tools = [{ name: 'read_file', description: 'Read', schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false } }];
  const first = await providers.complete({ provider: 'gemini', model: 'gemini-3-pro-preview', system: 'Be Deylan', effort: 'high', tools, messages: [{ role: 'user', text: 'Look', images: [{ url: 'data:image/png;base64,AAAA' }] }] });
  const sent = requests[0];
  assert.equal(sent.url, '/v1beta/models/gemini-3-pro-preview:generateContent');
  assert.deepEqual(sent.body.systemInstruction, { parts: [{ text: 'Be Deylan' }] });
  assert.deepEqual(sent.body.contents[0].parts[1], { inlineData: { mimeType: 'image/png', data: 'AAAA' } });
  assert.deepEqual(sent.body.tools[0].functionDeclarations[0].parametersJsonSchema, tools[0].schema);
  assert.deepEqual(sent.body.generationConfig.thinkingConfig, { thinkingLevel: 'high' });
  assert.equal(first.text, 'Reading it.'); assert.deepEqual(first.calls.map(c => [c.id, c.name, c.args.path]), [['fc1', 'read_file', 'a.lua']]);
  assert.deepEqual(first.usage, { input_tokens: 10, output_tokens: 8 });
  // Next turn: the model's own parts (with the thought signature) and the function response.
  await providers.complete({ provider: 'gemini', model: 'gemini-3-pro-preview', system: 'Be Deylan', tools, messages: [{ role: 'user', text: 'Look' }, { role: 'assistant', ...first }, { role: 'tool', name: 'read_file', callId: 'fc1', geminiCallId: 'fc1', result: { content: 'x = 1' } }] });
  const second = requests[1].body.contents;
  assert.equal(second[1].role, 'model'); assert.equal(second[1].parts.at(-1).thoughtSignature, 'sig');
  assert.deepEqual(second[2], { role: 'user', parts: [{ functionResponse: { name: 'read_file', id: 'fc1', response: { result: { content: 'x = 1' } } } }] });
  assert.equal(requests[1].body.generationConfig.thinkingConfig, undefined);
  await assert.rejects(providers.complete({ provider: 'gemini', model: 'gemini-3-pro-preview', messages: [{ role: 'user', text: 'x' }], effort: 'medium' }), /does not support/);
});

test('Gemini 2.5 effort maps to a thinking budget', async () => {
  const { geminiThinking } = await import('../core/models.mjs');
  assert.deepEqual(geminiThinking('gemini-2.5-flash', 'none'), { thinkingBudget: 0 });
  assert.deepEqual(geminiThinking('gemini-2.5-pro', 'low'), { thinkingBudget: 1024 });
  assert.equal(geminiThinking('gemini-2.5-pro', 'default'), null);
});
