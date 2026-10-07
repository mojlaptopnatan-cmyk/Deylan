import { useEffect, useState } from 'react';
import { Button, IconButton } from '../components/Button.jsx';
import { Notice } from '../components/Display.jsx';
import { TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { api, cleanError } from '../lib/api.js';

const hex = value => /^#[0-9a-f]{6}$/i.test(value) ? value : /^#[0-9a-f]{3}$/i.test(value) ? '#' + value.slice(1).split('').map(c => c + c).join('') : null;
const pretty = name => name.replace(/^--/, '').replace(/[-_]+/g, ' ').replace(/^\w/, c => c.toUpperCase());

/** Controls for a theme's root variables: colors, sizes, images and text. */
export function ThemeOptions({ theme }) {
  const { toast } = useApp();
  const [options, setOptions] = useState(null); const [error, setError] = useState(null); const [filter, setFilter] = useState('');
  useEffect(() => { api.call('themeOptions', { id: theme.id }).then(setOptions, e => setError(cleanError(e))); }, [theme.id, theme.updatedAt]);
  const set = async (name, params) => { try { setOptions(await api.call('setThemeOption', { id: theme.id, name, ...params })); } catch (e) { toast(cleanError(e), { tone: 'danger' }); } };
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!options) return <p className="subtext">Reading the theme’s options…</p>;
  if (!options.length) return <p className="subtext">This theme has no adjustable variables.</p>;
  const visible = options.filter(o => !filter || `${o.name} ${o.label}`.toLowerCase().includes(filter.toLowerCase()));
  const changed = options.filter(o => o.override !== null).length;
  return <div className="deylan-theme-options">
    <div className="options-toolbar">
      {options.length > 8 && <TextInput aria-label="Filter options" type="search" placeholder={`Filter ${options.length} options`} value={filter} onChange={e => setFilter(e.target.value)}/>}
      <span className="subtext">{changed ? `${changed} changed` : 'Theme defaults'}</span>
      <Button variant="ghost" size="sm" disabled={!changed} onClick={() => api.call('resetThemeOptions', { id: theme.id }).then(setOptions, e => toast(cleanError(e), { tone: 'danger' }))}>Reset all</Button>
    </div>
    {visible.map(o => <OptionRow key={o.name} option={o} set={set}/>)}
  </div>;
}

function OptionRow({ option: o, set }) {
  const current = o.override ?? o.value;
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);
  const commit = value => { if (value.trim() && value !== current) set(o.name, { value }); };
  let control;
  if (o.type === 'color') control = <span className="option-color">
    {hex(current) && <input type="color" aria-label={`${o.label || pretty(o.name)} color`} value={hex(current)} onChange={e => setDraft(e.target.value)} onBlur={e => commit(e.target.value)}/>}
    <TextInput aria-label={o.label || pretty(o.name)} value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={e => e.key === 'Enter' && commit(draft)}/>
  </span>;
  else if (o.type === 'number') {
    const m = /^(-?\d*\.?\d+)(.*)$/.exec(current); const base = Math.abs(parseFloat(/^(-?\d*\.?\d+)/.exec(o.value)?.[1] || '0')); const unit = m?.[2] || '';
    const max = unit === '%' ? 100 : Math.max(10, Math.ceil(base * 4)); const step = max <= 4 ? 0.05 : max <= 20 ? 0.5 : 1;
    control = <span className="option-number"><input type="range" aria-label={o.label || pretty(o.name)} min={0} max={max} step={step} value={Math.min(max, parseFloat(m?.[1] || 0))} onChange={e => setDraft(e.target.value + unit)} onMouseUp={e => commit(e.currentTarget.value + unit)} onKeyUp={e => commit(e.currentTarget.value + unit)}/><output>{draft}</output></span>;
  } else if (o.type === 'image') control = <span className="option-image">
    <label className="deylan-button secondary size-sm">Choose image<input type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={async e => { const file = e.target.files[0]; e.target.value = ''; if (!file) return; const image = await new Promise(resolve => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(file); }); set(o.name, { image }); }}/></label>
    {o.override && <small>Custom image</small>}
  </span>;
  else control = <TextInput aria-label={o.label || pretty(o.name)} value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={e => e.key === 'Enter' && commit(draft)}/>;
  return <div className={'option-row' + (o.override !== null ? ' changed' : '')}>
    <div className="option-label"><strong>{o.label || pretty(o.name)}</strong><code>{o.name}</code></div>
    <div className="option-control">{control}<IconButton icon="refresh" size="sm" label={`Reset ${o.label || pretty(o.name)}`} disabled={o.override === null} onClick={() => set(o.name, { value: null })}/></div>
  </div>;
}
