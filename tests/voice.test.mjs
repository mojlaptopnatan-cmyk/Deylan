import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const audio = Buffer.from('fake opus audio').toString('base64');

test('voice input transcribes with the Gemini or OpenAI key and refuses without one', async t => {
  const f = await fixture(t); const seen = [];
  const fetchFn = async (url, options) => {
    seen.push({ url, options });
    if (url.includes('/v1beta/models?')) return json({ models: [{ name: 'models/gemini-2.5-flash-lite', displayName: 'Lite', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-2.5-pro', displayName: 'Pro', supportedGenerationMethods: ['generateContent'] }] });
    if (url.includes(':generateContent')) return json({ candidates: [{ content: { parts: [{ text: ' Make the sword glow blue. ' }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 6 } });
    if (url.endsWith('/v1/models')) return json({ data: [{ id: 'gpt-5' }] });
    if (url.endsWith('/v1/audio/transcriptions')) return json({ text: 'Hello from whisper', usage: { input_tokens: 12, output_tokens: 3 } });
    return json({}, 404);
  };
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } });
  await s.start(); t.after(() => s.close());
  await assert.rejects(s.rpc('transcribe', { audio, mimeType: 'audio/webm;codecs=opus' }), /Gemini or OpenAI API key/);
  await s.rpc('connectAccount', { provider: 'openai', key: 'sk-test-openai-key-1234567890' });
  const openai = await s.rpc('transcribe', { audio, mimeType: 'audio/webm;codecs=opus' });
  assert.deepEqual(openai, { text: 'Hello from whisper', provider: 'openai' });
  const upload = seen.find(r => r.url.endsWith('/v1/audio/transcriptions')).options;
  assert.equal(upload.headers.Authorization, 'Bearer sk-test-openai-key-1234567890'); assert.equal(upload.body.get('model'), 'gpt-4o-mini-transcribe');
  assert.equal(Buffer.from(await upload.body.get('file').arrayBuffer()).toString(), 'fake opus audio');
  await s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-good-test-key-123' });
  const gemini = await s.rpc('transcribe', { audio, mimeType: 'audio/webm;codecs=opus' });
  assert.deepEqual(gemini, { text: 'Make the sword glow blue.', provider: 'gemini' }, 'Gemini is preferred');
  const call = seen.find(r => r.url.includes(':generateContent'));
  assert.match(call.url, /gemini-2\.5-flash-lite:generateContent$/);
  assert.deepEqual(JSON.parse(call.options.body).contents[0].parts[1], { inlineData: { mimeType: 'audio/webm', data: audio } });
  assert.ok(Object.values(s.state().usage.days).some(day => day['gemini:gemini-2.5-flash-lite']));
  await assert.rejects(s.rpc('transcribe', { audio, mimeType: 'video/mp4' }), /Unsupported/);
  await assert.rejects(s.rpc('transcribe', { audio: 'not base64!', mimeType: 'audio/webm' }), /Invalid recording/);
});
