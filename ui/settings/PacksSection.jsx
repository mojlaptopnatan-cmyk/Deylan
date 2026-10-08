import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Badge, Notice } from '../components/Display.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';

const toggle = (list, value) => list.includes(value) ? list.filter(x => x !== value) : [...list, value];

/** Share members, skills and commands as a file; sync them across computers. */
export function PacksSection() {
  const { state, project, action, safely, toast, openSettings } = useApp();
  const [memberIds, setMembers] = useState([]); const [skillIds, setSkills] = useState([]); const [commandNames, setCommands] = useState([]);
  const [name, setName] = useState(project ? `${project.name} team` : 'My Deylan pack');
  const [preview, setPreview] = useState(null);
  if (!state.pro.active) return <Notice tone="info">Sharing packs and syncing across computers are part of Deylan Pro. <Button size="sm" variant="secondary" onClick={() => openSettings('Deylan Pro')}>See Deylan Pro</Button></Notice>;
  const custom = state.settings.skills || []; const commands = state.settings.commands || []; const members = project?.members || [];
  const nothing = !memberIds.length && !skillIds.length && !commandNames.length;
  const share = () => safely(api.call('savePack', { projectId: project?.id || null, memberIds, skillIds, commandNames, name }).then(r => { if (r?.saved) toast(`Saved ${r.file}`, { tone: 'success' }); }, e => toast(e.message, { tone: 'danger' })));
  const open = () => safely(api.call('openPack').then(async file => { if (!file) return; setPreview({ ...(await action('previewPack', { text: file.text })), text: file.text, fileName: file.fileName }); }));
  const importIt = () => safely(action('importPack', { text: preview.text, projectId: project?.id || null }).then(added => {
    setPreview(null);
    toast(`Imported ${[added.members.length && `${added.members.length} member${added.members.length === 1 ? '' : 's'}`, added.skills.length && `${added.skills.length} skill${added.skills.length === 1 ? '' : 's'}`, added.commands.length && `${added.commands.length} command${added.commands.length === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'nothing new'}${added.skipped.length ? ` · skipped ${added.skipped.join(', ')}` : ''}`, { tone: 'success' });
  }));
  const sync = state.sync;
  return <>
    <p className="lead">Share your team with friends as a <code>.deylanpack</code> file, or keep members, skills and commands the same on every computer you use.</p>
    <div className="settings-section-title">Share a pack</div>
    {members.length > 0 && <fieldset className="pack-pick"><legend>Members of {project.name}</legend>{members.map(m => <label key={m.id}><input type="checkbox" checked={memberIds.includes(m.id)} onChange={() => setMembers(l => toggle(l, m.id))}/><MemberAvatar member={m} size={20}/><span>{m.name}</span><small>{m.role}</small></label>)}</fieldset>}
    {custom.length > 0 && <fieldset className="pack-pick"><legend>Your skills</legend>{custom.map(s => <label key={s.id}><input type="checkbox" checked={skillIds.includes(s.id)} onChange={() => setSkills(l => toggle(l, s.id))}/><span>{s.name}</span></label>)}</fieldset>}
    {commands.length > 0 && <fieldset className="pack-pick"><legend>Your commands</legend>{commands.map(c => <label key={c.name}><input type="checkbox" checked={commandNames.includes(c.name)} onChange={() => setCommands(l => toggle(l, c.name))}/><span>/{c.name}</span></label>)}</fieldset>}
    {!members.length && !custom.length && !commands.length ? <p className="subtext">Add members to a project, or create skills or commands, to share them.</p> : <div className="button-row">
      <Field label="Pack name">{id => <TextInput id={id} value={name} onChange={e => setName(e.target.value)}/>}</Field>
      <Button icon="download" disabled={nothing} onClick={share}>Save pack…</Button>
    </div>}
    <div className="settings-section-title">Import a pack</div>
    {!preview ? <div className="button-row"><Button variant="secondary" icon="upload" onClick={open}>Import a pack…</Button><span className="subtext">Packs only add; you see everything in them first.</span></div>
      : <div className="pack-preview" aria-label="Pack preview">
        <h3>{preview.name} <small>{preview.fileName}</small></h3>
        <Notice tone="warning">Packs come from other people. Read who each member is before importing — their text becomes their instructions.</Notice>
        {preview.members.map(m => <div key={m.name} className="pack-member"><MemberAvatar member={m} size={32}/><div><strong>{m.name}</strong> <Badge tone="subtle">{m.role}</Badge><p>{m.about || 'No description.'}</p></div></div>)}
        {preview.skills.length > 0 && <p><strong>Skills:</strong> {preview.skills.map(s => s.name).join(', ')}</p>}
        {preview.commands.length > 0 && <p><strong>Commands:</strong> {preview.commands.map(c => `/${c.name}`).join(', ')}</p>}
        {preview.members.length > 0 && !project && <Notice tone="info">Open a project to add the members; skills and commands are added either way.</Notice>}
        <div className="button-row"><Button onClick={importIt}>Import{project && preview.members.length ? ` into ${project.name}` : ''}</Button><Button variant="ghost" onClick={() => setPreview(null)}>Cancel</Button></div>
      </div>}
    <div className="settings-section-title">Sync across computers</div>
    <p className="subtext">Pick a folder that OneDrive, Dropbox or Google Drive already syncs. Deylan keeps members, skills and commands there and merges changes from your other computers (projects are matched by name). Keys, chats and your license are never synced.</p>
    {sync.folder ? <>
      <p className="mono">{sync.folder}</p>
      <p className="subtext">{sync.error ? <span className="danger-text">{sync.error}</span> : sync.lastSync ? `Last synced ${new Date(sync.lastSync).toLocaleString()}` : 'Not synced yet'}</p>
      <div className="button-row"><Button variant="secondary" onClick={() => safely(action('syncNow', {}, 'Synced'))}>Sync now</Button><Button variant="ghost" onClick={() => safely(api.call('chooseSyncFolder'))}>Change folder…</Button><Button variant="outline-danger" onClick={() => safely(action('setSyncFolder', { folder: null }, 'Sync turned off'))}>Stop syncing</Button></div>
    </> : <div className="button-row"><Button onClick={() => safely(api.call('chooseSyncFolder').then(() => action('syncNow', {}, 'Sync is on')))}>Choose a sync folder…</Button></div>}
  </>;
}
