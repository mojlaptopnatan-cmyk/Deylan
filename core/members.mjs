// Project members: AI teammates with a name, a role, a personality prompt,
// equipped skills, a model and their own permissions. You talk to one with
// @Name (or in a chat opened from their profile); Dev Mode hands its tasks to
// them. Members only narrow what Deylan may do: approvals still apply.
import { newId } from './store.mjs';
import { BUILTIN_SKILLS } from './library/skills.mjs';
import { PRESETS } from './library/presets.mjs';
import { FREE } from './pro.mjs';

export const MEMBER_LIMIT = 20;
export const ACCESS_LEVELS = ['write', 'read', 'none'];
export const DEFAULT_ACCESS = { files: 'write', roblox: 'write', blender: 'write', commands: true, web: false, desktop: false, images: true };
const RESERVED = new Set(['everyone', 'here', 'team', 'deylan', 'director']);
const COLOR = /^#[0-9a-f]{6}$/i;

export function cleanAccess(input = {}) {
  const level = (value, fallback) => ACCESS_LEVELS.includes(value) ? value : fallback;
  const flag = (value, fallback) => typeof value === 'boolean' ? value : fallback;
  return { files: level(input.files, 'write'), roblox: level(input.roblox, 'write'), blender: level(input.blender, 'write'), commands: flag(input.commands, true), web: flag(input.web, false), desktop: flag(input.desktop, false), images: flag(input.images, true) };
}

/** Checks a member from the profile editor; `others` are the project's other members. */
export const RESPONSE_STYLES = ['concise', 'balanced', 'detailed'];
/** Options an agent carries beyond who they are: extra rules, reply style, effort, specialties, its library link. */
function agentOptions(input) {
  const instructions = String(input.instructions || '').trim(); if (instructions.length > 4000) throw new Error('Keep the extra instructions under 4,000 characters.');
  const description = String(input.description || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const tags = [...new Set((Array.isArray(input.tags) ? input.tags : []).map(t => String(t).replace(/\s+/g, ' ').trim().slice(0, 24)).filter(Boolean))].slice(0, 8);
  const effort = typeof input.effort === 'string' && /^[a-z]{2,12}$/.test(input.effort) ? input.effort : 'default';
  return { instructions, description, tags, effort, responseStyle: RESPONSE_STYLES.includes(input.responseStyle) ? input.responseStyle : 'balanced', agentId: typeof input.agentId === 'string' && /^[\w-]{4,60}$/.test(input.agentId) ? input.agentId : null };
}

export function cleanMember(input, { others = [], skills = [] } = {}) {
  if (!input || typeof input !== 'object') throw new Error('Invalid member.');
  const name = String(input.name || '').replace(/\s+/g, ' ').trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,23}$/u.test(name)) throw new Error('Give the member a name of up to 24 letters, numbers, spaces, dots, dashes or underscores.');
  if (RESERVED.has(name.toLowerCase())) throw new Error(`“${name}” is reserved. Pick another name.`);
  if (others.some(m => m.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a member called ${name}.`);
  const role = String(input.role || '').trim().slice(0, 40) || 'Teammate';
  const about = String(input.about || '').trim(); if (about.length > 6000) throw new Error('Keep “Who they are” under 6,000 characters.');
  const known = new Set(skills.map(s => s.id));
  const equipped = [...new Set((Array.isArray(input.skills) ? input.skills : []).filter(id => known.has(id)))].slice(0, 12);
  if (input.model !== undefined && input.model !== null && (typeof input.model !== 'string' || input.model.length > 250)) throw new Error('Invalid model.');
  const icon = typeof input.icon === 'string' && [...input.icon].length <= 4 && input.icon.trim() ? input.icon.trim() : '';
  return { id: input.id || newId(), name, role, color: COLOR.test(input.color || '') ? input.color : '#5865f2', icon, about, skills: equipped, access: cleanAccess(input.access), model: input.model || 'AUTO', presetId: typeof input.presetId === 'string' ? input.presetId.slice(0, 40) : null, createdAt: input.createdAt || Date.now(), updatedAt: Date.now(), voice: typeof input.voice === 'string' && input.voice.length <= 200 ? input.voice : null, dailyTokenLimit: Number.isInteger(Number(input.dailyTokenLimit)) && Number(input.dailyTokenLimit) > 0 ? Math.min(Number(input.dailyTokenLimit), 1e10) : 0, ...agentOptions(input) };
}

/** A free name for a preset's suggested name ("Kai", then "Kai 2"). */
export function freeName(base, members) {
  const taken = new Set(members.map(m => m.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

export function memberFromPreset(presetId, members, skills) {
  const preset = PRESETS.find(p => p.id === presetId); if (!preset) throw new Error('Unknown preset.');
  return cleanMember({ ...preset, skills: preset.skills.filter(id => skills.some(s => s.id === id && !s.locked)), id: undefined, name: freeName(preset.name, members), presetId: preset.id }, { others: members, skills });
}

/** Built-in skills plus the user's own, each marked locked when the free version cannot use it. */
export function skillLibrary(settings, pro) {
  const custom = (settings.skills || []).map((s, index) => ({ ...s, group: 'Custom', builtin: false, locked: !pro && index >= FREE.customSkills }));
  return [...BUILTIN_SKILLS.map(s => ({ ...s, locked: !pro && !FREE.skills.includes(s.id) })), ...custom];
}

export function cleanSkill(input, { others = [] } = {}) {
  if (!input || typeof input !== 'object') throw new Error('Invalid skill.');
  const name = String(input.name || '').trim().slice(0, 60); if (!name) throw new Error('Give the skill a name.');
  const instructions = String(input.instructions || '').trim(); if (!instructions || instructions.length > 12000) throw new Error('Write the skill’s instructions (up to 12,000 characters).');
  const id = input.id || `custom-${newId().slice(0, 8)}`;
  if (BUILTIN_SKILLS.some(s => s.id === id)) throw new Error('That is a built-in skill.');
  if (others.some(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a skill called ${name}.`);
  return { id, name, description: String(input.description || '').trim().slice(0, 200), instructions, updatedAt: Date.now() };
}

