import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { cleanMember, findMention, memberTools, toolGroup, skillLibrary, useSkill, memberFromPreset, memberCard } from '../core/members.mjs';
import { BUILTIN_SKILLS } from '../core/library/skills.mjs';
import { PRESETS, TEAM_TEMPLATES } from '../core/library/presets.mjs';
import { BUILTIN_TOOLS } from '../core/tools.mjs';
import { normalizeModel } from '../core/models.mjs';
import { fixture } from './helpers.mjs';

const STORE = 4242;
test('free presets equip only usable skills and the director never counts inactive Pro skills', () => {
  const free = skillLibrary({}, false); const pro = skillLibrary({}, true);
  for (const preset of PRESETS.filter(p => p.free)) {
    const member = memberFromPreset(preset.id, [], free);
    assert.ok(member.skills.length > 0);
    assert.ok(member.skills.every(id => free.some(s => s.id === id && !s.locked)));
    assert.deepEqual(memberFromPreset(preset.id, [], pro).skills, preset.skills);
  }
  const oldLead = memberFromPreset('lead', [], pro);
  assert.deepEqual(memberCard(oldLead, free).skills, ['Clean Luau', 'Secure remotes']);
  assert.ok(oldLead.skills.includes('datastore-sessions'), 'saved paid choices survive a license change');
});
/** A stand-in for Lemon Squeezy's license API. */
function lemon({ storeId = STORE, status = 'active', offline = false } = {}) {
  const calls = [];
  const fetchFn = async (url, options) => {
    const action = url.split('/').at(-1); const fields = Object.fromEntries(new URLSearchParams(options.body)); calls.push({ action, fields });
    if (offline) throw new TypeError('fetch failed');
    const valid = fields.license_key === 'DEYLAN-PRO-TEST-KEY-0001';
    const meta = { store_id: storeId, product_id: 9, product_name: 'Deylan Pro', variant_name: 'Monthly', customer_email: 'player@example.com' };
    const body = action === 'activate' ? (valid ? { activated: true, license_key: { status, key: fields.license_key }, instance: { id: 'inst-1' }, meta } : { activated: false, error: 'license_key not found.' })
      : action === 'validate' ? { valid: valid && status === 'active', license_key: { status, key: fields.license_key }, meta }
      : { deactivated: true };
    return { ok: true, json: async () => body };
  };
  return { fetchFn, calls };
}
async function service(t, options = {}) {
  const f = await fixture(t); let now = Date.now(); const api = lemon(options);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: STORE, productIds: [9] }, fetchFn: (...a) => api.fetchFn(...a), now: () => now } });
  await s.start(); t.after(() => s.close());
  return { ...f, s, api, setNow: v => { now = v; }, now: () => now };
}

test('members validate, @mentions pick the right member, and permissions narrow tools', () => {
  const skills = BUILTIN_SKILLS;
  const kai = cleanMember({ name: '  Kai ', role: 'Scripter', skills: ['luau-style', 'nope'], access: { files: 'read', commands: false } }, { skills });
  assert.equal(kai.name, 'Kai'); assert.deepEqual(kai.skills, ['luau-style']); assert.equal(kai.model, 'AUTO');
  assert.throws(() => cleanMember({ name: 'kai' }, { others: [kai] }), /already a member/);
  assert.throws(() => cleanMember({ name: 'everyone' }), /reserved/);
  assert.throws(() => cleanMember({ name: '<script>' }), /name/);
  const kai2 = cleanMember({ name: 'Kai 2' }, { others: [kai] });
  assert.equal(findMention('hey @kai 2 fix the shop', [kai, kai2]).id, kai2.id, 'the longest name wins');
  assert.equal(findMention('ask @Kai, then @Kai 2', [kai, kai2]).id, kai.id, 'the first mention wins');
  assert.equal(findMention('email kai@site.com', [kai]), null);
  assert.equal(findMention('@Kaiser hi', [kai]), null);
  const tools = { isReadOnly: name => ['list_files', 'read_file', 'search_files'].includes(name), routes: new Map() };
  const available = [...BUILTIN_TOOLS, { name: 'remember' }, { name: 'use_skill' }, { name: 'generate_image' }];
  const names = memberTools(available, kai, tools).map(t => t.name);
  assert.ok(names.includes('read_file') && names.includes('remember') && names.includes('use_skill') && names.includes('generate_image'));
  assert.ok(!names.includes('write_file') && !names.includes('run_command') && !names.includes('desktop_action') && !names.includes('http_request'));
  assert.deepEqual(toolGroup('blender_render'), ['blender', 'write']);
  // Every preset and team template refers to real skills and presets.
  for (const preset of PRESETS) for (const id of preset.skills) assert.ok(skills.some(s => s.id === id), `${preset.id} uses ${id}`);
  for (const team of TEAM_TEMPLATES) for (const id of team.presets) assert.ok(PRESETS.some(p => p.id === id));
  assert.ok(PRESETS.every(p => p.about.length > 150), 'every preset has a real personality and way of working');
});

