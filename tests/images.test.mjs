import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fullPrompt, isPNG } from '../core/images.mjs';
import { fixture } from './helpers.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a1d6b8a50000000049454e44ae426082', 'hex');
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

async function setup(t, fetchFn) {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), providersOptions: { fetchFn } }); await s.start(); t.after(() => s.close());
  s.permissions.setAutoApprove(true);
  return { ...f, s };
}

test('prompts are shaped for game assets', () => {
  assert.match(fullPrompt({ prompt: 'a blue sword', kind: 'icon', transparent: true }), /^A single centred game icon.*a blue sword Transparent background\.$/);
  assert.match(fullPrompt({ prompt: 'mossy stone', kind: 'texture' }), /seamless tiling/);
  assert.ok(isPNG(PNG));
});

test('Gemini makes the image, it is saved in the project, shown, and can be undone', async t => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
    if (url.includes('/v1beta/models?')) return json({ models: [{ name: 'models/gemini-2.5-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] }] });
    if (url.includes('gemini-2.5-flash-image:generateContent')) return new Response(JSON.stringify({ error: { message: 'models/gemini-2.5-flash-image is not found for API version v1beta' } }), { status: 404 });
    if (url.includes('gemini-2.5-flash-image-preview:generateContent')) return json({ candidates: [{ content: { parts: [{ text: 'Here it is' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] });
    return json({});
  };
  const { s, folder, project } = await setup(t, fetchFn);
  await s.rpc('connectAccount', { provider: 'gemini', key: 'AIza-test-gemini-key-123' });
  assert.ok(s.tools.definitions(project).some(d => d.name === 'generate_image'));
  const result = await s.tools.run('generate_image', { prompt: 'Glowing blue sword', kind: 'icon', shape: 'landscape', transparent: true }, { project });
  assert.match(result.saved, /^assets\/generated\/glowing-blue-sword-\w+\.png$/); assert.equal(result.model, 'gemini-2.5-flash-image-preview', 'falls back when a model name is not available');
  assert.deepEqual(await fs.readFile(path.join(folder, result.saved)), PNG);
  assert.match(result.image.url, /^data:image\/png;base64,/); assert.equal(result.__undo.kind, 'created');
  const request = calls.find(c => c.url.includes('preview:generateContent')).body;
  assert.deepEqual(request.generationConfig, { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '3:2' } });
  assert.match(request.contents[0].parts[0].text, /game icon.*Glowing blue sword Transparent background/);
  const custom = await s.tools.run('generate_image', { prompt: 'Grass', kind: 'texture', path: 'textures/grass' }, { project });
  assert.equal(custom.saved, 'textures/grass.png');
  // Saving outside the project needs its own approval, like the file tools.
  const asked = []; const ask = s.permissions.request.bind(s.permissions); s.permissions.request = (p, category, ...rest) => { asked.push(category); return ask(p, category, ...rest); };
  await s.tools.run('generate_image', { prompt: 'x', path: '../outside.png' }, { project }); assert.ok(asked.includes('outside_project'));
});

test('OpenAI is used when it is the only image key, and no key means a clear message', async t => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith('/v1/models')) return json({ data: [{ id: 'gpt-5' }] });
    if (url.endsWith('/v1/images/generations')) return json({ data: [{ b64_json: PNG.toString('base64') }] });
    return json({});
  };
  const { s, project } = await setup(t, fetchFn);
  assert.ok(!s.tools.definitions(project).some(d => d.name === 'generate_image'), 'not offered without a key');
  await assert.rejects(s.tools.run('generate_image', { prompt: 'x' }, { project }), /Gemini or OpenAI API key/);
  await s.rpc('connectAccount', { provider: 'openai', key: 'sk-test-openai-key-1234567890' });
  const result = await s.tools.run('generate_image', { prompt: 'Treasure chest', kind: 'concept', shape: 'portrait' }, { project: null });
  assert.equal(result.provider, 'openai'); assert.ok(path.isAbsolute(result.saved), 'outside projects images go to Deylan\'s folder');
  assert.deepEqual(calls.find(c => c.url.endsWith('/images/generations')).body, { model: 'gpt-image-1', prompt: 'Game concept art. Treasure chest', size: '1024x1536', n: 1, output_format: 'png' });
});
