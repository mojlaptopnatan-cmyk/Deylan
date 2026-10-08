import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Badge } from '../components/Display.jsx';
import { Slider, Switch, TextInput } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { Select } from '../components/Select.jsx';
import { EffortSelect } from '../components/ModelControls.jsx';
import { useApp } from '../AppContext.js';
import { providerLabel, PROVIDERS } from '../lib/api.js';
import { dc } from '../theme/discord.js';

export function ModelsSection() {
  const { state, action } = useApp();
  return <>
    <p className="lead">Choose provider defaults and supported reasoning levels. Capability ratings are estimates; provider metadata controls which effort settings are available.</p>
    {PROVIDERS.map(provider => {
      const model = state.settings.models[provider];
      return <section className={dc('settingsCard') + ' settings-group'} key={provider} aria-label={`${providerLabel(provider)} models`}>
        <div className="group-header"><h3>{providerLabel(provider)}</h3><Badge tone={state.accounts[provider] ? 'success' : 'neutral'}>{state.settings.modelCatalog[provider]?.length || 0} models</Badge><Button variant="secondary" size="sm" icon="refresh" disabled={!state.accounts[provider]} onClick={() => action('refreshModels', { provider }, 'Model list refreshed').catch(() => {})}>Refresh</Button></div>
        <SettingsRow title="Default model" description="Used when a chat picks this provider.">
          <div className="row-select"><Select ariaLabel={`${providerLabel(provider)} default model`} value={model} options={[{ value: '', label: 'Choose a default model' }, ...(state.settings.modelCatalog[provider] || []).map(m => ({ value: m.id, label: m.label, disabled: Boolean(state.modelLocks?.[`${provider}:${m.id}`]), description: state.modelLocks?.[`${provider}:${m.id}`] }))]} onChange={value => action('updateSettings', { models: { [provider]: value } }).catch(() => {})}/></div>
        </SettingsRow>
        {model && <SettingsRow title="Default reasoning" description="If effort support is unknown, Deylan uses the provider default.">
          <div className="row-select"><EffortSelect state={state} selection={`${provider}:${model}`} value={state.settings.modelEfforts?.[`${provider}:${model}`] || 'default'} ariaLabel={`${providerLabel(provider)} default reasoning`} onChange={effort => action('updateSettings', { modelEfforts: { [`${provider}:${model}`]: effort } }).catch(() => {})}/></div>
        </SettingsRow>}
        <SettingsRow title="Usage credits" description="Some models, such as Fable, bill usage credits. They stay locked, and Auto never picks them, until you turn this on.">
          <Switch label={`${providerLabel(provider)} plan has usage credits`} checked={Boolean(state.settings.usageCredits?.[provider])} onChange={enabled => action('updateSettings', { usageCredits: { [provider]: enabled } }, enabled ? 'Usage credit models unlocked' : 'Usage credit models locked').catch(() => {})}/>
        </SettingsRow>
        {Object.entries(state.modelLocks || {}).some(([selection]) => selection.startsWith(provider + ':')) && <SettingsRow title="Locked models" description={Object.keys(state.modelLocks).filter(selection => selection.startsWith(provider + ':')).map(selection => selection.slice(provider.length + 1)).join(', ')}/>}
        <SettingsRow title="Exact model ID" description="Use a model ID from the provider documentation." stacked>
          <TextInput aria-label={`${providerLabel(provider)} exact model ID`} placeholder="Model ID" key={model} defaultValue={model} onBlur={e => { if (e.target.value.trim() && e.target.value !== model) action('updateSettings', { models: { [provider]: e.target.value.trim() } }).catch(() => {}); }}/>
        </SettingsRow>
      </section>;
    })}
    <AutoSettings/>
  </>;
}

/** How Auto picks: second opinions on borderline prompts, and what it learned from retries. */
function AutoSettings() {
  const { state, action } = useApp();
  const learned = Object.keys(state.settings.autoLearning || {}).length;
  return <section className={dc('settingsCard') + ' settings-group'} aria-label="Auto">
    <div className="group-header"><h3>Auto</h3></div>
    <SettingsRow title="Second opinion for borderline prompts" description="When Auto is unsure how hard a prompt is, your fastest, cheapest model rates it first (a few seconds, a few hundred tokens).">
      <Switch label="Second opinion for borderline prompts" checked={state.settings.autoJudge !== false} onChange={on => action('updateSettings', { autoJudge: on }).catch(() => {})}/>
    </SettingsRow>
    <SettingsRow title="Learn from retries" description={`Auto avoids models whose answers you retry or switch away from, and favors ones you keep. ${learned ? `It has learned from ${learned} model and difficulty pair${learned === 1 ? '' : 's'}.` : 'Nothing learned yet.'}`}>
      <Button variant="secondary" size="sm" disabled={!learned} onClick={() => action('updateSettings', { resetAutoLearning: true }, 'Auto starts fresh').catch(() => {})}>Reset</Button>
    </SettingsRow>
  </section>;
}

const AUTO_LIMITS = [['autoMaxCalls', 'Model calls per task', 'Upper bound for Director and specialist requests in one run.', 6, 120], ['autoMaxAgents', 'Specialists per task', 'How many specialists the Director may assign.', 1, 12], ['autoMaxRevisions', 'Revisions per specialist', 'How often the Director may send work back.', 0, 4], ['autoParallel', 'Parallel specialists', 'Independent specialists that run at the same time.', 1, 4]];

export function AutoModeSection() {
  const { state, action } = useApp();
  const initial = Object.fromEntries(AUTO_LIMITS.map(([key]) => [key, state.settings[key]]));
  const [values, setValues] = useState(initial);
  const dirty = AUTO_LIMITS.some(([key]) => values[key] !== state.settings[key]);
  return <>
    <p className="lead">In Dev Mode a Director plans the task as a dependency graph, chooses models and reasoning effort per task, runs independent specialists in parallel, reviews their evidence, requests revisions and checks the integrated result. Manual model selection uses exactly your chosen model and effort.</p>
    <div className="settings-section-title">Limits</div>
    {AUTO_LIMITS.map(([key, title, description, min, max]) => <SettingsRow key={key} title={title} description={description} stacked>
      <Slider label={title} min={min} max={max} value={values[key]} onChange={value => setValues(v => ({ ...v, [key]: value }))}/>
    </SettingsRow>)}
    <div className="settings-section-title">How it works</div>
    <p className="subtext">One assistant answers questions and uses project tools when needed, with the same action approvals. Specialists only receive the tools the Director assigns, and the backend rejects anything else even when Approve everything is on.</p>
    {dirty && <div className="settings-footer-bar" role="status"><span>You have unsaved changes.</span><Button variant="ghost" size="sm" onClick={() => setValues(initial)}>Reset</Button><Button size="sm" onClick={() => action('updateSettings', values, 'Dev Mode limits saved').catch(() => {})}>Save changes</Button></div>}
  </>;
}
