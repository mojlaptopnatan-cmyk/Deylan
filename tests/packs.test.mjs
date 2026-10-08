import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { mergeSync } from '../core/sync.mjs';
import { fixture } from './helpers.mjs';

const lemon = async url => Response.json(url.endsWith('activate') ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta: { store_id: 1 } } : { valid: true, license_key: { status: 'active' }, meta: { store_id: 1 } });
async function computer(t) {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon } });
  await s.start(); t.after(() => s.close());
  return { ...f, s };
}

test('packs carry members with their custom skills and commands, and only ever add', async t => {
  const a = await computer(t);
  await assert.rejects(a.s.rpc('exportPack', { projectId: a.project.id }), /Sharing member and skill packs needs Deylan Pro/);
  await a.s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  const skill = await a.s.rpc('saveSkill', { skill: { name: 'House style', instructions: 'Tabs, PascalCase modules.' } });
  await a.s.rpc('saveCommand', { command: { name: 'balance', prompt: 'Check {input}' } });
  const kai = await a.s.rpc('addMember', { projectId: a.project.id, presetId: 'scripter' });
  await a.s.rpc('updateMember', { projectId: a.project.id, id: kai.id, member: { skills: ['luau-style', skill.id], model: 'openai:gpt-x' } });
  await assert.rejects(a.s.rpc('exportPack', { projectId: a.project.id }), /Choose members/);
  const { json, fileName } = await a.s.rpc('exportPack', { projectId: a.project.id, memberIds: [kai.id], commandNames: ['balance'], name: 'Kai & co' });
  assert.equal(fileName, 'Kai  co.deylanpack');
  const pack = JSON.parse(json);
  assert.equal(pack.members[0].model, 'AUTO', 'models stay on each person\'s own accounts');
  assert.deepEqual(pack.skills.map(s => s.name), ['House style'], 'custom skills members use come along');
  // Another computer imports it into its project.
  const b = await computer(t); await b.s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  await b.s.rpc('addMember', { projectId: b.project.id, member: { name: 'Kai', role: 'Someone else' } });
  const preview = await b.s.rpc('previewPack', { text: json });
  assert.equal(preview.members[0].name, 'Kai'); assert.match(preview.members[0].about, /veteran Luau scripter/);
  const added = await b.s.rpc('importPack', { text: json, projectId: b.project.id });
  assert.deepEqual(added, { members: ['Kai 2'], skills: ['House style'], commands: ['/balance'], skipped: [] });
  const imported = b.s.store.project(b.project.id).members.find(m => m.name === 'Kai 2');
  const localSkill = b.s.store.data.settings.skills[0];
  assert.deepEqual(imported.skills, ['luau-style', localSkill.id], 'skill ids are remapped');
  assert.deepEqual((await b.s.rpc('importPack', { text: json, projectId: b.project.id })).skipped, ['skill House style (you have one with that name)', '/balance (already exists)']);
  for (const bad of ['nope', '{"format":"other"}', JSON.stringify({ format: 'deylan-pack', version: 1 }), 'x'.repeat(2_000_001)]) await assert.rejects(b.s.rpc('previewPack', { text: bad }), /not a Deylan pack|empty/);
  await assert.rejects(b.s.rpc('previewPack', { text: JSON.stringify({ ...pack, members: [{ ...pack.members[0], name: '<img onerror>' }] }) }), /name/);
});

test('two computers sync members, skills and commands through a shared folder, including deletions', async t => {
  const shared = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-sync-')); t.after(() => fs.rm(shared, { recursive: true, force: true }));
  const a = await computer(t); const b = await computer(t);
  for (const c of [a, b]) await c.s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  await assert.rejects(a.s.rpc('setSyncFolder', { folder: path.join(shared, 'missing') }), /does not exist/);
  const kai = await a.s.rpc('addMember', { projectId: a.project.id, presetId: 'scripter' });
  const skill = await a.s.rpc('saveSkill', { skill: { name: 'House style', instructions: 'Tabs.' } });
  assert.equal((await a.s.rpc('setSyncFolder', { folder: shared })).error, null);
  const file = JSON.parse(await fs.readFile(path.join(shared, 'Deylan', 'sync.json'), 'utf8'));
  assert.deepEqual(file.members['Fighters RNG'].map(m => m.name), ['Kai']); assert.doesNotMatch(JSON.stringify(file), /DEYLAN-PRO|license|apiKey/i);
  await b.s.rpc('setSyncFolder', { folder: shared });
  assert.deepEqual(b.s.store.project(b.project.id).members.map(m => m.name), ['Kai'], 'the other computer gets the member');
  assert.equal(b.s.store.data.settings.skills[0].name, 'House style');
  // B renames Kai; A picks it up. A deletes the skill; B loses it too.
  await new Promise(r => setTimeout(r, 5));
  await b.s.rpc('updateMember', { projectId: b.project.id, id: kai.id, member: { name: 'Kaito' } }); await b.s.rpc('syncNow');
  await a.s.rpc('syncNow'); assert.equal(a.s.store.project(a.project.id).members[0].name, 'Kaito');
  await a.s.rpc('removeSkill', { id: skill.id }); await a.s.rpc('syncNow');
  await b.s.rpc('syncNow'); assert.deepEqual(b.s.store.data.settings.skills, []);
  // A removed member stays removed even when the other side still has the old copy.
  await b.s.rpc('removeMember', { projectId: b.project.id, id: kai.id }); await b.s.rpc('syncNow');
  await a.s.rpc('syncNow'); assert.deepEqual(a.s.store.project(a.project.id).members, []);
  // A damaged file is reported, not overwritten with nothing.
  await fs.writeFile(path.join(shared, 'Deylan', 'sync.json'), '{broken');
  assert.match((await a.s.rpc('syncNow')).error, /damaged/);
  assert.equal(await fs.readFile(path.join(shared, 'Deylan', 'sync.json'), 'utf8'), '{broken');
});

test('merging keeps the newest version and respects deletions made after a change', () => {
  const merged = mergeSync(
    { skills: [{ id: 's1', name: 'Old', updatedAt: 1 }, { id: 's2', name: 'Kept', updatedAt: 9 }], commands: [], members: {}, deleted: [] },
    { skills: [{ id: 's1', name: 'New', updatedAt: 5 }, { id: 's2', name: 'Kept', updatedAt: 9 }], commands: [{ name: 'x', updatedAt: 3 }], members: {}, deleted: [{ kind: 'skill', key: 's2', at: 4 }, { kind: 'command', key: 'x', at: 7 }] });
  assert.deepEqual(merged.skills.map(s => s.name), ['New', 'Kept'], 'a deletion older than the last edit loses');
  assert.deepEqual(merged.commands, [], 'a newer deletion wins');
});
