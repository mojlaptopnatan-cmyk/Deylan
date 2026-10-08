import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Badge, Notice, Presence } from '../components/Display.jsx';
import { Field, NativeSelect, TextArea, TextInput, Tabs } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { dc } from '../theme/discord.js';

const STATUS_TONE = { connected: 'success', error: 'danger', 'needs-install': 'warning' };
const statusLabel = (status, active) => status === 'connected' ? 'Connected' : active ? status[0].toUpperCase() + status.slice(1) + '…' : status === 'needs-install' ? 'Setup available' : status === 'error' ? 'Error' : 'Not connected';

/** Roblox Studio or Blender: connect, repair, Studio targeting, tools and diagnostics. */
export function IntegrationPanel({ kind }) {
  const { state, action, project, settingsOpen } = useApp(); const [busy, setBusy] = useState(null);
  async function perform(key, method, params) { setBusy(key); try { return await action(method, params); } catch {} finally { setBusy(null); } }
  const c = state.connections[kind]; const active = ['checking', 'installing', 'connecting'].includes(c.status);
  return <section className={(settingsOpen ? dc('settingsCard') + ' ' : '') + 'settings-group connection-card'} aria-label={c.name}>
    <div className="group-header"><Presence status={c.status === 'connected' ? 'online' : c.status === 'error' ? 'failed' : active ? 'working' : 'offline'}/><h3>{c.name}</h3><Badge tone={STATUS_TONE[c.status] || 'neutral'}>{statusLabel(c.status, active)}</Badge></div>
    <div className="group-body">
      <p className="subtext">{kind === 'roblox' ? 'Official Studio MCP' : 'MCP for Blender · community integration'}</p>
      {c.message && <Notice tone={c.status === 'error' ? 'danger' : 'info'} role="status">{c.message}</Notice>}
      {c.status === 'needs-install' && <p className="subtext">{c.installation}</p>}
      {c.instances?.length > 1 && <Field label="Studio window">{id => <NativeSelect id={id} aria-label="Studio window" defaultValue="" onChange={e => perform(kind, 'selectStudio', { id: e.target.value })}><option value="" disabled>Choose the place to work on</option>{c.instances.map(s => <option key={s.id} value={s.id}>{s.name}{s.placeId ? ' · ' + s.placeId : ''}</option>)}</NativeSelect>}</Field>}
      <div className="button-row">
        <Button busy={busy === kind} disabled={active} onClick={() => perform(kind, 'connectIntegration', { kind, projectId: project?.id, install: c.status === 'needs-install' })}>{active ? 'Working…' : c.status === 'needs-install' ? 'Install & connect' : c.status === 'connected' ? 'Reconnect' : 'Connect'}</Button>
        {c.status === 'error' && <Button variant="secondary" disabled={busy === kind} onClick={() => perform(kind, 'connectIntegration', { kind, projectId: project?.id, repair: true })}>Repair automatically</Button>}
        {kind === 'blender' && c.status === 'error' && <Button variant="secondary" disabled={busy === kind} onClick={() => perform(kind, 'connectIntegration', { kind, projectId: project?.id, repair: true, install: true })}>Repair installation</Button>}
        {c.serverId && <Button variant="ghost" onClick={() => perform(kind, 'stopMCP', { id: c.serverId })}>Disconnect</Button>}
      </div>
      <details className="deylan-disclosure"><summary>Advanced · tools & diagnostics</summary>
        <p className="subtext">{c.installation}</p><p className="subtext">{c.source}</p>
        {c.diagnostics?.map((d, i) => <p key={i} className="subtext">{d.ok ? '✓' : '○'} {d.label}</p>)}
        {c.tools.length > 0 && <ToolList tools={c.tools}/>}
      </details>
    </div>
  </section>;
}

function ToolList({ tools }) {
  return <ul className="tool-list">{tools.map(t => <li key={t.name}><code>{t.name}</code>{t.description && <p className="subtext">{t.description.slice(0, 280)}</p>}</li>)}</ul>;
}

/** A user-added MCP server. */
export function ServerPanel({ server: c, onRemoved }) {
  const { state, action, settingsOpen } = useApp(); const [busy, setBusy] = useState(null);
  async function perform(key, method, params) { setBusy(key); try { return await action(method, params); } catch {} finally { setBusy(null); } }
  const status = state.mcpStatus[c.id]?.status || 'disconnected';
  return <section className={(settingsOpen ? dc('settingsCard') + ' ' : '') + 'settings-group connection-card'} aria-label={c.name}>
    <div className="group-header"><Presence status={status === 'connected' ? 'online' : status === 'error' ? 'failed' : 'offline'}/><h3>{c.name}</h3><Badge tone={STATUS_TONE[status] || 'neutral'}>{status}</Badge></div>
    <div className="group-body">
      {state.mcpStatus[c.id]?.error && <Notice tone="danger">{state.mcpStatus[c.id].error}</Notice>}
      <div className="button-row"><Button busy={busy === c.id} onClick={() => perform(c.id, 'startMCP', { id: c.id })}>{busy === c.id ? 'Connecting…' : 'Connect'}</Button><Button variant="ghost" onClick={() => perform('stop', 'stopMCP', { id: c.id })}>Disconnect</Button></div>
      <details className="deylan-disclosure"><summary>Advanced</summary>
        <p className="subtext">{c.transport || 'stdio'}</p>
        <code className="server-command">{c.command ? [c.command, ...c.args].join(' ') : c.url}</code>
        {c.envKeys?.length > 0 && <p className="subtext">Encrypted environment: {c.envKeys.join(', ')}</p>}
        {c.headerKeys?.length > 0 && <p className="subtext">Encrypted headers: {c.headerKeys.join(', ')}</p>}
        {state.mcpStatus[c.id]?.tools?.length > 0 && <ToolList tools={state.mcpStatus[c.id].tools}/>}
        <Button variant="outline-danger" size="sm" onClick={async () => { await perform('remove', 'removeMCP', { id: c.id }); onRemoved?.(); }}>Remove connection</Button>
      </details>
    </div>
  </section>;
}

