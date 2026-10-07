import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Notice } from '../components/Display.jsx';
import { Slider, Switch, TextInput } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useApp } from '../AppContext.js';

const LIMITS = [['maxSteps', 'Model steps per task', 'Tool-loop iterations before a task stops.', 1, 50, 1], ['maxOutputTokens', 'API response token limit', 'Maximum tokens per API response.', 512, 16000, 256], ['contextChars', 'Conversation character budget', 'Older turns are compacted into bounded local excerpts.', 10000, 120000, 1000]];
const KEYS = ['maxSteps', 'maxOutputTokens', 'contextChars', 'semanticSearch', 'embeddingModel', 'notifications'];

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
