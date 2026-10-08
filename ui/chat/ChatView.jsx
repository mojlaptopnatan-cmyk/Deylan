import { openKits } from '../dialogs/KitsDialog.jsx';
import { useEffect, useRef, useState } from 'react';
import { Icon, Mark } from '../components/Icon.jsx';
import { IconButton } from '../components/Button.jsx';
import { Presence } from '../components/Display.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { useApp } from '../AppContext.js';
import { MessageList, StreamingReply } from './Messages.jsx';
import { Composer } from './Composer.jsx';
import { SearchBox } from './SearchBox.jsx';
import { composerDrops } from './Autocomplete.jsx';
import { MemberList } from '../team/MemberList.jsx';
import { dc } from '../theme/discord.js';
import { anySignedIn } from '../lib/api.js';

const SUGGESTIONS = [
  ['code', 'Build in Roblox', 'Inspect systems, then change scripts', 'Help me improve my Roblox game. First inspect the existing systems before suggesting changes.'],
  ['cube', 'Create in Blender', 'Scenes, objects and materials', 'Help me improve my Blender scene. Inspect the current objects and materials first.'],
  ['files', 'Work with files', 'Organize, refactor or explain a folder', 'Help me organize this project. Start by inspecting the folder and explaining a plan.'],
];

function Welcome() {
  const { state, project, setDraft, composer, openSettings } = useApp();
  const signedIn = anySignedIn(state);
  return <div className="deylan-welcome">
    <div className="glyph">{project ? <Icon name="folder" size={34}/> : <Mark/>}</div>
    <h1>What are we working on?</h1>
    <p>{project ? `This is the start of a new chat in ${project.name}. Deylan can read and change files in its folder with your permission.` : 'Pick up a project or start a conversation. Deylan can plan, code, and work in Roblox Studio and Blender.'}</p>
    <div className="welcome-actions">
      {SUGGESTIONS.map(([icon, title, detail, prompt]) => <button key={title} type="button" className={dc('settingsCard') + ' welcome-action'} onClick={() => { setDraft(prompt); composer.current?.focus(); }}><Icon name={icon} size={20}/><span><strong>{title}</strong><small>{detail}</small></span><Icon name="chevronRight" size={16}/></button>)}
      {project && <button type="button" className={dc('settingsCard') + ' welcome-action'} onClick={openKits}><Icon name="cube" size={20}/><span><strong>Start from a starter kit</strong><small>Obby, tycoon, simulator, PvP or tower defense</small></span><Icon name="chevronRight" size={16}/></button>}
      {!signedIn && <button type="button" className={dc('settingsCard') + ' welcome-action'} onClick={() => openSettings('Accounts')}><Icon name="key" size={20}/><span><strong>Sign in to your account</strong><small>ChatGPT or Claude</small></span><Icon name="chevronRight" size={16}/></button>}
    </div>
  </div>;
}

function readPanelPreference() { try { return localStorage.getItem('deylan.agentList') !== 'hidden'; } catch { return true; } }

