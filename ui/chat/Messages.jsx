import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import { parseBlocks, Blocks, HighlightedCode } from '../lib/markdown.jsx';
import { Icon } from '../components/Icon.jsx';
import { Avatar, Badge, Progress } from '../components/Display.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { useContextMenu, useMenu } from '../components/Menu.jsx';
import { providerLabel } from '../lib/api.js';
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

/** Answers that can be retried on another model: every connected, unlocked model. */
function retryModels(state) {
  return Object.entries(state.settings.modelCatalog).flatMap(([provider, list]) => state.accounts[provider] ? list.filter(m => !state.modelLocks?.[`${provider}:${m.id}`]).map(m => ({ selection: `${provider}:${m.id}`, label: m.label, provider })) : []);
}

/** ‹ 2 / 3 › — flips between the versions of an edited or retried prompt. */
function VersionSwitcher({ message: m, chatId, disabled }) {
  const { action, safely } = useApp(); const v = m.versions;
  const go = index => safely(action('switchVersion', { chatId, messageId: m.id, index }));
  const label = v.labels[v.active];
  return <div className="deylan-versions" role="group" aria-label="Versions of this prompt">
    <IconButton icon="chevron" className="previous" size="sm" label="Previous version" disabled={disabled || v.active === 0} onClick={() => go(v.active - 1)}/>
    <span className="count" aria-live="polite">{v.active + 1} / {v.count}</span>
    <IconButton icon="chevronRight" size="sm" label="Next version" disabled={disabled || v.active === v.count - 1} onClick={() => go(v.active + 1)}/>
    {label && <small className="model">{label}</small>}
  </div>;
}

