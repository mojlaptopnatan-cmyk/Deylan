import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Badge, EmptyState, Presence } from '../components/Display.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { Blocks, parseBlocks } from '../lib/markdown.jsx';
import { agentPresence, shortTime, timestamp } from '../lib/format.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';
import { dc } from '../theme/discord.js';
import { Action, Body, Face, LIVE, colorOf } from '../chat/DevChat.jsx';
import { AgentCard, FINISHED, FlowMap, LEAD_PHASES, PHASES as OLD_PHASES, elapsed, phaseOf } from '../chat/DevRun.jsx';

// Dev Mode's own text channel, #dev-team: the team's conversation in a full
// Discord channel (header, messages, message box, member list), with the
// run's numbers pinned under the header so they stay in view while scrolling.

const GROUP = 5 * 60 * 1000;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const dayLabel = at => new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

export const channelName = chat => `dev-${String(chat?.title || 'team').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'team'}`;

function useNow(live) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setNow(Date.now()); if (!live) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [live]);
  return now;
}

/** The numbers that stay pinned under the header. */
function StatsBar({ run, chat, now, live }) {
  const team = run.agents.filter(a => a.id !== 'director');
  const done = team.filter(a => a.status === 'Complete').length; const attention = team.filter(a => ['Needs attention', 'Failed'].includes(a.status)).length;
  const tokens = run.agents.reduce((sum, n) => sum + (n.tokens ? n.tokens.input + n.tokens.output : 0), 0);
  const revisions = team.reduce((sum, n) => sum + (n.revisions || 0), 0);
  const files = useMemo(() => { const start = chat.messages.findIndex(m => m.id === run.userMessageId); return start < 0 ? 0 : new Set(chat.messages.slice(start).filter(m => m.undo && !m.undo.undoneAt).map(m => m.undo.path)).size; }, [chat.messages, run.userMessageId]);
  const PHASES = run.version === 2 ? LEAD_PHASES : OLD_PHASES; const current = phaseOf(run); const index = PHASES.findIndex(([k]) => k === current);
  const working = run.agents.filter(n => LIVE.has(n.status));
  const status = agentPresence(run.status);
  return <div className={'dev-statsbar status-' + status} role="region" aria-label="Run stats">
    <div className="sb-status"><Presence status={live ? 'working' : status}/><strong>{run.status}</strong><span className="sb-time"><Icon name="clock" size={13}/>{elapsed((run.finishedAt || now) - run.startedAt)}</span></div>
    <ol className="sb-phases" aria-label="Run stages">{PHASES.map(([key, label], i) => <li key={key} className={i < index || (!live && run.finishedAt) ? 'done' : i === index && live ? 'current' : ''} title={label}><i/>{i === index && live ? <span>{label}</span> : null}</li>)}</ol>
    <dl className="sb-stats">
      <div><dt>Team</dt><dd>{done}/{team.length || '–'}</dd></div>
      {attention > 0 && <div className="warn"><dt>Attention</dt><dd>{attention}</dd></div>}
      <div><dt>Working</dt><dd>{working.length}</dd></div>
      <div><dt>Revisions</dt><dd>{revisions}</dd></div>
      <div><dt>Files</dt><dd>{files}</dd></div>
      <div><dt>Tokens</dt><dd>{tokens >= 1000 ? `${(tokens / 1000).toFixed(tokens >= 100000 ? 0 : 1)}k` : tokens || '–'}</dd></div>
      <div className="sb-calls"><dt>Calls</dt><dd>{run.calls}/{run.maxCalls}</dd><span className="sb-meter" style={{ '--fill': `${Math.min(100, run.calls / Math.max(1, run.maxCalls) * 100)}%` }}/></div>
    </dl>
  </div>;
}

function DayDivider({ at }) { return <li className={dc('divider') + ' dc-day'} role="separator"><span>{dayLabel(at)}</span></li>; }

