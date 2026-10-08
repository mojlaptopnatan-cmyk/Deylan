import { DevRunLink } from '../views/DevChannelView.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseBlocks, Blocks, HighlightedCode } from '../lib/markdown.jsx';
import { Icon } from '../components/Icon.jsx';
import { Avatar, Badge } from '../components/Display.jsx';
import { MemberAvatar } from '../team/MemberAvatar.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { useContextMenu, useMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { providerLabel } from '../lib/api.js';
import { EFFORT_LABELS } from '../../core/models.mjs';
import { shortTime, timestamp } from '../lib/format.js';
import { useApp } from '../AppContext.js';
import { dc } from '../theme/discord.js';
import { useLive } from '../lib/live.js';

const GROUP_WINDOW = 7 * 60 * 1000;
const authorOf = m => m.role === 'user' ? 'user' : m.role === 'assistant' ? `assistant:${m.member?.id || ''}:${m.model || ''}` : m.role;

/** Message body (Discord `markup`): Markdown with highlighted code blocks. */
export const Markup = memo(function Markup({ text, copy }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  if (!blocks.length) return null;
  const CodeBlock = ({ code, language }) => <div className={dc('codeContainer') + ' deylan-code'}><header><span>{language || 'code'}</span><Button variant="ghost" size="sm" icon="copy" onClick={() => copy(code)}>Copy</Button></header><pre><HighlightedCode code={code} language={language}/></pre></div>;
  return <div className={dc('markup') + ' deylan-markup'}><Blocks blocks={blocks} CodeBlock={CodeBlock}/></div>;
});

const CHANGE = { created: 'Created', edited: 'Edited', deleted: 'Deleted', move: 'Moved' };

/** Undoes Deylan's file changes, asking first when a file was edited again since. */
export function useUndo(chatId) { // also used by /undo
  const { action, toast } = useApp(); const confirm = useConfirm();
  return async ids => {
    try {
      let result = await action('undoChanges', { chatId, messageIds: ids });
      if (result?.needsConfirm && await confirm({ title: 'Undo anyway?', body: `${result.message} Your current version is kept as a recovery copy.`, confirmLabel: 'Undo anyway', danger: true })) result = await action('undoChanges', { chatId, messageIds: ids, force: true });
      if (result?.undone) toast(`Undid ${result.undone} file change${result.undone === 1 ? '' : 's'}.`, { tone: 'success' });
    } catch { /* The error is already shown. */ }
  };
}

/** A memory Deylan saved, shown in the chat with a way to forget it. */
function MemoryNote({ message: m, chat }) {
  const { state, action, safely } = useApp(); const r = m.result || {};
  const list = (chat.projectId ? state.projects.find(p => p.id === chat.projectId)?.memories : state.settings.memories) || [];
  const exists = r.id && list.some(x => x.id === r.id);
  const text = r.remembered || r.forgotten; if (!text || r.error) return null;
  return <div className={'deylan-memory-note' + (r.remembered && !exists ? ' gone' : '')} role="note"><Icon name="brain" size={16} className="icon"/>
    <span>{r.remembered ? <>Remembered{r.scope === 'personal' ? ' (personal)' : ''}: <strong>{text}</strong></> : <>Forgot: <s>{text}</s></>}</span>
    {r.remembered && exists && <Button variant="ghost" size="sm" onClick={() => safely(action('removeMemory', { projectId: chat.projectId || null, id: r.id }, 'Forgotten'))}>Forget</Button>}
    {r.remembered && !exists && <small>forgotten</small>}
  </div>;
}

/** Saved Roblox tests: one line per test, failures first with their error. */
function TestResults({ message: m }) {
  const r = m.result; const failed = r.failed > 0;
  const order = [...r.results].sort((a, b) => a.passed - b.passed);
  return <details className={'deylan-tool-result deylan-test-results ' + (failed ? 'failed' : '')} open={failed || undefined}>
    <summary><Icon name={failed ? 'close' : 'check'} size={16}/><span>Roblox tests: <strong>{r.passed} passed</strong>{failed ? <>, <strong className="failed-count">{r.failed} failed</strong></> : ''}</span><small>round {r.round} · {r.seconds}s · {shortTime(m.at)}</small><Icon name="chevron" size={16}/></summary>
    <ul>{order.map(t => <li key={t.name} className={t.passed ? 'pass' : 'fail'}><Icon name={t.passed ? 'check' : 'close'} size={14}/><code>{t.name}</code>{t.error && <span className="test-error">{t.error}</span>}</li>)}</ul>
  </details>;
}

