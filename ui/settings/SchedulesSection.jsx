import { useState } from 'react';
import { Button, IconButton } from '../components/Button.jsx';
import { Badge, EmptyState } from '../components/Display.jsx';
import { Field, NativeSelect, Switch, TextArea, TextInput } from '../components/Controls.jsx';
import { ModelSelect } from '../components/ModelControls.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { describeRepeat, DAY_NAMES } from '../../core/schedule-format.mjs';

const pad = n => String(n).padStart(2, '0');
const localInput = time => { const d = new Date(time); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const blank = projectId => ({ name: '', prompt: '', projectId: projectId || null, repeat: { type: 'daily', time: '09:00', days: [1, 2, 3, 4, 5], every: 4, at: localInput(Date.now() + 3600000) }, chatMode: 'new', model: 'AUTO', enabled: true });
const when = time => time ? new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

/** Prompts Deylan runs by itself on a schedule while it is open. */
export function SchedulesSection({ close }) {
  const { state, project, action, safely, navigate } = useApp(); const confirm = useConfirm();
  const schedules = state.settings.schedules || [];
  const [form, setForm] = useState(null);
  const repeat = form?.repeat; const setRepeat = patch => setForm({ ...form, repeat: { ...form.repeat, ...patch } });
  const edit = s => setForm({ ...s, repeat: { ...blank().repeat, ...s.repeat, at: localInput(s.repeat.at || Date.now() + 3600000) } });
  const save = e => {
    e.preventDefault();
    const r = form.repeat;
    const clean = r.type === 'hours' ? { type: 'hours', every: Number(r.every) } : r.type === 'once' ? { type: 'once', at: new Date(r.at).toISOString() } : { type: r.type, time: r.time, days: r.days };
    const { nextRun, lastRun, lastChatId, lastStatus, lastError, ...rest } = form;
    safely(action('saveSchedule', { schedule: { ...rest, repeat: clean } }, `“${form.name}” scheduled`).then(() => setForm(null)));
  };
  const open = s => { const chat = state.chats.find(c => c.id === s.lastChatId); if (!chat) return; navigate({ area: chat.projectId ? 'project' : 'home', ...(chat.projectId ? { projectId: chat.projectId } : {}), chatId: chat.id }); close(); };
  const where = id => id ? state.projects.find(p => p.id === id)?.name || 'Removed project' : 'Home';
  return <>
    <p className="lead">Deylan runs these prompts by itself while it is open — for example a nightly <code>/playtest</code> or a weekly code review. A run missed while Deylan was closed happens once when it next starts. Runs use your normal approvals, and a notification tells you when one finishes.</p>
    {form ? <form className="deylan-schedule-form" onSubmit={save} aria-label="Scheduled task">
      <Field label="Name">{id => <TextInput id={id} autoFocus placeholder="Nightly playtest" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/>}</Field>
      <Field label="What should Deylan do?" description="A normal message. It can start with a command like /playtest or /review.">{id => <TextArea id={id} rows={4} placeholder="/playtest Check that the shop and the first level still work." value={form.prompt} onChange={e => setForm({ ...form, prompt: e.target.value })}/>}</Field>
      <div className="deylan-schedule-grid">
        <Field label="Runs in">{id => <NativeSelect id={id} value={form.projectId || ''} onChange={e => setForm({ ...form, projectId: e.target.value || null })}>
          <option value="">Home (no project)</option>{state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </NativeSelect>}</Field>
        <Field label="Repeat">{id => <NativeSelect id={id} value={repeat.type} onChange={e => setRepeat({ type: e.target.value })}>
          <option value="daily">Every day</option><option value="weekly">On chosen days</option><option value="hours">Every few hours</option><option value="once">Once</option>
        </NativeSelect>}</Field>
        {(repeat.type === 'daily' || repeat.type === 'weekly') && <Field label="Time">{id => <TextInput id={id} type="time" value={repeat.time} onChange={e => setRepeat({ time: e.target.value })}/>}</Field>}
        {repeat.type === 'hours' && <Field label="Every (hours)">{id => <TextInput id={id} type="number" min={1} max={168} value={repeat.every} onChange={e => setRepeat({ every: e.target.value })}/>}</Field>}
        {repeat.type === 'once' && <Field label="Date and time">{id => <TextInput id={id} type="datetime-local" value={repeat.at} onChange={e => setRepeat({ at: e.target.value })}/>}</Field>}
      </div>
      {repeat.type === 'weekly' && <div className="deylan-day-picker" role="group" aria-label="Days">{DAY_NAMES.map((name, day) => {
        const on = repeat.days.includes(day);
        return <button type="button" key={name} className={on ? 'active' : ''} aria-pressed={on} onClick={() => setRepeat({ days: on ? repeat.days.filter(d => d !== day) : [...repeat.days, day].sort() })}>{name}</button>;
      })}</div>}
      <div className="deylan-schedule-grid">
        <Field label="Chat">{id => <NativeSelect id={id} value={form.chatMode} onChange={e => setForm({ ...form, chatMode: e.target.value })}>
          <option value="new">A new chat for each run</option><option value="same">Keep adding to one chat</option>
        </NativeSelect>}</Field>
        <Field label="Model">{() => <ModelSelect state={state} ariaLabel="Schedule model" value={form.model || 'AUTO'} onChange={model => setForm({ ...form, model })}/>}</Field>
      </div>
      <div className="button-row"><Button type="submit" disabled={!form.name.trim() || !form.prompt.trim() || (repeat.type === 'weekly' && !repeat.days.length)}>Save schedule</Button><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div>
    </form> : <div className="button-row"><Button icon="plus" onClick={() => setForm(blank(project?.id))}>New scheduled task</Button></div>}
    {!schedules.length && !form ? <EmptyState icon="clock" title="Nothing scheduled">Schedule a prompt to run every night, on weekdays, every few hours, or once.</EmptyState>
      : <ul className="deylan-schedule-list" aria-label="Scheduled tasks">{schedules.map(s => {
        const busy = s.lastStatus === 'running' && state.running.includes(s.lastChatId);
        return <li key={s.id} className={s.enabled ? '' : 'paused'}>
          <div className="deylan-schedule-main">
            <div className="deylan-schedule-title"><strong>{s.name}</strong>{busy ? <Badge tone="accent">Running</Badge> : s.lastStatus === 'failed' ? <Badge tone="danger">Last run failed</Badge> : s.lastStatus === 'done' ? <Badge tone="success">Last run done</Badge> : null}{!s.enabled && <Badge>Paused</Badge>}</div>
            <span>{describeRepeat(s.repeat)} · {where(s.projectId)}{s.enabled && s.nextRun ? ` · next ${when(s.nextRun)}` : ''}</span>
            <span className="deylan-schedule-prompt">{s.prompt}</span>
            {s.lastRun && <span>Last run {when(s.lastRun)}{s.lastError ? ` — ${s.lastError}` : ''}{state.chats.some(c => c.id === s.lastChatId) && <> · <button type="button" className="link-button" onClick={() => open(s)}>Open result</button></>}</span>}
          </div>
          <Switch label={`${s.enabled ? 'Pause' : 'Resume'} ${s.name}`} checked={s.enabled} onChange={on => safely(action('saveSchedule', { schedule: { id: s.id, enabled: on } }))}/>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => safely(action('runSchedule', { id: s.id }, `Running “${s.name}”`))}>Run now</Button>
          <IconButton icon="edit" size="sm" label={`Edit ${s.name}`} onClick={() => edit(s)}/>
          <IconButton icon="trash" size="sm" danger label={`Delete ${s.name}`} onClick={async () => { if (await confirm({ title: `Delete “${s.name}”?`, body: 'Chats from earlier runs are kept.', confirmLabel: 'Delete', danger: true })) safely(action('removeSchedule', { id: s.id }, `“${s.name}” deleted`)); }}/>
        </li>;
      })}</ul>}
  </>;
}
