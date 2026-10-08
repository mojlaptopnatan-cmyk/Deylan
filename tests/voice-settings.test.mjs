import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';

test('voice settings are validated and a member keeps their own voice', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') });
  await s.start(); t.after(() => s.close());
  await s.rpc('updateSettings', { speakReplies: true, speechVoice: 'Microsoft Aria', speechRate: 1.25, pushToTalkKey: 'F9' });
  const settings = s.store.data.settings;
  assert.deepEqual([settings.speakReplies, settings.speechVoice, settings.speechRate, settings.pushToTalkKey], [true, 'Microsoft Aria', 1.25, 'F9']);
  await assert.rejects(s.rpc('updateSettings', { speechRate: 5 }), /speed/);
  await assert.rejects(s.rpc('updateSettings', { pushToTalkKey: 'Shift+<x>' }), /key/);
  await assert.rejects(s.rpc('updateSettings', { speakReplies: 'yes' }), /voice/);
  await s.rpc('updateSettings', { pushToTalkKey: null, speechVoice: null });
  assert.equal(settings.pushToTalkKey, null);
  const kai = await s.rpc('addMember', { projectId: f.project.id, presetId: 'scripter' });
  await s.rpc('updateMember', { projectId: f.project.id, id: kai.id, member: { voice: 'Microsoft Guy' } });
  assert.equal(s.store.data.projects.find(p => p.id === f.project.id).members.find(m => m.id === kai.id).voice, 'Microsoft Guy');
});