/** Creator Store results with thumbnails; Insert puts the model in the open place (scripts disabled). */
/** Icons a member found, with a link to style them in the asset library. */
function IconResults({ message: m }) {
  const { navigate } = useApp();
  const url = svg => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  return <div className="deylan-icon-results" role="group" aria-label={`Icons for ${m.ui.query}`}>
    <div className="icon-strip">{m.ui.items.map(i => <span key={i.id} className="icon-cell small" title={`${i.id}`}><img src={i.preview || url(i.svg)} alt={i.name.replaceAll('-', ' ')}/></span>)}</div>
    <small>{m.result?.total ?? m.ui.items.length} icons for “{m.ui.query}” · <button type="button" className="link-button" onClick={() => navigate({ area: 'assets' })}>Open the asset library</button></small>
  </div>;
}

function MarketplaceResults({ message: m, chatId }) {
  const { action, safely } = useApp(); const [busy, setBusy] = useState(null); const items = m.ui.items || [];
  const insert = item => { setBusy(item.id); safely(action('robloxInsertAsset', { assetId: item.id, name: item.name, chatId }, `Inserted ${item.name}`).finally(() => setBusy(null))); };
  return <div className="deylan-marketplace" role="group" aria-label={`Creator Store results for ${m.result?.query}`}>
    <header><Icon name="search" size={14}/>Creator Store: <strong>{m.result?.query}</strong><small>{items.length} of {m.result?.total || items.length}</small></header>
    {items.length ? <div className="grid">{items.map(item => <article key={item.id} className="item" aria-label={item.name}>
      <div className="thumb">{item.thumbnail ? <img src={item.thumbnail} alt=""/> : <Icon name="cube" size={28}/>}</div>
      <strong title={item.name}>{item.name}</strong><small>by {item.creator || 'unknown'} · {item.id}</small>
      <Button size="sm" variant="secondary" busy={busy === item.id} disabled={busy !== null} onClick={() => insert(item)}>Insert</Button>
    </article>)}</div> : <p className="subtext">No free models matched.</p>}
    <p className="note">Inserted models have their scripts turned off and checked for backdoors.</p>
  </div>;
}

/** What an inserted model contains, with any scripts flagged as possible backdoors. */
function InsertResult({ message: m }) {
  const r = m.result; const flagged = (r.scripts || []).filter(s => s.flags?.length);
  return <details className={'deylan-tool-result ' + (flagged.length ? 'failed' : '')} open={flagged.length > 0 || undefined}>
    <summary><Icon name={flagged.length ? 'warning' : 'cube'} size={16}/><span>Inserted <strong>{r.inserted}</strong></span><small>{r.parts} parts · {(r.scripts || []).length} scripts{r.scriptsDisabled ? ' (disabled)' : ''}{flagged.length ? ` · ${flagged.length} flagged` : ''}</small><Icon name="chevron" size={16}/></summary>
    {(r.scripts || []).length > 0 && <ul className="insert-scripts">{r.scripts.map(s => <li key={s.path} className={s.flags?.length ? 'flagged' : ''}><code>{s.path}</code><small>{s.class} · {s.lines} lines{s.disabled ? ' · disabled' : ''}</small>{s.flags?.length > 0 && <span className="flags">Possible backdoor: {s.flags.join(', ')}</span>}</li>)}</ul>}
  </details>;
}

const ToolResult = memo(function ToolResult({ message: m, chatId, running }) {
  const undo = useUndo(chatId); // before any early return: hooks run on every render
  if (m.name === 'roblox_run_tests' && Array.isArray(m.result?.results)) return <TestResults message={m}/>;
  if (m.ui?.kind === 'marketplace' && !m.result?.error) return <MarketplaceResults message={m} chatId={chatId}/>;
  if (m.ui?.kind === 'icons' && !m.result?.error) return <IconResults message={m}/>;
  if (m.name === 'roblox_insert_asset' && m.result?.inserted) return <InsertResult message={m}/>;
  const failed = Boolean(m.result?.error); const u = m.undo;
  return <details className={'deylan-tool-result ' + (failed ? 'failed' : '') + (u?.undoneAt ? ' undone' : '')}>
    <summary><Icon name={failed ? 'close' : 'wrench'} size={16}/>{u ? <span className="change">{CHANGE[u.kind]} <code>{u.kind === 'move' ? `${u.fromPath} → ${u.path}` : u.path}</code></span> : m.name.replaceAll('_', ' ')}<small>{failed ? 'Declined or failed' : u?.undoneAt ? 'Undone' : 'Tool result'} · {shortTime(m.at)}</small>
      {u && !u.undoneAt && <Button variant="ghost" size="sm" icon="refresh" className="undo-button" disabled={running} onClick={e => { e.preventDefault(); undo([m.id]); }}>Undo</Button>}
      <Icon name="chevron" size={16}/></summary>
    <pre>{JSON.stringify(m.result, null, 2)}</pre>
  </details>;
});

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

