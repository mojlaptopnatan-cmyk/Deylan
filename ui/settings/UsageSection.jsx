import { useMemo, useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Notice } from '../components/Display.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { Select } from '../components/Select.jsx';
import { TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { summarizeUsage, dayKey, dayTotal } from '../../core/usage.mjs';
import { providerLabel } from '../lib/api.js';

const n = value => value.toLocaleString();
const compact = value => value >= 1e6 ? `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}K` : String(value);

/** Tokens used per day, model and chat, from the providers' own usage reports. */
export function UsageSection() {
  const { state, action, safely, navigate, openSettings } = useApp();
  const [days, setDays] = useState('30');
  const usage = state.usage;
  const summary = useMemo(() => summarizeUsage(usage, { days: Number(days) }), [usage, days]);
  const today = dayTotal(usage, dayKey(Date.now()));
  const limit = state.settings.dailyTokenLimit || 0;
  const [budget, setBudget] = useState(limit ? String(limit) : '');
  const labels = useMemo(() => new Map(Object.entries(state.settings.modelCatalog).flatMap(([provider, list]) => list.map(m => [`${provider}:${m.id}`, m.label]))), [state.settings.modelCatalog]);
  const chats = useMemo(() => Object.entries(usage?.chats || {}).map(([id, u]) => ({ chat: state.chats.find(c => c.id === id), ...u })).filter(c => c.chat).sort((a, b) => (b.input + b.output) - (a.input + a.output)).slice(0, 8), [usage, state.chats]);
  const peak = Math.max(1, ...summary.perDay.map(d => d.input + d.output));
  const total = summary.total.input + summary.total.output;
  return <>
    <p className="lead">Tokens Deylan sent to models (in) and received (out), as reported by each provider. Subscription plans have their own limits that Deylan cannot see, so set a daily budget to get a warning.</p>
    <div className="deylan-usage-stats">
      <div><small>Today</small><strong>{compact(today)}</strong>{limit > 0 && <em className={today >= limit ? 'over' : ''}>of {compact(limit)} budget</em>}</div>
      <div><small>Last {days} days</small><strong>{compact(total)}</strong><em>{n(summary.total.calls)} model calls</em></div>
      <div><small>In / out</small><strong>{compact(summary.total.input)} / {compact(summary.total.output)}</strong><em>tokens</em></div>
    </div>
    <div className="settings-section-title usage-heading"><span>Daily tokens</span><Select compact ariaLabel="Usage period" value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]}/></div>
    <div className="deylan-usage-chart" role="img" aria-label={`Tokens per day over the last ${days} days`}>
      {summary.perDay.map(d => <div key={d.day} className="day" title={`${d.day}: ${n(d.input)} in · ${n(d.output)} out`}>
        <span className="bar" style={{ height: `${((d.input + d.output) / peak) * 100}%` }}><span className="out" style={{ height: d.input + d.output ? `${(d.output / (d.input + d.output)) * 100}%` : 0 }}/></span>
      </div>)}
      {limit > 0 && limit <= peak && <span className="limit" style={{ bottom: `${(limit / peak) * 100}%` }} title="Daily budget"/>}
    </div>
    <div className="deylan-usage-legend"><span className="in">In</span><span className="out">Out</span></div>
    <div className="settings-section-title">By model</div>
    {summary.models.length ? <table className="deylan-usage-table"><thead><tr><th>Model</th><th>Calls</th><th>In</th><th>Out</th><th>Share</th></tr></thead><tbody>
      {summary.models.map(m => { const [provider, ...rest] = m.selection.split(':'); const share = total ? (m.input + m.output) / total : 0; return <tr key={m.selection}>
        <td><strong>{labels.get(m.selection) || rest.join(':')}</strong><small>{providerLabel(provider)}</small></td><td>{n(m.calls)}</td><td>{n(m.input)}</td><td>{n(m.output)}</td>
        <td><span className="share"><span style={{ width: `${share * 100}%` }}/></span>{Math.round(share * 100)}%</td></tr>; })}
    </tbody></table> : <p className="subtext">No model calls in this period yet.</p>}
    <div className="settings-section-title">Chats that used the most</div>
    {chats.length ? <div className="deylan-usage-chats">{chats.map(c => <button key={c.chat.id} type="button" onClick={() => { openSettings(null); navigate({ area: c.chat.projectId ? 'project' : 'home', ...(c.chat.projectId ? { projectId: c.chat.projectId } : {}), chatId: c.chat.id }); }}>
      <span>{c.chat.title}</span><small>{compact(c.input + c.output)} tokens · {n(c.calls)} calls</small></button>)}</div> : <p className="subtext">No chats have used tokens yet.</p>}
    <div className="settings-section-title">Budget</div>
    <SettingsRow title="Daily token budget" description="Deylan warns once when today's tokens pass this number. Leave empty for no budget. Nothing is blocked." htmlFor="usage-budget">
      <span className="deylan-usage-budget"><TextInput id="usage-budget" inputMode="numeric" placeholder="e.g. 500000" value={budget} onChange={e => setBudget(e.target.value.replace(/[^\d]/g, ''))}/>
        <Button size="sm" disabled={String(limit || '') === budget} onClick={() => safely(action('updateSettings', { dailyTokenLimit: Number(budget || 0) }, budget ? 'Daily budget saved' : 'Daily budget removed'))}>Save</Button></span>
    </SettingsRow>
    {limit > 0 && today >= limit && <Notice tone="warning">Today's usage is past your daily budget.</Notice>}
    <SettingsRow title="Reset usage history" description="Clears the counts above. Chats are not changed."><Button variant="secondary" size="sm" onClick={() => safely(action('resetUsage', {}, 'Usage history cleared'))}>Reset</Button></SettingsRow>
  </>;
}
