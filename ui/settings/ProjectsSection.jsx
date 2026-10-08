import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { EmptyState } from '../components/Display.jsx';
import { Field, TextArea, TextInput } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { Switch } from '../components/Controls.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { ModelSelect, EffortSelect } from '../components/ModelControls.jsx';
import { useApp } from '../AppContext.js';
import { ReviewGateSettings } from '../views/WorkViews.jsx';

export function ProjectsSection({ close }) {
  const { state, project, action, navigate, openSettings } = useApp(); const confirm = useConfirm();
  const [name, setName] = useState(project?.name || ''); const [instructions, setInstructions] = useState(project?.instructions || ''); const [mcpIds, setIds] = useState(project?.mcpIds || []);
  if (!project) return <EmptyState icon="folder" title="No project selected">Select a project in the rail to edit its instructions, memory and connections.</EmptyState>;
  const dirty = name !== project.name || instructions !== (project.instructions || '') || mcpIds.join() !== (project.mcpIds || []).join();
  return <>
    <p className="lead mono">{project.folder}</p>
    <Field label="Name">{id => <TextInput id={id} value={name} onChange={e => setName(e.target.value)}/>}</Field>
    <SettingsRow title="Default model" description="New chats in this project start with this model.">
      <div className="row-select"><ModelSelect state={state} ariaLabel="Project default model" value={project.defaultModel} onChange={value => action('updateProject', { id: project.id, defaultModel: value }).catch(() => {})}/></div>
    </SettingsRow>
    {project.defaultModel !== 'AUTO' && <SettingsRow title="Default reasoning">
      <div className="row-select"><EffortSelect state={state} selection={project.defaultModel} value={project.defaultEffort || 'default'} ariaLabel="Project reasoning" onChange={defaultEffort => action('updateProject', { id: project.id, defaultEffort }).catch(() => {})}/></div>
    </SettingsRow>}
    <div className="settings-section-title">Instructions</div>
    <Field label="Project instructions" description="Describe the game, code style, and what the agent should preserve.">{id => <TextArea id={id} rows={7} value={instructions} onChange={e => setInstructions(e.target.value)}/>}</Field>
    <SettingsRow title="Memory" description={`${project.memories?.length || 0} saved fact${project.memories?.length === 1 ? '' : 's'} Deylan keeps across this project's chats.`}><Button variant="secondary" onClick={() => openSettings('Memory')}>Open memory</Button></SettingsRow>
    <PlaceIds project={project}/>
    <SettingsRow title="Daily token limit" description="All chats and members in this project stop before the next model call once they used this many tokens today. 0: no limit.">
      <div className="row-select"><TextInput aria-label="Project daily token limit" inputMode="numeric" defaultValue={project.dailyTokenLimit || ''} placeholder="No limit" onBlur={e => { const v = Number(e.target.value.replace(/[^\d]/g, '')) || 0; if (v !== (project.dailyTokenLimit || 0)) action('updateProject', { id: project.id, dailyTokenLimit: v }, 'Limit saved').catch(() => {}); }}/></div>
    </SettingsRow>
    <div className="settings-section-title">Review gate</div>
    <ReviewGateSettings project={project}/>
    <div className="settings-section-title">Enabled MCP servers</div>
    {!state.settings.mcp.length && <p className="subtext">Add a server in Connections. Global connections are available across workspaces.</p>}
    {state.settings.mcp.map(c => <SettingsRow key={c.id} title={c.name} description={c.transport || 'stdio'}><Switch label={`Enable ${c.name}`} checked={mcpIds.includes(c.id)} onChange={on => setIds(ids => on ? [...ids, c.id] : ids.filter(id => id !== c.id))}/></SettingsRow>)}
    <div className="settings-section-title">Files</div>
    <div className="button-row"><Button variant="secondary" icon="search" onClick={() => action('indexProject', { id: project.id }, 'Local search index updated').catch(() => {})}>Index files</Button><Button variant="secondary" icon="folder" onClick={() => action('revealProject', { id: project.id }).catch(() => {})}>Open folder</Button></div>
    <div className="danger-zone"><SettingsRow title="Remove project" description="Deylan forgets the project. Its folder and files stay; chats move to Home."><Button variant="outline-danger" onClick={async () => { if (await confirm({ title: `Remove “${project.name}”?`, body: 'Its folder and files will be kept; chats remain in Home.', confirmLabel: 'Remove project', danger: true })) { try { await action('removeProject', { id: project.id }); navigate({ area: 'home', projectId: null }); close(); } catch {} } }}>Remove project</Button></SettingsRow></div>
    {dirty && <div className="settings-footer-bar" role="status"><span>Careful, you have unsaved changes!</span><Button variant="ghost" size="sm" onClick={() => { setName(project.name); setInstructions(project.instructions || ''); setIds(project.mcpIds || []); }}>Reset</Button><Button variant="success" size="sm" onClick={() => action('updateProject', { id: project.id, name, instructions, mcpIds }, 'Project saved').catch(() => {})}>Save project</Button></div>}
  </>;
}

/** The Roblox experience this project publishes to (Open Cloud). */
function PlaceIds({ project }) {
  const { action, safely } = useApp();
  const [universeId, setUniverse] = useState(project.roblox?.universeId || ''); const [placeId, setPlace] = useState(project.roblox?.placeId || '');
  const dirty = universeId !== (project.roblox?.universeId || '') || placeId !== (project.roblox?.placeId || '');
  return <>
    <div className="settings-section-title">Roblox experience</div>
    <p className="subtext">For publishing and DataStores with Open Cloud. Both numbers are in Creator Dashboard → your experience.</p>
    <div className="deylan-schedule-grid">
      <Field label="Universe ID">{id => <TextInput id={id} inputMode="numeric" value={universeId} onChange={e => setUniverse(e.target.value)}/>}</Field>
      <Field label="Start place ID">{id => <TextInput id={id} inputMode="numeric" value={placeId} onChange={e => setPlace(e.target.value)}/>}</Field>
    </div>
    {dirty && <div className="button-row"><Button size="sm" onClick={() => safely(action('setProjectPlace', { projectId: project.id, universeId, placeId }, 'Experience saved'))}>Save experience</Button></div>}
  </>;
}