/** One message in the channel, using Discord's message markup so themes style it. */
const Message = memo(function Message({ run, entry, grouped, reply }) {
  return <li className={dc('messageListItem') + ' deylan-message-item dch-item'} data-feed-id={entry.id}>
    <div role="article" className={dc('message', !grouped && 'groupStart') + ' deylan-message dch-message ' + entry.kind + (grouped ? '' : ' group-start') + (entry.author === 'you' ? ' mine' : '') + (entry.mentions?.length ? ' mentioned' : '')}>
      {reply && <div className="dc-reply dch-reply"><span className="curve"/><Face run={run} entry={reply} size={16}/><span className="dc-reply-name" style={{ color: colorOf(run, reply) }}>{reply.name}</span><span className="dc-reply-text">{reply.text.replace(/\s+/g, ' ').slice(0, 140)}</span></div>}
      <div className={dc('messageContents') + ' message-contents'}>
        <div className="gutter">{grouped ? <time>{shortTime(entry.at)}</time> : <Face run={run} entry={entry}/>}</div>
        <div className="content">
          {!grouped && <h3 className={dc('messageHeader') + ' message-header'}><span className={dc('username') + ' author'} style={{ color: colorOf(run, entry) }}>{entry.name}</span>
            {entry.author === 'director' && <Badge tone="accent">Lead</Badge>}
            {entry.role?.includes(' · ') ? <Badge tone="subtle">{entry.role.split(' · ').slice(1).join(' · ')}</Badge> : entry.role && entry.role !== entry.name ? <Badge tone="subtle">{entry.role}</Badge> : null}
            <span className={dc('timestamp')}><time>{timestamp(entry.at)}</time></span></h3>}
          <Body run={run} entry={entry}/>
          {entry.verdict && <span className={'dc-verdict ' + entry.verdict}><Icon name={entry.verdict === 'approved' ? 'check' : 'refresh'} size={12}/>{entry.verdict === 'approved' ? 'Approved' : 'Changes requested'}</span>}
        </div>
      </div>
    </div>
  </li>;
});

/** The message box keeps its own text, so typing never re-renders the conversation. */
function ChannelComposer({ name, placeholder, maxLength, onSend, prefill, children }) {
  const [text, setText] = useState(''); const [sending, setSending] = useState(false); const area = useRef();
  useEffect(() => { if (prefill?.text) { setText(prefill.text); requestAnimationFrame(() => area.current?.focus()); } }, [prefill?.n]);
  const submit = async e => {
    e?.preventDefault?.(); const value = text.trim(); if (!value || sending) return;
    setSending(true); try { if (await onSend(value)) setText(''); } finally { setSending(false); }
  };
  return <form className={dc('form') + ' dch-form'} onSubmit={submit} aria-label="Message the team">
    <div className={dc('channelTextArea') + ' dch-textarea'}>
      <textarea ref={area} aria-label={`Message #${name}`} rows={1} placeholder={placeholder} value={text} disabled={sending} maxLength={maxLength}
        onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }}/>
      <IconButton icon="send" label="Send" type="submit" disabled={!text.trim() || sending}/>
    </div>
    {children}
  </form>;
}

function Members({ run }) {
  const groups = [['Working', run.agents.filter(n => LIVE.has(n.status))], ['Needs attention', run.agents.filter(n => ['Needs attention', 'Failed', 'Needs Revision'].includes(n.status))], ['Waiting', run.agents.filter(n => n.status === 'Waiting')], ['Done', run.agents.filter(n => n.status === 'Complete')]].filter(([, l]) => l.length);
  return <div className={dc('members') + ' dch-members'}>{groups.map(([label, nodes]) => <section key={label}><h3 className={dc('membersGroup') + ' sidebar-category dch-members-title'}><span>{label} — {nodes.length}</span></h3>{nodes.map(n => <div key={n.id} className={dc('member') + ' deylan-member dc-member'}>
    <span className={dc('memberLayout') + ' member-layout'}>
      <span className={dc('memberAvatar') + ' member-avatar'}>{n.member ? <MemberAvatar member={n.member} size={32} status={agentPresence(n.status)}/> : <Avatar kind={n.id === 'director' ? 'director' : 'agent'} name={n.role} size={32} icon={n.id === 'director' ? 'crown' : undefined} status={agentPresence(n.status)}/>}</span>
      <span className={dc('memberContent') + ' member-text'}>
        <strong className={dc('memberNameAndDecorators')}><span className={dc('memberName')}><em className={dc('memberUsername')} style={{ color: n.member?.color || (n.id === 'director' ? 'var(--brand-experiment)' : undefined) }}>{n.member?.name || n.role}</em>{n.id === 'director' && <Icon name="crown" size={12}/>}</span></strong>
        <small className={dc('memberSubText')}><span className={dc('memberActivity')}>{LIVE.has(n.status) ? (n.activity || n.status) : n.status === 'Complete' ? `Done · ${n.model}` : n.status}</span></small>
      </span>
    </span>
  </div>)}</section>)}</div>;
}