test('skills load on demand with their template modules; the free version gets a few', () => {
  const free = skillLibrary({ skills: [{ id: 'custom-a', name: 'Our style', instructions: 'Tabs.' }, { id: 'custom-b', name: 'B', instructions: 'b' }, { id: 'custom-c', name: 'C', instructions: 'c' }] }, false);
  assert.equal(free.find(s => s.id === 'secure-remotes').locked, false); assert.equal(free.find(s => s.id === 'datastore-sessions').locked, true);
  assert.deepEqual(free.filter(s => !s.builtin).map(s => s.locked), [false, false, true]);
  assert.throws(() => useSkill(free, 'datastore-sessions'), /needs Deylan Pro/);
  const loaded = useSkill(skillLibrary({}, true), 'datastore-sessions');
  assert.match(loaded.instructions, /UpdateAsync/); assert.match(loaded.templates[0].code, /session-locks player data/);
  assert.equal(loaded.templates[0].suggestedPath, 'ServerScriptService/Modules/PlayerData.luau');
});

test('the Pro license activates with Lemon Squeezy, lives in the vault, works offline for a while, and rejects other stores', async t => {
  const { s, api, setNow, now, directory } = await service(t);
  await assert.rejects(s.rpc('activateLicense', { key: 'short' }), /license key/);
  await assert.rejects(s.rpc('activateLicense', { key: 'WRONG-KEY-0000-0000' }), /not found/);
  const state = await s.rpc('activateLicense', { key: 'DEYLAN-PRO-TEST-KEY-0001' });
  assert.equal(state.active, true); assert.equal(state.plan, 'Monthly'); assert.equal(state.email, 'p…@example.com'); assert.equal(state.key, 'DEYL…0001');
  assert.equal(s.state().pro.active, true);
  assert.doesNotMatch(fs.readFileSync(path.join(directory, 'workspace.json'), 'utf8'), /DEYLAN-PRO-TEST-KEY-0001/, 'the key is never stored in plain text');
  // Editing the workspace copy does not unlock anything; the vault record decides.
  s.store.data.settings.pro = { status: 'active', checkedAt: now() }; await s.rpc('deactivateLicense');
  s.store.data.settings.pro = { active: true, status: 'active', checkedAt: now() };
  assert.equal(s.license.active, false);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-TEST-KEY-0001' });
  // Offline: the last good check keeps Pro for 14 days.
  const day = 86400000; const start = now();
  setNow(start + 2 * day); api.fetchFn = lemon({ offline: true }).fetchFn;
  assert.equal((await s.license.validate()).active, true);
  setNow(start + 15 * day); assert.equal(s.license.active, false, 'too long offline');
  // Back online and refunded: Pro ends.
  api.fetchFn = lemon({ status: 'disabled' }).fetchFn;
  assert.equal((await s.rpc('refreshLicense')).active, false);
  // A key from another Lemon Squeezy store is refused and released.
  const other = await service(t, { storeId: 1 });
  await assert.rejects(other.s.rpc('activateLicense', { key: 'DEYLAN-PRO-TEST-KEY-0001' }), /not a Deylan Pro license/);
  assert.ok(other.api.calls.some(c => c.action === 'deactivate'));
});

