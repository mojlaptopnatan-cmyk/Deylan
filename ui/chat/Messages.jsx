import { Fragment, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { Avatar, Badge, Progress } from '../components/Display.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { useContextMenu } from '../components/Menu.jsx';
import { EFFORT_LABELS } from '../../core/models.mjs';
import { agentPresence, shortTime, timestamp } from '../lib/format.js';
import { useApp } from '../AppContext.js';

const GROUP_WINDOW = 7 * 60 * 1000;
const authorOf = m => m.role === 'user' ? 'user' : m.role === 'assistant' ? `assistant:${m.model || ''}` : m.role;

/** Splits text into prose and fenced code blocks. */
function Markup({ text, copy }) {
  const parts = (text || '').split(/(```[\s\S]*?```)/g).filter(Boolean);
  return parts.map((part, i) => {
    if (!part.startsWith('```')) return part.trim() ? <div className="deylan-markup" key={i}>{part.replace(/^\n+|\n+$/g, '')}</div> : null;
    const newline = part.indexOf('\n'); const language = part.slice(3, newline > 0 ? newline : 3).trim();
    const code = part.slice(newline + 1, -3).replace(/\n$/, '');
    return <div className="deylan-code" key={i}><header><span>{language || 'code'}</span><Button variant="ghost" size="sm" icon="copy" onClick={() => copy(code)}>Copy</Button></header><pre><code>{code}</code></pre></div>;
  });
}

function ToolResult({ message: m }) {
  const failed = Boolean(m.result?.error);
  return <details className={'deylan-tool-result ' + (failed ? 'failed' : '')}>
    <summary><Icon name={failed ? 'close' : 'wrench'} size={16}/>{m.name.replaceAll('_', ' ')}<small>{failed ? 'Declined or failed' : 'Tool result'} · {shortTime(m.at)}</small><Icon name="chevron" size={16}/></summary>
    <pre>{JSON.stringify(m.result, null, 2)}</pre>
  </details>;
}

function ChatMessage({ message: m, start, copy }) {
  const user = m.role === 'user';
  const name = user ? (m.toolCapture ? 'Tool capture' : 'You') : 'Deylan';
  const menu = useContextMenu(() => [
    m.text && { label: 'Copy text', icon: 'copy', onSelect: () => copy(m.text) },
    m.model && { label: `Model: ${m.model}`, icon: 'brain', disabled: true },
  ].filter(Boolean), 'Message');
  return <article className={'deylan-message ' + m.role + (start ? ' group-start' : '')} data-deylan-message-role={m.role} onContextMenu={menu.onContextMenu}>
    <div className="gutter">{start ? <Avatar kind={user ? 'user' : 'deylan'} name={name} icon={user && m.toolCapture ? 'image' : undefined}/> : <time dateTime={new Date(m.at || 0).toISOString()}>{shortTime(m.at)}</time>}</div>
    <div className="content">
      {start && <div className="message-header"><span className="author">{name}</span>{!user && m.model && <Badge tone="subtle">{m.model}{m.effort && m.effort !== 'default' ? ` · ${EFFORT_LABELS[m.effort] || m.effort}` : ''}</Badge>}<time>{timestamp(m.at)}</time></div>}
      <Markup text={m.text} copy={copy}/>
      {m.images?.map((image, i) => <img className="message-image" key={i} src={image.url} alt={image.name || 'Attached image'}/>)}
      {m.calls?.length > 0 && <div>{m.calls.map(call => <span className="tool-intent" key={call.id}><Icon name="wrench" size={13}/>Requested {call.name.replaceAll('_', ' ')}</span>)}</div>}
    </div>
    {m.text && <div className="message-actions"><IconButton icon="copy" size="sm" label="Copy message" onClick={() => copy(m.text)}/></div>}
  </article>;
}

/** Inline Auto Mode run: Director first, then specialists, compact and expandable. */
export function TeamRun({ run }) {
  const [expanded, setExpanded] = useState(true);
  const director = run.agents.find(a => a.id === 'director'); const specialists = run.agents.filter(a => a.id !== 'director');
  const done = specialists.filter(a => a.status === 'Complete').length;
  return <section className="deylan-team-run" data-deylan-region="agent-run" aria-label="Auto team progress">
    <button type="button" className="team-heading" aria-expanded={expanded} onClick={() => setExpanded(x => !x)}>
      <Icon name="spark" size={16}/><strong>Auto Mode</strong><span className={'status-text ' + agentPresence(run.status)}>{run.status}</span>
      <span className="meta"><span>{done}/{specialists.length} specialists</span><span>{run.calls}/{run.maxCalls} calls</span></span><Icon name="chevron" size={16}/>
    </button>
    {expanded && <>
      <div className="team-progress"><Progress value={run.calls} max={run.maxCalls} label="Model calls used" tone={run.complete ? 'success' : ['Failed', 'Stopped', 'Incomplete'].includes(run.status) ? 'danger' : undefined}/></div>
      {run.goal && <p className="team-goal">{run.goal}</p>}
      <div className="team-roster">{[director, ...specialists].filter(Boolean).map(node => <AgentRow key={node.id} node={node} run={run}/>)}</div>
      {!run.complete && ['Incomplete', 'Stopped'].includes(run.status) && <p className="team-warning">Work has not passed the completion checks.</p>}
    </>}
  </section>;
}

export function AgentRow({ node, run, open = false }) {
  const isDirector = node.id === 'director'; const status = agentPresence(node.status);
  return <details className={'deylan-agent-row ' + (isDirector ? 'director' : '')} open={open || undefined}>
    <summary>
      <Avatar kind={isDirector ? 'director' : 'agent'} name={node.role} size={28} icon={isDirector ? 'crown' : undefined} status={status}/>
      <span className="who"><strong>{node.role}{isDirector && <Badge tone="accent">Director</Badge>}</strong><small>{node.model} · {EFFORT_LABELS[node.effort] || node.effort} effort{node.revisions > 0 ? ` · revision ${node.revisions}` : ''}</small></span>
      <span className={'status-text ' + status}>{node.status}</span>
    </summary>
    <div className="details">
      <p>{node.task}</p>
      {node.dependencies?.length > 0 && <p>After: {node.dependencies.map(id => run.agents.find(n => n.id === id)?.role || id).join(', ')}</p>}
      {node.toolNames?.length > 0 && <div className="tools">{node.toolNames.map(t => <Badge key={t}>{t}</Badge>)}</div>}
      {node.feedback && <p className="feedback">Director feedback: {node.feedback}</p>}
    </div>
  </details>;
}

export function MessageList({ chat }) {
  const { action, safely } = useApp();
  const copy = text => safely(action('copyText', { text }, 'Copied'));
  let previous = null;
  return chat.messages.map(m => {
    let node;
    if (m.role === 'tool') { node = <ToolResult message={m}/>; previous = null; }
    else if (m.role === 'notice') { node = <div className="deylan-system-message" role="note"><Icon name="info" size={18}/><span>{m.text}</span></div>; previous = null; }
    else {
      const start = !previous || authorOf(previous) !== authorOf(m) || (m.at || 0) - (previous.at || 0) > GROUP_WINDOW || Boolean(m.toolCapture);
      node = <ChatMessage message={m} start={start} copy={copy}/>; previous = m;
    }
    const run = chat.orchestration?.userMessageId === m.id ? chat.orchestration : null;
    if (run) previous = null;
    return <Fragment key={m.id}>{node}{run && <TeamRun key={run.id} run={run}/>}</Fragment>;
  });
}

