import { useMemo, useState } from 'react';
import { dc } from '../theme/discord.js';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { Badge, EmptyState } from '../components/Display.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { TextInput } from '../components/Controls.jsx';
import { useMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';
import { openTeamDialog } from '../team/TeamDialogs.jsx';

// Your agents: made once, customised, and added to any project. A project's
// "Add members" lands here with that project chosen.

const STYLE = { concise: 'Concise', balanced: 'Balanced', detailed: 'Detailed' };

export function AgentLibrary() {
  const { state, nav, navigate, safely, action, toast } = useApp(); const menu = useMenu(); const confirm = useConfirm();
  const [query, setQuery] = useState('');
  const agents = state.agents || [];
  const target = nav.addTo ? state.projects.find(p => p.id === nav.addTo) : null;
  const shown = useMemo(() => { const q = query.trim().toLowerCase(); return q ? agents.filter(a => [a.name, a.role, a.description, ...(a.tags || [])].join(' ').toLowerCase().includes(q)) : agents; }, [agents, query]);
  const skillName = id => state.skillLibrary.find(s => s.id === id)?.name || id;
  const onProject = (agent, project) => (project?.members || []).some(m => m.agentId === agent.id);
  const add = (agent, project) => safely(action('addAgentToProject', { agentId: agent.id, projectId: project.id }, `${agent.name} joined ${project.name}`));
  const chooseProject = (event, agent) => menu.open(event.currentTarget, [
    { heading: 'Add to project' },
    ...state.projects.map(p => ({ label: p.name, icon: onProject(agent, p) ? 'check' : 'folder', hint: onProject(agent, p) ? 'Already on the team' : `${(p.members || []).length} members`, disabled: onProject(agent, p), onSelect: () => add(agent, p) })),
    ...(state.projects.length ? [] : [{ label: 'Create a project first', icon: 'info', disabled: true }]),
  ], { label: `Add ${agent.name}`, align: 'end' });
  const remove = async agent => {
    const used = agent.uses?.length || 0;
    if (!await confirm({ title: `Delete ${agent.name}?`, body: used ? `${agent.name} is on ${used} project team${used === 1 ? '' : 's'}. They stay there as project members (no longer linked); only the saved agent is deleted.` : `${agent.name} is removed from your agents.`, confirmLabel: 'Delete agent', danger: true })) return;
    safely(action('removeAgent', { id: agent.id }, `${agent.name} deleted`));
  };
  const duplicate = agent => { const { id, uses, createdAt, updatedAt, ...rest } = agent; openTeamDialog({ kind: 'agent', agent: { ...rest, name: `${agent.name} 2`.slice(0, 24), autoJoin: false } }); };
  const have = new Set(agents.map(a => a.presetId).filter(Boolean));

  return <div className="page-inner agent-library">
    {target && <div className={dc('settingsCard') + ' agent-adding'} role="status">
      <Icon name="users" size={18}/><span>Adding agents to <strong>{target.name}</strong>. Pick from your agents, a preset or a team below.</span>
      <Button size="sm" variant="secondary" onClick={() => navigate({ area: 'project', projectId: target.id, addTo: null })}>Done</Button>
    </div>}
    <div className="agent-library-head">
      <div><h2>Your agents</h2><p className="subtext">Create an agent once (who they are, rules, model, skills and permissions) and add it to any project. Editing it updates every project that uses it.</p></div>
      <Button icon="plus" onClick={() => openTeamDialog({ kind: 'agent', agent: {}, addTo: target?.id })}>New agent</Button>
    </div>
    {agents.length > 3 && <TextInput aria-label="Search agents" placeholder="Search by name, role or specialty" value={query} onChange={e => setQuery(e.target.value)}/>}
    {!agents.length ? <EmptyState icon="users" title="No saved agents yet" action={<Button icon="plus" onClick={() => openTeamDialog({ kind: 'agent', agent: {}, addTo: target?.id })}>Create your first agent</Button>}>Make one from scratch, or save a preset below and customise it.</EmptyState>
      : <div className="agent-grid" role="list" aria-label="Your agents">{shown.map(agent => <article key={agent.id} role="listitem" className={dc('settingsCard') + ' agent-card'} style={{ '--banner': agent.color }} aria-label={agent.name}>
        <div className="banner"/>
        <div className="agent-card-top"><MemberAvatar member={agent} size={52}/>
          <div className="agent-card-actions">
            <IconButton icon="edit" size="sm" label={`Edit ${agent.name}`} onClick={() => openTeamDialog({ kind: 'agent', agent })}/>
            <IconButton icon="copy" size="sm" label={`Duplicate ${agent.name}`} onClick={() => duplicate(agent)}/>
            <IconButton icon="trash" size="sm" danger label={`Delete ${agent.name}`} onClick={() => remove(agent)}/>
          </div>
        </div>
        <h3>{agent.name}{agent.autoJoin && <Badge tone="accent">Every new project</Badge>}</h3>
        <span className="agent-role" style={{ color: agent.color }}>{agent.role}</span>
        <p>{agent.description || agent.about?.split('\n')[0] || 'No description yet.'}</p>
        {(agent.tags || []).length > 0 && <div className="chips">{agent.tags.map(t => <span key={t}>{t}</span>)}</div>}
        <dl className="agent-facts">
          <div><dt>Model</dt><dd>{agent.model === 'AUTO' ? 'Auto' : agent.model.split(':').slice(1).join(':')}{agent.effort && agent.effort !== 'default' && agent.model !== 'AUTO' ? ` · ${agent.effort}` : ''}</dd></div>
          <div><dt>Replies</dt><dd>{STYLE[agent.responseStyle] || 'Balanced'}</dd></div>
          <div><dt>Skills</dt><dd>{agent.skills?.length ? agent.skills.slice(0, 3).map(skillName).join(', ') + (agent.skills.length > 3 ? ` +${agent.skills.length - 3}` : '') : 'None'}</dd></div>
          <div><dt>Used in</dt><dd>{agent.uses?.length ? agent.uses.map(u => u.projectName).join(', ') : 'No projects yet'}</dd></div>
        </dl>
        <div className="agent-card-foot">
          {target ? (onProject(agent, target) ? <Button size="sm" variant="secondary" disabled icon="check">On {target.name}</Button> : <Button size="sm" icon="plus" onClick={() => add(agent, target)}>Add to {target.name}</Button>)
            : <Button size="sm" icon="plus" onClick={e => chooseProject(e, agent)}>Add to project</Button>}
          {target && <Button size="sm" variant="ghost" onClick={e => chooseProject(e, agent)}>Other project…</Button>}
        </div>
      </article>)}{!shown.length && <p className="subtext">No agent matches “{query}”.</p>}</div>}

    <div className="agent-library-head"><div><h2>Start from a preset</h2><p className="subtext">Save a ready-made agent to your agents, then customise it.</p></div></div>
    <div className="preset-grid">{state.presets.map(p => <article key={p.id} className={dc('settingsCard') + ' preset-card'} style={{ '--banner': p.color }}>
      <div className="banner"/><MemberAvatar member={p} size={48}/>
      <h3>{p.role}{p.locked && <Badge tone="accent">Pro</Badge>}</h3>
      <p>{p.about.split('\n')[0]}</p>
      <div className="chips">{p.skills.map(id => <span key={id}>{skillName(id)}</span>)}</div>
      <Button size="sm" variant={have.has(p.id) ? 'secondary' : 'primary'} onClick={() => safely(action('agentFromPreset', { presetId: p.id }).then(agent => { toast(`${agent.name} saved to your agents`, { tone: 'success' }); if (target) return action('addAgentToProject', { agentId: agent.id, projectId: target.id }, `${agent.name} joined ${target.name}`); }))}>{target ? `Save and add to ${target.name}` : have.has(p.id) ? 'Save another' : 'Save to my agents'}</Button>
    </article>)}</div>

    <div className="agent-library-head"><div><h2>Team templates</h2><p className="subtext">A whole team at once: saved to your agents{target ? ` and added to ${target.name}` : ''}.</p></div></div>
    <div className="team-templates">{state.teamTemplates.map(t => <article key={t.id} className={dc('settingsCard') + ' team-template'}>
      <div className="avatars">{t.presets.map(id => state.presets.find(p => p.id === id)).filter(Boolean).map(p => <MemberAvatar key={p.id} member={p} size={32}/>)}</div>
      <div className="text"><h3>{t.name}{t.locked && <Badge tone="accent">Pro</Badge>}</h3><p>{t.description}</p></div>
      <Button size="sm" onClick={() => safely(action('addTeamToLibrary', { templateId: t.id }).then(async ({ added }) => {
        if (target) { const ids = t.presets.map(id => (state.agents || []).concat(added).find(a => a.presetId === id)).filter(Boolean); for (const a of ids) if (!onProject(a, target)) await action('addAgentToProject', { agentId: a.id, projectId: target.id }).catch(() => {}); toast(`${t.name} joined ${target.name}`, { tone: 'success' }); }
        else toast(added.length ? `${added.length} agent${added.length === 1 ? '' : 's'} saved` : 'This team is already in your agents', { tone: 'success' });
      }))}>{target ? `Add team to ${target.name}` : 'Save team'}</Button>
    </article>)}</div>
  </div>;
}