test('members join from presets and templates within the free limits, and Pro lifts them', async t => {
  const { s, project } = await service(t);
  const lead = await s.rpc('addMember', { projectId: project.id, presetId: 'lead' });
  assert.equal(lead.name, 'Alex'); assert.equal(lead.role, 'Lead Developer');
  await assert.rejects(s.rpc('addMember', { projectId: project.id, presetId: 'security' }), /All member presets needs Deylan Pro/);
  await s.rpc('addMember', { projectId: project.id, member: { name: 'Bob', role: 'Helper', about: 'Friendly.' } });
  await assert.rejects(s.rpc('addTeam', { projectId: project.id, templateId: 'starter' }), /needs Deylan Pro/);
  assert.equal(s.store.project(project.id).members.length, 2, 'a team that does not fit is not partly added');
  await s.rpc('addMember', { projectId: project.id, presetId: 'scripter' });
  await assert.rejects(s.rpc('addMember', { projectId: project.id, member: { name: 'Four' } }), /More than three members per project needs Deylan Pro/);
  await assert.rejects(s.rpc('addTeam', { projectId: project.id, templateId: 'simulator' }), /Team templates needs Deylan Pro/);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-TEST-KEY-0001' });
  const { added } = await s.rpc('addTeam', { projectId: project.id, templateId: 'simulator' });
  assert.deepEqual(added.map(m => m.presetId), ['designer', 'ui', 'monetization', 'qa'], 'presets already on the team are skipped');
  const updated = await s.rpc('updateMember', { projectId: project.id, id: lead.id, member: { name: 'Alexa', color: '#ff0000', skills: ['performance'] } });
  assert.equal(updated.name, 'Alexa'); assert.equal(updated.role, 'Lead Developer'); assert.deepEqual(updated.skills, ['performance']);
  const dm = await s.rpc('memberChat', { projectId: project.id, memberId: lead.id }); assert.equal(dm.title, '@Alexa');
  assert.equal((await s.rpc('memberChat', { projectId: project.id, memberId: lead.id })).id, dm.id, 'one direct chat per member');
  await s.rpc('removeMember', { projectId: project.id, id: lead.id });
  assert.equal(s.store.chat(dm.id).memberId, null);
  const state = s.state(); assert.ok(state.presets.every(p => !p.locked)); assert.ok(state.skillLibrary.some(x => x.id === 'datastore-sessions' && x.templates.includes('PlayerData')));
});

test('@Name sends the message to that member: their persona, skills, model and permissions', async t => {
  const { s, project } = await service(t);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-TEST-KEY-0001' });
  s.vault.set('openai', 'sk-test-openai-key-123456');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'gpt-a' }), normalizeModel('openai', { id: 'gpt-b' })] };
  s.store.data.settings.models.openai = 'gpt-a'; s.permissions.setAutoApprove(true);
  const vex = await s.rpc('addMember', { projectId: project.id, presetId: 'security' });
  await s.rpc('updateMember', { projectId: project.id, id: vex.id, member: { model: 'openai:gpt-b' } });
  const kai = await s.rpc('addMember', { projectId: project.id, presetId: 'scripter' });
  const seen = []; s.providers.complete = async o => { seen.push(o); return { text: 'Found 2 issues.', calls: [] }; };
  const events = []; s.on('event', e => { if (e.type === 'member-activity') events.push(e); });
  const chat = s.store.addChat(project.id); chat.model = 'openai:gpt-a';
  await s.agent.send(chat.id, '@Vex check the shop remotes');
  const call = seen.at(-1);
  assert.equal(call.model, 'gpt-b', "the member's own model");
  assert.match(call.system, /You are Vex, the Security Reviewer/); assert.match(call.system, /## Secure remotes/); assert.match(call.system, /Teammates on this project: @Kai \(Veteran Scripter\)/);
  assert.ok(call.tools.some(x => x.name === 'read_file')); assert.ok(!call.tools.some(x => x.name === 'write_file'), 'a reviewer cannot edit files');
  assert.ok(call.tools.some(x => x.name === 'use_skill'));
  assert.deepEqual(chat.messages.at(-1).member, { id: vex.id, name: 'Vex', role: 'Security Reviewer', color: vex.color, icon: vex.icon });
  assert.deepEqual(events.map(e => e.text), ['@Vex check the shop remotes', null], 'the member list shows what they are doing');
  // A direct chat answers as its member without a mention; no member otherwise.
  const dm = await s.rpc('memberChat', { projectId: project.id, memberId: kai.id });
  await s.agent.send(dm.id, 'refactor the shop'); assert.match(seen.at(-1).system, /You are Kai/);
  await s.agent.send(chat.id, 'plain question'); assert.doesNotMatch(seen.at(-1).system, /You are (Kai|Vex)/);
  // use_skill hands over the playbook and template modules.
  const skill = await s.tools.run('use_skill', { id: 'datastore-sessions' }, { project });
  assert.match(skill.templates[0].code, /BindToClose/);
});

