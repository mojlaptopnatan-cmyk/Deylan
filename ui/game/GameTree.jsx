import { dc } from '../theme/discord.js';
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { Badge, Presence } from '../components/Display.jsx';
import { Modal } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';

export const syncEvents = new EventTarget();
const CLASS_ICON = { Script: 'serverScript', LocalScript: 'localScript', ModuleScript: 'moduleScript' };
const CLASS_LABEL = { Script: 'Script', LocalScript: 'LocalScript', ModuleScript: 'ModuleScript' };
const dialog = new EventTarget();
export const openStudioSync = () => dialog.dispatchEvent(new Event('open'));

/** Live Deylan Sync state for a project, refreshed on every sync event. */
export function useStudioSync(projectId) {
  const [sync, setSync] = useState(null);
  useEffect(() => {
    if (!projectId) return;
    const load = () => api.call('studioSyncState', { projectId }).then(setSync, () => {});
    load(); const listener = () => load(); syncEvents.addEventListener('changed', listener);
    const timer = setInterval(load, 5000);
    return () => { syncEvents.removeEventListener('changed', listener); clearInterval(timer); };
  }, [projectId]);
  return sync;
}

// What a free user sees, softly blurred: a real-looking game tree.
const SAMPLE = [
  { name: 'ServerScriptService', kind: 'container', children: [{ name: 'Services', kind: 'folder', children: [{ name: 'ShopService', kind: 'ModuleScript' }, { name: 'DataService', kind: 'ModuleScript' }] }, { name: 'Main', kind: 'Script' }] },
  { name: 'ReplicatedStorage', kind: 'container', children: [{ name: 'Config', kind: 'ModuleScript' }, { name: 'Remotes', kind: 'ModuleScript' }] },
  { name: 'StarterPlayerScripts', kind: 'container', children: [{ name: 'HudController', kind: 'LocalScript' }] },
];

