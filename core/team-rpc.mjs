import { readBackup, summarize as summarizeBackup } from './backup.mjs';
// Requests for members, skills, team templates and the Pro license.
// `teamRPC` returns undefined for methods it does not handle.
import { cleanMember, memberFromPreset, cleanSkill, MEMBER_LIMIT } from './members.mjs';
import { PRESETS, TEAM_TEMPLATES } from './library/presets.mjs';
import { FREE } from './pro.mjs';
import { recordDeleted } from './sync.mjs';
import { buildPack, readPack, importPack } from './packs.mjs';
import { AGENT_LIMIT, cleanAgent, memberFromAgent, syncLinked, usesOf } from './agent-library.mjs';

const UNHANDLED = undefined;

/** Library data for the renderer: presets, team templates and skills, marked locked when they need Pro. */
export function teamState(service) {
  const pro = service.license.active;
  return {
    presets: PRESETS.map(p => ({ ...p, skills: !pro && p.free ? p.skills.filter(id => FREE.skills.includes(id)) : p.skills, locked: !pro && !p.free })),
    teamTemplates: TEAM_TEMPLATES.map(t => ({ ...t, locked: !pro && !t.free })),
    skillLibrary: service.tools.skills().map(({ instructions, templates, ...s }) => ({ ...s, templates: (templates || []).map(t => t.name), instructions: s.locked ? '' : instructions })),
    freeLimits: FREE,
    activeMembers: [...(service.agent.activeMembers?.values() || [])],
    agents: (service.store.data.settings.agents || []).map(a => ({ ...a, uses: usesOf(service.store.data.projects, a.id) })),
  };
}

function project(service, id) { return service.store.project(id); }
function canAdd(service, target, count = 1) {
  const members = target.members ||= [];
  if (members.length + count > MEMBER_LIMIT) throw new Error(`A project can have up to ${MEMBER_LIMIT} members.`);
  if (members.length + count > FREE.membersPerProject) service.license.require('members');
  return members;
}
const changed = (service, target) => { service.store.save(); service.emitEvent({ type: 'members-updated', projectId: target.id }); };