function Details({ run, now }) {
  const team = run.agents.filter(a => a.id !== 'director'); const director = run.agents.find(a => a.id === 'director');
  return <div className="dch-details">
    {run.criteria?.length > 0 && <div className={dc('settingsCard') + ' dev-panel'}><h4>Done when</h4><ul className="dev-criteria">{run.criteria.map((c, i) => <li key={i} className={run.complete ? 'met' : ''}><Icon name={run.complete ? 'check' : 'info'} size={14}/>{c}</li>)}</ul></div>}
    {team.length > 1 && <div className={dc('settingsCard') + ' dev-panel'}><h4>Order of work</h4><FlowMap nodes={team}/></div>}
    <div className={dc('settingsCard') + ' dev-panel'}><h4>Assignments</h4><div className="dch-cards">{[director, ...team].filter(Boolean).map(n => <AgentCard key={n.id} node={n} run={run} now={now}/>)}</div></div>
    {run.architecture && <div className={dc('settingsCard') + ' dev-panel'}><h4>Shared architecture</h4><p>{run.architecture}</p></div>}
  </div>;
}

export function DevChannelView() {
  const { state, chat, nav, navigate, safely, action, toast } = useApp();
  const [panel, setPanel] = useState(() => { try { return localStorage.getItem('deylan.devPanel') || 'members'; } catch { return 'members'; } });
  const [prefill, setPrefill] = useState(null); const deleteChannel = useDeleteDevChannel();
  const bottom = useRef(); const scroller = useRef(); const stick = useRef(true); const [unseen, setUnseen] = useState(0);
  const runs = chat ? [chat.orchestration, ...[...(chat.runs || [])].reverse()].filter(Boolean) : [];
  const run = runs.find(r => r.id === nav.runId) || runs[0];
  const live = Boolean(chat && run && !run.finishedAt && state.running.includes(chat.id));
  const now = useNow(live);
  const feed = run?.feed || [];
  const totalMessages = (chat?.runs || []).reduce((n, r) => n + (r.feed?.length || 0), 0) + (chat?.orchestration?.feed?.length || 0);
  const choosePanel = value => { const next = panel === value ? 'none' : value; setPanel(next); try { localStorage.setItem('deylan.devPanel', next); } catch {} };
  // Follow the conversation like Discord: stay at the newest message unless you scrolled up to read.
  const lastText = feed.length ? `${feed.at(-1).id}:${feed.at(-1).status || ''}:${feed.at(-1).text?.length}` : '';
  const toBottom = (smooth = false) => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); stick.current = true; setUnseen(0); };
  useEffect(() => { stick.current = true; requestAnimationFrame(() => toBottom()); }, [run?.id, chat?.id]);
  useEffect(() => { if (stick.current) requestAnimationFrame(() => toBottom()); else setUnseen(n => n + 1); }, [totalMessages, lastText, live]);
  const onScroll = e => { const el = e.currentTarget; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80; stick.current = atBottom; if (atBottom) setUnseen(0); };
  const prompt = chat?.messages.find(m => m.id === run?.userMessageId);
  const name = chat ? channelName(chat) : '';
  // A run is starting while the last one already finished: the chat is busy, so a message is a note for the new run.
  const busy = Boolean(chat && state.running.includes(chat.id));
  const send = async value => {
    try {
      // While the team works a message is a note for them; otherwise it continues the work in a new run, in this same channel.
      if (busy) await api.call('teamNote', { chatId: chat.id, text: value });
      else { if (!chat.team) await action('updateChat', { id: chat.id, team: true }); await api.call('send', { chatId: chat.id, text: value, images: [], files: [] }); navigate({ runId: null }); }
      stick.current = true; return true;
    } catch (error) { toast(error.message, { tone: 'danger' }); return false; }
  };
  // The whole conversation of this channel: every run in order, each with your message, the team's messages and the answer.
  const rows = useMemo(() => {
  if (!chat || !run) return [];
  const history = [...(chat.runs || []), chat.orchestration].filter(Boolean).sort((x, y) => (x.startedAt || 0) - (y.startedAt || 0));
  const runOf = new Map(); const entries = [];
  history.forEach((r, index) => {
    const ask = chat.messages.find(m => m.id === r.userMessageId);
    const at = chat.messages.findIndex(m => m.id === r.userMessageId);
    // This run's answer: the first reply before the next prompt (never a later run's answer).
    const after = at >= 0 ? chat.messages.slice(at + 1) : []; const next = after.findIndex(m => m.role === 'user' && !m.toolCapture);
    const reply = (next < 0 ? after : after.slice(0, next)).find(m => m.role === 'assistant') || null;
    const director = (r.agents || []).find(x => x.id === 'director');
    const list = [
      ...(index > 0 ? [{ id: `run-${r.id}`, at: r.startedAt || ask?.at || 0, kind: 'run-divider', text: '' }] : []),
      ...(ask ? [{ id: `prompt-${ask.id}`, at: ask.at, author: 'you', name: 'You', kind: 'user', text: String(ask.text || '') }] : []),
      ...(r.feed || []).filter(f => f && typeof f === 'object').map(f => ({ ...f, text: String(f.text ?? ''), name: f.name || 'Deylan' })),
      ...(reply && r.finishedAt ? [{ id: `answer-${reply.id}`, at: reply.at, author: 'director', name: director?.member?.name || director?.role || 'Lead', member: director?.member, role: director?.role, kind: 'answer', text: String(reply.text || '') }] : []),
    ];
    for (const entry of list) { runOf.set(entry.id, r); entries.push(entry); }
  });
  const byId = new Map(entries.map(f => [f.id, f]));
  let previous = null; const rows = [];
  for (const entry of entries) {
    const entryRun = runOf.get(entry.id) || run;
    if (entry.kind === 'run-divider') { rows.push(<li key={entry.id} className={dc('divider') + ' dc-day dch-run-divider'} role="separator"><span>New run · {new Date(entry.at).toLocaleTimeString(undefined, { timeStyle: 'short' })}</span></li>); previous = null; continue; }
    if (!previous || !sameDay(previous.at, entry.at)) rows.push(<DayDivider key={`day-${entry.id}`} at={entry.at}/>);
    if (entry.kind === 'action') { rows.push(<li key={entry.id} className="dc-row action dch-action"><Action entry={entry}/></li>); previous = { ...entry, author: null }; continue; }
    const grouped = previous && previous.author === entry.author && entry.at - previous.at < GROUP && !entry.replyTo && !['plan', 'answer', 'final'].includes(entry.kind) && sameDay(previous.at, entry.at);
    rows.push(<Message key={entry.id} run={entryRun} entry={entry} grouped={grouped} reply={entry.replyTo && byId.get(entry.replyTo)}/>);
    previous = entry;
  }
  return rows;
  }, [chat?.messages, chat?.runs, chat?.orchestration, run]);
  // Every hook runs on every render (the run can appear a moment after the channel opens).
  if (!chat || !run) return <section className={dc('chat') + ' deylan-chat-view'} aria-label="Dev team channel"><EmptyState icon="hash" title="No Dev Mode run here yet" action={chat && <Button onClick={() => navigate({ area: chat.projectId ? 'project' : 'home', chatId: chat.id })}>Back to the chat</Button>}>Turn on Dev Mode and send a request; the team works in its own channel.</EmptyState></section>;
  const typing = run.agents.filter(n => LIVE.has(n.status));
  const openIssues = run.openIssues || [];
  return <section className={dc('chat') + ' deylan-chat-view deylan-dev-channel'} aria-label="Dev team channel">
    <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header">
      <div className={dc('upperContainer') + ' header-upper'}>
        <div className={dc('headerChildren') + ' header-children'}>
          <div className={dc('headerIconWrapper') + ' header-icon'}><Icon name="hash" size={22} className={dc('headerIcon')}/></div>
          <div className={dc('headerTitleWrapper') + ' header-title'}><h1 className={dc('headerTitle')}>{name}</h1></div>
          <span className={dc('headerDivider') + ' divider'} aria-hidden="true"/>
          <span className={dc('headerTopic') + ' topic'}>{run.goal || prompt?.text || 'The team plans, builds and reviews here'}</span>
        </div>
        <div className={dc('headerToolbar') + ' deylan-header-toolbar'} role="toolbar" aria-label="Channel tools">
          {runs.length > 1 && <select className="dch-run-select" aria-label="Run" value={run.id} onChange={e => navigate({ runId: e.target.value })}>{runs.map((r, i) => <option key={r.id} value={r.id}>{i === 0 ? 'Latest run' : `${new Date(r.startedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}`} · {r.status}</option>)}</select>}
          {live && <Button size="sm" variant="danger" icon="stop" onClick={() => safely(action('stop', { chatId: chat.id }))}>Stop</Button>}
          {!busy && <IconButton icon="trash" danger label="Delete this channel" side="bottom" onClick={() => deleteChannel(chat)}/>}
          <IconButton icon="chat" label="Back to the chat" side="bottom" onClick={() => navigate({ area: chat.projectId ? 'project' : 'home', projectId: chat.projectId || undefined, chatId: chat.id })}/>
          <IconButton icon="sliders" label={panel === 'details' ? 'Hide run details' : 'Show run details'} side="bottom" aria-pressed={panel === 'details'} onClick={() => choosePanel('details')}/>
          <IconButton icon="users" label={panel === 'members' ? 'Hide member list' : 'Show member list'} side="bottom" aria-pressed={panel === 'members'} onClick={() => choosePanel('members')}/>
        </div>
      </div>
    </header>
    <StatsBar run={run} chat={chat} now={now} live={live}/>
    <div className={dc('chatContentWrapper') + ' deylan-workspace'}>
      <div className={dc('chatContent') + ' deylan-chat'} data-deylan-region="chat">
        {!live && (run.status === 'Stopped' || run.status === 'Needs your input') && <div className={dc('settingsCard') + ' dch-stopped'} role="region" aria-label={run.status === 'Stopped' ? 'Run stopped' : 'Needs your input'}><Icon name={run.status === 'Stopped' ? 'stop' : 'info'} size={16}/><span><strong>{run.status === 'Stopped' ? 'You stopped the team.' : 'The team needs you.'}</strong> {run.status === 'Stopped' ? 'Tell them what you don\'t like or what to change: they continue from where they stopped, keeping the rest.' : (run.blocked || openIssues.find(i => i.needsUser)?.text || 'Answer below and they continue.')}</span></div>}
        {openIssues.length > 0 && !live && run.status !== 'Needs your input' && <div className={dc('settingsCard') + ' dch-open'} role="region" aria-label="Still open"><Icon name="warning" size={16}/><span><strong>{openIssues.length} item{openIssues.length === 1 ? '' : 's'} still open.</strong> {openIssues.map(i => `${i.role}: ${i.text}`).join(' · ').slice(0, 220)}</span>
          <Button size="sm" icon="refresh" onClick={() => setPrefill({ n: Date.now(), text: `Continue the unfinished work. Verify what is already done, then finish:\n${openIssues.map(i => `- ${i.role}: ${i.text}`).join('\n')}` })}>Continue the run</Button></div>}
        <div className={dc('messagesWrapper') + ' deylan-messages-wrapper'}>
          <ScrollArea ref={scroller} onScroll={onScroll} variant="auto" discord="messagesScroller" className="deylan-message-list conversation dch-scroller" data-deylan-region="messages">
            <div className={dc('scrollerContent') + ' scroller-content'}>
              <ol className={dc('scrollerInner') + ' scroller-inner'} aria-label={`Messages in #${name}`}>
                <li className="dch-welcome"><span className="dc-start-icon"><Icon name="hash" size={34}/></span><h2>Welcome to #{name}!</h2><p>This is where your Dev Mode team plans, builds and reviews. Everything here is what they actually did. {live ? 'Write below to give them a note while they work.' : 'Write below to start another run.'}</p></li>
                {rows}
                {!feed.length && <li className="dc-empty">{live ? 'The lead is reading your request…' : 'This run happened before team messages existed. Open the details for what it did.'}</li>}
                <li ref={bottom} className="scroller-spacer" aria-hidden="true"/>
              </ol>
            </div>
          </ScrollArea>
        </div>
        {unseen > 0 && <button type="button" className="dch-jump" onClick={() => toBottom(true)}>New messages · Jump to present <Icon name="chevron" size={14}/></button>}
        <ChannelComposer name={name} placeholder={busy ? `Message #${name} — the team reads it on their next step` : run.status === 'Stopped' ? `Tell the team what to change — they continue from where they stopped` : run.status === 'Needs your input' ? `Answer the team — they continue from here` : `Message #${name} to start another Dev Mode run`} maxLength={busy ? 2000 : 20000} onSend={send} prefill={prefill}>
          <div className="dc-typing dch-typing" aria-live="polite">{live && typing.length > 0 && <><span className="dots"><i/><i/><i/></span><span><strong>{typing.slice(0, 3).map(n => n.member?.name || n.role).join(', ')}</strong>{typing.length > 3 ? ` and ${typing.length - 3} more` : ''} {typing.length === 1 ? 'is' : 'are'} {typing.some(n => n.responseChars > 0) ? 'typing' : 'working'}…</span></>}</div>
        </ChannelComposer>
      </div>
      {panel !== 'none' && <aside className={dc('membersWrap', panel === 'members' && 'membersContainer') + ' dch-side'} aria-label={panel === 'details' ? 'Run details' : 'Team members'}>
        {panel === 'details' ? <Details run={run} now={now}/> : <Members run={run}/>}
      </aside>}
    </div>
  </section>;
}

