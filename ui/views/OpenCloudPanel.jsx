import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Badge, Notice } from '../components/Display.jsx';
import { Field, NativeSelect, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';

/** Roblox Open Cloud: the API key and who owns uploads. */
export function OpenCloudPanel() {
  const { state, action, safely, openSettings } = useApp(); const cloud = state.openCloud;
  const [key, setKey] = useState(''); const [creatorType, setType] = useState(cloud.creatorType); const [creatorId, setId] = useState(cloud.creatorId);
  if (!state.pro.active) return <Notice tone="info">Open Cloud tools are part of Deylan Pro. <Button size="sm" variant="secondary" onClick={() => openSettings('Deylan Pro')}>See Deylan Pro</Button></Notice>;
  return <div className="deylan-opencloud">
    <p className="lead">With an Open Cloud API key, Deylan can upload icons and images as decals, publish place files, and read or change your game's DataStores. Uploads, publishing and changes to live data always ask first.</p>
    <ol className="steps"><li>Open <strong>Creator Dashboard → Open Cloud → API Keys</strong> and create a key.</li><li>Add <code>assets</code> (read and write), and for your experience <code>universe-places</code> (write) and <code>universe-datastores.objects</code> as you need.</li><li>Under <strong>Accepted IP addresses</strong>, add your IP (or 0.0.0.0/0), then paste the key here.</li></ol>
    <div className="status-line">{cloud.connected ? <Badge tone="success">Key saved</Badge> : <Badge>No key</Badge>}</div>
    <form className="deylan-command-form" aria-label="Open Cloud" onSubmit={e => { e.preventDefault(); safely(action('setOpenCloud', { ...(key.trim() ? { key } : {}), creatorType, creatorId }, 'Open Cloud saved').then(() => setKey(''))); }}>
      <Field label="API key" description="Stored encrypted on this computer; Deylan's AI never sees it.">{id => <TextInput id={id} type="password" autoComplete="off" value={key} placeholder={cloud.connected ? 'Saved — paste a new key to replace it' : 'Paste your API key'} onChange={e => setKey(e.target.value)}/>}</Field>
      <div className="deylan-schedule-grid">
        <Field label="Uploads belong to">{id => <NativeSelect id={id} value={creatorType} onChange={e => setType(e.target.value)}><option value="user">My account</option><option value="group">A group</option></NativeSelect>}</Field>
        <Field label={creatorType === 'group' ? 'Group ID' : 'User ID'} description="The number in your profile or group link.">{id => <TextInput id={id} inputMode="numeric" value={creatorId} onChange={e => setId(e.target.value)}/>}</Field>
      </div>
      <div className="button-row"><Button type="submit">Save</Button>{cloud.connected && <Button variant="outline-danger" onClick={() => safely(action('setOpenCloud', { key: '' }, 'API key removed'))}>Remove key</Button>}</div>
    </form>
    <p className="subtext">Each project's universe and place IDs (for publishing and DataStores) are in Settings → Projects.</p>
  </div>;
}