// Only re-renders when its own message (or how it is shown) changes.
const ChatMessage = memo(function ChatMessage({ message: m, start, copy, chat, running }) {
  const { state, action, safely, navigate } = useApp(); const menu = useMenu();
  const [editing, setEditing] = useState(false); const article = useRef();
  const user = m.role === 'user';
  const generated = m.toolCapture && /^Generated image/.test(m.text || '');
  const name = user ? (generated ? 'Generated image' : m.toolCapture ? 'Tool capture' : 'You') : m.member?.name || 'Deylan';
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
        <div className="gutter">{start ? m.member ? <MemberAvatar member={m.member} size={40} className={dc('messageAvatar')}/> : <Avatar kind={user ? 'user' : 'deylan'} name={name} size={0} icon={user && m.toolCapture ? 'image' : undefined} className={dc('messageAvatar')}/> : <time dateTime={new Date(m.at || 0).toISOString()}>{shortTime(m.at)}</time>}</div>
        <div className="content">
          {start && <h3 className={dc('messageHeader') + ' message-header'}><span className={dc('messageHeaderText')}><span className={dc('username') + ' author'} style={m.member ? { color: m.member.color } : undefined}>{name}</span></span>{m.member && <Badge tone="subtle">{m.member.role}</Badge>}{!user && m.model && <Badge tone="subtle">{m.model}{m.effort && m.effort !== 'default' ? ` · ${EFFORT_LABELS[m.effort] || m.effort}` : ''}</Badge>}<span className={dc('timestamp')}><time>{timestamp(m.at)}</time></span></h3>}
          {editing ? <EditPrompt message={m} chatId={chat.id} close={() => setEditing(false)}/> : <>{<Markup text={m.text} copy={copy}/>}{m.edited && <span className="deylan-edited">(edited)</span>}</>}
          {m.images?.map((image, i) => <img className="message-image" key={i} src={image.url} alt={image.name || 'Attached image'}/>)}
          {m.files?.length > 0 && <div className="message-files">{m.files.map((f, i) => <span className="file-chip" key={i} title={f.path || f.name}><Icon name="files" size={14}/><span>{f.path || f.name}</span><small>{f.source === 'mention' ? 'from project' : `${Math.max(1, Math.round(f.size / 1000))} KB`}</small></span>)}</div>}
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
}, (a, b) => a.message === b.message && a.start === b.start && a.running === b.running && a.copy === b.copy && a.chat.id === b.chat.id && a.chat.team === b.chat.team);

/** End of a reply that changed files: how many, and one button to undo them all. */
function ChangesBar({ chatId, changes, running }) {
  const undo = useUndo(chatId); const open = changes.filter(m => !m.undo.undoneAt);
  if (!open.length) return null;
  const files = [...new Set(open.map(m => m.undo.path))];
  return <li className="deylan-list-item"><div className="deylan-changes-bar" role="group" aria-label="File changes in this reply">
    <Icon name="files" size={16}/><span><strong>{files.length} file{files.length === 1 ? '' : 's'} changed</strong> <small>{files.slice(0, 3).join(', ')}{files.length > 3 ? ` and ${files.length - 3} more` : ''}</small></span>
    <Button variant="secondary" size="sm" icon="refresh" disabled={running} onClick={() => undo(open.map(m => m.id))}>Undo all</Button>
  </div></li>;
}