/** In the chat: a link to the run's channel, like a Discord thread starter, with live numbers. */
export function DevRunLink({ run, chat }) {
  const { state, navigate } = useApp();
  const live = !run.finishedAt && state.running.includes(chat.id);
  const now = useNow(live);
  const team = run.agents.filter(a => a.id !== 'director'); const done = team.filter(a => a.status === 'Complete').length;
  const last = [...(run.feed || [])].reverse().find(f => f.kind !== 'action');
  const isLatest = chat.orchestration?.id === run.id;
  const open = () => navigate({ area: 'devteam', chatId: chat.id, projectId: chat.projectId || undefined, runId: isLatest ? null : run.id });
  return <div className={dc('settingsCard') + ' dev-link status-' + agentPresence(run.status) + (live ? ' live' : '')} role="group" aria-label="Dev Mode progress">
    <button type="button" className="dev-link-main" onClick={open} aria-label={`Open #${channelName(chat)}`}>
      <span className="dev-link-icon"><Icon name="hash" size={20}/></span>
      <span className="dev-link-text">
        <strong>{channelName(chat)}</strong><span className="dev-link-kicker">Dev Mode · {run.status}{live ? ' · working now' : ''}</span>
        {last ? <span className="dev-link-last"><b style={{ color: colorOf(run, last) }}>{last.name}:</b> {last.text.replace(/\s+/g, ' ').slice(0, 140)}</span> : <span className="dev-link-last">{run.goal || 'The lead is on it…'}</span>}
      </span>
      <span className="dev-link-faces">{run.agents.slice(0, 5).map(n => n.member ? <MemberAvatar key={n.id} member={n.member} size={24} status={agentPresence(n.status)}/> : <Avatar key={n.id} kind={n.id === 'director' ? 'director' : 'agent'} name={n.role} size={24} icon={n.id === 'director' ? 'crown' : undefined} status={agentPresence(n.status)}/>)}</span>
    </button>
    <dl className="dev-link-stats">
      <div><dt>Team</dt><dd>{done}/{team.length || '–'}</dd></div>
      <div><dt>Time</dt><dd>{elapsed((run.finishedAt || now) - run.startedAt)}</dd></div>
      <div><dt>Calls</dt><dd>{run.calls}/{run.maxCalls}</dd></div>
      <div><dt>Messages</dt><dd>{(run.feed || []).filter(f => f.kind !== 'action').length}</dd></div>
      {(run.openIssues || []).length > 0 && <div className="warn"><dt>Open</dt><dd>{run.openIssues.length}</dd></div>}
      <Button size="sm" onClick={open}>Open channel</Button>
    </dl>
  </div>;
}

