import test from 'node:test';
import assert from 'node:assert/strict';
import { Vault } from '../core/vault.mjs';
import { fixture } from './helpers.mjs';

test('whole-event redaction loads and decrypts each credential only once as a Dev Mode feed grows', async t => {
  const f = await fixture(t); let decrypts = 0, reads = 0;
  const vault = new Vault(f.directory, { ...f.crypto, decryptString: value => { decrypts++; return f.crypto.decryptString(value); } });
  for (const p of ['openai', 'anthropic', 'gemini']) vault.set(p, 'fixture-' + p + '-private-key');
  vault.setConnection('server', { env: { TOKEN: 'fixture-env-secret' }, headers: { Authorization: 'Bearer fixture-mcp-secret' } });
  const records = vault.records.bind(vault); vault.records = () => { reads++; return records(); };
  for (const count of [1, 100, 400]) {
    reads = 0; decrypts = 0;
    const input = { type: 'chat-updated', at: 123, ok: true, absent: null, chat: { feed: Array.from({ length: count }, (_, i) => ({ id: i, text: 'fixture-openai-private-key fixture-anthropic-private-key fixture-gemini-private-key fixture-env-secret Bearer fixture-mcp-secret', nested: ['sk-genericsecret123456'] })) } };
    const output = vault.publicValue(input);
    assert.equal(reads, 1); assert.equal(decrypts, 4);
    assert.equal(output.at, 123); assert.equal(output.ok, true); assert.equal(output.absent, null);
    assert.match(output.chat.feed[0].text, /^\[API key removed\]/);
    assert.equal(output.chat.feed[0].nested[0], '[API key removed]');
    assert.ok(!JSON.stringify(output).includes('fixture-'));
    assert.ok(input.chat.feed[0].text.includes('fixture-openai-private-key'), 'input is not modified');
  }
});

test('redaction observes key replacement and removal without retaining a decrypted secret cache', async t => {
  const f = await fixture(t);
  f.vault.set('openai', 'fixture-original-private-key');
  assert.equal(f.vault.publicValue({ text: 'fixture-original-private-key' }).text, '[API key removed]');
  f.vault.set('openai', 'fixture-replaced-private-key');
  assert.equal(f.vault.redact('fixture-replaced-private-key'), '[API key removed]');
  f.vault.remove('openai');
  assert.equal(f.vault.redact('fixture-replaced-private-key'), 'fixture-replaced-private-key');
});
