import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { memberPrompt } from '../core/members.mjs';
import { fixture } from './helpers.mjs';

test('agents are created once in the library, added to any project, and edits reach every project', async t => {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') });
  await s.start(); t.after(() => s.close());
  const { agent } = await s.rpc('saveAgent', { agent: { name: 'Nova', role: 'Gameplay Scripter', about: 'You build tight gameplay loops.', instructions: 'Always use typed Luau.', responseStyle: 'concise', tags: ['combat', 'combat', 'UI'], effort: 'high', color: '#3ba55c', icon: '⚡' } });
  assert.match(agent.id, /^agent-/); assert.deepEqual(agent.tags, ['combat', 'UI']); assert.equal(agent.responseStyle, 'concise');
  await assert.rejects(s.rpc('saveAgent', { agent: { name: 'nova', role: 'x' } }), /already a member called/i);
  const second = await s.rpc('createProject', { name: 'Obby', folder: f.root });
  const one = await s.rpc('addAgentToProject', { agentId: agent.id, projectId: f.project.id });
  const two = await s.rpc('addAgentToProject', { agentId: agent.id, projectId: second.id });
  assert.equal(one.agentId, agent.id); assert.equal(two.name, 'Nova');
  await assert.rejects(s.rpc('addAgentToProject', { agentId: agent.id, projectId: f.project.id }), /already on/);
  assert.deepEqual(s.state().agents[0].uses.map(u => u.projectName).sort(), ['Fighters RNG', 'Obby']);
  // Editing the agent (in the library, or from a project's member) updates it everywhere.
  const result = await s.rpc('saveAgent', { agent: { ...agent, role: 'Lead Scripter', instructions: 'Always use typed Luau and comment public APIs.' } });
  assert.equal(result.updatedMembers, 2);
  await s.rpc('updateMember', { projectId: second.id, id: two.id, member: { about: 'You build tight, fair gameplay loops.' } });
  const members = s.store.data.projects.flatMap(p => p.members);
  assert.deepEqual(members.map(m => [m.role, m.about]), [['Lead Scripter', 'You build tight, fair gameplay loops.'], ['Lead Scripter', 'You build tight, fair gameplay loops.']]);
  const prompt = memberPrompt(members[0], []);
  assert.match(prompt, /Rules the user set for you[\s\S]*comment public APIs/); assert.match(prompt, /Keep replies short/); assert.match(prompt, /specialties: combat, UI/);
  // A project-only edit stays in that project.
  await s.rpc('updateMember', { projectId: second.id, id: two.id, scope: 'project', member: { role: 'Obby Scripter' } });
  assert.equal(s.store.data.projects.find(p => p.id === second.id).members[0].role, 'Obby Scripter');
  // An existing member can be saved to the library; presets and team templates can be saved too.
  const kai = await s.rpc('addMember', { projectId: f.project.id, presetId: 'scripter' });
  const saved = await s.rpc('saveMemberAsAgent', { projectId: f.project.id, memberId: kai.id });
  assert.equal(s.store.data.projects[0].members.find(m => m.id === kai.id).agentId, saved.id);
  const fromPreset = await s.rpc('agentFromPreset', { presetId: 'scripter' }); assert.equal(fromPreset.name, 'Kai 2');
  // Agents marked "join every new project" start on new projects.
  await s.rpc('saveAgent', { agent: { ...s.state().agents.find(a => a.id === agent.id), autoJoin: true } });
  const third = await s.rpc('createProject', { name: 'Tycoon', folder: f.root });
  assert.deepEqual(s.store.data.projects.find(p => p.id === third.id).members.map(m => m.name), ['Nova']);
  // Removing from the library keeps the members (now on their own) unless asked otherwise.
  await s.rpc('removeAgent', { id: agent.id });
  assert.equal(s.store.data.projects.flatMap(p => p.members).filter(m => m.name === 'Nova').length, 3);
  assert.ok(s.store.data.projects.flatMap(p => p.members).filter(m => m.name === 'Nova').every(m => m.agentId === null));
});