/** Deleting a Dev Mode channel: its team conversation and runs go; the chat stays unless you choose otherwise. */
export function useDeleteDevChannel() {
  const { safely, action, navigate, nav } = useApp(); const confirm = useConfirm();
  return async (chat, { withChat = false } = {}) => {
    const name = channelName(chat);
    const ok = await confirm(withChat
      ? { title: `Delete #${name} and its chat?`, body: `The team conversation, every run and the chat “${chat.title}” with all its messages are deleted. Files the team changed stay as they are (undo them from History first if you want them back).`, confirmLabel: 'Delete channel and chat', danger: true }
      : { title: `Delete #${name}?`, body: `The team conversation and every run in it are deleted. The chat “${chat.title}” and its messages stay, and files the team changed stay as they are. Sending in Dev Mode again starts a fresh channel.`, confirmLabel: 'Delete channel', danger: true });
    if (!ok) return;
    await safely(action('deleteDevChannel', { chatId: chat.id, withChat }, withChat ? 'Channel and chat deleted' : `#${name} deleted`).then(() => {
      if (nav.area === 'devteam' && nav.chatId === chat.id) navigate(withChat ? { area: chat.projectId ? 'project' : 'home', chatId: null, runId: null } : { area: chat.projectId ? 'project' : 'home', projectId: chat.projectId || undefined, chatId: chat.id, runId: null });
    }));
  };
}
