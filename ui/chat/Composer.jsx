import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { IconButton } from '../components/Button.jsx';
import { ComposerControl } from '../components/Navigation.jsx';
import { Presence } from '../components/Display.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { useMenu } from '../components/Menu.jsx';
import { ModelSelect, EffortSelect } from '../components/ModelControls.jsx';
import { useApp } from '../AppContext.js';
import { api, cleanError, anySignedIn } from '../lib/api.js';
import { dc } from '../theme/discord.js';
import { useLive, formatTokens } from '../lib/live.js';
import { VoiceButton } from './VoiceButton.jsx';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/**
 * Message composer: one integrated surface holding the input, attachments,
 * model / reasoning / Dev Mode / Approve everything controls and context.
 */
export function Composer() {
  const app = useApp(); const menu = useMenu();
  const { state, chat, project, running, activity, draft, setDraft, images, setImages, composer, action, safely, configureChat, navigate, toast, openSettings, nav } = app;
  const [busy, setBusy] = useState(false); const [dragging, setDragging] = useState(false);
  const fileInput = useRef(); const attachButton = useRef();
  const selection = chat?.model || project?.defaultModel || 'AUTO';
  const effort = chat?.effort || project?.defaultEffort || 'default';
  const locked = running || busy;

  // Grow with the content up to half the window, like a chat composer.
  useLayoutEffect(() => {
    const el = composer.current; if (!el) return;
    el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.5)}px`;
  }, [draft]);

  async function send() {
    if (!draft.trim() || busy || running) return; setBusy(true);
    try {
      let current = chat;
      if (!current) { current = await action('createChat', { projectId: project?.id || null }); navigate({ chatId: current.id }); }
      await api.call('send', { chatId: current.id, text: draft, images }); setDraft(''); setImages([]);
    } catch (error) { toast(cleanError(error), { tone: 'danger' }); } finally { setBusy(false); }
  }
  async function attach(files) {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type) || file.size > 8000000) { toast('Use PNG, JPEG, WebP, or GIF images under 8 MB.', { tone: 'warning' }); continue; }
      const url = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      setImages(current => current.length < 4 ? [...current, { url, name: file.name }] : current);
    }
  }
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
      { label: 'Upload images', icon: 'image', hint: 'PNG · JPG · WebP · GIF', onSelect: () => fileInput.current.click() },
      { separator: true },
      { heading: 'Tools & MCP' },
      ...['roblox', 'blender'].map(kind => ({ label: state.connections[kind].name, icon: kind === 'roblox' ? 'code' : 'cube', hint: connected.includes(kind) ? 'Connected' : 'Connect', onSelect: () => navigate({ area: 'connections', connection: kind }) })),
      { label: 'Manage MCP servers', icon: 'plug', onSelect: () => navigate({ area: 'connections', connection: state.settings.mcp.find(c => !c.integration)?.id || 'add' }) },
    ], { label: 'Add to message', side: 'top' });
  }

  const connected = ['roblox', 'blender'].filter(kind => state.connections[kind].status === 'connected').length + Object.values(state.mcpStatus).filter(s => s.status === 'connected').length;
  const placeholder = chat ? `Message ${chat.title === 'New chat' ? 'Deylan' : `“${chat.title}”`}` : project ? `Message Deylan about ${project.name}…` : 'Message Deylan…';
  const status = activity[nav.chatId];
  return <div className={dc('form') + ' deylan-composer-area'} data-deylan-region="composer-area"
    onDragOver={e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); setDragging(true); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
    onDrop={e => { e.preventDefault(); setDragging(false); attach([...e.dataTransfer.files]).catch(err => toast(err.message, { tone: 'danger' })); }}>
    <div className={dc('channelTextArea') + ' deylan-composer'} data-deylan-region="composer">
      {dragging && <div className="drop-overlay">Drop images to attach</div>}
      {images.length > 0 && <div className="attachments">{images.map((image, i) => <div className="attachment" key={i}><img src={image.url} alt={image.name}/><small>{image.name}</small><IconButton icon="trash" size="sm" label="Remove image" onClick={() => setImages(current => current.filter((_, n) => n !== i))}/></div>)}</div>}
      <div className={dc('scrollableContainer') + ' composer-scrollable'}>
        <div className={dc('textAreaInner') + ' composer-input-row'}>
          <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden onChange={e => { attach([...e.target.files]).catch(err => toast(err.message, { tone: 'danger' })); e.target.value = ''; }}/>
          <Tooltip text="Attach images or tools" className={dc('attachWrapper')}><button ref={attachButton} type="button" className={dc('attachButton') + ' deylan-icon-button composer-attach'} aria-label="Attach image" aria-haspopup="menu" onClick={openAttachMenu}><Icon name="plus" size={20}/></button></Tooltip>
          <div className={dc('textArea') + ' composer-text'}>
            <textarea ref={composer} rows={1} aria-label="Message" placeholder={placeholder} value={draft} disabled={busy} onChange={e => setDraft(e.target.value)}
              onPaste={e => { const files = [...e.clipboardData.files].filter(f => IMAGE_TYPES.includes(f.type)); if (files.length) { e.preventDefault(); attach(files).catch(() => {}); } }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } if (e.key === 'Escape' && running) safely(action('stop', { chatId: chat.id })); }}/>
          </div>
          <div className={dc('textAreaButtons') + ' composer-buttons'}>
            <VoiceButton state={state} disabled={busy} toast={toast} openSettings={openSettings} onText={text => { setDraft(current => current.trim() ? `${current.replace(/\s+$/, '')} ${text}` : text); composer.current?.focus(); }}/>
            {running ? <Tooltip text="Stop" detail="Esc"><button type="button" className="send-button stop" aria-label="Stop task" onClick={() => safely(action('stop', { chatId: chat.id }))}><Icon name="stop" size={16}/></button></Tooltip>
              : <Tooltip text="Send" detail="Enter"><button type="button" className="send-button" aria-label="Send message" disabled={!draft.trim() || busy} onClick={send}><Icon name="send" size={18}/></button></Tooltip>}
          </div>
        </div>
      </div>
      <div className="composer-controls" role="toolbar" aria-label="Message options">
        <ModelSelect state={state} value={selection} disabled={locked} placement="above" compact onChange={setModel}/>
        {selection !== 'AUTO' && <EffortSelect state={state} selection={selection} value={effort} compact placement="above" disabled={locked} onChange={setEffort}/>}
        <span className="control-divider" aria-hidden="true"/>
        <Tooltip text="Dev Mode" detail="Director plans the work and assigns specialist agents"><ComposerControl icon="spark" pressed={Boolean(chat?.team)} disabled={locked} onClick={() => safely(configureChat({ model: 'AUTO', effort: 'default', team: !chat?.team }))}>Dev Mode</ComposerControl></Tooltip>
        <Tooltip text="Automatically approve every Deylan action" detail="This session only. Off when Deylan restarts."><ComposerControl icon={state.autoApprove ? 'shieldCheck' : 'shield'} tone="warning" pressed={Boolean(state.autoApprove)} onClick={() => safely(action('setAutoApprove', { enabled: !state.autoApprove }))}>Auto Approve</ComposerControl></Tooltip>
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
