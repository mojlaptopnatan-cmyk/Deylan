import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { ownerKeyHash, isOwnerKey } from '../core/pro.mjs';
import { claudeLabel, normalizeModel } from '../core/models.mjs';
import { fixture } from './helpers.mjs';

test('an owner key unlocks Pro offline, while Pro is not on sale, and never calls the license server', async t => {
  const f = await fixture(t); const key = 'DEYLAN-OWNER-AAAA1111-BBBB2222-CCCC3333-DDDD4444'; let network = 0;
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { ownerKeys: [ownerKeyHash(key)], storeId: null }, fetchFn: async () => { network++; throw new Error('offline'); } } });
  await s.start(); t.after(() => s.close());
  assert.equal(s.license.active, false);
  await assert.rejects(s.rpc('activateLicense', { key: 'DEYLAN-OWNER-AAAA1111-BBBB2222-CCCC3333-DDDD4445' }), /not valid/);
  await assert.rejects(s.rpc('activateLicense', { key: 'ABCDEFGH-1234-5678-9012-ABCDEFGHIJKL' }), /not on sale/, 'normal keys still need the store');
  const state = await s.rpc('activateLicense', { key });
  assert.equal(state.active, true); assert.equal(state.owner, true); assert.equal(s.store.data.settings.pro.plan, 'Owner');
  assert.doesNotMatch(JSON.stringify(s.store.data), /AAAA1111-BBBB2222/, 'the key stays in the encrypted vault');
  assert.equal((await s.rpc('refreshLicense')).active, true);
  // A year later, still active: owner keys need no server check.
  s.license.now = () => Date.now() + 365 * 864e5; assert.equal(s.license.active, true);
  await s.rpc('deactivateLicense'); assert.equal(s.license.active, false);
  assert.equal(network, 0, 'no network at any point');
  assert.equal(isOwnerKey(key, ['bad']), false); assert.equal(isOwnerKey('not-an-owner-key', [ownerKeyHash(key)]), false);
});

test('Claude models show their version', () => {
  assert.equal(claudeLabel({ displayName: 'Opus', description: 'Opus 4.6 · Most capable' }, 'opus'), 'Claude Opus 4.6');
  assert.equal(claudeLabel({}, 'claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(claudeLabel({ display_name: 'Claude Sonnet 4.5' }, 'claude-sonnet-4-5-20250929'), 'Claude Sonnet 4.5');
  assert.equal(claudeLabel({}, 'claude-opus-4-20250514'), 'Claude Opus 4');
  assert.equal(claudeLabel({}, 'claude-3-5-haiku-20241022'), 'Claude Haiku 3.5');
  assert.equal(claudeLabel({ displayName: 'Opus (1M context)', description: 'Opus 4.6 for long sessions' }, 'opus[1m]'), 'Claude Opus 4.6 · 1M context');
  assert.equal(claudeLabel({}, 'opus'), 'Claude Opus (newest)');
  assert.equal(normalizeModel('anthropic', { value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet 5 for everyday tasks' }, 'subscription').label, 'Claude Sonnet 5');
  assert.equal(normalizeModel('openai', { id: 'gpt-x', displayName: 'GPT X' }).label, 'GPT X', 'other providers are unchanged');
});