test('@everyone runs Dev Mode with the members: the lead directs and tasks go to members', async t => {
  const { s, project } = await service(t);
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-TEST-KEY-0001' });
  s.vault.set('openai', 'sk-test-openai-key-123456');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'boss', capabilities: { coding: 8, reasoning: 10, tools: true } })] };
  s.store.data.settings.models.openai = 'boss'; s.permissions.setAutoApprove(true);
  const { added } = await s.rpc('addTeam', { projectId: project.id, templateId: 'starter' });
  const [alex, kai, rin] = added; const json = d => ({ text: JSON.stringify(d), calls: [] });
  const plans = []; const specialists = [];
  s.providers.complete = async o => {
    const phase = /MYAI_DIRECTOR_([A-Z_]+)/.exec(o.system)?.[1];
    if (phase === 'PLAN') {
      plans.push(o); const data = JSON.parse(o.messages.at(-1).text);
      assert.deepEqual(data.members.map(m => m.name), ['Kai', 'Rin'], 'the lead directs; the others take tasks');
      return json({ goal: 'Shop', architecture: 'Server module', criteria: ['Works'], tasks: [
        { id: 'code', memberId: kai.id, role: 'x', task: 'Write the shop', dependencies: [], difficulty: 3, skills: { coding: 3 }, access: 'work', toolNames: ['write_file'], acceptance: ['Saved'] },
        { id: 'test', memberId: rin.id, role: 'x', task: 'Test the shop', dependencies: ['code'], difficulty: 2, skills: { reasoning: 2 }, access: 'work', toolNames: ['write_file', 'run_command'], acceptance: ['Tested'] }] });
    }
    if (phase === 'REVIEW' || phase === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (phase === 'INTEGRATION') return json({ text: 'The shop is written and tested.' });
    specialists.push(o); return { text: 'Done.', calls: [] };
  };
  const chat = s.store.addChat(project.id);
  await s.agent.send(chat.id, '@everyone build a shop');
  assert.match(plans[0].system, /You direct as Alex, the team's Lead Developer/);
  const agents = chat.orchestration.agents;
  assert.equal(agents[0].role, 'Alex · Lead Developer');
  assert.deepEqual(agents.slice(1).map(a => [a.role, a.memberId]), [['Kai · Veteran Scripter', kai.id], ['Rin · QA Tester', rin.id]]);
  assert.deepEqual(agents[2].toolNames, ['write_file'], "Rin's permissions drop tools she may not use");
  assert.match(specialists[0].system, /You are Kai/); assert.match(specialists[1].system, /You are Rin/);
  assert.equal(chat.messages.at(-1).member.name, 'Alex');
  assert.equal(alex.presetId, 'lead');
});