function EditPrompt({ message: m, chatId, close }) {
  const { action, safely } = useApp(); const [text, setText] = useState(m.text); const ref = useRef();
  useEffect(() => { const el = ref.current; el.focus(); el.setSelectionRange(el.value.length, el.value.length); el.style.height = `${Math.min(el.scrollHeight, 400)}px`; }, []);
  const save = () => { if (!text.trim() || text === m.text) return close(); close(); safely(action('editMessage', { chatId, messageId: m.id, text })); };
  return <div className="deylan-edit-prompt">
    <textarea ref={ref} value={text} aria-label="Edit message" onChange={e => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight, 400)}px`; }}
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close(); } if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }}/>
    <small>escape to <button type="button" className="link" onClick={close}>cancel</button> • enter to <button type="button" className="link" onClick={save}>save and resend</button></small>
  </div>;
}

function ChatMessage({ message: m, start, copy, chat, running }) {
  const { state, action, safely, navigate } = useApp(); const menu = useMenu();
  const [editing, setEditing] = useState(false); const article = useRef();
  const user = m.role === 'user';
  const name = user ? (m.toolCapture ? 'Tool capture' : 'You') : 'Deylan';
  const canRevise = !running && !chat.team && !m.toolCapture && (user || m.role === 'assistant');
  const retry = model => safely(action('retryMessage', { chatId: chat.id, messageId: m.id, model }));
  const branch = () => safely(action('branchChat', { chatId: chat.id, messageId: m.id }, 'Branched into a new chat').then(created => created && navigate({ chatId: created.id })));
  const retryMenu = () => [{ heading: 'Retry with' }, ...retryModels(state).map(model => ({ label: model.label, hint: providerLabel(model.provider), onSelect: () => retry(model.selection) }))];
  const items = () => [
    m.text && { label: 'Copy text', icon: 'copy', onSelect: () => copy(m.text) },
    canRevise && user && { label: 'Edit', icon: 'edit', onSelect: () => setEditing(true) },
    canRevise && { label: 'Retry', icon: 'refresh', onSelect: () => retry() },
    canRevise && { label: 'Retry with another model…', icon: 'brain', onSelect: () => menu.open(article.current, retryMenu(), { label: 'Retry with', align: 'end' }) },
    !m.toolCapture && (user || m.role === 'assistant') && { label: 'Branch from here', icon: 'branch', onSelect: branch },
    m.model && { separator: true },
    m.model && { label: `Model: ${m.model}`, icon: 'brain', disabled: true },
    m.tokens && { label: `${m.tokens.input.toLocaleString()} in · ${m.tokens.output.toLocaleString()} out tokens`, icon: 'bolt', disabled: true },
  ].filter(Boolean);
  const context = useContextMenu(items, 'Message');
  return <li className={dc('messageListItem') + ' deylan-message-item'} data-message-id={m.id}>
    <div ref={article} role="article" className={dc('message', start && 'groupStart') + ' deylan-message ' + m.role + (start ? ' group-start' : '') + (editing ? ' editing' : '')} data-deylan-message-role={m.role} onContextMenu={context.onContextMenu}>
      <div className={dc('messageContents') + ' message-contents'}>
        <div className="gutter">{start ? <Avatar kind={user ? 'user' : 'deylan'} name={name} size={0} icon={user && m.toolCapture ? 'image' : undefined} className={dc('messageAvatar')}/> : <time dateTime={new Date(m.at || 0).toISOString()}>{shortTime(m.at)}</time>}</div>
        <div className="content">
          {start && <h3 className={dc('messageHeader') + ' message-header'}><span className={dc('messageHeaderText')}><span className={dc('username') + ' author'}>{name}</span></span>{!user && m.model && <Badge tone="subtle">{m.model}{m.effort && m.effort !== 'default' ? ` · ${EFFORT_LABELS[m.effort] || m.effort}` : ''}</Badge>}<span className={dc('timestamp')}><time>{timestamp(m.at)}</time></span></h3>}
          {editing ? <EditPrompt message={m} chatId={chat.id} close={() => setEditing(false)}/> : <>{<Markup text={m.text} copy={copy}/>}{m.edited && <span className="deylan-edited">(edited)</span>}</>}
          {m.images?.map((image, i) => <img className="message-image" key={i} src={image.url} alt={image.name || 'Attached image'}/>)}
          {m.calls?.length > 0 && <div>{m.calls.map(call => <span className="tool-intent" key={call.id}><Icon name="wrench" size={13}/>Requested {call.name.replaceAll('_', ' ')}</span>)}</div>}
          {m.versions && <VersionSwitcher message={m} chatId={chat.id} disabled={running}/>}
        </div>
      </div>
      {(m.text || canRevise) && !editing && <div className={dc('messageButtons') + ' message-actions'}>
        {canRevise && user && <IconButton icon="edit" size="sm" label="Edit" onClick={() => setEditing(true)}/>}
        {canRevise && <IconButton icon="refresh" size="sm" label="Retry" onClick={() => retry()}/>}
        {m.text && <IconButton icon="copy" size="sm" label="Copy message" onClick={() => copy(m.text)}/>}
        <IconButton icon="more" size="sm" label="More message actions" onClick={event => menu.open(event.currentTarget, items(), { label: 'Message', align: 'end' })}/>
      </div>}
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
  const { action, safely, running } = useApp();
  const copy = text => safely(action('copyText', { text }, 'Copied'));
  let previous = null;
  return chat.messages.map(m => {
    let node;
    if (m.role === 'tool') { node = <li className="deylan-list-item"><ToolResult message={m}/></li>; previous = null; }
    else if (m.role === 'notice') { node = <li className={dc('messageListItem') + ' deylan-list-item'}><div className={dc('systemMessage') + ' deylan-system-message'} role="note"><Icon name="info" size={18}/><span>{m.text}</span></div></li>; previous = null; }
    else {
      const start = !previous || authorOf(previous) !== authorOf(m) || (m.at || 0) - (previous.at || 0) > GROUP_WINDOW || Boolean(m.toolCapture);
      node = <ChatMessage message={m} start={start} copy={copy} chat={chat} running={running}/>; previous = m;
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
