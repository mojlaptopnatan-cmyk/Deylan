import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import { parseBlocks, Blocks, HighlightedCode } from '../lib/markdown.jsx';
import { Icon } from '../components/Icon.jsx';
import { Avatar, Badge, Progress } from '../components/Display.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { useContextMenu } from '../components/Menu.jsx';
import { EFFORT_LABELS } from '../../core/models.mjs';
import { agentPresence, shortTime, timestamp } from '../lib/format.js';
import { useApp } from '../AppContext.js';
import { dc } from '../theme/discord.js';
import { useLive } from '../lib/live.js';

const GROUP_WINDOW = 7 * 60 * 1000;
const authorOf = m => m.role === 'user' ? 'user' : m.role === 'assistant' ? `assistant:${m.model || ''}` : m.role;

/** Message body (Discord `markup`): Markdown with highlighted code blocks. */
export const Markup = memo(function Markup({ text, copy }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  if (!blocks.length) return null;
  const CodeBlock = ({ code, language }) => <div className={dc('codeContainer') + ' deylan-code'}><header><span>{language || 'code'}</span><Button variant="ghost" size="sm" icon="copy" onClick={() => copy(code)}>Copy</Button></header><pre><HighlightedCode code={code} language={language}/></pre></div>;
  return <div className={dc('markup') + ' deylan-markup'}><Blocks blocks={blocks} CodeBlock={CodeBlock}/></div>;
});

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
  return <li className={dc('messageListItem') + ' deylan-message-item'}>
    <div role="article" className={dc('message', start && 'groupStart') + ' deylan-message ' + m.role + (start ? ' group-start' : '')} data-deylan-message-role={m.role} onContextMenu={menu.onContextMenu}>
      <div className={dc('messageContents') + ' message-contents'}>
        <div className="gutter">{start ? <Avatar kind={user ? 'user' : 'deylan'} name={name} size={0} icon={user && m.toolCapture ? 'image' : undefined} className={dc('messageAvatar')}/> : <time dateTime={new Date(m.at || 0).toISOString()}>{shortTime(m.at)}</time>}</div>
        <div className="content">
          {start && <h3 className={dc('messageHeader') + ' message-header'}><span className={dc('messageHeaderText')}><span className={dc('username') + ' author'}>{name}</span></span>{!user && m.model && <Badge tone="subtle">{m.model}{m.effort && m.effort !== 'default' ? ` · ${EFFORT_LABELS[m.effort] || m.effort}` : ''}</Badge>}<span className={dc('timestamp')}><time>{timestamp(m.at)}</time></span></h3>}
          <Markup text={m.text} copy={copy}/>
          {m.images?.map((image, i) => <img className="message-image" key={i} src={image.url} alt={image.name || 'Attached image'}/>)}
          {m.calls?.length > 0 && <div>{m.calls.map(call => <span className="tool-intent" key={call.id}><Icon name="wrench" size={13}/>Requested {call.name.replaceAll('_', ' ')}</span>)}</div>}
        </div>
      </div>
      {m.text && <div className={dc('messageButtons') + ' message-actions'}><IconButton icon="copy" size="sm" label="Copy message" onClick={() => copy(m.text)}/></div>}
    </div>
  </li>;
}

/** Inline Dev Mode run: Director first, then specialists, compact and expandable. */
export function TeamRun({ run }) {
  const [expanded, setExpanded] = useState(true);
  const director = run.agents.find(a => a.id === 'director'); const specialists = run.agents.filter(a => a.id !== 'director');
  const done = specialists.filter(a => a.status === 'Complete').length;
  return <section className="deylan-team-run" data-deylan-region="agent-run" aria-label="Dev Mode progress">
    <button type="button" className="team-heading" aria-expanded={expanded} onClick={() => setExpanded(x => !x)}>
      <Icon name="spark" size={16}/><strong>Dev Mode</strong><span className={'status-text ' + agentPresence(run.status)}>{run.status}</span>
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
    if (m.role === 'tool') { node = <li className="deylan-list-item"><ToolResult message={m}/></li>; previous = null; }
    else if (m.role === 'notice') { node = <li className={dc('messageListItem') + ' deylan-list-item'}><div className={dc('systemMessage') + ' deylan-system-message'} role="note"><Icon name="info" size={18}/><span>{m.text}</span></div></li>; previous = null; }
    else {
      const start = !previous || authorOf(previous) !== authorOf(m) || (m.at || 0) - (previous.at || 0) > GROUP_WINDOW || Boolean(m.toolCapture);
      node = <ChatMessage message={m} start={start} copy={copy}/>; previous = m;
    }
    const run = chat.orchestration?.userMessageId === m.id ? chat.orchestration : null;
    if (run) previous = null;
    return <Fragment key={m.id}>{node}{run && <li className="deylan-list-item"><TeamRun key={run.id} run={run}/></li>}</Fragment>;
  });
}


/** The reply being written right now, shown as it streams in. */
export function StreamingReply({ chatId }) {
  const text = useLive(chatId)?.text; const ref = useRef();
  // Follow the reply only when the reader is already at the bottom.
  useEffect(() => {
    const scroller = ref.current?.closest('.deylan-message-list');
    if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160) scroller.scrollTop = scroller.scrollHeight;
  }, [text]);
  if (!text) return null;
  return <li ref={ref} className={dc('messageListItem') + ' deylan-message-item'} aria-live="off">
    <div role="article" aria-busy="true" className={dc('message', 'groupStart') + ' deylan-message assistant group-start streaming'}>
      <div className={dc('messageContents') + ' message-contents'}>
        <div className="gutter"><Avatar kind="deylan" name="Deylan" size={0} className={dc('messageAvatar')}/></div>
        <div className="content">
          <h3 className={dc('messageHeader') + ' message-header'}><span className={dc('messageHeaderText')}><span className={dc('username') + ' author'}>Deylan</span></span><span className={dc('timestamp')}><time>writing…</time></span></h3>
          <Markup text={text} copy={() => {}}/>
        </div>
      </div>
    </div>
  </li>;
}