/** The GAME section under the chats: the game's structure, synced with Roblox Studio. */
export function GameSection({ project }) {
  const { state, nav, navigate, openSettings } = useApp();
  const sync = useStudioSync(project.id);
  const [open, setOpen] = useState(() => new Set(['ServerScriptService', 'ReplicatedStorage', 'StarterPlayer/StarterPlayerScripts']));
  const pro = state.pro.active;
  const active = sync?.active;
  const toggle = p => setOpen(s => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const recent = new Map((sync?.activity || []).filter(a => Date.now() - a.at < 120000).map(a => [a.path, a]));
  const conflicts = new Set((sync?.conflicts || []).map(c => c.path));
  const status = !active ? null : sync.connected ? { tone: 'online', text: 'Live with Studio' } : { tone: 'idle', text: 'Studio not connected' };
  const row = (node, depth) => {
    const script = node.model ? 'cube' : CLASS_ICON[node.kind]; const hasChildren = node.children?.length > 0; const expanded = open.has(node.path);
    const selected = nav.area === 'script' && nav.scriptPath === node.path;
    const activity = recent.get(node.path);
    return <div key={node.path || node.name}>
      <button type="button" className={'game-row' + (selected ? ' selected' : '') + (node.kind === 'container' ? ' container' : '')} style={{ paddingLeft: 8 + depth * 14 }} aria-expanded={hasChildren ? expanded : undefined}
        onClick={() => { if (script && node.file) navigate({ area: 'script', projectId: project.id, scriptPath: node.path, scriptFile: node.file, scriptClass: node.kind }); if (hasChildren) toggle(node.path); }}>
        {hasChildren ? <Icon name="chevron" size={12} className={'game-chevron' + (expanded ? ' open' : '')}/> : <span className="game-chevron-space"/>}
        <Icon name={script || (node.kind === 'container' ? 'layers' : 'folder')} size={16} className={'game-icon ' + (node.kind || '')}/>
        <span className="game-name">{node.name}</span>
        {conflicts.has(node.path) && <Badge tone="danger">!</Badge>}{node.invalid && <Badge tone="warning" title={`The file is not valid JSON: ${node.invalid}`}>Fix</Badge>}
        {activity && !conflicts.has(node.path) && <span className="game-activity" title={`${activity.by === 'studio' ? 'Changed in Studio' : activity.by === 'files' ? 'Changed on disk' : `${activity.by} edited this`}`}/>}
      </button>
      {hasChildren && expanded && node.children.map(child => row(child, depth + 1))}
    </div>;
  };
  return <section className={'game-section' + (pro ? '' : ' locked')} aria-label="Game structure">
    <div className="game-header">
      <span className="game-title"><Icon name="cube" size={14}/>GAME</span>
      {status && <span className={'game-status ' + status.tone}><Presence status={status.tone === 'online' ? 'online' : 'idle'}/>{status.text}</span>}
      {pro && <IconButton icon={active ? 'settings' : 'link'} size="sm" iconSize={14} label={active ? 'Studio Sync settings' : 'Connect Roblox Studio'} onClick={openStudioSync}/>}
    </div>
    {!pro ? <div className="game-teaser">
      <div className="game-tree blurred" aria-hidden="true">{SAMPLE.map(node => row({ ...node, path: node.name, children: node.children.map(c => ({ ...c, path: `${node.name}/${c.name}`, children: c.children?.map(g => ({ ...g, path: `${node.name}/${c.name}/${g.name}` })) })) }, 0))}</div>
      <div className="game-cta">
        <strong>Your game, live in Deylan</strong>
        <span>See every script as folders here, synced both ways with Roblox Studio. Your team edits the files; Studio updates in a second.</span>
        <Button size="sm" onClick={() => openSettings('Deylan Pro')}>Unlock Deylan Sync</Button>
      </div>
    </div> : !active ? <div className="game-empty">
      <span>Sync {project.name} with Roblox Studio and see the whole game here.</span>
      <Button size="sm" icon="link" onClick={openStudioSync}>Connect Studio</Button>
    </div> : <div className="game-tree">
      {sync.problem && <button type="button" className="game-conflicts" onClick={openStudioSync}><Icon name="warning" size={14}/>Sync paused: check the Studio place</button>}
      {sync.conflicts.length > 0 && <button type="button" className="game-conflicts" onClick={openStudioSync}><Icon name="warning" size={14}/>{sync.conflicts.length} script{sync.conflicts.length === 1 ? '' : 's'} changed in both places</button>}
      {sync.tree.map(node => row(node, 0))}
      {!sync.scripts && <p className="sidebar-hint">{sync.connected ? 'No scripts yet. Add one in Studio, or ask your team to write one.' : 'Waiting for Roblox Studio: open the Deylan Sync plugin and connect.'}</p>}
    </div>}
  </section>;
}

/** Connect Studio: install the plugin, pair with a code, settle conflicts. */
export function StudioSyncDialog() {
  const [visible, setVisible] = useState(false);
  useEffect(() => { const l = () => setVisible(true); dialog.addEventListener('open', l); return () => dialog.removeEventListener('open', l); }, []);
  return visible ? <StudioSyncPanel close={() => setVisible(false)}/> : null;
}

function StudioSyncPanel({ close }) {
  const { project, action, safely, toast } = useApp();
  const sync = useStudioSync(project?.id);
  const [installed, setInstalled] = useState(null);
  const [started, setStarted] = useState(false);
  useEffect(() => { if (project && sync && !sync.active && !started) { setStarted(true); safely(action('studioSyncStart', { projectId: project.id }).then(() => syncEvents.dispatchEvent(new Event('changed')))); } }, [sync?.active, project?.id]);
  if (!project) return <Modal title="Deylan Sync" onClose={close}><p>Open a project first.</p></Modal>;
  const install = () => safely(action('studioSyncInstallPlugin').then(setInstalled));
  const newCode = () => safely(action('studioSyncStart', { projectId: project.id }).then(() => syncEvents.dispatchEvent(new Event('changed'))));
  const resolve = (path, keep) => safely(action('studioSyncResolve', { projectId: project.id, path, keep }).then(() => syncEvents.dispatchEvent(new Event('changed'))));
  const prefer = side => safely(action('studioSyncPrefer', { projectId: project.id, prefer: side }, side === 'studio' ? 'Studio\'s scripts will be used' : 'The files will be sent to Studio').then(() => syncEvents.dispatchEvent(new Event('changed'))));
  const stop = () => safely(action('studioSyncStop', { projectId: project.id }, 'Studio Sync is off').then(() => { syncEvents.dispatchEvent(new Event('changed')); close(); }));
  return <Modal title="Deylan Sync" size="lg" onClose={close} className="deylan-studio-sync" footer={<><Button variant="outline-danger" onClick={stop}>Turn off sync</Button><Button onClick={close}>Done</Button></>}>
    <p className="lead">{project.name}'s scripts live as files in <code>{project.folder}</code> (Rojo layout) and stay in step with Roblox Studio both ways. Your team edits the files; Studio updates within a second.</p>
    <ol className="sync-steps">
      <li className={installed ? 'done' : ''}><strong>Install the Studio plugin</strong><span>{installed ? `Installed. Restart Roblox Studio if it is open.` : 'Deylan copies one small plugin file into Roblox Studio\'s Plugins folder.'}</span>{!installed && <Button size="sm" variant="secondary" onClick={install}>Install plugin</Button>}</li>
      <li className={sync?.connected ? 'done' : ''}><strong>Connect in Studio</strong><span>Plugins tab → <b>Deylan Sync</b> → enter this code → Connect. Allow the local connection when Studio asks.</span>
        {sync?.connected ? <Badge tone="success">Connected</Badge> : sync?.pairingCode ? <span className="pair-code" aria-label="Pairing code">{sync.pairingCode.slice(0, 3)} {sync.pairingCode.slice(3)}</span> : <Button size="sm" variant="secondary" onClick={newCode}>{sync?.paired ? 'Pair another Studio' : 'Get a code'}</Button>}
      </li>
      <li className={sync?.connected && sync.scripts ? 'done' : ''}><strong>Work in Deylan</strong><span>{sync?.scripts ? `${sync.scripts} scripts synced. They show under GAME in the sidebar; @mention a file or ask a member to change it.` : 'The first connection copies the place\'s scripts into the project folder (or sends the folder\'s scripts to Studio).'}</span></li>
    </ol>
    {sync?.problem && <div className="sync-problem" role="alert">
      <p><Icon name="warning" size={16}/> {sync.problem}</p>
      <div className="button-row"><Button size="sm" variant="secondary" onClick={() => prefer('studio')}>Use this place's scripts</Button><Button size="sm" variant="secondary" onClick={() => prefer('files')}>Send the project's files to Studio</Button></div>
    </div>}
    {sync?.conflicts?.length > 0 && <>
      <div className="settings-section-title">Changed in both places</div>
      <p className="subtext">These scripts were changed in Studio and in the files since the last sync. Pick the version to keep; the other is kept as a recovery copy.</p>
      <ul className="sync-conflicts">{sync.conflicts.map(c => <li key={c.path}><code>{c.path}</code><Button size="sm" variant="secondary" onClick={() => resolve(c.path, 'studio')}>Keep Studio's</Button><Button size="sm" variant="secondary" onClick={() => resolve(c.path, 'files')}>Keep the file</Button></li>)}</ul>
    </>}
  </Modal>;
}

/** A synced script, opened from the GAME tree. */
export function ScriptView() {
  const { nav, project, state, navigate, setDraft, composer, safely, action } = useApp();
  const [file, setFile] = useState(null); const [conflict, setConflict] = useState(null);
  const sync = useStudioSync(project?.id);
  const isConflict = sync?.conflicts?.some(c => c.path === nav.scriptPath);
  useEffect(() => { setFile(null); if (project && nav.scriptFile) api.call('studioSyncFile', { projectId: project.id, file: nav.scriptFile }).then(setFile, () => setFile({ source: '' })); }, [nav.scriptFile, sync?.activity?.[0]?.at]);
  useEffect(() => { if (isConflict) api.call('studioSyncConflict', { projectId: project.id, path: nav.scriptPath }).then(setConflict, () => {}); else setConflict(null); }, [isConflict, nav.scriptPath]);
  const mention = () => {
    const chat = state.chats.find(c => c.projectId === project.id);
    navigate({ area: 'project', chatId: chat?.id || null }); setDraft(d => `${d.trim() ? d.replace(/\s*$/, ' ') : ''}@${nav.scriptFile} `); setTimeout(() => composer.current?.focus(), 0);
  };
  const resolve = keep => safely(action('studioSyncResolve', { projectId: project.id, path: nav.scriptPath, keep }).then(() => syncEvents.dispatchEvent(new Event('changed'))));
  const lines = (file?.source || '').split('\n');
  return <section className={dc('chat') + ' deylan-chat-view deylan-script-view'} aria-label={`Script ${nav.scriptPath}`}>
    <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name={CLASS_ICON[nav.scriptClass] || (nav.scriptFile?.endsWith('.model.json') ? 'cube' : 'code')} size={22}/><h1>{nav.scriptPath?.split('/').at(-1)}</h1><Badge tone="subtle">{CLASS_LABEL[nav.scriptClass] || `${nav.scriptClass} · synced model`}</Badge>
      <span className="topic mono">{nav.scriptPath}</span>
      <div className="script-actions"><Button size="sm" icon="chat" onClick={mention}>Ask about this script</Button></div>
    </header>
    {conflict ? <div className="script-conflict">
      <p><Icon name="warning" size={16}/> Changed in Studio and in the file since the last sync. Pick the version to keep.</p>
      <div className="conflict-sides">
        <div><h3>Roblox Studio</h3><pre>{conflict.studio}</pre><Button size="sm" onClick={() => resolve('studio')}>Keep Studio's</Button></div>
        <div><h3>File</h3><pre>{conflict.file}</pre><Button size="sm" onClick={() => resolve('files')}>Keep the file</Button></div>
      </div>
    </div> : <div className="script-code" role="region" aria-label="Source">
      {!file ? <p className="subtext">Loading…</p> : <pre><code>{lines.map((line, i) => <span key={i} className="code-line"><span className="ln">{i + 1}</span>{line || ' '}{'\n'}</span>)}</code></pre>}
    </div>}
    <footer className="script-footer"><span className="mono">{nav.scriptFile}</span>{sync?.connected ? <span><Presence status="online"/> Live with Studio</span> : <span>Studio not connected: changes reach Studio when it reconnects.</span>}</footer>
  </section>;
}
