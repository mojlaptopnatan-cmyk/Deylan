import { Select } from './Select.jsx';
import { modelInfo, EFFORT_LABELS } from '../../core/models.mjs';
import { providerLabel } from '../lib/api.js';

/** Model picker over the connected catalogs, with Auto first. */
export function ModelSelect({ state, value, onChange, disabled, placement, compact, ariaLabel = 'AI model' }) {
  const models = Object.entries(state.settings.modelCatalog).flatMap(([provider, list]) => list.map(m => ({ provider, ...m })));
  if (value && value !== 'AUTO' && !models.some(m => `${m.provider}:${m.id}` === value)) { const [provider, ...rest] = value.split(':'); models.push({ provider, id: rest.join(':'), label: rest.join(':') }); }
  const options = [{ value: 'AUTO', label: 'Auto', description: 'Reads each message and picks the model and reasoning level to match: quick replies get a fast model, hard coding or planning gets the strongest model with high reasoning' }, ...models.map(m => ({ value: `${m.provider}:${m.id}`, label: m.label, group: providerLabel(m.provider), disabled: !state.accounts[m.provider] || Boolean(state.modelLocks?.[`${m.provider}:${m.id}`]), description: !state.accounts[m.provider] ? 'Sign in to use this model' : state.modelLocks?.[`${m.provider}:${m.id}`] }))];
  return <Select ariaLabel={ariaLabel} caption="Choose a model" value={value} options={options} onChange={onChange} disabled={disabled} placement={placement} compact={compact} icon={compact ? (value === 'AUTO' ? 'spark' : 'brain') : undefined}/>;
}

/** Reasoning effort for a concrete model. With Auto there is nothing to choose: Auto sets it per message. */
export function EffortSelect({ state, selection, value = 'default', onChange, compact = false, placement = 'below', disabled = false, ariaLabel = 'Reasoning effort', autoHint }) {
  const capabilities = modelInfo(state.settings, selection)?.capabilities;
  if (selection === 'AUTO') return autoHint ?? <p className="subtext">Auto picks the model and reasoning for each message.</p>;
  if (!capabilities?.supportedEfforts.length) return null;
  const options = [{ value: 'default', label: 'Default', description: 'Use the model’s own default' }, ...capabilities.supportedEfforts.map(e => ({ value: e, label: EFFORT_LABELS[e] || e }))];
  return <Select value={value} options={options} onChange={onChange} ariaLabel={ariaLabel} compact={compact} placement={placement} disabled={disabled} icon={compact ? 'sliders' : undefined}/>;
}
