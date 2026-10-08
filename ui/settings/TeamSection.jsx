import { useState } from 'react';
import { Button, IconButton } from '../components/Button.jsx';
import { Badge, EmptyState } from '../components/Display.jsx';
import { Field, TextArea, TextInput } from '../components/Controls.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';
import { openTeamDialog } from '../team/TeamDialogs.jsx';

/** The project's members: add from presets or templates, edit, remove. */
export function TeamSection() {
  const { state, project, action, safely } = useApp(); const confirm = useConfirm();
  if (!project) return <EmptyState icon="users" title="No project selected">Open a project to build its team.</EmptyState>;
  const members = project.members || [];
  const limit = state.pro.active ? null : state.freeLimits.membersPerProject;
  return <>
    <p className="lead">Members are AI teammates for <strong>{project.name}</strong>. Each has a role, a personality, skills, a model and permissions. Talk to one with <code>@Name</code>, to everyone with <code>@everyone</code> (the lead plans and hands out the work), or open a direct chat from their profile.</p>
    <div className="button-row"><Button icon="plus" onClick={() => openTeamDialog({ kind: 'add' })}>Add members</Button><Button variant="secondary" onClick={() => openTeamDialog({ kind: 'edit', member: null })}>Create custom member</Button>{limit && <span className="subtext">{members.length} of {limit} members · <Badge tone="accent">Pro</Badge> for more</span>}</div>
    {!members.length ? <EmptyState icon="users" title="No members yet">Start with the Starter team (a lead, a scripter and a tester) or pick presets one by one.</EmptyState>
      : <ul className="deylan-team-list" aria-label="Team members">{members.map(m => <li key={m.id}>
        <MemberAvatar member={m} size={40}/>
        <div><strong style={{ color: m.color }}>{m.name}</strong><span>{m.role} · {m.skills.length} skill{m.skills.length === 1 ? '' : 's'} · {m.model === 'AUTO' ? 'Auto' : m.model.split(':').slice(1).join(':')}</span></div>
        <IconButton icon="edit" size="sm" label={`Edit ${m.name}`} onClick={() => openTeamDialog({ kind: 'edit', member: m })}/>
        <IconButton icon="trash" size="sm" danger label={`Remove ${m.name}`} onClick={async () => { if (await confirm({ title: `Remove ${m.name}?`, body: 'Their chats stay; the member leaves the team.', confirmLabel: 'Remove', danger: true })) safely(action('removeMember', { projectId: project.id, id: m.id }, `${m.name} left the team`)); }}/>
      </li>)}</ul>}
  </>;
}

const blankSkill = { name: '', description: '', instructions: '' };

/** The skill library: built-in playbooks and your own. */
export function SkillsSection() {
  const { state, action, safely } = useApp(); const confirm = useConfirm();
  const [form, setForm] = useState(null);
  const groups = [...new Set(state.skillLibrary.filter(s => s.builtin).map(s => s.group))];
  const custom = state.skillLibrary.filter(s => !s.builtin);
  const save = e => { e.preventDefault(); safely(action('saveSkill', { skill: form }, `${form.name} saved`).then(() => setForm(null))); };
  return <>
    <p className="lead">Skills are playbooks members follow: rules, pitfalls, checklists and ready-made Luau modules. Equip them on a member, or any chat loads the right one by itself when it needs it.</p>
    {groups.map(group => <div key={group}><div className="settings-section-title">{group}</div>
      <ul className="deylan-skill-list">{state.skillLibrary.filter(s => s.builtin && s.group === group).map(s => <li key={s.id}>
        <div><strong>{s.name}{s.locked && <Badge tone="accent">Pro</Badge>}</strong><span>{s.description}{s.templates.length ? ` · includes ${s.templates.join(', ')}` : ''}</span></div>
        <Button size="sm" variant="secondary" onClick={() => openTeamDialog({ kind: 'skill', id: s.id })}>View</Button>
      </li>)}</ul></div>)}
    <div className="settings-section-title">Your skills</div>
    {form ? <form className="deylan-command-form" onSubmit={save} aria-label="Skill">
      <Field label="Name">{id => <TextInput id={id} autoFocus placeholder="Our code style" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/>}</Field>
      <Field label="Description">{id => <TextInput id={id} placeholder="How we name things and structure modules" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}/>}</Field>
      <Field label="Instructions" description="Rules and checklists the member follows. Markdown works.">{id => <TextArea id={id} rows={8} value={form.instructions} onChange={e => setForm({ ...form, instructions: e.target.value })}/>}</Field>
      <div className="button-row"><Button type="submit" disabled={!form.name.trim() || !form.instructions.trim()}>Save skill</Button><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div>
    </form> : <div className="button-row"><Button icon="plus" onClick={() => setForm(blankSkill)}>New skill</Button>{!state.pro.active && <span className="subtext">Free: {state.freeLimits.customSkills} custom skills</span>}</div>}
    {custom.length > 0 && <ul className="deylan-skill-list">{custom.map(s => <li key={s.id}>
      <div><strong>{s.name}{s.locked && <Badge tone="accent">Pro</Badge>}</strong><span>{s.description}</span></div>
      <IconButton icon="edit" size="sm" label={`Edit ${s.name}`} onClick={() => action('skillDetail', { id: s.id }).then(full => setForm({ id: full.id, name: full.name, description: full.description, instructions: full.instructions }), () => {})}/>
      <IconButton icon="trash" size="sm" danger label={`Delete ${s.name}`} onClick={async () => { if (await confirm({ title: `Delete ${s.name}?`, body: 'Members who had it equipped lose it.', confirmLabel: 'Delete', danger: true })) safely(action('removeSkill', { id: s.id }, `${s.name} deleted`)); }}/>
    </li>)}</ul>}
  </>;
}