/** The first member addressed with @Name in the text (longest names win, so "@Kai 2" is not "@Kai"). */
export function findMention(text, members) {
  if (!text || !members?.length) return null;
  const sorted = [...members].sort((a, b) => b.name.length - a.name.length);
  let best = null;
  for (const member of sorted) {
    const escaped = member.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu').exec(text);
    if (match && (!best || match.index < best.index)) best = { member, index: match.index };
  }
  return best?.member || null;
}
export const mentionsEveryone = text => /(^|\s)@(everyone|team)\b/i.test(text || '');

/** Which permission a tool needs: files, roblox, blender, commands, web, desktop, images, or free. */
export function toolGroup(name, tools) {
  if (['list_files', 'search_files', 'semantic_search', 'read_file'].includes(name)) return ['files', 'read'];
  if (['write_file', 'edit_file', 'move_file', 'delete_file'].includes(name)) return ['files', 'write'];
  if (['run_command', 'start_server', 'stop_server', 'list_processes'].includes(name)) return ['commands'];
  if (name === 'http_request') return ['web'];
  if (name.startsWith('desktop_')) return ['desktop'];
  if (name === 'generate_image') return ['images'];
  if (name === 'save_icon') return ['files', 'write'];
  if (name === 'install_starter_kit') return ['roblox', 'write'];
  if (name === 'publish_check') return ['roblox', 'read'];
  if (name === 'find_roblox_icons') return ['free'];
  if (name === 'roblox_marketplace_search') return ['roblox', 'read'];
  if (name.startsWith('roblox_') || name.startsWith('opencloud_')) return ['roblox', tools?.isReadOnly?.(name) ? 'read' : 'write'];
  if (name === 'blender_render') return ['blender', 'write'];
  if (name.startsWith('mcp_')) {
    const integration = tools?.routes?.get(name)?.client?.config?.integration;
    const level = tools?.isReadOnly?.(name) ? 'read' : 'write';
    if (integration === 'roblox' || integration === 'blender') return [integration, level];
    return ['commands'];
  }
  return ['free']; // remember, use_skill
}

