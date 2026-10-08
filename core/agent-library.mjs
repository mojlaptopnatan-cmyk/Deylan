// The agent library: agents you create once and add to any project. A project
// member added from the library stays linked (member.agentId), so editing the
// agent updates it in every project that uses it. New projects can start with
// the agents marked "join every new project".
import { newId } from './store.mjs';
import { cleanMember, freeName } from './members.mjs';

export const AGENT_LIMIT = 100;

/** Checks a library agent; `others` are the other saved agents (names are unique in the library). */
export function cleanAgent(input, { others = [], skills = [] } = {}) {
  const agent = cleanMember({ ...input, agentId: null }, { others, skills });
  return { ...agent, id: input.id && /^agent-[\w-]{4,60}$/.test(input.id) ? input.id : `agent-${newId()}`, agentId: null, autoJoin: input.autoJoin === true };
}

/** A project member made from a library agent, linked to it. */
export function memberFromAgent(agent, members, skills) {
  const { autoJoin, ...fields } = agent;
  return cleanMember({ ...fields, id: undefined, agentId: agent.id, name: freeName(agent.name, members), createdAt: undefined }, { others: members, skills });
}

/** Copies an agent's changes onto every linked member; a name taken in a project keeps the member's old name there. */
export function syncLinked(projects, agent, skills) {
  let updated = 0;
  for (const project of projects) for (const member of project.members || []) {
    if (member.agentId !== agent.id) continue;
    const others = project.members.filter(m => m !== member);
    const { autoJoin, ...fields } = agent;
    const name = others.some(m => m.name.toLowerCase() === agent.name.toLowerCase()) ? member.name : agent.name;
    Object.assign(member, cleanMember({ ...fields, id: member.id, name, agentId: agent.id, createdAt: member.createdAt }, { others, skills })); updated++;
  }
  return updated;
}

/** Where an agent is used: project id and the member there. */
export const usesOf = (projects, agentId) => projects.flatMap(p => (p.members || []).filter(m => m.agentId === agentId).map(m => ({ projectId: p.id, projectName: p.name, memberId: m.id })));