/** Automatic / local / remote MCP server form. */
export function MCPAddForm({ created }) {
  const { action, settingsOpen } = useApp();
  const [mode, setMode] = useState('automatic'), [name, setName] = useState(''), [source, setSource] = useState(''), [command, setCommand] = useState(''), [args, setArgs] = useState(''), [cwd, setCwd] = useState(''), [url, setURL] = useState(''), [transport, setTransport] = useState('http'), [environment, setEnvironment] = useState(''), [headers, setHeaders] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const entries = text => Object.fromEntries(text.split('\n').filter(x => x.trim()).map(line => { const i = line.indexOf('='); if (i < 1) throw new Error('Use NAME=value, one per line.'); return [line.slice(0, i).trim(), line.slice(i + 1)]; }));
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { const config = await action('addMCP', { name, mode, source, command, args: args.split('\n').filter(Boolean), cwd, url, transport: mode === 'remote' ? transport : 'stdio', env: entries(environment), headers: entries(headers) }); await action('startMCP', { id: config.id }); created?.(config); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <form className={(settingsOpen ? dc('settingsCard') + ' ' : '') + 'mcp-add-form settings-group'} onSubmit={submit}>
    <div className="group-body">
      <Tabs variant="pills" label="Connection type" value={mode} onChange={setMode} items={['automatic', 'local', 'remote'].map(m => ({ value: m, label: m[0].toUpperCase() + m.slice(1) }))}/>
      <Field label="Connection name">{id => <TextInput id={id} value={name} onChange={e => setName(e.target.value)} placeholder="Name this connection" required={mode !== 'automatic'}/>}</Field>
      {mode === 'automatic' && <Field label="Package, project URL or MCP command">{id => <TextInput id={id} value={source} onChange={e => setSource(e.target.value)} placeholder="@modelcontextprotocol/server-filesystem" required/>}</Field>}
      {mode === 'remote' && <Field label="MCP endpoint">{id => <TextInput id={id} type="url" value={url} onChange={e => setURL(e.target.value)} placeholder="https://example.com/mcp" required/>}</Field>}
      <details className="deylan-disclosure" open={mode === 'local' ? true : undefined}><summary>Advanced configuration</summary>
        {mode === 'local' && <><Field label="Executable">{id => <TextInput id={id} value={command} onChange={e => setCommand(e.target.value)} required/>}</Field><Field label="Arguments · one per line">{id => <TextArea id={id} rows={3} value={args} onChange={e => setArgs(e.target.value)}/>}</Field><Field label="Working folder">{id => <TextInput id={id} value={cwd} onChange={e => setCwd(e.target.value)}/>}</Field></>}
        {mode === 'remote' && <Field label="Transport">{id => <NativeSelect id={id} value={transport} onChange={e => setTransport(e.target.value)}><option value="http">Streamable HTTP</option><option value="sse">Legacy SSE</option></NativeSelect>}</Field>}
        <Field label={`${mode === 'remote' ? 'Headers' : 'Environment'} · encrypted, NAME=value`}>{id => <TextArea id={id} rows={3} value={mode === 'remote' ? headers : environment} onChange={e => mode === 'remote' ? setHeaders(e.target.value) : setEnvironment(e.target.value)} placeholder={mode === 'remote' ? 'Authorization=Bearer …' : 'API_TOKEN=…'}/>}</Field>
      </details>
      <p className="subtext">Connect starts the server you specify. Package commands may download and run code. Credentials are encrypted on this computer.</p>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <div className="button-row"><Button type="submit" busy={busy}>{busy ? 'Connecting…' : 'Add & connect'}</Button></div>
    </div>
  </form>;
}

/** Imports MCP configurations from other AI apps without modifying them. */
export function DiscoverPanel() {
  const { action } = useApp(); const [busy, setBusy] = useState(null); const [discovery, setDiscovery] = useState(null);
  async function perform(key, method, params) { setBusy(key); try { return await action(method, params); } catch {} finally { setBusy(null); } }
  return <div>
    <p className="subtext">Import configurations from Claude Desktop, Claude Code, Codex, Cursor, VS Code, OpenCode and project files. Original files stay unchanged.</p>
    <div className="button-row discover-actions"><Button variant="secondary" icon="search" busy={busy === 'discover'} onClick={async () => { const r = await perform('discover', 'discoverMCP', {}); if (r) setDiscovery(r); }}>{busy === 'discover' ? 'Scanning…' : 'Scan this computer'}</Button></div>
    {discovery?.servers.map(s => <div className="deylan-settings-row" key={s.key}><div className="row-text"><div className="row-title">{s.name}</div><div className="row-description">{s.source}</div></div><div className="row-control"><Button size="sm" busy={busy === s.key} onClick={() => perform(s.key, 'importMCP', { key: s.key })}>Import</Button></div></div>)}
    {discovery && !discovery.servers.length && <p className="subtext">No compatible existing configurations found.</p>}
    {discovery?.diagnostics.map((d, i) => <p className="subtext" key={i}>{d.message}</p>)}
  </div>;
}
