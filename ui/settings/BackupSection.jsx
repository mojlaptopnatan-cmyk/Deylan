import { useEffect, useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Notice } from '../components/Display.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { Switch } from '../components/Controls.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';

/** Back up the workspace to a file, restore it on this or another computer. */
export function BackupSection() {
  const { state, action, safely, toast } = useApp(); const confirm = useConfirm();
  const [list, setList] = useState([]); const [preview, setPreview] = useState(null);
  const load = () => api.call('listBackups').then(setList, () => {});
  useEffect(() => { load(); }, []);
  const restore = async params => {
    const summary = params.data ? await action('previewBackup', { data: params.data }) : null;
    const text = summary ? `${summary.projects.length} projects, ${summary.chats} chats, ${summary.skills} skills and ${summary.commands} commands from ${new Date(summary.createdAt).toLocaleString()}.` : 'This workspace will be replaced by the saved one.';
    if (!(await confirm({ title: 'Restore this backup?', body: `${text} Your current workspace is saved first, so you can go back.`, confirmLabel: 'Restore', danger: true }))) return;
    safely(action('restoreBackup', params).then(r => { toast(`Restored. Your previous workspace was saved as ${r.safetyCopy}.`, { tone: 'success', sticky: true }); load(); setPreview(null); }));
  };
  return <>
    <p className="lead">A backup holds your projects, chats, members, skills, commands, memories, schedules and settings. Keys, sign-ins and your license stay on this computer: sign in again after restoring somewhere else. Project folders are your own files; copy them separately.</p>
    <div className="button-row">
      <Button icon="download" onClick={() => safely(api.call('exportBackup').then(r => { if (r?.saved) toast(`Saved ${r.file}`, { tone: 'success' }); }, e => toast(e.message, { tone: 'danger' })))}>Save a backup…</Button>
      <Button variant="secondary" icon="upload" onClick={() => safely(api.call('importBackup').then(file => file && restore({ data: file.data })))}>Restore from a file…</Button>
    </div>
    <SettingsRow title="Automatic daily backup" description="Deylan keeps the last 7 days in its data folder."><Switch label="Automatic daily backup" checked={state.settings.autoBackup !== false} onChange={on => safely(action('updateSettings', { autoBackup: on }))}/></SettingsRow>
    <div className="settings-section-title">Saved on this computer</div>
    {!list.length ? <p className="subtext">No backups yet.</p> : <ul className="deylan-skill-list">{list.slice(0, 15).map(b => <li key={b.name}>
      <div><strong>{b.name.startsWith('auto') ? 'Automatic' : b.name.startsWith('before-restore') ? 'Before a restore' : 'Manual'}</strong><span>{b.at ? new Date(b.at).toLocaleString() : b.name}</span></div>
      <Button size="sm" variant="secondary" onClick={() => restore({ name: b.name })}>Restore</Button>
    </li>)}</ul>}
    <div className="button-row"><Button size="sm" variant="ghost" onClick={() => safely(action('backupNow', {}, 'Backup saved').then(load))}>Back up now</Button></div>
  </>;
}
