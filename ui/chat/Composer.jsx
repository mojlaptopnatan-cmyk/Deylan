import { speaking, stopSpeaking, speechEvents } from '../lib/speech.js';
import { openPublishCheck } from '../dialogs/PublishCheckDialog.jsx';
import { openKits } from '../dialogs/KitsDialog.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Autocomplete, rank, composerDrops } from './Autocomplete.jsx';
import { Icon } from '../components/Icon.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { ComposerControl } from '../components/Navigation.jsx';
import { Presence } from '../components/Display.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { useMenu } from '../components/Menu.jsx';
import { ModelSelect, EffortSelect } from '../components/ModelControls.jsx';
import { useApp } from '../AppContext.js';
import { api, cleanError, anySignedIn } from '../lib/api.js';
import { dc } from '../theme/discord.js';
import { useLive, useActivity, formatTokens } from '../lib/live.js';
import { VoiceButton } from './VoiceButton.jsx';
import { CommandsPanel } from './CommandsPanel.jsx';
import { useUndo } from './Messages.jsx';
import { allCommands, parseCommand, expandCommand } from '../../core/commands.mjs';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
// Text and code files Deylan can read when attached.
const TEXT_FILE = /\.(lua|luau|py|js|jsx|ts|tsx|mjs|cjs|json|jsonc|md|txt|csv|tsv|xml|rbxmx|rbxlx|html|css|scss|toml|ya?ml|ini|cfg|conf|log|sh|ps1|bat|c|cpp|h|hpp|cs|java|go|rs|rb|php|sql|glsl|hlsl|shader|gd|osl|blend1?\.py|env\.example)$/i;
const FILE_LIMIT = 200_000;
const fileSize = n => n >= 1000 ? `${Math.round(n / 1000)} KB` : `${n} B`;

/**
 * Message composer: one integrated surface holding the input, attachments,
 * model / reasoning / Dev Mode / Approve everything controls and context.
 */
