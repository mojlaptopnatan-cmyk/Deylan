import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Providers } from '../core/providers.mjs';
import { partialJSONText, usageTokens } from '../core/streaming.mjs';
import { fakeVault } from './helpers.mjs';

async function sseServer(t, handler) {
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of handler(req, JSON.parse(raw || '{}'))) { res.write(`data: ${JSON.stringify(event)}\n\n`); await new Promise(r => setTimeout(r, 2)); }
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return new Providers(fakeVault, { origins: { openai: origin, anthropic: origin, gemini: origin } });
}

test('OpenAI streams text deltas and returns the completed response', async t => {
  const providers = await sseServer(t, (req, body) => { assert.equal(body.stream, true); return [
    { type: 'response.output_text.delta', delta: 'Hel' }, { type: 'response.output_text.delta', delta: 'lo' },
    { type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hello' }] }], usage: { input_tokens: 9, output_tokens: 2 } } },
  ]; });
  const seen = []; let usage;
  const result = await providers.complete({ provider: 'openai', model: 'gpt', messages: [{ role: 'user', text: 'hi' }], onText: text => seen.push(text), onUsage: u => { usage = u; } });
  assert.deepEqual(seen, ['Hel', 'Hello']); assert.equal(result.text, 'Hello'); assert.deepEqual(usageTokens(usage), { input: 9, output: 2 });
});

test('Anthropic streams text and assembles tool use from JSON deltas', async t => {
  const providers = await sseServer(t, () => [
    { type: 'message_start', message: { id: 'm', role: 'assistant', usage: { input_tokens: 30, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Reading ' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'file' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'read_file', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"a.lua"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } },
    { type: 'message_stop' },
  ]);
  const seen = [];
  const result = await providers.complete({ provider: 'anthropic', model: 'claude', messages: [{ role: 'user', text: 'hi' }], onText: text => seen.push(text) });
  assert.deepEqual(seen, ['Reading ', 'Reading file']); assert.equal(result.text, 'Reading file');
  assert.deepEqual(result.calls, [{ id: 'tu1', name: 'read_file', args: { path: 'a.lua' } }]);
  assert.deepEqual(usageTokens(result.usage), { input: 30, output: 12 });
});

test('Gemini streams parts and keeps function calls and signatures', async t => {
  const providers = await sseServer(t, req => { assert.match(req.url, /:streamGenerateContent\?alt=sse$/); return [
    { candidates: [{ content: { role: 'model', parts: [{ text: 'Hi ' }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: 'there' }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'read_file', args: { path: 'b' } }, thoughtSignature: 's' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 4 } },
  ]; });
  const seen = [];
  const result = await providers.complete({ provider: 'gemini', model: 'gemini-2.5-flash', messages: [{ role: 'user', text: 'hi' }], onText: text => seen.push(text) });
  assert.deepEqual(seen, ['Hi ', 'Hi there']); assert.equal(result.text, 'Hi there');
  assert.equal(result.calls[0].name, 'read_file'); assert.equal(result.geminiContent.length, 2); assert.equal(result.geminiContent[1].thoughtSignature, 's');
  assert.deepEqual(result.usage, { input_tokens: 5, output_tokens: 4 });
});

test('structured agent replies show their text while the JSON is still being written', () => {
  assert.equal(partialJSONText('{"te'), '');
  assert.equal(partialJSONText('{"text": "Hel'), 'Hel');
  assert.equal(partialJSONText('{"text":"line\\nnext \\"q\\" \\u00e9 and \\'), 'line\nnext "q" é and ');
  assert.equal(partialJSONText('{"text":"done","calls":[]}'), 'done');
});