/** The tools a member may use. */
export function memberTools(available, member, tools) {
  if (!member) return available;
  const access = cleanAccess(member.access);
  return available.filter(t => {
    const [group, level] = toolGroup(t.name, tools);
    if (group === 'free') return true;
    if (['files', 'roblox', 'blender'].includes(group)) return access[group] === 'write' || (access[group] === 'read' && level === 'read');
    return access[group] === true;
  });
}

export function describeAccess(access) {
  const a = cleanAccess(access); const parts = [];
  for (const [key, label] of [['files', 'project files'], ['roblox', 'Roblox Studio'], ['blender', 'Blender']]) parts.push(a[key] === 'write' ? `edit ${label}` : a[key] === 'read' ? `read ${label}` : `no ${label}`);
  for (const [key, label] of [['commands', 'run commands'], ['web', 'web requests'], ['desktop', 'control the desktop'], ['images', 'generate images']]) if (a[key]) parts.push(label);
  return parts.join(', ');
}

/** The member's part of the system prompt: who they are and their skills. */
export function memberPrompt(member, library) {
  const skills = member.skills.map(id => library.find(s => s.id === id)).filter(Boolean);
  const usable = skills.filter(s => !s.locked);
  return [
    `You are ${member.name}, the ${member.role} on this project's team. Speak as ${member.name}, in first person, and stay in your role. Your teammates and the user can see your name next to your replies.`,
    member.about ? `Who you are (written by the user):\n${member.about}` : '',
    member.tags?.length ? `Your specialties: ${member.tags.join(', ')}.` : '',
    member.instructions ? `Rules the user set for you (always follow them):\n${member.instructions}` : '',
    member.responseStyle === 'concise' ? 'Keep replies short: the result, the key detail, nothing extra.' : member.responseStyle === 'detailed' ? 'Give thorough replies: explain what you did, why, and what to check.' : '',
    `Your permissions: ${describeAccess(member.access)}. If a task needs something you are not allowed to do, say which teammate (or the user) should do it.`,
    usable.length ? `Your skills (follow them):\n${usable.map(s => `## ${s.name}\n${s.instructions}${s.templates?.length ? `\nTemplate modules available through use_skill("${s.id}"): ${s.templates.map(t => t.name).join(', ')}` : ''}`).join('\n\n')}` : '',
    skills.length > usable.length ? `Skills that need Deylan Pro and are not active: ${skills.filter(s => s.locked).map(s => s.name).join(', ')}.` : '',
  ].filter(Boolean).join('\n\n');
}

/** The short form the Dev Mode lead sees when assigning tasks. */
export const memberCard = (member, library) => ({ id: member.id, name: member.name, role: member.role, about: member.about.slice(0, 400), ...(member.tags?.length ? { specialties: member.tags } : {}), skills: member.skills.map(id => library.find(s => s.id === id && !s.locked)?.name).filter(Boolean), permissions: describeAccess(member.access), model: member.model });

export const publicMember = (member) => ({ ...member });

export const USE_SKILL_TOOL = {
  name: 'use_skill',
  description: 'Load a skill playbook: rules, pitfalls and a checklist for a kind of work, plus any ready-made Luau modules it ships. Load the matching skill before doing that kind of work.',
  schema: { type: 'object', properties: { id: { type: 'string', description: 'Skill id from the list in your instructions' } }, required: ['id'], additionalProperties: false },
};

export function useSkill(library, id) {
  const skill = library.find(s => s.id === id);
  if (!skill) throw new Error(`There is no skill called ${id}.`);
  if (skill.locked) throw new Error(`${skill.name} needs Deylan Pro.`);
  return { id: skill.id, name: skill.name, instructions: skill.instructions, templates: (skill.templates || []).map(t => ({ name: t.name, suggestedPath: t.path, code: t.code })) };
}

export const skillIndex = library => library.filter(s => !s.locked).map(s => `- ${s.id}: ${s.name} — ${s.description || s.instructions.slice(0, 100)}`).join('\n');
