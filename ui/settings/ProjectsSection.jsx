import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { EmptyState } from '../components/Display.jsx';
import { Field, TextArea, TextInput } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { Switch } from '../components/Controls.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { ModelSelect, EffortSelect } from '../components/ModelControls.jsx';
import { useApp } from '../AppContext.js';

export function ProjectsSection({ close }) {
  const { state, project, action, navigate } = useApp(); const confirm = useConfirm();
  const [name, setName] = useState(project?.name || ''); const [instructions, setInstructions] = useState(project?.instructions || ''); const [memory, setMemory] = useState(project?.memory || ''); const [mcpIds, setIds] = useState(project?.mcpIds || []);
  if (!project) return <EmptyState icon="folder" title="No project selected">Select a project in the rail to edit its instructions, memory and connections.</EmptyState>;
  const dirty = name !== project.name || instructions !== (project.instructions || '') || memory !== (project.memory || '') || mcpIds.join() !== (project.mcpIds || []).join();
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
    <Field label="Project memory" description="Persistent notes and decisions.">{id => <TextArea id={id} rows={4} value={memory} onChange={e => setMemory(e.target.value)}/>}</Field>
    <div className="settings-section-title">Enabled MCP servers</div>
    {!state.settings.mcp.length && <p className="subtext">Add a server in Connections. Global connections are available across workspaces.</p>}
    {state.settings.mcp.map(c => <SettingsRow key={c.id} title={c.name} description={c.transport || 'stdio'}><Switch label={`Enable ${c.name}`} checked={mcpIds.includes(c.id)} onChange={on => setIds(ids => on ? [...ids, c.id] : ids.filter(id => id !== c.id))}/></SettingsRow>)}
    <div className="settings-section-title">Files</div>
    <div className="button-row"><Button variant="secondary" icon="search" onClick={() => action('indexProject', { id: project.id }, 'Local search index updated').catch(() => {})}>Index files</Button><Button variant="secondary" icon="folder" onClick={() => action('revealProject', { id: project.id }).catch(() => {})}>Open folder</Button></div>
    <div className="danger-zone"><SettingsRow title="Remove project" description="Deylan forgets the project. Its folder and files stay; chats move to Home."><Button variant="outline-danger" onClick={async () => { if (await confirm({ title: `Remove “${project.name}”?`, body: 'Its folder and files will be kept; chats remain in Home.', confirmLabel: 'Remove project', danger: true })) { try { await action('removeProject', { id: project.id }); navigate({ area: 'home', projectId: null }); close(); } catch {} } }}>Remove project</Button></SettingsRow></div>
    {dirty && <div className="settings-footer-bar" role="status"><span>Careful, you have unsaved changes!</span><Button variant="ghost" size="sm" onClick={() => { setName(project.name); setInstructions(project.instructions || ''); setMemory(project.memory || ''); setIds(project.mcpIds || []); }}>Reset</Button><Button variant="success" size="sm" onClick={() => action('updateProject', { id: project.id, name, instructions, memory, mcpIds }, 'Project saved').catch(() => {})}>Save project</Button></div>}
  </>;
}
