// Packs: share members, custom skills and commands as one .deylanpack file.
// A pack is untrusted text from someone else: it is validated like anything
// typed in Settings, shown in full before importing, and only ever adds.
import { cleanMember, cleanSkill, freeName } from './members.mjs';
import { cleanCommand, BUILTIN_COMMANDS } from './commands.mjs';
import { BUILTIN_SKILLS } from './library/skills.mjs';
import { newId } from './store.mjs';

export const PACK_FORMAT = 'deylan-pack';
const LIMIT = 2_000_000;

/** A pack from chosen members (of one project), custom skills and commands. */
export function buildPack({ name, members = [], skills = [], commands = [], customSkills = [] }) {
  // Custom skills the members use come along so the pack works on its own.
  const needed = new Set(members.flatMap(m => m.skills).filter(id => !BUILTIN_SKILLS.some(s => s.id === id)));
  const allSkills = [...skills, ...customSkills.filter(s => needed.has(s.id) && !skills.some(x => x.id === s.id))].map(({ id, name, description, instructions }) => ({ id, name, description, instructions }));
  return { format: PACK_FORMAT, version: 1, name: String(name || 'Deylan pack').slice(0, 80), createdAt: new Date().toISOString(),
    // Models depend on each person's accounts, so members travel on Auto.
    members: members.map(({ id, name, role, color, icon, about, skills, access, presetId }) => ({ id, name, role, color, icon, about, skills, access, model: 'AUTO', presetId })),
    skills: allSkills, commands: commands.map(({ name, description, prompt }) => ({ name, description, prompt })) };
}

/** Parses and checks a pack; throws with a readable reason. */
export function readPack(text, { customSkills = [] } = {}) {
  if (typeof text !== 'string' || text.length > LIMIT) throw new Error('That file is not a Deylan pack (or is over 2 MB).');
  let pack; try { pack = JSON.parse(text); } catch { throw new Error('That file is not a Deylan pack.'); }
  if (!pack || pack.format !== PACK_FORMAT || pack.version !== 1) throw new Error('That file is not a Deylan pack this version can read.');
  const list = (value, max) => { if (value === undefined) return []; if (!Array.isArray(value) || value.length > max) throw new Error('The pack is damaged.'); return value; };
  const skills = list(pack.skills, 100).map(s => ({ ...cleanSkill({ ...s, id: undefined }, { others: [] }), packId: String(s?.id || '') }));
  const known = [...BUILTIN_SKILLS, ...customSkills, ...skills.map(s => ({ id: s.packId }))];
  const members = []; for (const m of list(pack.members, 40)) members.push(cleanMember({ ...m, id: undefined, model: 'AUTO', createdAt: undefined }, { others: members, skills: known }));
  const commands = []; for (const c of list(pack.commands, 100)) { try { commands.push(cleanCommand(c)); } catch { /* A built-in or invalid name is left out. */ } }
  if (!members.length && !skills.length && !commands.length) throw new Error('The pack is empty.');
  return { name: String(pack.name || 'Deylan pack').slice(0, 80), members, skills, commands };
}

/** Adds a pack's contents; names that already exist get a number or are skipped. */
export function importPack(pack, { project, settings }) {
  const added = { members: [], skills: [], commands: [], skipped: [] };
  const customSkills = settings.skills ||= [];
  const skillIds = new Map();
  for (const skill of pack.skills) {
    const same = customSkills.find(s => s.name.toLowerCase() === skill.name.toLowerCase());
    if (same) { skillIds.set(skill.packId, same.id); added.skipped.push(`skill ${skill.name} (you have one with that name)`); continue; }
    const { packId, ...rest } = skill; const stored = { ...rest, id: `custom-${newId().slice(0, 8)}` };
    customSkills.push(stored); skillIds.set(packId, stored.id); added.skills.push(stored.name);
  }
  const commands = settings.commands ||= [];
  for (const command of pack.commands) {
    if (commands.some(c => c.name === command.name) || BUILTIN_COMMANDS.some(c => c.name === command.name)) { added.skipped.push(`/${command.name} (already exists)`); continue; }
    commands.push(command); added.commands.push(`/${command.name}`);
  }
  if (pack.members.length) {
    if (!project) throw new Error('Open a project to add the pack’s members to it.');
    const members = project.members ||= [];
    for (const member of pack.members) {
      const name = freeName(member.name, members);
      members.push({ ...member, id: newId(), name, skills: member.skills.map(id => skillIds.get(id) || id), createdAt: Date.now() });
      added.members.push(name);
    }
  }
  return added;
}
