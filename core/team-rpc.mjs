// Requests for members, skills, team templates and the Pro license.
// `teamRPC` returns undefined for methods it does not handle.
import { cleanMember, memberFromPreset, cleanSkill, MEMBER_LIMIT } from './members.mjs';
import { PRESETS, TEAM_TEMPLATES } from './library/presets.mjs';
import { FREE } from './pro.mjs';

const UNHANDLED = undefined;

/** Library data for the renderer: presets, team templates and skills, marked locked when they need Pro. */
export function teamState(service) {
  const pro = service.license.active;
  return {
    presets: PRESETS.map(p => ({ ...p, locked: !pro && !p.free })),
    teamTemplates: TEAM_TEMPLATES.map(t => ({ ...t, locked: !pro && !t.free })),
    skillLibrary: service.tools.skills().map(({ instructions, templates, ...s }) => ({ ...s, templates: (templates || []).map(t => t.name), instructions: s.locked ? '' : instructions })),
    freeLimits: FREE,
    activeMembers: [...(service.agent.activeMembers?.values() || [])],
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
      const next = cleanMember({ ...existing, ...p.member, id: existing.id, createdAt: existing.createdAt }, { others: members.filter(m => m !== existing), skills: service.tools.skills() });
      Object.assign(existing, next); changed(service, target); return existing;
    }
    case 'removeMember': {
      const target = project(service, p.projectId); const members = target.members || [];
      const index = members.findIndex(m => m.id === p.id); if (index < 0) throw new Error('That member is no longer on the team.');
      const [removed] = members.splice(index, 1);
      for (const chat of service.store.data.chats) if (chat.memberId === removed.id) chat.memberId = null;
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
      list.splice(index, 1);
      for (const target of service.store.data.projects) for (const m of target.members || []) m.skills = m.skills.filter(id => id !== p.id);
      service.store.save(); service.emitEvent({ type: 'settings-updated' }); return { removed: true };
    }
    case 'skillDetail': {
      const skill = service.tools.skills().find(s => s.id === p.id); if (!skill) throw new Error('That skill no longer exists.');
      if (skill.locked) return { ...skill, instructions: '', templates: (skill.templates || []).map(t => ({ name: t.name, path: t.path })) };
      return skill;
    }
    case 'activateLicense': { const state = await service.license.activate(p.key); service.emitEvent({ type: 'settings-updated' }); return state; }
    case 'refreshLicense': { const state = await service.license.validate({ force: true }); service.emitEvent({ type: 'settings-updated' }); return state; }
    case 'deactivateLicense': { const state = await service.license.deactivate(); service.emitEvent({ type: 'settings-updated' }); return state; }
    default: return UNHANDLED;
  }
}
