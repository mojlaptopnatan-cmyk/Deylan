import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Notice } from '../components/Display.jsx';
import { Slider, Switch, TextInput } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useApp } from '../AppContext.js';

const LIMITS = [['maxSteps', 'Model steps per task', 'Tool-loop iterations before a task stops.', 1, 50, 1], ['maxOutputTokens', 'API response token limit', 'Maximum tokens per API response.', 512, 16000, 256], ['contextChars', 'Conversation character budget', 'Older turns are compacted into bounded local excerpts.', 10000, 120000, 1000]];
const KEYS = ['maxSteps', 'maxOutputTokens', 'contextChars', 'semanticSearch', 'embeddingModel', 'notifications'];

/** Version, update checks and the optional GitHub token for a private repository. */
function Updates() {
  const { state, action, safely } = useApp(); const u = state.update || {};
  const [token, setToken] = useState('');
  const busy = u.status === 'checking' || u.status === 'downloading';
  const line = !u.configured ? 'Updates work in the installed Deylan app.'
    : u.status === 'checking' ? 'Checking for updates…'
    : u.status === 'available' ? `Deylan ${u.version} is available.`
    : u.status === 'downloading' ? `Downloading Deylan ${u.version}… ${Math.round((u.progress || 0) * 100)}%`
    : u.status === 'ready' ? `Deylan ${u.version} is downloaded and verified.`
    : u.status === 'current' ? 'Deylan is up to date.' : '';
  return <>
    <div className="settings-section-title">Updates</div>
    <SettingsRow title={`Deylan ${u.current || ''}`.trim()} description={line}>
      <span className="button-row">
        {u.status === 'available' && <Button size="sm" onClick={() => safely(action('downloadUpdate'))}>Download</Button>}
        {u.status === 'ready' && <Button size="sm" onClick={() => safely(action('installUpdate'))}>{u.portable ? 'Restart to update' : 'Show file'}</Button>}
        <Button variant="secondary" size="sm" busy={busy} disabled={!u.configured} onClick={() => safely(action('checkForUpdate'))}>Check now</Button>
      </span>
    </SettingsRow>
    {u.status === 'downloading' && <div className="update-progress"><span style={{ width: `${Math.round((u.progress || 0) * 100)}%` }}/></div>}
    {u.error && <Notice tone="warning">{u.error}</Notice>}
    {u.notes && ['available', 'downloading', 'ready'].includes(u.status) && <details className="deylan-disclosure"><summary>What’s new in {u.version}</summary><pre className="update-notes">{u.notes}</pre></details>}
    <SettingsRow title="Check automatically" description="Look for a new release when Deylan starts and every few hours. Nothing installs without you.">
      <Switch label="Check for updates automatically" checked={state.settings.autoUpdateCheck !== false} onChange={on => safely(action('updateSettings', { autoUpdateCheck: on }))}/>
    </SettingsRow>
    <SettingsRow title="GitHub token for a private repository" description={u.hasToken ? 'A token is saved (encrypted). Releases are read with it.' : 'Only needed while the Deylan repository is private: a fine-grained token with read-only Contents access to it.'} stacked>
      <form className="input-row" onSubmit={e => { e.preventDefault(); safely(action('setUpdateToken', { token }, 'Update token saved').then(() => setToken(''))); }}>
        <TextInput aria-label="GitHub token" type="password" autoComplete="off" placeholder="github_pat_…" value={token} onChange={e => setToken(e.target.value)}/>
        <Button type="submit" size="sm" disabled={!token.trim()}>Save</Button>
        {u.hasToken && <Button variant="outline-danger" size="sm" onClick={() => safely(action('setUpdateToken', { token: null }, 'Update token removed'))}>Remove</Button>}
      </form>
    </SettingsRow>
  </>;
}

export function AdvancedSection() {
  const { state, action } = useApp();
  const initial = Object.fromEntries(KEYS.map(key => [key, state.settings[key]]));
  const [values, setValues] = useState(initial);
  const dirty = KEYS.some(key => values[key] !== state.settings[key]);
  return <>
    <p className="lead">Limit model calls and context. Recent conversation turns are preserved; older turns are compacted into bounded local excerpts. Local file search uses text relevance and recent files.</p>
    <div className="settings-section-title">Limits</div>
    {LIMITS.map(([key, title, description, min, max, step]) => <SettingsRow key={key} title={title} description={description} stacked>
      <Slider label={title} min={min} max={max} step={step} value={values[key]} format={v => v.toLocaleString()} onChange={value => setValues(v => ({ ...v, [key]: value }))}/>
    </SettingsRow>)}
    <Updates/>
    <div className="settings-section-title">Prompts</div>
    <SettingsRow title="Improve every prompt before sending" description="Off by default. Each request you type is first rewritten to be clearer and more complete (same request, nothing added), then shown to you: press Enter or Send it to send, or keep yours. You can always use Improve (Ctrl+I) or /improve by hand. Uses one quick model call per prompt.">
      <Switch label="Improve every prompt before sending" checked={Boolean(state.settings.autoImprove)} onChange={on => action('updateSettings', { autoImprove: on }, on ? 'Prompts are improved before sending' : 'Prompts are sent as you type them').catch(() => {})}/>
    </SettingsRow>
    <div className="settings-section-title">Notifications</div>
    <SettingsRow title="Desktop notifications" description="While Deylan is in the background, show a Windows notification when a task that ran longer than 20 seconds or a Dev Mode run finishes, and when an action needs your approval.">
      <Switch label="Desktop notifications" checked={values.notifications !== false} onChange={on => setValues(v => ({ ...v, notifications: on }))}/>
    </SettingsRow>
    <div className="settings-section-title">Semantic search</div>
    <SettingsRow title="Search by meaning" description="Off by default. Sends up to 500 file excerpts (6,000 characters each) to OpenAI after network approval. Requires an optional OpenAI API key and uses paid API calls; ChatGPT sign-in does not include embeddings.">
      <Switch label="Use OpenAI embeddings for search by meaning" checked={values.semanticSearch} onChange={on => setValues(v => ({ ...v, semanticSearch: on }))}/>
    </SettingsRow>
    <SettingsRow title="Embedding model" stacked><TextInput aria-label="Embedding model" value={values.embeddingModel} onChange={e => setValues(v => ({ ...v, embeddingModel: e.target.value }))}/></SettingsRow>
    <div className="settings-section-title">Recovery</div>
    <SettingsRow title="File recovery copies" description="Edits and deletions keep a recovery copy."><Button variant="secondary" icon="folder" onClick={() => action('openRecovery').catch(() => {})}>Open recovery copies</Button></SettingsRow>
    <div className="settings-section-title">Local servers</div>
    {state.servers.length ? state.servers.map(server => <SettingsRow key={server.id} title={server.executable} description={`PID ${server.pid} · ${server.status}`}/>) : <p className="subtext">No servers launched in this session. Agent tools can start and stop project servers.</p>}
    <Notice>PowerShell automation respects your Windows execution policy and cannot control elevated windows from this normal user app.</Notice>
    {dirty && <div className="settings-footer-bar" role="status"><span>You have unsaved changes.</span><Button variant="ghost" size="sm" onClick={() => setValues(initial)}>Reset</Button><Button size="sm" onClick={() => action('updateSettings', values, 'Advanced settings saved').catch(() => {})}>Save changes</Button></div>}
  </>;
}
