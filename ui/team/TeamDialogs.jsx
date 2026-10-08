import { useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Badge } from '../components/Display.jsx';
import { Field, NativeSelect, Switch, TextArea, TextInput, Tabs } from '../components/Controls.jsx';
import { ModelSelect } from '../components/ModelControls.jsx';
import { useApp } from '../AppContext.js';
import { MemberAvatar } from './MemberAvatar.jsx';
import { dc } from '../theme/discord.js';
import { voices } from '../lib/speech.js';

// Member dialogs open from anywhere (member list, profile card, settings,
// the composer) through this event, so they need no shared parent.
const events = new EventTarget();
export const openTeamDialog = detail => events.dispatchEvent(new CustomEvent('open', { detail }));

const COLORS = ['#5865f2', '#3ba55c', '#faa61a', '#ed4245', '#eb459e', '#00b0f4', '#9b84ee', '#a67c52', '#43b581', '#f47fff', '#747f8d', '#1abc9c'];
const ICONS = ['🧭', '⚡', '🔍', '🛡️', '📈', '🎨', '🏗️', '💎', '🤖', '🗿', '🧠', '🎮', '🔧', '🚀', '🐉', '👾', '🦊', '🌟'];
const LEVELS = [['write', 'Can edit'], ['read', 'Read only'], ['none', 'No access']];
const blank = { name: '', role: '', color: '#5865f2', icon: '🧠', about: '', description: '', instructions: '', responseStyle: 'balanced', effort: 'default', tags: [], autoJoin: false, skills: [], model: 'AUTO', access: { files: 'write', roblox: 'write', blender: 'write', commands: true, web: false, desktop: false, images: true } };

export function TeamDialogs() {
  const [dialog, setDialog] = useState(null); const { settingsOpen } = useApp();
  const inSettings = useRef(settingsOpen); inSettings.current = settingsOpen;
  useEffect(() => { const listener = e => setDialog({ ...e.detail, fromSettings: inSettings.current }); events.addEventListener('open', listener); return () => events.removeEventListener('open', listener); }, []);
  // Settings opened over a dialog (for example Deylan Pro from an upgrade prompt) hides it until Settings closes.
  if (!dialog || (settingsOpen && !dialog.fromSettings)) return null;
  const close = () => setDialog(null);
  if (dialog.kind === 'edit') return <MemberEditor member={dialog.member} close={close}/>;
  if (dialog.kind === 'agent') return <MemberEditor agent={dialog.agent || {}} addTo={dialog.addTo} close={close}/>;
  if (dialog.kind === 'add') return <AddRedirect close={close}/>;
  if (dialog.kind === 'skill') return <SkillDetail id={dialog.id} close={close}/>;
  return null;
}

