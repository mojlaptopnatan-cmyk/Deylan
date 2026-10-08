import { dc } from '../theme/discord.js';
import { useEffect, useMemo, useState } from 'react';
import { Avatar, Badge, Progress } from '../components/Display.jsx';
import { Button } from '../components/Button.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { Blocks, parseBlocks } from '../lib/markdown.jsx';
import { agentPresence } from '../lib/format.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';
import { DevChat } from './DevChat.jsx';

// Dev Mode, shown as the team at work: where the run is, who does what,
// what the reviews said, what is still open, and everything that happened.

const EFFORT = { none: 'No', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', default: 'Default' };
// Dev Mode 2: one lead works, delegates in parallel and checks; no plan or review rounds.
export const LEAD_PHASES = [['Plan', 'Plan', 'The lead reads the request and the current state'], ['Build', 'Build', 'The lead and teammates work, in parallel where it helps'], ['Review', 'Check', 'The lead checks the work with tools'], ['Done', 'Done', '']];
export const PHASES = [['Plan', 'Plan', 'Director splits the request into assignments'], ['Build', 'Build', 'Specialists work, in parallel where possible'], ['Review', 'Review', 'Director checks every result against the evidence'], ['Integrate', 'Combine', 'Accepted work is combined into one answer'], ['Final check', 'Final check', 'Last quality check against the request'], ['Done', 'Done', '']];
const LIVE = new Set(['Planning', 'Working', 'Reworking', 'Reviewing']);
export const FINISHED = new Set(['Complete', 'Partly complete', 'Stopped', 'Incomplete']);
export const elapsed = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`; };
const tone = status => ({ Complete: 'success', 'Partly complete': 'warning', Stopped: 'danger', Incomplete: 'danger' })[status] || 'accent';
export const phaseOf = run => ['Plan', 'Planning'].includes(run.status) ? 'Plan' : ['Working'].includes(run.status) ? 'Build' : run.status === 'Reviewing' ? 'Review' : run.status === 'Needs your input' ? 'Done' : run.status === 'Integration' ? 'Integrate' : run.status === 'Final Review' ? 'Final check' : FINISHED.has(run.status) ? 'Done' : run.status;

function useNow(live) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setNow(Date.now()); if (!live) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [live]);
  return now;
}

/** Dependency depth of every task, for the flow map. */
function levels(nodes) {
  const depth = new Map(); const at = id => { if (depth.has(id)) return depth.get(id); depth.set(id, 0); const n = nodes.find(x => x.id === id); const d = n?.dependencies?.length ? 1 + Math.max(...n.dependencies.map(at)) : 0; depth.set(id, d); return d; };
  nodes.forEach(n => at(n.id));
  const columns = []; for (const n of nodes) (columns[depth.get(n.id)] ||= []).push(n); return columns.filter(Boolean);
}

function Who({ node, size = 32 }) {
  const director = node.id === 'director'; const status = agentPresence(node.status);
  return node.member ? <MemberAvatar member={node.member} size={size} status={status}/> : <Avatar kind={director ? 'director' : 'agent'} name={node.role} size={size} icon={director ? 'crown' : undefined} status={status}/>;
}

export function DevRun({ run, chat, full = false }) {
  const { state, navigate, safely, action } = useApp();
  const live = !run.finishedAt && !FINISHED.has(run.status);
  const now = useNow(live); const time = run.finishedAt || now;
  const [collapsed, setCollapsed] = useState(false); const [filter, setFilter] = useState('all');
  // Runs with a team chat open on it; older runs (no chat yet) open on the details.
  const [tab, setTab] = useState(run.feed ? 'chat' : 'details'); const feedCount = (run.feed || []).filter(f => f.kind !== 'action').length;
  const director = run.agents.find(a => a.id === 'director'); const team = run.agents.filter(a => a.id !== 'director');
  const done = team.filter(a => a.status === 'Complete').length; const attention = team.filter(a => a.status === 'Needs attention').length;
  const tokens = run.agents.reduce((sum, n) => sum + (n.tokens ? n.tokens.input + n.tokens.output : 0), 0);
  const revisions = team.reduce((sum, n) => sum + (n.revisions || 0), 0);
  const files = useMemo(() => { const start = chat?.messages.findIndex(m => m.id === run.userMessageId) ?? -1; return start < 0 ? 0 : new Set(chat.messages.slice(start).filter(m => m.undo && !m.undo.undoneAt).map(m => m.undo.path)).size; }, [chat?.messages, run.userMessageId]);
  const current = phaseOf(run); const phases = run.phases || [];
  const running = state.running.includes(chat?.id);
  const open = run.openIssues || [];
  const suggestions = [...new Set((run.notes || []).map(n => n.text))];
  const continueRun = () => safely(api.call('send', { chatId: chat.id, text: `${chat.team ? '' : '@everyone '}Continue the unfinished Dev Mode work from the last run. Verify what is already done, then finish:\n${open.map(i => `- ${i.role}: ${i.text}`).join('\n')}`, images: [], files: [] }));
  const events = (run.activity || []).filter(e => filter === 'all' || (filter === 'problems' ? ['error', 'retry'].includes(e.kind) : filter === 'tools' ? /^(Running|Approved|Waiting for approval|Denied|Finished)/.test(e.text) : true));
  return <section className={'deylan-dev-run' + (full ? ' full' : '') + (live ? ' live' : '') + ' status-' + agentPresence(run.status)} data-deylan-region="agent-run" aria-label="Dev Mode progress">
    <header className="dev-head">
      <div className="dev-title">
        <span className="dev-mark"><Icon name="spark" size={18}/></span>
        <div><span className="dev-kicker">Dev Mode{director?.member ? ` · led by ${director.member.name}` : ''}</span><h3>{run.goal || (live ? 'Planning the work…' : 'Dev Mode run')}</h3></div>
        <Badge tone={tone(run.status)}>{run.status}</Badge>
      </div>
      <div className="dev-head-actions">
        <span className="dev-clock" title="Elapsed time"><Icon name="clock" size={14}/>{elapsed(time - run.startedAt)}{live && <i className="pulse"/>}</span>
        {running && <Button size="sm" variant="danger" icon="stop" onClick={() => safely(action('stop', { chatId: chat.id }))}>Stop</Button>}
        {!full && <Button size="sm" variant="ghost" icon="external" onClick={() => navigate({ area: 'agents', runChatId: chat.id })}>Full view</Button>}
        {!full && <Button size="sm" variant="ghost" aria-expanded={!collapsed} onClick={() => setCollapsed(c => !c)}>{collapsed ? 'Show' : 'Hide'}</Button>}
      </div>
    </header>
    {!collapsed && <>
      <ol className="dev-phases" aria-label="Run stages">
        {(run.version === 2 ? LEAD_PHASES : PHASES).map(([key, label, hint]) => {
          const visits = phases.filter(p => p.name === key); const spent = visits.reduce((s, p) => s + ((p.endedAt || (live ? now : run.finishedAt || now)) - p.startedAt), 0);
          const state = current === key && live ? 'current' : visits.length || (key === 'Done' && !live) ? 'done' : '';
          return <li key={key} className={state} aria-current={state === 'current' ? 'step' : undefined} title={hint}>
            <span className="dot">{state === 'done' ? <Icon name="check" size={12}/> : null}</span>
            <span className="label">{label}{visits.length > 1 && <small> ×{visits.length}</small>}</span>
            {visits.length > 0 && key !== 'Done' && <small className="time">{elapsed(spent)}</small>}
          </li>;
        })}
      </ol>
      {open.length > 0 && !live && <div className="dev-open" role="region" aria-label="Still open">
        <div className="dev-open-head"><Icon name="warning" size={16}/><strong>{open.length} item{open.length === 1 ? '' : 's'} still open</strong><span>Everything else is kept. Continue to finish {open.length === 1 ? 'it' : 'them'}.</span>
          {chat && !running && <Button size="sm" icon="refresh" onClick={continueRun}>Continue the run</Button>}</div>
        <ul>{open.map((i, k) => <li key={k}><strong>{i.role}</strong> {i.text}</li>)}</ul>
      </div>}
      {run.error && <p className="dev-error" role="status"><Icon name="warning" size={14}/>{run.error}</p>}
      <div className="dev-tabs" role="tablist" aria-label="Dev Mode view">
        <button type="button" role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}><Icon name="hash" size={14}/>Team chat{feedCount ? <span className="count">{feedCount}</span> : null}</button>
        <button type="button" role="tab" aria-selected={tab === 'details'} className={tab === 'details' ? 'on' : ''} onClick={() => setTab('details')}><Icon name="sliders" size={14}/>Details</button>
      </div>
      {tab === 'chat' ? <DevChat run={run} chat={chat} full={full}/> : <>
      <dl className="dev-stats">
        <div><dt>Team</dt><dd>{done}/{team.length || '–'}<small> done</small></dd></div>
        <div className={attention ? 'warn' : ''}><dt>Needs attention</dt><dd>{attention}</dd></div>
        <div><dt>Revisions</dt><dd>{revisions}</dd></div>
        <div><dt>Files changed</dt><dd>{files}</dd></div>
        <div><dt>Tokens</dt><dd>{tokens ? tokens.toLocaleString() : '–'}</dd></div>
        <div className="calls"><dt>Model calls</dt><dd>{run.calls}<small> / {run.maxCalls}</small></dd><Progress value={run.calls} max={run.maxCalls} label="Model calls used" tone={run.complete ? 'success' : run.calls >= run.maxCalls ? 'danger' : undefined}/></div>
      </dl>
      {live && <div className="dev-now">{run.agents.filter(n => LIVE.has(n.status)).map(node => <div key={node.id} className="dev-now-row">
        <Who node={node} size={24}/><strong>{node.role}</strong><span>{node.activity || node.task}</span>
        <small>{node.model} · {EFFORT[node.effort] || node.effort} effort{node.responseChars > 0 ? ` · ${node.responseChars.toLocaleString()} response characters` : ''}{node.tokens ? ` · ${node.tokens.input.toLocaleString()} in / ${node.tokens.output.toLocaleString()} out tokens` : ''}</small>
        {now - (node.lastActivityAt || run.startedAt) >= 45000 && <p className="dev-wait">No new update for {elapsed(now - (node.lastActivityAt || run.startedAt))}. {node.activity?.startsWith('Waiting for approval') ? 'An approval is needed to continue.' : /^(Running|Approved) /.test(node.activity || '') ? 'Waiting for the tool to return.' : 'Waiting for the provider to return a response.'}</p>}
      </div>)}</div>}
      <div className="dev-grid">
        <div className="dev-team">
          <h4>Team <small>{team.length} assignment{team.length === 1 ? '' : 's'}</small></h4>
          {director && <AgentCard node={director} run={run} now={now}/>}
          {team.length > 1 && full && <FlowMap nodes={team}/>}
          <div className="dev-cards">{team.map(node => <AgentCard key={node.id} node={node} run={run} now={now}/>)}</div>
          {!team.length && <p className="subtext">No teammates yet: the lead is on it.</p>}
        </div>
        {(full || run.criteria?.length > 0) && <aside className="dev-side">
          {run.criteria?.length > 0 && <div className="dev-panel"><h4>Done when</h4><ul className="dev-criteria">{run.criteria.map((c, i) => <li key={i} className={run.complete ? 'met' : FINISHED.has(run.status) ? 'unknown' : ''}><Icon name={run.complete ? 'check' : 'info'} size={14}/>{c}</li>)}</ul></div>}
          {run.architecture && <details className="dev-panel" open={full || undefined}><summary><h4>Shared architecture</h4></summary><p>{run.architecture}</p></details>}
          {suggestions.length > 0 && <div className="dev-panel"><h4>Suggestions from review</h4><ul className="dev-notes">{suggestions.slice(0, 8).map((n, i) => <li key={i}>{n}</li>)}</ul></div>}
        </aside>}
      </div>
      {(run.activity || []).length > 0 && <details className="dev-timeline" open={full || undefined}>
        <summary><h4>Timeline <small>{run.activity.length} updates</small></h4></summary>
        <div className="dev-filter" role="radiogroup" aria-label="Show">{[['all', 'Everything'], ['problems', 'Problems and retries'], ['tools', 'Actions']].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'on' : ''} onClick={() => setFilter(v)}>{l}</button>)}</div>
        <ol>{events.slice(full ? -100 : -25).map((e, i) => <li key={`${e.at}-${i}`} className={e.kind}><time>+{elapsed(e.at - run.startedAt)}</time><span className="actor">{e.actor}</span><span className="text">{e.text}</span>{e.phase && <small>{e.phase}</small>}</li>)}</ol>
      </details>}
      </>}
    </>}
  </section>;
}

export function AgentCard({ node, run, now }) {
  const { action, safely } = useApp();
  const director = node.id === 'director'; const status = agentPresence(node.status); const live = LIVE.has(node.status);
  const deps = (node.dependencies || []).map(id => run.agents.find(n => n.id === id)).filter(Boolean);
  const took = node.startedAt ? (node.finishedAt && !live ? node.finishedAt : now) - node.startedAt : 0;
  // Details render only when opened: long results stay out of the page until asked for.
  const [open, setOpen] = useState(false); const [showResult, setShowResult] = useState(false);
  return <details className={dc('settingsCard') + ' dev-agent ' + status + (director ? ' director' : '')} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>
      <Who node={node}/>
      <span className="who"><strong>{node.role}{director && <Badge tone="accent">Lead</Badge>}</strong>
        <small>{node.model} · {EFFORT[node.effort] || node.effort} effort{node.revisions ? ` · revision ${node.revisions}` : ''}{took ? ` · ${elapsed(took)}` : ''}</small></span>
      <span className={'status-text ' + status}>{node.status}</span>
    </summary>
    {node.activity && <p className={'dev-activity' + (live ? ' live' : '')}>{live && <i className="pulse"/>}{node.activity}</p>}
    {open && <div className="dev-agent-body">
      <p className="task">{node.task}</p>
      {(deps.length > 0 || node.toolNames?.length > 0) && <div className="chips">
        {deps.map(d => <span key={d.id} className={'chip dep ' + agentPresence(d.status)} title={`Waits for ${d.role}`}><Icon name="branch" size={12}/>{d.role}</span>)}
        {node.toolNames?.map(t => <span key={t} className="chip tool"><Icon name="wrench" size={12}/>{t.replaceAll('_', ' ')}</span>)}
      </div>}
      {node.acceptance?.length > 0 && <div className="acceptance"><h5>Accepted when</h5><ul>{node.acceptance.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
      {node.reviewLog?.length > 0 && <div className="reviews"><h5>Review feedback</h5><ol>{node.reviewLog.map((r, i) => <li key={i}><Badge tone={r.strategy === 'switch' ? 'warning' : 'neutral'}>{r.strategy === 'switch' ? 'New model' : r.strategy === 'split' ? 'Split' : `Revision ${i + 1}`}</Badge> {r.feedback}</li>)}</ol></div>}
      {!node.reviewLog?.length && node.feedback && <p className="feedback">Director feedback: {node.feedback}</p>}
      {node.openIssues?.length > 0 && <div className="open"><h5>Still open</h5><ul>{node.openIssues.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
      {node.result && <details className="result" onToggle={e => setShowResult(e.currentTarget.open)}><summary>Result</summary>{showResult && <><div className="markup"><Blocks blocks={parseBlocks(node.result.slice(0, 8000))}/></div><Button size="sm" variant="ghost" icon="copy" onClick={() => safely(action('copyText', { text: node.result }, 'Copied'))}>Copy result</Button></>}</details>}
    </div>}
  </details>;
}

export function FlowMap({ nodes }) {
  return <div className="dev-flow" aria-label="Order of work">
    {levels(nodes).map((column, i) => <div key={i} className="flow-col"><small>Step {i + 1}</small>{column.map(n => <span key={n.id} className={'flow-node ' + agentPresence(n.status)} title={`${n.role}: ${n.status}`}><i/>{n.role}</span>)}</div>)}
  </div>;
}
