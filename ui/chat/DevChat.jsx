import { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Badge } from '../components/Display.jsx';
import { Button } from '../components/Button.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { Blocks, parseBlocks, renderInline } from '../lib/markdown.jsx';
import { agentPresence, hue, shortTime } from '../lib/format.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';

// Dev Mode as a group chat: the Director and the specialists talk in one
// channel, the way a team does in Discord. Everything shown is real: the
// plan, the actions they run, their results and the reviews.

const GROUP = 5 * 60 * 1000;
export const LIVE = new Set(['Planning', 'Working', 'Reworking', 'Reviewing']);
const TOOL_ICON = { read_file: 'files', list_files: 'folder', search_files: 'search', write_file: 'edit', edit_file: 'edit', move_file: 'files', delete_file: 'trash', run_command: 'terminal' };

export const colorOf = (run, entry) => {
  if (entry.author === 'you') return 'var(--status-online)';
  const node = run.agents.find(n => n.id === entry.author);
  if (node?.member?.color) return node.member.color;
  if (entry.author === 'director') return 'var(--brand-experiment)';
  return `hsl(${hue(entry.name || '')} 60% 62%)`;
};

export function Face({ run, entry, size = 40 }) {
  const node = run.agents.find(n => n.id === entry.author);
  if (entry.author === 'you') return <Avatar kind="user" name="You" size={size}/>;
  if (node?.member) return <MemberAvatar member={node.member} size={size}/>;
  return <Avatar kind={entry.author === 'director' ? 'director' : 'agent'} name={entry.name} size={size} icon={entry.author === 'director' ? 'crown' : undefined}/>;
}