export function Composer() {
  const app = useApp(); const menu = useMenu();
  const { state, chat, project, running, draft, setDraft, images, setImages, composer, action, safely, configureChat, navigate, toast, openSettings, nav, createChat } = app;
  const draftText = draft;
  const [showCommands, setShowCommands] = useState(false); const undo = useUndo(chat?.id);
  const commands = useMemo(() => allCommands(state.settings.commands), [state.settings.commands]);
  const [busy, setBusy] = useState(false); const [dragging, setDragging] = useState(false); const [files, setFiles] = useState([]);
  // Prompt improver: a clearer, fuller version of the draft to review before it is used.
  const [improved, setImproved] = useState(null); const [improving, setImproving] = useState(false);
  async function improve(source) {
    const text = (typeof source === 'string' ? source : draftText).trim();
    if (!text || improving) return;
    if (text.startsWith('/')) { toast('Commands are sent as they are. Write a request to improve it.', { tone: 'info' }); return; }
    setImproving(true);
    try { const result = await api.call('improvePrompt', { chatId: chat?.id || null, projectId: project?.id || null, text }); setImproved({ original: text, text: result.text, model: result.model }); }
    catch (error) { toast(cleanError(error), { tone: 'danger' }); }
    finally { setImproving(false); }
  }
  const useImproved = () => { pendingCaret.current = 'end'; setDraft(improved.text); setImproved(null); };
  // Where the cursor goes after the app changes the text: applied in the same commit, before more typing.
  const pendingCaret = useRef(null); const [focusTick, setFocusTick] = useState(0);
  const [caret, setCaret] = useState(0); const [pick, setPick] = useState(0); const [closedAt, setClosedAt] = useState(null); const [projectFileList, setProjectFileList] = useState(null);
  const fileInput = useRef(); const attachButton = useRef();
  const selection = chat?.model || project?.defaultModel || 'AUTO';
  const effort = chat?.effort || project?.defaultEffort || 'default';
  const locked = running || busy;

  useLayoutEffect(() => {
    const target = pendingCaret.current; const el = composer.current; if (target === null || !el) return;
    pendingCaret.current = null; const position = target === 'end' ? el.value.length : Math.min(target, el.value.length);
    el.focus(); el.setSelectionRange(position, position); setCaret(position);
  }, [draft]);
  // After a dialog closes (and hands focus back), return to the message with the cursor at the end.
  useEffect(() => { const el = composer.current; if (!focusTick || !el) return; el.focus(); el.setSelectionRange(el.value.length, el.value.length); setCaret(el.value.length); }, [focusTick]);
  // Grow with the content up to half the window, like a chat composer.
  useLayoutEffect(() => {
    const el = composer.current; if (!el) return;
    el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.5)}px`;
  }, [draft]);

  /** Action commands run here, without the model. Returns true when handled. */
  async function runAction(name, input) {
    const fail = text => { toast(text, { tone: 'warning' }); return true; };
    if (name === 'help') { setShowCommands(true); return true; }
    if (name === 'schedule') { openSettings('Schedules'); return true; }
    if (name === 'kit') { openKits(); return true; }
    if (name === 'check') { openPublishCheck(); return true; }
    if (name === 'new') { await createChat(); return true; }
    if (name === 'dev') { await configureChat({ model: 'AUTO', effort: 'default', team: !chat?.team }); toast(chat?.team ? 'Dev Mode is off.' : 'Dev Mode is on.', { tone: 'success' }); return true; }
    if (name === 'model') {
      if (!input) return fail('Say which model, like /model auto or /model flash.');
      if (/^auto$/i.test(input)) { setModel('AUTO'); return true; }
      const q = input.toLowerCase(); const models = Object.entries(state.settings.modelCatalog).flatMap(([provider, list]) => state.accounts[provider] ? list.map(m => ({ selection: `${provider}:${m.id}`, label: m.label, id: m.id })) : []);
      const found = models.find(m => m.id.toLowerCase() === q || m.label.toLowerCase() === q) || models.find(m => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
      if (!found) return fail(`No connected model matches “${input}”.`);
      setModel(found.selection); toast(`Model: ${found.label}`, { tone: 'success' }); return true;
    }
    if (name === 'remember') { if (!input) return fail('Write the fact after /remember.'); await action('addMemory', { projectId: chat ? chat.projectId || null : project?.id || null, text: input }, 'Remembered'); return true; }
    if (name === 'improve') { await improve(input || draftText.replace(/^\/improve\s*/i, '')); return false; }
    if (name === 'undo') {
      if (!chat) return fail('Nothing to undo here.');
      const lastPrompt = chat.messages.findLastIndex(m => m.role === 'user' && !m.toolCapture);
      const ids = chat.messages.slice(lastPrompt + 1).filter(m => m.undo && !m.undo.undoneAt).map(m => m.id);
      if (!ids.length) return fail('The last reply did not change any files.');
      await undo(ids); return true;
    }
    if (name === 'standup') {
      const target = chat?.projectId || project?.id; if (!target) return fail('Open a project to see its stand-up.');
      if (chat) await action('standup', { projectId: target, chatId: chat.id }); else navigate({ area: 'tasks', projectId: target }); return true;
    }
    if (name === 'task') {
      const target = state.projects.find(p => p.id === (chat?.projectId || project?.id)); if (!target) return fail('Open a project to add a card.');
      const member = (target.members || []).find(m => new RegExp(`(^|\\s)@${m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'i').test(input));
      const title = member ? input.replace(new RegExp(`@${member.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '').trim() : input;
      if (!title) return fail('Write the card after /task.');
      await action('addTask', { projectId: target.id, title, assigneeId: member?.id || null }, `Card added${member ? ` for ${member.name}` : ''}`); return true;
    }
    if (name === 'export') { if (!chat) return fail('Open a chat to export it.'); await action('exportChats', { ids: [chat.id] }); return true; }
    if (name === 'search') { window.dispatchEvent(new CustomEvent('deylan-search', { detail: input })); return true; }
    return false;
  }
  async function send(spoken) {
    const draft = typeof spoken === 'string' ? spoken : draftText;
    if (!draft.trim() || busy || running || improving) return;
    const parsed = parseCommand(draft, commands);
    // With auto-improve on, a typed request is improved first; you see it and press Enter (or Send it) to send.
    if (typeof spoken !== 'string' && state.settings.autoImprove && !parsed && !draft.trim().startsWith('/')) { await improve(draft); return; }
    if (!parsed && /^\/[a-z][\w-]*$/i.test(draft.trim())) { toast(`There is no ${draft.trim()} command. Open Commands to see them all.`, { tone: 'warning', action: { label: 'Commands', run: () => setShowCommands(true) } }); return; }
    if (parsed?.command.kind === 'action') { setBusy(true); try { if (await runAction(parsed.command.name, parsed.input)) setDraft(''); } catch {} finally { setBusy(false); } return; }
    const text = parsed ? expandCommand(parsed.command, parsed.input) : draft;
    setBusy(true);
    try {
      let current = chat;
      if (!current) { current = await action('createChat', { projectId: project?.id || null }); navigate({ chatId: current.id }); }
      await api.call('send', { chatId: current.id, text, images, files: files.map(({ name, text }) => ({ name, text })) }); if (current.team || /(^|\s)@(everyone|team)\b/i.test(text)) navigate({ area: 'devteam', chatId: current.id, projectId: current.projectId || undefined, runId: null }); setDraft(''); setImages([]); setFiles([]);
    } catch (error) { toast(cleanError(error), { tone: 'danger' }); } finally { setBusy(false); }
  }
  async function attach(list) {
    for (const file of list) {
      if (!IMAGE_TYPES.includes(file.type) && (TEXT_FILE.test(file.name) || /^text\//.test(file.type))) {
        if (file.size > FILE_LIMIT) { toast(`${file.name} is larger than 200 KB; mention a smaller part or use @ to let Deylan read it from the project.`, { tone: 'warning' }); continue; }
        const text = await file.text(); if (text.includes('\0')) { toast(`${file.name} is not a text file.`, { tone: 'warning' }); continue; }
        setFiles(current => current.length < 10 && !current.some(f => f.name === file.name && f.text === text) ? [...current, { name: file.name, text, size: text.length }] : current); continue;
      }
      if (!IMAGE_TYPES.includes(file.type)) { toast(`${file.name}: Deylan can read images (PNG, JPEG, WebP, GIF) and text or code files.`, { tone: 'warning' }); continue; }
      if (file.size > 8000000) { toast(`${file.name} is larger than 8 MB.`, { tone: 'warning' }); continue; }
      const url = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      setImages(current => current.length < 4 ? [...current, { url, name: file.name }] : current);
    }
  }
  // Files dropped anywhere on the conversation.
  useEffect(() => { const listener = e => attach(e.detail).catch(err => toast(err.message, { tone: 'danger' })); composerDrops.addEventListener('files', listener); return () => composerDrops.removeEventListener('files', listener); }, []);

  // Autocomplete: @ for project files, / for commands.
  const before = draft.slice(0, caret);
  const mention = project ? /(?:^|\s)@([^\s@]*)$/.exec(before) : null;
  const slash = /^\/([a-z0-9-]*)$/i.exec(before);
  const trigger = closedAt === caret ? null : slash ? { kind: 'command', query: slash[1], start: 0 } : mention ? { kind: 'file', query: mention[1], start: caret - mention[1].length - 1 } : null;
  useEffect(() => { if (trigger?.kind === 'file' && project && !projectFileList) api.call('projectFiles', { id: project.id }).then(setProjectFileList, () => setProjectFileList([])); }, [trigger?.kind, project?.id]);
  useEffect(() => setProjectFileList(null), [project?.id]);
  const suggestions = useMemo(() => !trigger ? [] : trigger.kind === 'command'
    ? rank(commands, trigger.query, c => c.name).map(c => ({ id: c.name, label: `/${c.name}`, detail: c.description, icon: c.kind === 'action' ? 'bolt' : c.custom ? 'edit' : 'terminal', command: c }))
    : [
      // Members first (and @everyone for the whole team), then project files.
      ...(project?.members?.length ? [...rank(project.members, trigger.query, m => m.name).map(m => ({ id: `member:${m.id}`, label: `@${m.name}`, detail: m.role, member: m, value: m.name })),
        ...('everyone'.startsWith(trigger.query.toLowerCase()) ? [{ id: 'everyone', label: '@everyone', detail: 'The whole team, in Dev Mode', icon: 'users', value: 'everyone' }] : [])] : []),
      ...rank(projectFileList || [], trigger.query).slice(0, 30).map(f => ({ id: f, label: f.split('/').pop(), detail: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '', icon: 'files', value: f })),
    ], [trigger?.kind, trigger?.query, projectFileList, commands, project?.members]);
  useEffect(() => setPick(0), [trigger?.kind, trigger?.query]);
  function runCommand(command) {
    // Commands that need no input run (or send) straight away; others wait for the input.
    if (command.kind === 'action' && !command.input) { setDraft(''); setCaret(0); safely(runAction(command.name, '')); return; }
    const value = `/${command.name} `; pendingCaret.current = 'end'; setDraft(value); setClosedAt(value.length); setFocusTick(t => t + 1);
  }
  function choose(item) {
    if (item.command) { runCommand(item.command); return; }
    const insert = `@${item.value} `;
    const next = draft.slice(0, trigger.start) + insert + draft.slice(caret);
    pendingCaret.current = trigger.start + insert.length; setDraft(next);
  }
  const popupOpen = Boolean(trigger) && (trigger.kind === 'command' || suggestions.length > 0 || projectFileList !== null);
  function setModel(value) {
    if (chat) safely(action('updateChat', { id: chat.id, model: value }));
    else if (project) safely(action('updateProject', { id: project.id, defaultModel: value }));
    else safely(configureChat({ model: value }));
  }
  function setEffort(value) {
    safely(chat ? action('updateChat', { id: chat.id, effort: value }) : project ? action('updateProject', { id: project.id, defaultEffort: value }) : configureChat({ effort: value }));
  }
  function openAttachMenu() {
    const connected = ['roblox', 'blender'].filter(kind => state.connections[kind].status === 'connected');
    menu.open(attachButton.current, [
      { label: 'Upload files', icon: 'upload', hint: 'Images, code, text', onSelect: () => fileInput.current.click() },
      ...(project ? [{ label: 'Mention a project file', icon: 'files', hint: 'Type @', onSelect: () => { pendingCaret.current = 'end'; setDraft(d => `${d}${d && !/\s$/.test(d) ? ' ' : ''}@`); setFocusTick(t => t + 1); } }] : []),
      { separator: true },
      { heading: 'Tools & MCP' },
      ...['roblox', 'blender'].map(kind => ({ label: state.connections[kind].name, icon: kind === 'roblox' ? 'code' : 'cube', hint: connected.includes(kind) ? 'Connected' : 'Connect', onSelect: () => navigate({ area: 'connections', connection: kind }) })),
      { label: 'Manage MCP servers', icon: 'plug', onSelect: () => navigate({ area: 'connections', connection: state.settings.mcp.find(c => !c.integration)?.id || 'add' }) },
    ], { label: 'Add to message', side: 'top' });
  }

  const connected = ['roblox', 'blender'].filter(kind => state.connections[kind].status === 'connected').length + Object.values(state.mcpStatus).filter(s => s.status === 'connected').length;
  const placeholder = chat ? `Message ${chat.title === 'New chat' ? 'Deylan' : `“${chat.title}”`}` : project ? `Message Deylan about ${project.name}…` : 'Message Deylan…';
  const status = useActivity(nav.chatId);
  return <div className={dc('form') + ' deylan-composer-area'} data-deylan-region="composer-area"
    onDragOver={e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); setDragging(true); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); setDragging(false); attach([...e.dataTransfer.files]).catch(err => toast(err.message, { tone: 'danger' })); }}>
    <div className={dc('channelTextArea') + ' deylan-composer'} data-deylan-region="composer">
      {dragging && <div className="drop-overlay">Drop images or text files to attach</div>}
      {popupOpen && <Autocomplete title={trigger.kind === 'command' ? 'Commands' : project?.members?.length ? `Members and files matching “${trigger.query}”` : `Project files matching “${trigger.query}”`} items={suggestions} active={pick} onPick={choose} onHover={setPick} empty={trigger.kind === 'command' ? 'No command matches. Open Commands to see them all.' : 'No matching files in this project.'}/>}
      {showCommands && <CommandsPanel close={() => setShowCommands(false)} onUse={runCommand}/>}
      {improved && <ImprovedPrompt improved={improved} setImproved={setImproved} busy={busy || running} use={useImproved} close={() => { setImproved(null); setFocusTick(t => t + 1); }}
        send={() => { const text = improved.text; setImproved(null); send(text).then(() => setDraft(current => current.trim() === improved.original.trim() || current.trim() === text.trim() ? '' : current)); }}/>}
      {files.length > 0 && <div className="file-attachments" aria-label="Attached files">{files.map((f, i) => <span className="file-chip" key={i}><Icon name="files" size={14}/><span>{f.name}</span><small>{fileSize(f.size)}</small><IconButton icon="close" size="sm" iconSize={12} label={`Remove ${f.name}`} onClick={() => setFiles(current => current.filter((_, n) => n !== i))}/></span>)}</div>}
      {images.length > 0 && <div className="attachments">{images.map((image, i) => <div className="attachment" key={i}><img src={image.url} alt={image.name}/><small>{image.name}</small><IconButton icon="trash" size="sm" label="Remove image" onClick={() => setImages(current => current.filter((_, n) => n !== i))}/></div>)}</div>}
      <div className={dc('scrollableContainer') + ' composer-scrollable'}>
        <div className={dc('textAreaInner') + ' composer-input-row'}>
          <input ref={fileInput} type="file" multiple hidden onChange={e => { attach([...e.target.files]).catch(err => toast(err.message, { tone: 'danger' })); e.target.value = ''; }}/>
          <Tooltip text="Attach files or tools" className={dc('attachWrapper')}><button ref={attachButton} type="button" className={dc('attachButton') + ' deylan-icon-button composer-attach'} aria-label="Attach files" aria-haspopup="menu" onClick={openAttachMenu}><Icon name="plus" size={20}/></button></Tooltip>
          <div className={dc('textArea') + ' composer-text'}>
            <textarea ref={composer} rows={1} aria-label="Message" placeholder={placeholder} value={draft} disabled={busy} onChange={e => { setDraft(e.target.value); setCaret(e.target.selectionStart); setClosedAt(null); }} onSelect={e => setCaret(e.currentTarget.selectionStart)}
              onPaste={e => { const pasted = [...e.clipboardData.files]; if (pasted.length) { e.preventDefault(); attach(pasted).catch(() => {}); } }}
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'i') { e.preventDefault(); improve(); return; }
                if (popupOpen) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick(p => suggestions.length ? (p + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length : 0); return; }
                  if ((e.key === 'Enter' || e.key === 'Tab') && suggestions[pick] && !e.nativeEvent.isComposing) { e.preventDefault(); choose(suggestions[pick]); return; }
                  if (e.key === 'Escape') { e.preventDefault(); setClosedAt(caret); return; }
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } if (e.key === 'Escape' && running) safely(action('stop', { chatId: chat.id })); }}/>
          </div>
          <div className={dc('textAreaButtons') + ' composer-buttons'}>
            <SpeakingStop/>
            <VoiceButton state={state} disabled={busy} toast={toast} openSettings={openSettings} pushKey={state.settings.pushToTalkKey ?? 'F9'} onSpoken={text => send(`${draftText.trim() ? draftText.replace(/\s+$/, ' ') : ''}${text}`)} onText={text => { setDraft(current => current.trim() ? `${current.replace(/\s+$/, '')} ${text}` : text); composer.current?.focus(); }}/>
            {running ? <Tooltip text="Stop" detail="Esc"><button type="button" className="send-button stop" aria-label="Stop task" onClick={() => safely(action('stop', { chatId: chat.id }))}><Icon name="stop" size={16}/></button></Tooltip>
              : <Tooltip text="Send" detail="Enter"><button type="button" className="send-button" aria-label="Send message" disabled={!draft.trim() || busy} onClick={send}><Icon name="send" size={18}/></button></Tooltip>}
          </div>
        </div>
      </div>
      <div className="composer-controls" role="toolbar" aria-label="Message options">
        <ModelSelect state={state} value={selection} disabled={locked} placement="above" compact onChange={setModel}/>
        {selection !== 'AUTO' && <EffortSelect state={state} selection={selection} value={effort} compact placement="above" disabled={locked} onChange={setEffort}/>}
        <span className="control-divider" aria-hidden="true"/>
        <Tooltip text="Dev Mode" detail="A lead on your strongest model works with every tool and teammates in parallel"><ComposerControl icon="spark" pressed={Boolean(chat?.team)} disabled={locked} onClick={() => safely(configureChat({ model: 'AUTO', effort: 'default', team: !chat?.team }))}>Dev Mode</ComposerControl></Tooltip>
        <Tooltip text="Improve prompt" detail={state.settings.autoImprove ? 'On for every prompt · Ctrl+I' : 'Clearer and more detailed, same request · Ctrl+I'}><ComposerControl icon="edit" pressed={Boolean(improved) || improving} disabled={!draft.trim() || improving || busy} onClick={() => improve()}>{improving ? 'Improving…' : 'Improve'}</ComposerControl></Tooltip>
        <Tooltip text="Automatically approve every Deylan action" detail="This session only. Off when Deylan restarts."><ComposerControl icon={state.autoApprove ? 'shieldCheck' : 'shield'} tone="warning" pressed={Boolean(state.autoApprove)} onClick={() => safely(action('setAutoApprove', { enabled: !state.autoApprove }))}>Auto Approve</ComposerControl></Tooltip>
        <Tooltip text="Commands" detail="See every / command and what it does"><ComposerControl icon="terminal" aria-haspopup="dialog" onClick={() => setShowCommands(true)}>Commands</ComposerControl></Tooltip>
        <span className="spacer"/>
        {project && <Tooltip text={project.folder}><span className="context-chip"><Icon name="folder" size={13}/><span>{project.name}</span></span></Tooltip>}
        <Tooltip text={`${connected} connected tool source${connected === 1 ? '' : 's'}`} detail="Open MCP & integrations"><button type="button" className="context-chip" onClick={() => navigate({ area: 'connections' })}><Presence status={connected ? 'online' : 'offline'}/><span>{connected} tools</span></button></Tooltip>
        {images.length > 0 && <span className="context-chip"><Icon name="image" size={13}/><span>{images.length}/4</span></span>}
      </div>
    </div>
    <div className={'composer-footer ' + (state.autoApprove && !status ? 'warning' : '')} aria-live="polite">
      {status ? <><span className="typing-dots" aria-hidden="true"><i/><i/><i/></span><span><strong>Deylan</strong> is working · {status}</span><TokenMeter chatId={nav.chatId}/></>
        : state.autoApprove ? <span>Approve everything is ON · All Deylan action approvals are automatic this session</span>
        : !anySignedIn(state) ? <span>Not signed in · <button type="button" className="deylan-button link" onClick={() => openSettings('Accounts')}>Sign in</button> to start</span>
        : <span>Enter to send · Shift + Enter for a new line · Actions follow your permissions</span>}
    </div>
  </div>;
}

/** Tokens used by the running task so far: sent to the model (in) and generated (out). */
function TokenMeter({ chatId }) {
  const usage = useLive(chatId)?.usage;
  if (!usage || !(usage.input || usage.output)) return null;
  return <span className="token-meter" title="Tokens used by this task so far (estimated while a reply streams)">
    <span aria-label="input tokens">↑ {formatTokens(usage.input)}</span><span aria-label="output tokens">↓ {formatTokens(usage.output)}</span><span className="total">{formatTokens(usage.input + usage.output)} tokens</span>
  </span>;
}

/** Shown while a reply is being read aloud. */
function SpeakingStop() {
  const [on, setOn] = useState(false);
  useEffect(() => { const update = () => setOn(speaking()); speechEvents.addEventListener('change', update); return () => speechEvents.removeEventListener('change', update); }, []);
  return on ? <button type="button" className="deylan-icon-button composer-voice speaking" aria-label="Stop reading aloud" title="Stop reading aloud" onClick={stopSpeaking}><Icon name="stop" size={18}/></button> : null;
}


/** The improved prompt, to review before it is used: edit it, use it, send it, or keep yours. */
function ImprovedPrompt({ improved, setImproved, busy, use, send, close }) {
  const [showOriginal, setShowOriginal] = useState(false); const area = useRef();
  useEffect(() => { area.current?.closest('.improved-prompt')?.querySelector('[data-autofocus]')?.focus(); }, []);
  useLayoutEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`; } }, [improved.text]);
  const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
  return <section className={dc('settingsCard') + ' improved-prompt'} role="dialog" aria-label="Improved prompt" onKeyDown={key}>
    <header><Icon name="edit" size={16}/><strong>Improved prompt</strong><span>Same request, clearer and more complete{improved.model ? ` · ${improved.model}` : ''}. Edit it if you like.</span><IconButton icon="close" size="sm" label="Keep my prompt" onClick={close}/></header>
    <textarea ref={area} aria-label="Improved prompt text" value={improved.text} onChange={e => setImproved(current => ({ ...current, text: e.target.value }))} maxLength={20000}/>
    {showOriginal && <div className="improved-original"><small>Your version</small><p>{improved.original}</p></div>}
    <footer>
      <button type="button" className="deylan-button link" onClick={() => setShowOriginal(v => !v)}>{showOriginal ? 'Hide my version' : 'Compare with mine'}</button>
      <span className="spacer"/>
      <Button size="sm" variant="ghost" onClick={close}>Keep mine</Button>
      <Button size="sm" variant="secondary" onClick={use}>Use it</Button>
      <Button size="sm" icon="send" data-autofocus disabled={busy || !improved.text.trim()} onClick={send}>Send it</Button>
    </footer>
  </section>;
}
