import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Providers } from '../core/providers.mjs';
import { fakeVault } from './helpers.mjs';

async function endpoint(t, handler) {
  const server = http.createServer(async (req, res) => { let raw = ''; for await (const chunk of req) raw += chunk; res.setHeader('Content-Type', 'application/json'); handler(req, raw ? JSON.parse(raw) : undefined, res); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`; return new Providers(fakeVault, { origins: { openai: origin, anthropic: origin } });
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