export async function teamRPC(service, method, p) {
  switch (method) {
    case 'addMember': {
      const target = project(service, p.projectId); const members = canAdd(service, target); const skills = service.tools.skills();
      let member;
      if (p.presetId) {
        const preset = PRESETS.find(x => x.id === p.presetId); if (!preset) throw new Error('Unknown preset.');
        if (!preset.free) service.license.require('presets');
        member = memberFromPreset(p.presetId, members, skills);
      } else member = cleanMember({ ...p.member, id: undefined }, { others: members, skills });
      members.push(member); changed(service, target); return member;
    }
    case 'updateMember': {
      const target = project(service, p.projectId); const members = target.members || [];
      const existing = members.find(m => m.id === p.id); if (!existing) throw new Error('That member is no longer on the team.');
      const linked = existing.agentId && (service.store.data.settings.agents || []).find(a => a.id === existing.agentId);
      if (linked && p.scope !== 'project') { await teamRPC(service, 'saveAgent', { agent: { ...linked, ...p.member, id: linked.id } }); return existing; }
      const next = cleanMember({ ...existing, ...p.member, id: existing.id, createdAt: existing.createdAt }, { others: members.filter(m => m !== existing), skills: service.tools.skills() });
      Object.assign(existing, next); changed(service, target); return existing;
    }
    case 'removeMember': {
      const target = project(service, p.projectId); const members = target.members || [];
      const index = members.findIndex(m => m.id === p.id); if (index < 0) throw new Error('That member is no longer on the team.');
      const [removed] = members.splice(index, 1);
      recordDeleted(service.store.data.settings, 'member', removed.id, target.name);
      for (const chat of service.store.data.chats) if (chat.memberId === removed.id) chat.memberId = null;
      // Their cards stay on the board, unassigned; they stop reviewing.
      for (const task of target.tasks || []) if (task.assigneeId === removed.id) task.assigneeId = null;
      if (target.reviewGate?.reviewers) target.reviewGate.reviewers = target.reviewGate.reviewers.filter(id => id !== removed.id);
      changed(service, target); return { removed: true };
    }
    case 'addTeam': {
      const template = TEAM_TEMPLATES.find(t => t.id === p.templateId); if (!template) throw new Error('Unknown team template.');
      if (!template.free) service.license.require('teams');
      const target = project(service, p.projectId);
      // Presets the team already has are skipped, so adding a team twice does not duplicate it.
      const have = new Set((target.members || []).map(m => m.presetId));
      const missing = template.presets.filter(id => !have.has(id));
      const members = canAdd(service, target, missing.length); const skills = service.tools.skills();
      const added = missing.map(id => { const m = memberFromPreset(id, members, skills); members.push(m); return m; });
      changed(service, target); return { added };
    }
    // ---- the agent library ----
    case 'saveAgent': {
      const settings = service.store.data.settings; const agents = settings.agents ||= []; const skills = service.tools.skills();
      const existing = p.agent?.id ? agents.find(a => a.id === p.agent.id) : null;
      if (!existing && agents.length >= AGENT_LIMIT) throw new Error(`The library holds up to ${AGENT_LIMIT} agents.`);
      const agent = cleanAgent({ ...existing, ...p.agent, id: existing?.id, createdAt: existing?.createdAt }, { others: agents.filter(a => a !== existing), skills });
      if (existing) Object.assign(existing, agent); else agents.push(agent);
      const updated = syncLinked(service.store.data.projects, agent, skills);
      service.store.save(); service.emitEvent({ type: 'members-updated' });
      return { agent: existing || agent, updatedMembers: updated };
    }
    case 'removeAgent': {
      const settings = service.store.data.settings; const agents = settings.agents || [];
      const agent = agents.find(a => a.id === p.id); if (!agent) throw new Error('That agent is no longer in your library.');
      settings.agents = agents.filter(a => a !== agent);
      // Projects keep their member (now on its own) unless asked to remove it everywhere.
      for (const project of service.store.data.projects) for (const member of [...(project.members || [])]) {
        if (member.agentId !== agent.id) continue;
        if (p.fromProjects === true) await teamRPC(service, 'removeMember', { projectId: project.id, id: member.id }); else member.agentId = null;
      }
      service.store.save(); service.emitEvent({ type: 'members-updated' }); return { removed: true };
    }
    case 'addAgentToProject': {
      const agent = (service.store.data.settings.agents || []).find(a => a.id === p.agentId); if (!agent) throw new Error('That agent is no longer in your library.');
      const target = project(service, p.projectId);
      if ((target.members || []).some(m => m.agentId === agent.id) && p.again !== true) throw new Error(`${agent.name} is already on ${target.name}.`);
      const members = canAdd(service, target); const member = memberFromAgent(agent, members, service.tools.skills());
      members.push(member); changed(service, target); return member;
    }
    case 'saveMemberAsAgent': {
      // A project's member goes into the library and stays linked to it.
      const target = project(service, p.projectId); const member = (target.members || []).find(m => m.id === p.memberId);
      if (!member) throw new Error('That member is no longer on the team.');
      if (member.agentId && (service.store.data.settings.agents || []).some(a => a.id === member.agentId)) throw new Error(`${member.name} is already in your library.`);
      const { agent } = await teamRPC(service, 'saveAgent', { agent: { ...member, id: undefined, agentId: null } });
      member.agentId = agent.id; changed(service, target); return agent;
    }
    case 'agentFromPreset': {
      const preset = PRESETS.find(x => x.id === p.presetId); if (!preset) throw new Error('Unknown preset.');
      if (!preset.free) service.license.require('presets');
      const agents = service.store.data.settings.agents || []; const skills = service.tools.skills();
      let name = preset.name; for (let i = 2; agents.some(a => a.name.toLowerCase() === name.toLowerCase()); i++) name = `${preset.name} ${i}`;
      return (await teamRPC(service, 'saveAgent', { agent: { ...preset, id: undefined, name, presetId: preset.id, skills: preset.skills.filter(id => skills.some(s => s.id === id && !s.locked)) } })).agent;
    }
    case 'addTeamToLibrary': {
      const template = TEAM_TEMPLATES.find(t => t.id === p.templateId); if (!template) throw new Error('Unknown team template.');
      if (!template.free) service.license.require('teams');
      const have = new Set((service.store.data.settings.agents || []).map(a => a.presetId));
      const added = []; for (const id of template.presets) if (!have.has(id)) added.push(await teamRPC(service, 'agentFromPreset', { presetId: id }));
      return { added };
    }
    case 'memberChat': {
      // A direct chat with one member, like a Discord DM: reuse the latest one.
      const target = project(service, p.projectId); const member = (target.members || []).find(m => m.id === p.memberId);
      if (!member) throw new Error('That member is no longer on the team.');
      const existing = service.store.data.chats.find(c => c.projectId === target.id && c.memberId === member.id);
      if (existing) return existing;
      const chat = service.store.addChat(target.id); chat.memberId = member.id; chat.title = `@${member.name}`;
      service.store.save(); return chat;
    }
    case 'saveSkill': {
      const list = service.store.data.settings.skills ||= [];
      const existing = p.skill?.id ? list.find(s => s.id === p.skill.id) : null;
      if (!existing && list.length >= FREE.customSkills) service.license.require('customSkills');
      if (!existing && list.length >= 100) throw new Error('You can have up to 100 custom skills.');
      const skill = cleanSkill({ ...existing, ...p.skill }, { others: list });
      if (existing) Object.assign(existing, skill); else list.push(skill);
      service.store.save(); service.emitEvent({ type: 'settings-updated' }); return skill;
    }
    case 'removeSkill': {
      const list = service.store.data.settings.skills || []; const index = list.findIndex(s => s.id === p.id);
      if (index < 0) throw new Error('That skill no longer exists.');
      const [gone] = list.splice(index, 1); recordDeleted(service.store.data.settings, 'skill', gone.id);
      for (const target of service.store.data.projects) for (const m of target.members || []) m.skills = m.skills.filter(id => id !== p.id);
      service.store.save(); service.emitEvent({ type: 'settings-updated' }); return { removed: true };
    }
    case 'skillDetail': {
      const skill = service.tools.skills().find(s => s.id === p.id); if (!skill) throw new Error('That skill no longer exists.');
      if (skill.locked) return { ...skill, instructions: '', templates: (skill.templates || []).map(t => ({ name: t.name, path: t.path })) };
      return skill;
    }
    case 'exportPack': {
      service.license.require('packs');
      const target = p.projectId ? project(service, p.projectId) : null;
      const pick = (list, ids, key) => Array.isArray(ids) ? list.filter(x => ids.includes(x[key])) : [];
      const pack = buildPack({ name: p.name || (target ? `${target.name} team` : 'Deylan pack'), members: pick(target?.members || [], p.memberIds, 'id'), skills: pick(service.store.data.settings.skills || [], p.skillIds, 'id'), commands: pick(service.store.data.settings.commands || [], p.commandNames, 'name'), customSkills: service.store.data.settings.skills || [] });
      if (!pack.members.length && !pack.skills.length && !pack.commands.length) throw new Error('Choose members, skills or commands to share.');
      return { json: JSON.stringify(pack, null, 1), fileName: `${pack.name.replace(/[^\w -]+/g, '').trim() || 'Deylan pack'}.deylanpack` };
    }
    case 'previewPack': return readPack(p.text, { customSkills: service.store.data.settings.skills || [] });
    case 'importPack': {
      service.license.require('packs');
      const pack = readPack(p.text, { customSkills: service.store.data.settings.skills || [] });
      const target = p.projectId ? project(service, p.projectId) : null;
      if (target && pack.members.length) canAdd(service, target, pack.members.length);
      const added = importPack(pack, { project: target, settings: service.store.data.settings });
      service.store.save(); service.emitEvent({ type: 'members-updated', projectId: target?.id || null }); service.emitEvent({ type: 'settings-updated' });
      return added;
    }
    case 'studioSyncState': return service.studioSync.state(p.projectId || null);
    case 'studioSyncStart': return service.studioSync.start(p.projectId);
    case 'studioSyncStop': return service.studioSync.stop(p.projectId || null);
    case 'studioSyncInstallPlugin': return service.studioSync.installPlugin();
    case 'studioSyncPrefer': { service.license.require('studioSync'); const engine = service.studioSync.engineFor(p.projectId); if (!engine || !['studio', 'files'].includes(p.prefer)) throw new Error('Choose Studio or the files.'); engine.nextPrefer = p.prefer; engine.problem = null; engine.changed(); return { ok: true }; }
    case 'studioSyncResolve': { service.license.require('studioSync'); const engine = service.studioSync.engineFor(p.projectId); if (!engine) throw new Error('Studio Sync is off for this project.'); await engine.resolve(p.path, p.keep); return service.studioSync.state(p.projectId); }
    case 'studioSyncConflict': { const c = service.studioSync.engineFor(p.projectId)?.conflict(p.path); if (!c) throw new Error('That conflict is already settled.'); return c; }
    case 'studioSyncFile': {
      const project = service.store.project(p.projectId);
      if (typeof p.file !== 'string' || !/^[\w ./-]+(\.luau?|\.model\.json)$/.test(p.file) || p.file.includes('..')) throw new Error('Unknown file.');
      const { default: fsp } = await import('node:fs/promises'); const { default: nodePath } = await import('node:path');
      const full = nodePath.join(project.folder, ...p.file.split('/'));
      return { file: p.file, source: (await fsp.readFile(full, 'utf8')).slice(0, 400000) };
    }
    case 'setModelPrice': {
      if (typeof p.selection !== 'string' || !/^[\w-]+:.{1,200}$/.test(p.selection)) throw new Error('Unknown model.');
      const prices = service.store.data.settings.prices ||= {};
      const num = v => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 10000) throw new Error('Enter a price in dollars per million tokens.'); return n; };
      if (p.input === null || p.input === '') delete prices[p.selection]; else prices[p.selection] = { input: num(p.input), output: num(p.output ?? p.input) };
      service.store.save(); return { saved: true };
    }
    case 'backupNow': { const file = await service.backups.write(`manual-${Date.now()}.deylanbackup`); return { saved: file.split(/[\\/]/).pop() }; }
    case 'listBackups': return service.backups.list();
    case 'previewBackup': return summarizeBackup(readBackup(Buffer.from(String(p.data || ''), 'base64')));
    case 'restoreBackup': {
      if (service.agent.runs.size) throw new Error('Stop running tasks before restoring a backup.');
      let buffer;
      if (p.name) { if (!/^[\w.-]+\.deylanbackup$/.test(p.name)) throw new Error('Unknown backup.'); const { default: fsp } = await import('node:fs/promises'); buffer = await fsp.readFile(`${service.backups.folder}/${p.name}`); }
      else buffer = Buffer.from(String(p.data || ''), 'base64');
      await service.studioSync.stop();
      const result = await service.backups.restore(buffer);
      service.emitEvent({ type: 'settings-updated' }); return result;
    }
    case 'relinkProject': {
      const target = project(service, p.id); const { default: fsp } = await import('node:fs/promises');
      if (typeof p.folder !== 'string' || !(await fsp.stat(p.folder).catch(() => null))?.isDirectory()) throw new Error('Choose a folder that exists.');
      target.folder = p.folder; service.index.indexes.delete(target.id); service.store.save(); return { folder: target.folder };
    }
    case 'setSyncFolder': return service.sync.configure(p.folder ?? null);
    case 'syncNow': { service.license.require('sync'); return service.sync.run(); }
    case 'activateLicense': { const state = await service.license.activate(p.key); service.emitEvent({ type: 'settings-updated' }); return state; }
    case 'refreshLicense': { const state = await service.license.validate({ force: true }); service.emitEvent({ type: 'settings-updated' }); return state; }
    case 'deactivateLicense': { const state = await service.license.deactivate(); service.emitEvent({ type: 'settings-updated' }); return state; }
    default: return UNHANDLED;
  }
}