export function ChatView() {
  const { state, chat, project, running, openSettings, navigate, nav } = useApp();
  const search = useRef();
  const [showAgents, setShowAgents] = useState(readPanelPreference); const [forced, setForced] = useState(false); const [dropping, setDropping] = useState(false);
  const bottom = useRef();
  const following = useRef(true); const previousChat = useRef(null);
  useEffect(() => {
    const scroller = bottom.current?.closest('.deylan-message-list'); if (!scroller) return;
    const changedChat = previousChat.current !== chat?.id; previousChat.current = chat?.id;
    if (!nav.focusMessage && (changedChat || following.current)) scroller.scrollTop = scroller.scrollHeight;
    const update = () => { following.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160 && !scroller.querySelector('[data-older-page]'); };
    update(); scroller.addEventListener('scroll', update, { passive: true });
    return () => scroller.removeEventListener('scroll', update);
  }, [chat?.messages.length, running, chat?.id]);
  // A search result: scroll to its message and flash it.
  useEffect(() => {
    if (!nav.focusMessage) return;
    const timer = setTimeout(() => {
      const item = document.querySelector(`[data-message-id="${CSS.escape(nav.focusMessage)}"]`);
      if (item) { item.scrollIntoView({ block: 'center' }); item.classList.remove('deylan-flash'); void item.offsetWidth; item.classList.add('deylan-flash'); }
      navigate({ focusMessage: null });
    }, 30);
    return () => clearTimeout(timer);
  }, [nav.focusMessage, chat?.id]);
  // Ctrl F searches every chat, like Discord's search.
  useEffect(() => {
    const handler = event => { if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); search.current?.focus(); search.current?.select(); } };
    window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler);
  }, []);
  const toggleAgents = () => {
    const narrow = window.innerWidth <= 1180;
    if (narrow) { setForced(f => !f); return; }
    setShowAgents(value => { try { localStorage.setItem('deylan.agentList', value ? 'hidden' : 'shown'); } catch {} return !value; });
  };
  // Discord's chat: title bar (header), then content › chatContent (messages and
  // form) beside the member list.
  // Files dropped anywhere on the conversation are attached to the message being written.
  const drop = {
    onDragOver: e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropping(true); } },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); },
    onDrop: e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDropping(false); composerDrops.dispatchEvent(new CustomEvent('files', { detail: [...e.dataTransfer.files] })); },
  };
  return <section className={dc('chat') + ' deylan-chat-view' + (dropping ? ' dropping' : '')} aria-label="Conversation" {...drop}>
    {dropping && <div className="deylan-drop-overlay" aria-hidden="true"><Icon name="upload" size={36}/><strong>Drop to attach</strong><span>Images, code and text files</span></div>}
    <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header">
      <div className={dc('upperContainer') + ' header-upper'}>
        <div className={dc('headerChildren') + ' header-children'}>
          <div className={dc('headerIconWrapper') + ' header-icon'}><Icon name={chat?.orchestration ? 'bot' : 'chat'} size={22} className={dc('headerIcon')}/></div>
          <div className={dc('headerTitleWrapper') + ' header-title'}><h1 className={dc('headerTitle')}>{chat?.title || (project ? project.name : 'New conversation')}</h1></div>
          <span className={dc('headerDivider') + ' divider'} aria-hidden="true"/>
          <span className={dc('headerTopic') + ' topic'}>{project ? project.folder : 'Personal workspace · chat, create, and get things done'}</span>
        </div>
        <div className={dc('headerToolbar') + ' deylan-header-toolbar'} role="toolbar" aria-label="Conversation tools">
          {['roblox', 'blender'].map(kind => { const c = state.connections[kind]; return <Tooltip key={kind} text={`${c.name} · ${c.status === 'connected' ? 'connected' : 'not connected'}`} side="bottom"><button type="button" className="chip" onClick={() => navigate({ area: 'connections', connection: kind })}><Presence status={c.status === 'connected' ? 'online' : c.status === 'error' ? 'failed' : 'offline'}/><span>{kind === 'roblox' ? 'Roblox Studio' : 'Blender'}</span></button></Tooltip>; })}
          <span className="toolbar-divider" aria-hidden="true"/>
          <IconButton icon="users" label={showAgents || forced ? 'Hide member list' : 'Show member list'} side="bottom" aria-pressed={showAgents || forced} onClick={toggleAgents}/>
          {project && <IconButton icon="settings" label="Project settings" side="bottom" onClick={() => openSettings('Projects')}/>}
          <SearchBox ref={search}/>
        </div>
      </div>
    </header>
    <div className={dc('chatContentWrapper') + ' deylan-workspace'}>
      <div className={dc('chatContent') + ' deylan-chat'} data-deylan-region="chat">
        <div className={dc('messagesWrapper') + ' deylan-messages-wrapper'}>
          <ScrollArea variant="auto" discord="messagesScroller" className="deylan-message-list conversation" data-deylan-region="messages">
            <div className={dc('scrollerContent') + ' scroller-content'}>
              <ol className={dc('scrollerInner') + ' scroller-inner'} aria-label={chat ? `Messages in ${chat.title}` : 'Messages'}>
                {!chat?.messages.length ? <li className="deylan-list-item"><Welcome/></li> : <><li className={dc('divider') + ' welcome-divider'}>Start of “{chat.title}”</li><MessageList chat={chat}/></>}
                {chat && <StreamingReply chatId={chat.id}/>}
                <li ref={bottom} className="scroller-spacer" aria-hidden="true"/>
              </ol>
            </div>
          </ScrollArea>
        </div>
        <Composer/>
      </div>
      {(showAgents || forced) && <MemberList chat={chat} forced={forced}/>}
    </div>
  </section>;
}