export function MessageList({ chat }) {
  const { action, safely, running, nav } = useApp();
  const pageSize = 200;
  const [page, setPage] = useState({ chatId: chat.id, start: null });
  const focus = nav.focusMessage ? chat.messages.findIndex(m => m.id === nav.focusMessage) : -1;
  const tail = Math.max(0, chat.messages.length - pageSize);
  const startIndex = focus >= 0 ? Math.max(0, focus - 20) : page.chatId === chat.id && page.start !== null ? Math.min(page.start, tail) : tail;
  const endIndex = Math.min(chat.messages.length, startIndex + pageSize);
  const marker = useRef();
  useLayoutEffect(() => { if (focus >= 0) setPage({ chatId: chat.id, start: startIndex }); }, [nav.focusMessage, chat.id]);
  const showPage = start => {
    setPage({ chatId: chat.id, start });
    requestAnimationFrame(() => { const scroller = marker.current?.closest('.deylan-message-list'); if (scroller) scroller.scrollTop = start === null ? scroller.scrollHeight : 0; });
  };
  const copy = useCallback(text => action('copyText', { text }, 'Copied').catch(() => {}), [action]);
  // File changes per reply: shown together after the reply's last message.
  const endsOfTurns = new Map(); let turn = [];
  chat.messages.forEach((m, i) => {
    if (m.role === 'user' && !m.toolCapture) turn = [];
    if (m.undo) turn.push(m);
    const next = chat.messages[i + 1];
    if (turn.length && (!next || (next.role === 'user' && !next.toolCapture))) endsOfTurns.set(m.id, turn);
  });
  let previous = null;
  return <>
    {chat.messages.length > pageSize && <li ref={marker} data-older-page={endIndex < chat.messages.length ? true : undefined} className="deylan-list-item">
      <span role="status">Messages {startIndex + 1}–{endIndex} of {chat.messages.length}</span>{' '}
      {startIndex > 0 && <Button variant="secondary" size="sm" onClick={() => showPage(Math.max(0, startIndex - pageSize))}>Earlier messages</Button>}
      {endIndex < chat.messages.length && <Button variant="secondary" size="sm" onClick={() => showPage(null)}>Latest messages</Button>}
    </li>}
    {chat.messages.slice(startIndex, endIndex).map(m => {
    let node;
    if (m.role === 'tool' && m.name === 'remember' && (m.result?.remembered || m.result?.forgotten)) { node = <li data-message-id={m.id} className="deylan-list-item"><MemoryNote message={m} chat={chat}/></li>; previous = null; }
    else if (m.role === 'tool' || m.role === 'change') { node = <li data-message-id={m.id} className="deylan-list-item"><ToolResult message={m} chatId={chat.id} running={running}/></li>; previous = null; }
    else if (m.role === 'notice' && m.report) { node = <li data-message-id={m.id} className={dc('messageListItem') + ' deylan-list-item'}><div className="standup-report" role="note" aria-label="Stand-up report"><Blocks blocks={parseBlocks(m.text)}/></div></li>; previous = null; }
    else if (m.role === 'notice') { node = <li data-message-id={m.id} className={dc('messageListItem') + ' deylan-list-item'}><div className={dc('systemMessage') + ' deylan-system-message'} role="note"><Icon name="info" size={18}/><span>{m.text}</span></div></li>; previous = null; }
    else {
      const start = !previous || authorOf(previous) !== authorOf(m) || (m.at || 0) - (previous.at || 0) > GROUP_WINDOW || Boolean(m.toolCapture);
      node = <ChatMessage message={m} start={start} copy={copy} chat={chat} running={running}/>; previous = m;
    }
    const run = [chat.orchestration, ...(chat.runs || [])].find(r => r?.userMessageId === m.id) || null;
    if (run) previous = null;
    const changes = endsOfTurns.get(m.id);
    return <Fragment key={m.id}>{node}{run && <li className="deylan-list-item"><ErrorBoundary label="Dev Mode link" compact resetKey={run.id}><DevRunLink key={run.id} run={run} chat={chat}/></ErrorBoundary></li>}{changes && !(running && m === chat.messages.at(-1)) && <ChangesBar chatId={chat.id} changes={changes} running={running}/>}</Fragment>;
  })}
  {endIndex < chat.messages.length && <li className="deylan-list-item"><Button variant="secondary" onClick={() => showPage(endIndex >= tail ? null : endIndex)}>Later messages</Button></li>}
  </>;
}


/** The reply being written right now, shown as it streams in. */
export function StreamingReply({ chatId }) {
  const live = useLive(chatId); const text = live?.text; const ref = useRef();
  const { project } = useApp(); const member = project?.members?.find(m => m.name === live?.actor) || null;
  // Follow the reply only when the reader is already at the bottom.
  useEffect(() => {
    const scroller = ref.current?.closest('.deylan-message-list');
    if (scroller && !scroller.querySelector('[data-older-page]') && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160) scroller.scrollTop = scroller.scrollHeight;
  }, [text]);
  if (!text) return null;
  return <li ref={ref} className={dc('messageListItem') + ' deylan-message-item'} aria-live="off">
    <div role="article" aria-busy="true" className={dc('message', 'groupStart') + ' deylan-message assistant group-start streaming'}>
      <div className={dc('messageContents') + ' message-contents'}>
        <div className="gutter">{member ? <MemberAvatar member={member} size={40} className={dc('messageAvatar')}/> : <Avatar kind="deylan" name="Deylan" size={0} className={dc('messageAvatar')}/>}</div>
        <div className="content">
          <h3 className={dc('messageHeader') + ' message-header'}><span className={dc('messageHeaderText')}><span className={dc('username') + ' author'} style={member ? { color: member.color } : undefined}>{member?.name || 'Deylan'}</span></span><span className={dc('timestamp')}><time>writing…</time></span></h3>
          <Markup text={text} copy={() => {}}/>
        </div>
      </div>
    </div>
  </li>;
}