/** Create or edit a member: identity, who they are, model, skills and permissions. */
export function MemberEditor({ member, agent, addTo, close }) {
  const { state, project, action, safely } = useApp();
  // A member added from the library edits its agent: the change reaches every project that uses it.
  const linked = !agent && member?.agentId ? state.agents?.find(a => a.id === member.agentId) : null;
  const libraryMode = Boolean(agent || linked); const source = agent || linked || member;
  const [form, setForm] = useState(() => structuredClone({ ...blank, ...source, access: { ...blank.access, ...source?.access } }));
  const [tagText, setTagText] = useState(() => (source?.tags || []).join(', '));
  const set = patch => setForm(f => ({ ...f, ...patch })); const access = patch => setForm(f => ({ ...f, access: { ...f.access, ...patch } }));
  const editing = Boolean(source?.id);
  const groups = [...new Set(state.skillLibrary.map(s => s.group))];
  const target = addTo ? state.projects.find(p => p.id === addTo) : null;
  const uses = libraryMode && editing ? (state.agents?.find(a => a.id === source.id)?.uses || []) : [];
  const save = () => {
    const data = { ...form, tags: tagText.split(',').map(t => t.trim()).filter(Boolean) };
    if (libraryMode) return safely(action('saveAgent', { agent: { ...data, id: source?.id } }, editing ? `${form.name} saved${uses.length ? ` · updated in ${uses.length} project${uses.length === 1 ? '' : 's'}` : ''}` : `${form.name} saved to your agents`)
      .then(result => target && !editing ? action('addAgentToProject', { agentId: result.agent.id, projectId: target.id }, `${form.name} joined ${target.name}`) : result).then(close));
    return safely(action(editing ? 'updateMember' : 'addMember', editing ? { projectId: project.id, id: member.id, member: data } : { projectId: project.id, member: data }, editing ? `${form.name} updated` : `${form.name} joined the team`).then(close));
  };
  const title = libraryMode ? (editing ? `Edit ${source.name}` : 'New agent') : editing ? `Edit ${member.name}` : 'New member';
  const saveLabel = libraryMode ? (editing ? 'Save' : target ? `Save and add to ${target.name}` : 'Save agent') : editing ? 'Save' : 'Add to team';
  return <Modal title={title} size="lg" onClose={close} className="deylan-member-editor" footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button disabled={!form.name.trim()} onClick={save}>{saveLabel}</Button></>}>
    {libraryMode && <p className="subtext agent-editor-note">{editing ? (uses.length ? `Saved in your agents and used in ${uses.map(u => u.projectName).join(', ')}. Changes apply everywhere.` : 'Saved in your agents. Add it to any project from the Agents section.') : 'Saved in your agents, so you can add it to any project.'}</p>}
    <div className="member-editor-top">
      <div className="member-editor-preview" style={{ '--banner': form.color }}><div className="banner"/><MemberAvatar member={form} size={72}/><strong>{form.name || 'New member'}</strong><span>{form.role || 'Role'}</span></div>
      <div className="member-editor-identity">
        <div className="deylan-schedule-grid">
          <Field label="Name" description="You talk to them with @Name.">{id => <TextInput id={id} autoFocus value={form.name} maxLength={24} placeholder="Kai" onChange={e => set({ name: e.target.value })}/>}</Field>
          <Field label="Role">{id => <TextInput id={id} value={form.role} maxLength={40} placeholder="Veteran Scripter" onChange={e => set({ role: e.target.value })}/>}</Field>
        </div>
        <div className="picker-row" role="group" aria-label="Colour">{COLORS.map(c => <button key={c} type="button" className={'swatch' + (form.color === c ? ' active' : '')} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={form.color === c} onClick={() => set({ color: c })}/>)}</div>
        <div className="picker-row" role="group" aria-label="Avatar">{ICONS.map(i => <button key={i} type="button" className={'emoji' + (form.icon === i ? ' active' : '')} aria-label={`Avatar ${i}`} aria-pressed={form.icon === i} onClick={() => set({ icon: i })}>{i}</button>)}</div>
      </div>
    </div>
    <Field label="Who they are" description="Their experience, personality and how they work. This is their prompt: be specific about what they care about.">{id => <TextArea id={id} rows={6} value={form.about} placeholder="You are a veteran Roblox scripter with 10 years of experience. You write strict-typed, modular Luau, test everything you change, and explain trade-offs in one sentence." onChange={e => set({ about: e.target.value })}/>}</Field>
    <Field label="Short description" description="One line shown on the agent's card.">{id => <TextInput id={id} value={form.description || ''} maxLength={140} placeholder="Builds fair, snappy combat systems" onChange={e => set({ description: e.target.value })}/>}</Field>
    <Field label="Rules they always follow" description="Extra instructions on top of who they are: coding style, things to never do, how to report.">{id => <TextArea id={id} rows={4} value={form.instructions || ''} maxLength={4000} placeholder={'Always use typed Luau.\nNever change DataStore keys.\nEnd each reply with what to test.'} onChange={e => set({ instructions: e.target.value })}/>}</Field>
    <div className="deylan-schedule-grid">
      <Field label="Specialties" description="Comma separated. Dev Mode uses them to pick who does what.">{id => <TextInput id={id} value={tagText} placeholder="combat, UI, DataStores" onChange={e => setTagText(e.target.value)}/>}</Field>
      <Field label="Reply style">{id => <NativeSelect id={id} value={form.responseStyle || 'balanced'} onChange={e => set({ responseStyle: e.target.value })}><option value="concise">Concise</option><option value="balanced">Balanced</option><option value="detailed">Detailed</option></NativeSelect>}</Field>
    </div>
    <Field label="Voice" description="How their replies sound when Deylan reads replies aloud (Settings → Voice).">{id => <NativeSelect id={id} value={form.voice || ''} onChange={e => set({ voice: e.target.value || null })}><option value="">Same as Deylan</option>{voices().map(v => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}</NativeSelect>}</Field>
    <Field label="Daily token limit" description="Work stops before the next model call once they used this many tokens today. Empty: no limit.">{id => <TextInput id={id} inputMode="numeric" placeholder="e.g. 300000" value={form.dailyTokenLimit || ''} onChange={e => set({ dailyTokenLimit: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })}/>}</Field>
    <div className="deylan-schedule-grid">
      <Field label="Model" description="Auto picks the best connected model for each message.">{() => <ModelSelect state={state} ariaLabel="Member model" value={form.model || 'AUTO'} onChange={model => set({ model })}/>}</Field>
      <Field label="Reasoning effort" description={form.model === 'AUTO' ? 'Auto chooses the effort too.' : 'Used when this model supports it.'}>{id => <NativeSelect id={id} disabled={form.model === 'AUTO'} value={form.effort || 'default'} onChange={e => set({ effort: e.target.value })}>{['default', 'low', 'medium', 'high', 'xhigh'].map(v => <option key={v} value={v}>{v === 'default' ? 'Model default' : v === 'xhigh' ? 'Extra high' : v[0].toUpperCase() + v.slice(1)}</option>)}</NativeSelect>}</Field>
    </div>
    {libraryMode && <label className="agent-autojoin"><Switch label="Join every new project" checked={Boolean(form.autoJoin)} onChange={on => set({ autoJoin: on })}/><span><strong>Join every new project</strong><small>New projects start with this agent on their team.</small></span></label>}
    <div className="settings-section-title">Skills</div>
    <div className="member-skills">{groups.map(group => <fieldset key={group}><legend>{group}</legend>{state.skillLibrary.filter(s => s.group === group).map(skill => {
      const saved = form.skills.includes(skill.id); const on = saved && !skill.locked;
      return <label key={skill.id} className={'skill-option' + (skill.locked ? ' locked' : '')} title={skill.description}>
        <input type="checkbox" checked={on} disabled={skill.locked} onChange={() => set({ skills: on ? form.skills.filter(id => id !== skill.id) : [...form.skills, skill.id] })}/>
        <span>{skill.name}</span>{skill.locked && <Badge tone="accent">{saved ? 'Pro · inactive' : 'Pro'}</Badge>}
      </label>;
    })}</fieldset>)}</div>
    <div className="settings-section-title">Permissions</div>
    <p className="subtext">Members only narrow what Deylan may do; your approvals still apply.</p>
    <div className="deylan-schedule-grid">
      {[['files', 'Project files'], ['roblox', 'Roblox Studio'], ['blender', 'Blender']].map(([key, label]) => <Field key={key} label={label}>{id => <NativeSelect id={id} value={form.access[key]} onChange={e => access({ [key]: e.target.value })}>{LEVELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</NativeSelect>}</Field>)}
    </div>
    <div className="member-switches">
      {[['commands', 'Run commands'], ['images', 'Generate images'], ['web', 'Web requests'], ['desktop', 'Control the desktop']].map(([key, label]) => <label key={key}><Switch label={label} checked={form.access[key]} onChange={on => access({ [key]: on })}/><span>{label}</span></label>)}
    </div>
  </Modal>;
}

/** Adding members now happens in the Agents section, from your saved agents. */
function AddRedirect({ close }) {
  const { navigate, project, closeSettings, settingsOpen } = useApp();
  useEffect(() => { if (settingsOpen) closeSettings?.(); navigate({ area: 'agents', agentsTab: 'library', addTo: project?.id || null }); close(); }, []);
  return null;
}

/** Presets, team templates and a blank member (kept for packs and older flows). */
export function AddMembers({ close, edit }) {
  const { state, project, action, safely } = useApp();
  const [tab, setTab] = useState('presets');
  const have = new Set((project?.members || []).map(m => m.presetId));
  const skillName = id => state.skillLibrary.find(s => s.id === id)?.name || id;
  return <Modal title={`Add members to ${project?.name}`} size="lg" onClose={close} className="deylan-add-members">
    <Tabs value={tab} onChange={setTab} label="Add members" items={[{ value: 'presets', label: 'Presets' }, { value: 'teams', label: 'Team templates' }]}/>
    {tab === 'presets' ? <div className="preset-grid">
      {state.presets.map(p => <article key={p.id} className={dc('settingsCard') + ' preset-card'} style={{ '--banner': p.color }}>
        <div className="banner"/><MemberAvatar member={p} size={48}/>
        <h3>{p.role}{p.locked && <Badge tone="accent">Pro</Badge>}</h3>
        <p>{p.about.split('\n')[0]}</p>
        <div className="chips">{p.skills.map(id => <span key={id}>{skillName(id)}</span>)}</div>
        <Button size="sm" variant={have.has(p.id) ? 'secondary' : 'primary'} onClick={() => safely(action('addMember', { projectId: project.id, presetId: p.id }, `${p.role} joined the team`))}>{have.has(p.id) ? 'Add another' : 'Add'}</Button>
      </article>)}
      <article className={dc('settingsCard') + ' preset-card custom'}>
        <div className="banner"/><MemberAvatar member={{ icon: '✨', color: '#747f8d' }} size={48}/>
        <h3>Custom member</h3><p>Write who they are from scratch: name, personality, skills and permissions.</p>
        <Button size="sm" variant="secondary" onClick={() => edit(null)}>Create</Button>
      </article>
    </div> : <div className="team-templates">
      {state.teamTemplates.map(t => <article key={t.id} className={dc('settingsCard') + ' team-template'}>
        <div className="avatars">{t.presets.map(id => state.presets.find(p => p.id === id)).filter(Boolean).map(p => <MemberAvatar key={p.id} member={p} size={32}/>)}</div>
        <div className="text"><h3>{t.name}{t.locked && <Badge tone="accent">Pro</Badge>}</h3><p>{t.description}</p></div>
        <Button size="sm" onClick={() => safely(action('addTeam', { projectId: project.id, templateId: t.id }).then(({ added }) => { if (added.length) close(); }))}>Add team</Button>
      </article>)}
    </div>}
  </Modal>;
}

/** A skill's playbook and template modules. */
function SkillDetail({ id, close }) {
  const { action } = useApp(); const [skill, setSkill] = useState(null);
  useEffect(() => { action('skillDetail', { id }).then(setSkill, close); }, [id]);
  return <Modal title={skill?.name || 'Skill'} size="lg" onClose={close} className="deylan-skill-detail">
    {!skill ? <p className="subtext">Loading…</p> : <>
      <p className="lead">{skill.description}</p>
      {skill.locked ? <p>This skill is part of Deylan Pro.</p> : <pre className="skill-instructions">{skill.instructions}</pre>}
      {skill.templates?.map(t => <details key={t.name} className="skill-template"><summary>{t.name}<small>{t.path}</small></summary>{t.code && <pre><code>{t.code}</code></pre>}</details>)}
    </>}
  </Modal>;
}