/** Text with @mentions as Discord-style pills; long results keep full markdown. */
export function Body({ run, entry }) {
  const names = useMemo(() => run.agents.map(n => n.member?.name || n.role).filter(Boolean).sort((a, b) => b.length - a.length), [run.agents]);
  const pattern = useMemo(() => names.length ? new RegExp(`@(${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g') : null, [names]);
  const [more, setMore] = useState(false);
  let text = entry.text || '';
  const lead = [];
  if (pattern) { let m; const start = new RegExp(`^(?:${pattern.source}\\s*)+`); const head = start.exec(text); if (head) { while ((m = pattern.exec(head[0]))) lead.push(m[1]); pattern.lastIndex = 0; text = text.slice(head[0].length); } }
  const pills = lead.map(name => <span key={name} className="dc-mention">@{name}</span>);
  if (entry.kind === 'result' || /```/.test(text)) {
    const long = text.length > 900 || text.split('\n').length > 14;
    // The first plain line stays next to the mention, like a normal Discord message.
    const [first, ...others] = text.split('\n'); const inline = pills.length > 0 && first && !/^\s*(```|[-*#>]|\d+\.)/.test(first);
    const restText = inline ? others.join('\n') : text;
    return <div className={'dc-body' + (long && !more ? ' clamped' : '')}>{pills.length > 0 && <p className="dc-lead">{pills}{inline && <> {renderInline(first, 'lead')}</>}</p>}{restText.trim() && <Blocks blocks={parseBlocks(restText)}/>}{long && <button type="button" className="dc-more" onClick={() => setMore(m => !m)}>{more ? 'Show less' : 'Show more'}</button>}</div>;
  }
  const line = (value, key) => {
    if (!pattern) return renderInline(value, key);
    const parts = []; let last = 0; let m; let i = 0; pattern.lastIndex = 0;
    while ((m = pattern.exec(value))) { if (m.index > last) parts.push(...[].concat(renderInline(value.slice(last, m.index), `${key}-${i++}`))); parts.push(<span key={`${key}-m${i++}`} className="dc-mention">@{m[1]}</span>); last = m.index + m[0].length; }
    if (last < value.length) parts.push(...[].concat(renderInline(value.slice(last), `${key}-${i++}`)));
    return parts;
  };
  const lines = text.split('\n');
  return <div className="dc-body">{lines.map((l, i) => l.trim() === '' ? <div key={i} className="dc-gap"/> : <p key={i}>{i === 0 && pills}{i === 0 && pills.length > 0 && ' '}{line(l, `l${i}`)}</p>)}</div>;
}

export function Action({ entry }) {
  const status = entry.status || 'done';
  return <div className={'dc-action ' + status} role="note">
    <Icon name={status === 'approval' ? 'shield' : TOOL_ICON[entry.tool] || 'wrench'} size={14}/>
    <span className="who">{entry.name}</span>
    <span className="what">{entry.text}</span>
    <span className="state">{status === 'running' ? <><i className="dc-spin"/>running</> : status === 'failed' ? <>failed{entry.error ? ` · ${entry.error}` : ''}</> : status === 'approval' ? 'waiting for you' : <Icon name="check" size={12}/>}</span>
    <time>{shortTime(entry.at)}</time>
  </div>;
}

export function DevChat({ run, chat, full = false }) {
  const { state, safely, toast } = useApp();
  const feed = run.feed || [];
  const list = useRef(); const [note, setNote] = useState(''); const [sending, setSending] = useState(false);
  const live = !run.finishedAt && state.running.includes(chat?.id);
  // Follow new messages when the reader is at the bottom.
  useEffect(() => { const el = list.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 140) el.scrollTop = el.scrollHeight; }, [feed.length]);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [run.id]);
  const byId = useMemo(() => new Map(feed.map(f => [f.id, f])), [feed]);
  const typing = run.agents.filter(n => LIVE.has(n.status));
  const send = e => {
    e.preventDefault(); const text = note.trim(); if (!text) return;
    setSending(true); safely(api.call('teamNote', { chatId: chat.id, text }).then(() => { setNote(''); toast('The team will read your note on their next step', { tone: 'success' }); }).finally(() => setSending(false)));
  };
  let previous = null;
  const rows = feed.map(entry => {
    if (entry.kind === 'action') { previous = null; return <li key={entry.id} className="dc-row action"><Action entry={entry}/></li>; }
    const grouped = previous && previous.author === entry.author && entry.at - previous.at < GROUP && !entry.replyTo && !['plan', 'final'].includes(entry.kind);
    previous = entry;
    const reply = entry.replyTo && byId.get(entry.replyTo);
    return <li key={entry.id} className={'dc-row msg ' + entry.kind + (grouped ? ' grouped' : '') + (entry.author === 'you' ? ' mine' : '')}>
      {reply && <div className="dc-reply"><span className="curve"/><span className="dc-reply-name" style={{ color: colorOf(run, reply) }}>@{reply.name}</span><span className="dc-reply-text">{reply.text.replace(/\s+/g, ' ').slice(0, 120)}</span></div>}
      <div className="dc-line">
        <div className="dc-gutter">{grouped ? <time>{shortTime(entry.at)}</time> : <Face run={run} entry={entry}/>}</div>
        <div className="dc-content">
          {!grouped && <h4 className="dc-head"><span className="dc-name" style={{ color: colorOf(run, entry) }}>{entry.name}</span>
            {entry.author === 'director' && <Badge tone="accent">Director</Badge>}
            {entry.role && entry.role !== entry.name && !entry.role.startsWith(`${entry.name} ·`) ? <span className="dc-role">{entry.role}</span> : entry.role?.includes(' · ') ? <span className="dc-role">{entry.role.split(' · ').slice(1).join(' · ')}</span> : null}
            <time>{shortTime(entry.at)}</time></h4>}
          <Body run={run} entry={entry}/>
          {entry.verdict && <span className={'dc-verdict ' + entry.verdict}><Icon name={entry.verdict === 'approved' ? 'check' : 'refresh'} size={12}/>{entry.verdict === 'approved' ? 'Approved' : 'Changes requested'}</span>}
        </div>
      </div>
    </li>;
  });
  const people = run.agents;
  const groups = [['Working', people.filter(n => LIVE.has(n.status))], ['Needs attention', people.filter(n => ['Needs attention', 'Failed', 'Needs Revision'].includes(n.status))], ['Done', people.filter(n => n.status === 'Complete')], ['Waiting', people.filter(n => n.status === 'Waiting')]].filter(([, l]) => l.length);
  return <div className={'deylan-dev-chat' + (full ? ' full' : '')}>
    <div className="dc-main">
      <div className="dc-channel"><Icon name="hash" size={18}/><strong>dev-team</strong><span>{run.goal || 'The team plans, builds and reviews here'}</span></div>
      <ol className="dc-list" ref={list} aria-label="Team chat" aria-live="polite">
        <li className="dc-start"><span className="dc-start-icon"><Icon name="hash" size={28}/></span><h3>Welcome to #dev-team</h3><p>{people.length > 1 ? `${people.length} teammates on this run.` : 'The Director is planning the team.'} Everything below is what they actually planned, did and reviewed.</p></li>
        {rows}
        {!feed.length && <li className="dc-empty">{live ? 'The Director is reading your request…' : 'This run has no team messages (it ran before the team chat existed).'}</li>}
      </ol>
      <div className="dc-typing" aria-live="polite">{live && typing.length > 0 && <><span className="dots"><i/><i/><i/></span><span><strong>{typing.slice(0, 3).map(n => n.member?.name || n.role).join(', ')}</strong>{typing.length > 3 ? ` and ${typing.length - 3} more` : ''} {typing.length === 1 ? 'is' : 'are'} {typing.some(n => n.responseChars > 0) ? 'typing' : 'working'}…</span></>}</div>
      <form className="dc-composer" onSubmit={send} aria-label="Message the team">
        <input aria-label="Message #dev-team" placeholder={live ? 'Message #dev-team (the team reads it on their next step)' : 'The team is not working right now'} value={note} disabled={!live || sending} maxLength={2000} onChange={e => setNote(e.target.value)}/>
        <Button type="submit" size="sm" icon="send" disabled={!live || !note.trim() || sending}>Send</Button>
      </form>
    </div>
    {full && <aside className="dc-members" aria-label="Team members">
      {groups.map(([label, nodes]) => <section key={label}><h5>{label} — {nodes.length}</h5>{nodes.map(n => <div key={n.id} className="dc-member">
        {n.member ? <MemberAvatar member={n.member} size={32} status={agentPresence(n.status)}/> : <Avatar kind={n.id === 'director' ? 'director' : 'agent'} name={n.role} size={32} icon={n.id === 'director' ? 'crown' : undefined} status={agentPresence(n.status)}/>}
        <span><strong style={{ color: n.member?.color || (n.id === 'director' ? 'var(--brand-experiment)' : undefined) }}>{n.member?.name || n.role}</strong><small>{LIVE.has(n.status) ? (n.activity || n.status) : n.model}</small></span>
      </div>)}</section>)}
    </aside>}
  </div>;
}
