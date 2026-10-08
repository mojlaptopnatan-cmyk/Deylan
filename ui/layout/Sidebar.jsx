import { channelName, useDeleteDevChannel } from '../views/DevChannelView.jsx';
import { openTeamDialog } from '../team/TeamDialogs.jsx';
import { GameSection } from '../game/GameTree.jsx';
import { useIconSets, setsEvents } from '../views/AssetsView.jsx';
import { Icon } from '../components/Icon.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { ScrollArea, SidebarItem } from '../components/Navigation.jsx';
import { Presence, Avatar, Badge } from '../components/Display.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { useMenu, useContextMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api, providerLabel, PROVIDERS } from '../lib/api.js';
import { agentPresence } from '../lib/format.js';
import { RenameChatDialog } from '../dialogs/RenameChatDialog.jsx';
import { CategoryDialog } from '../dialogs/CategoryDialog.jsx';
import { createContext, useContext, useEffect, useState } from 'react';
import { BulkRenameDialog } from '../dialogs/BulkRenameDialog.jsx';
import { dc } from '../theme/discord.js';

const connectionPresence = status => status === 'connected' ? 'online' : status === 'error' ? 'failed' : ['checking', 'installing', 'connecting', 'starting'].includes(status) ? 'working' : 'offline';

const CHAT_TYPE = 'application/x-deylan-chat';

// Several chats can be selected (Ctrl or Shift click) to act on them together.
const Selection = createContext({ ids: new Set(), click: () => false, clear: () => {} });
function SelectionProvider({ children }) {
  const [ids, setIds] = useState(new Set()); const [anchor, setAnchor] = useState(null);
  const clear = () => setIds(new Set());
  /** Handles a chat click; returns true when it changed the selection instead of opening the chat. */
  const click = (id, event) => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) { if (ids.size) clear(); setAnchor(id); return false; }
    if (event.shiftKey && anchor) {
      const order = [...document.querySelectorAll('.deylan-sidebar [data-chat-id]')].map(el => el.dataset.chatId);
      const [a, b] = [order.indexOf(anchor), order.indexOf(id)].sort((x, y) => x - y);
      if (a >= 0) { setIds(new Set([...ids, ...order.slice(a, b + 1)])); return true; }
    }
    const next = new Set(ids); next.has(id) ? next.delete(id) : next.add(id); setIds(next); setAnchor(id); return true;
  };
  useEffect(() => { if (!ids.size) return; const key = e => { if (e.key === 'Escape') clear(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [ids.size]);
  return <Selection.Provider value={{ ids, click, clear, setIds }}>{children}</Selection.Provider>;
}

/** Actions for the selected chats: pin, move, rename, export, delete. */
function SelectionBar() {
  const { state, action, safely } = useApp(); const { ids, clear } = useContext(Selection); const menu = useMenu(); const confirm = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const chats = state.chats.filter(c => ids.has(c.id)); if (!chats.length) return null;
  const allPinned = chats.every(c => c.pinned); const projectIds = new Set(chats.map(c => c.projectId || null));
  const categories = projectIds.size === 1 ? (state.chatCategories || []).filter(c => c.projectId === [...projectIds][0]) : [];
  const running = chats.some(c => state.running.includes(c.id));
  const ids_ = chats.map(c => c.id);
  return <div className="deylan-selection-bar" role="toolbar" aria-label={`${chats.length} chats selected`}>
    <span className="count">{chats.length} selected</span>
    <IconButton icon="pin" size="sm" label={allPinned ? 'Unpin' : 'Pin'} onClick={() => safely(action('updateChats', { ids: ids_, pinned: !allPinned }))}/>
    {categories.length > 0 && <IconButton icon="layers" size="sm" label="Move to category" onClick={e => menu.open(e.currentTarget, [{ heading: 'Move to' }, ...categories.map(c => ({ label: c.name, onSelect: () => safely(action('updateChats', { ids: ids_, categoryId: c.id })) })), { label: 'No category', onSelect: () => safely(action('updateChats', { ids: ids_, categoryId: null })) }], { label: 'Move to category', side: 'top' })}/>}
    <IconButton icon="edit" size="sm" label="Rename" onClick={() => setRenaming(true)}/>
    <IconButton icon="download" size="sm" label="Export as Markdown" onClick={() => safely(action('exportChats', { ids: ids_ }))}/>
    <IconButton icon="trash" size="sm" label="Delete" danger disabled={running} onClick={async () => { if (await confirm({ title: `Delete ${chats.length} chats?`, body: 'Their messages are removed from Deylan. Project files are not affected.', confirmLabel: 'Delete chats', danger: true })) safely(action('removeChats', { ids: ids_ }, `${chats.length} chats deleted`).then(clear)); }}/>
    <IconButton icon="close" size="sm" label="Clear selection" onClick={clear}/>
    {renaming && <BulkRenameDialog chats={chats} close={() => setRenaming(false)}/>}
  </div>;
}

function ChatItem({ chat, showProject, dm }) {
  const { state, nav, openChat, action, safely, toast } = useApp(); const confirm = useConfirm(); const selection = useContext(Selection);
  const [renaming, setRenaming] = useState(false);
  const running = state.running.includes(chat.id);
  const projectName = showProject && chat.projectId ? state.projects.find(p => p.id === chat.projectId)?.name : null;
  const categories = (state.chatCategories || []).filter(c => c.projectId === (chat.projectId || null));
  const remove = async () => { if (await confirm({ title: 'Delete chat', body: `Delete “${chat.title}”? Its messages are removed from Deylan. Project files are not affected.`, confirmLabel: 'Delete chat', danger: true })) safely(action('removeChat', { id: chat.id }, 'Chat deleted')); };
  const move = categoryId => safely(action('updateChat', { id: chat.id, categoryId }));
  const menu = useContextMenu(() => [
    { label: 'Open', icon: 'chat', onSelect: () => openChat(chat) },
    { label: 'Rename', icon: 'edit', disabled: running, onSelect: () => setRenaming(true) },
    { label: chat.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onSelect: () => safely(action('updateChat', { id: chat.id, pinned: !chat.pinned })) },
    { label: 'Copy title', icon: 'copy', onSelect: () => safely(action('copyText', { text: chat.title }, 'Copied')) },
    { label: 'Copy as Markdown', icon: 'copy', onSelect: () => safely(action('chatMarkdown', { id: chat.id }).then(r => action('copyText', { text: r.markdown }, 'Copied as Markdown'))) },
    { label: 'Export as Markdown…', icon: 'download', onSelect: () => safely(action('exportChats', { ids: [chat.id] })) },
    { label: 'Select', icon: 'check', hint: 'Ctrl click', onSelect: () => selection.click(chat.id, { ctrlKey: true }) },
    ...(categories.length ? [{ separator: true }, { heading: 'Move to category' }, ...categories.map(c => ({ label: c.name, checked: chat.categoryId === c.id, onSelect: () => move(c.id) })), { label: 'No category', checked: !chat.categoryId, onSelect: () => move(null) }] : []),
    { separator: true },
    { label: 'Delete chat', icon: 'trash', danger: true, disabled: running, onSelect: remove },
  ], chat.title);
  const status = running ? 'working' : chat.orchestration ? agentPresence(chat.orchestration.status) : null;
  const picked = selection.ids.has(chat.id);
  return <div className={'chat-drag' + (picked ? ' picked' : '')} data-chat-id={chat.id} aria-selected={selection.ids.size ? picked : undefined} draggable onDragStart={e => { e.dataTransfer.setData(CHAT_TYPE, chat.id); e.dataTransfer.effectAllowed = 'move'; }}>
    <SidebarItem dm={dm} icon={picked ? 'check' : chat.orchestration ? 'bot' : 'chat'} label={chat.title} detail={projectName} selected={chat.id === nav.chatId || picked} unread={running}
      onClick={event => { if (!selection.click(chat.id, event)) openChat(chat); }} onContextMenu={menu.onContextMenu}
      trailing={status && status !== 'idle' ? <Presence status={status} label={running ? 'Working' : chat.orchestration?.status}/> : chat.pinned && <Icon name="pin" size={14} className="pinned-mark" aria-label="Pinned"/>}
      actions={<IconButton icon="close" size="sm" iconSize={14} label="Delete chat" disabled={running} onClick={remove}/>}/>
    {renaming && <RenameChatDialog chat={chat} close={() => setRenaming(false)} onSaved={() => toast('Chat renamed', { tone: 'success' })}/>}
  </div>;
}

// Accepts dragged chats; `categoryId` null means "no category".
function useChatDrop(categoryId) {
  const { action, safely, state } = useApp(); const [over, setOver] = useState(false);
  return { over, props: {
    onDragOver: e => { if (!e.dataTransfer.types.includes(CHAT_TYPE)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: e => { const id = e.dataTransfer.getData(CHAT_TYPE); setOver(false); if (!id) return; e.preventDefault(); const chat = state.chats.find(c => c.id === id); if (chat && (chat.categoryId || null) !== categoryId) safely(action('updateChat', { id, categoryId })); },
  } };
}

/** Section heading: Discord's DM header on Home, a channel category elsewhere. */
function Category({ label, action, dm }) {
  if (dm) return <div className={dc('dmHeader') + ' sidebar-category'}><h2 className={dc('dmHeaderText') + ' category-label'}>{label}</h2>{action}</div>;
  return <div className={dc('category') + ' sidebar-category'}>
    <div className={dc('categoryWrapper') + ' category-label'}><div className={dc('categoryMain')}><h3 className={dc('categoryName')}>{label}</h3></div></div>
    {action && <div className={dc('categoryChildren') + ' category-actions'}>{action}</div>}
  </div>;
}

/** Discord's channel list header (guild name). */
function SidebarHeader({ children }) {
  return <div className={dc('guildHeader') + ' sidebar-header'}><span className={dc('guildHeaderContent') + ' header-label'}><span className={dc('guildName')}>{children}</span></span></div>;
}
const searchClass = dc('searchBarComponent') + ' sidebar-search';

/** Collapsible, Discord-style category with its chats. */
function ChatCategory({ category, chats, dm }) {
  const { state, nav, action, safely, createChat } = useApp(); const confirm = useConfirm();
  const [renaming, setRenaming] = useState(false); const drop = useChatDrop(category.id);
  const toggle = () => safely(action('updateCategory', { id: category.id, collapsed: !category.collapsed }));
  const menu = useContextMenu(() => [
    { label: category.collapsed ? 'Expand category' : 'Collapse category', icon: 'chevron', onSelect: toggle },
    { label: 'Create chat', icon: 'plus', onSelect: () => safely(createChat({ projectId: category.projectId, categoryId: category.id })) },
    { label: 'Rename category', icon: 'edit', onSelect: () => setRenaming(true) },
    { separator: true },
    { label: 'Delete category', icon: 'trash', danger: true, onSelect: async () => { if (await confirm({ title: `Delete “${category.name}”?`, body: 'Its chats stay and move out of the category.', confirmLabel: 'Delete category', danger: true })) safely(action('removeCategory', { id: category.id }, 'Category deleted')); } },
  ], category.name);
  // Like Discord, a collapsed category still shows the open chat and chats that are working.
  const visible = category.collapsed ? chats.filter(c => c.id === nav.chatId || state.running.includes(c.id)) : chats;
  return <section className={'chat-category' + (drop.over ? ' drop-target' : '')} aria-label={category.name} {...drop.props}>
    <div className={dc('category') + ' sidebar-category collapsible'} onContextMenu={menu.onContextMenu}>
      <button type="button" className={dc('categoryWrapper', 'categoryMain') + ' category-toggle'} aria-expanded={!category.collapsed} onClick={toggle}><Icon name="chevron" size={12}/><span className={dc('categoryName')}>{category.name}</span></button>
      <IconButton icon="plus" size="sm" iconSize={16} label={`Create chat in ${category.name}`} onClick={() => safely(createChat({ projectId: category.projectId, categoryId: category.id }))}/>
    </div>
    {visible.map(c => <ChatItem key={c.id} chat={c} dm={dm}/>)}
    {!category.collapsed && !chats.length && <p className="sidebar-hint drop-hint">Drag chats here.</p>}
    {renaming && <CategoryDialog category={category} close={() => setRenaming(false)}/>}
  </section>;
}

/** Chats of one sidebar (Home or a project), grouped into categories. */
function ChatTree({ projectId, chats, emptyHint, dm }) {
  const { state, createChat, safely } = useApp(); const [creating, setCreating] = useState(false);
  const categories = (state.chatCategories || []).filter(c => c.projectId === projectId);
  const known = new Set(categories.map(c => c.id));
  const pinned = chats.filter(c => c.pinned); chats = chats.filter(c => !c.pinned);
  const loose = chats.filter(c => !c.categoryId || !known.has(c.categoryId));
  const drop = useChatDrop(null);
  return <>
    {pinned.length > 0 && <section className="chat-category pinned" aria-label="Pinned"><Category dm={dm} label="Pinned"/>{pinned.map(c => <ChatItem key={c.id} chat={c} dm={dm}/>)}</section>}
    <section className={'chat-category' + (drop.over ? ' drop-target' : '')} aria-label="Chats" {...drop.props}>
      <Category dm={dm} label="Chats" action={<span className="category-actions">
        <IconButton icon="layers" size="sm" iconSize={15} label="Create category" onClick={() => setCreating(true)}/>
        <IconButton icon="plus" size="sm" iconSize={16} label="Create chat" onClick={() => safely(createChat({ projectId }))}/>
      </span>}/>
      {loose.map(c => <ChatItem key={c.id} chat={c} dm={dm}/>)}
      {!chats.length && !pinned.length && <p className="sidebar-hint">{emptyHint}</p>}
    </section>
    {categories.map(category => <ChatCategory key={category.id} category={category} dm={dm} chats={chats.filter(c => c.categoryId === category.id)}/>)}
    {creating && <CategoryDialog projectId={projectId} close={() => setCreating(false)}/>}
  </>;
}

function ConnectionLinks({ dm }) {
  const { state, navigate } = useApp();
  return <>
    <Category dm={dm} label="Integrations"/>
    {['roblox', 'blender'].map(kind => { const c = state.connections[kind]; return <SidebarItem key={kind} dm={dm} compact icon={kind === 'roblox' ? 'code' : 'cube'} label={c.name} onClick={() => navigate({ area: 'connections', connection: kind })} trailing={<Presence status={connectionPresence(c.status)} label={c.status}/>}/>; })}
  </>;
}

function HomeSidebar() {
  const { state, createChat, safely } = useApp();
  const loose = state.chats.filter(c => !c.projectId); const inProjects = state.chats.filter(c => c.projectId);
  return <nav className={dc('privateChannels') + ' deylan-sidebar-nav'} aria-label="Chats">
    <div className={dc('searchBar') + ' sidebar-header'}><button type="button" className={searchClass} onClick={() => safely(createChat({ projectId: null }))}><Icon name="plus" size={14}/>New chat<kbd>Ctrl N</kbd></button></div>
    <ScrollArea discord="dmScroller" className="sidebar-content">
      <DevChannels chats={loose} dm/>
      <ChatTree dm projectId={null} chats={loose} emptyHint="Chats without a project appear here."/>
      {inProjects.length > 0 && <><Category dm label="In projects"/>{inProjects.map(c => <ChatItem key={c.id} chat={c} showProject dm/>)}</>}
      <ConnectionLinks dm/>
    </ScrollArea>
  </nav>;
}

function ProjectSidebar() {
  const { state, nav, project, createChat, safely, action, openSettings } = useApp(); const menu = useMenu(); const confirm = useConfirm();
  const [creatingCategory, setCreatingCategory] = useState(false);
  const current = project || state.projects.find(p => p.id === nav.projectId);
  if (!current) return <HomeSidebar/>;
  const chats = state.chats.filter(c => c.projectId === current.id);
  const items = () => [
    { label: 'New chat', icon: 'plus', hint: 'Ctrl N', onSelect: () => safely(createChat({ projectId: current.id })) },
    { label: 'Create category', icon: 'layers', onSelect: () => setCreatingCategory(true) },
    { label: 'Project settings', icon: 'settings', onSelect: () => openSettings('Projects') },
    { label: 'Index files', icon: 'search', onSelect: () => safely(action('indexProject', { id: current.id }, 'Local search index updated')) },
    { label: 'Open folder', icon: 'folder', onSelect: () => safely(action('revealProject', { id: current.id })) },
    { separator: true },
    { label: 'Remove project', icon: 'trash', danger: true, onSelect: async () => { if (await confirm({ title: `Remove “${current.name}”?`, body: 'Deylan forgets this project. Its folder and files stay on your computer, and its chats move to Home.', confirmLabel: 'Remove project', danger: true })) safely(action('removeProject', { id: current.id }, 'Project removed')); } },
  ];
  return <nav className={dc('guildChannels') + ' deylan-sidebar-nav'} aria-label={`${current.name} chats`}>
    <button type="button" className={dc('guildHeader') + ' sidebar-header'} aria-label={`${current.name} options`} aria-haspopup="menu" aria-expanded={menu.current?.label === current.name}
      onClick={e => menu.open(e.currentTarget, items(), { label: current.name, align: 'center' })}><span className={dc('guildHeaderContent') + ' header-label'}><span className={dc('guildName')}>{current.name}</span></span><Icon name="chevron" size={18}/></button>
    <ScrollArea discord="channelScroller" className="sidebar-content">
      <div className="sidebar-search-wrap"><button type="button" className={searchClass} onClick={() => safely(createChat({ projectId: current.id }))}><Icon name="plus" size={14}/>New chat<kbd>Ctrl N</kbd></button></div>
      {state.missingFolders?.includes(current.id) && <div className="missing-folder" role="alert"><strong>Folder not found</strong><span className="mono">{current.folder}</span><Button size="sm" onClick={() => safely(api.call('chooseFolder').then(folder => folder && action('relinkProject', { id: current.id, folder }, 'Project folder updated')))}>Locate folder</Button></div>}
      <WorkChannels project={current}/>
      <DevChannels chats={chats}/>
      <ChatTree projectId={current.id} chats={chats} emptyHint={`Start a chat to work on ${current.name}.`}/>
      <GameSection project={current}/>
      <ConnectionLinks/>
      {current.mcpIds?.length > 0 && <><Category label="Project MCP"/>{current.mcpIds.map(id => { const server = state.settings.mcp.find(c => c.id === id); return server && <SidebarItem key={id} compact icon="plug" label={server.name} trailing={<Presence status={connectionPresence(state.mcpStatus[id]?.status)}/>}/>; })}</>}
    </ScrollArea>
    {creatingCategory && <CategoryDialog projectId={current.id} close={() => setCreatingCategory(false)}/>}
  </nav>;
}

/** Dev Mode runs as their own text channels, newest first. */
function DevChannels({ chats, dm = false }) {
  const { nav, navigate, state } = useApp(); const menu = useMenu(); const deleteChannel = useDeleteDevChannel();
  const runs = chats.filter(c => c.orchestration).sort((a, b) => (b.orchestration.startedAt || 0) - (a.orchestration.startedAt || 0)).slice(0, 6);
  if (!runs.length) return null;
  return <>
    <Category dm={dm} label="Dev team"/>
    {runs.map(c => { const live = state.running.includes(c.id); const o = c.orchestration;
      return <SidebarItem key={c.id} compact icon="hash" label={channelName(c)} detail={live ? `${o.status} · working` : o.status} selected={nav.area === 'devteam' && nav.chatId === c.id} unread={live}
        onClick={() => navigate({ area: 'devteam', chatId: c.id, projectId: c.projectId || undefined, runId: null })} trailing={<Presence status={live ? 'working' : agentPresence(o.status)}/>}
        actions={!live && <IconButton icon="trash" size="sm" danger label={`Delete #${channelName(c)}`} onClick={e => { e.stopPropagation(); deleteChannel(c); }}/>}
        onContextMenu={e => { e.preventDefault(); menu.open(e.currentTarget, [
          { label: 'Open channel', icon: 'hash', onSelect: () => navigate({ area: 'devteam', chatId: c.id, projectId: c.projectId || undefined, runId: null }) },
          { label: 'Open chat', icon: 'chat', onSelect: () => navigate({ area: c.projectId ? 'project' : 'home', projectId: c.projectId || undefined, chatId: c.id }) },
          { separator: true },
          { label: 'Delete channel', icon: 'trash', danger: true, disabled: live, onSelect: () => deleteChannel(c) },
          { label: 'Delete channel and chat', icon: 'trash', danger: true, disabled: live, onSelect: () => deleteChannel(c, { withChat: true }) },
        ], { label: `#${channelName(c)}` }); }}/>; })}
  </>;
}

function WorkChannels({ project }) {
  const { nav, navigate, state } = useApp();
  const open = (project.tasks || []).filter(t => t.status !== 'done').length; const review = (project.tasks || []).filter(t => t.status === 'review').length;
  const working = (project.tasks || []).some(t => t.status === 'doing' && state.running.includes(t.chatId));
  const go = area => navigate({ area, projectId: project.id });
  return <>
    <SidebarItem compact icon="hash" label="tasks" detail={open ? `${open} open${review ? ` · ${review} to review` : ''}` : undefined} selected={nav.area === 'tasks'} unread={working} onClick={() => go('tasks')} trailing={review ? <span className="deylan-count">{review}</span> : null}/>
    <SidebarItem compact icon="clock" label="history" selected={nav.area === 'history'} onClick={() => go('history')}/>
    {(project.reviewGate?.enabled || project.openReviews > 0) && <SidebarItem compact icon="shieldCheck" label="reviews" selected={nav.area === 'reviews'} unread={project.openReviews > 0} onClick={() => go('reviews')} trailing={project.openReviews ? <span className="deylan-count">{project.openReviews}</span> : null}/>}
  </>;
}

function AgentsSidebar() {
  const { state, nav, navigate, createChat, safely } = useApp();
  const tab = nav.agentsTab || (nav.runChatId ? 'runs' : 'library');
  const agents = state.agents || [];
  const runs = state.chats.filter(c => c.orchestration).sort((a, b) => (b.orchestration.startedAt || 0) - (a.orchestration.startedAt || 0));
  const active = runs.filter(c => state.running.includes(c.id)); const past = runs.filter(c => !state.running.includes(c.id));
  const row = c => <SidebarItem key={c.id} icon="bot" label={c.title} detail={`${c.orchestration.agents.length} agents · ${c.orchestration.status}`} selected={tab === 'runs' && (nav.runChatId || runs[0]?.id) === c.id}
    onClick={() => navigate({ agentsTab: 'runs', runChatId: c.id })} trailing={<Presence status={state.running.includes(c.id) ? 'working' : agentPresence(c.orchestration.status)} label={c.orchestration.status}/>}/>;
  return <nav className={dc('guildChannels') + ' deylan-sidebar-nav'} aria-label="Agents">
    <SidebarHeader>Agents</SidebarHeader>
    <ScrollArea discord="channelScroller" className="sidebar-content">
      <Category label={`My agents — ${agents.length}`} action={<IconButton icon="plus" size="sm" iconSize={16} label="New agent" onClick={() => openTeamDialog({ kind: 'agent', agent: {}, addTo: nav.addTo || undefined })}/>}/>
      <SidebarItem compact icon="users" label="All agents" selected={tab === 'library'} onClick={() => navigate({ agentsTab: 'library', runChatId: null })}/>
      {agents.map(a => <SidebarItem key={a.id} compact icon="bot" label={a.name} detail={a.role} onClick={() => openTeamDialog({ kind: 'agent', agent: a })}/>)}
      {!agents.length && <p className="sidebar-hint">Agents you create are saved here and can join any project.</p>}
      <Category label="Dev Mode" action={<IconButton icon="plus" size="sm" iconSize={16} label="New Dev Mode chat" onClick={() => safely(createChat({ team: true }))}/>}/>
      {active.length > 0 && <><Category label={`Running — ${active.length}`}/>{active.map(row)}</>}
      <Category label={`Runs — ${past.length}`}/>
      {past.map(row)}
      {!runs.length && <p className="sidebar-hint">Dev Mode runs appear here with their Director and specialists.</p>}
    </ScrollArea>
  </nav>;
}

function ConnectionsSidebar() {
  const { state, nav, navigate } = useApp();
  const servers = state.settings.mcp.filter(c => !c.integration);
  const select = connection => navigate({ connection });
  return <nav className={dc('guildChannels') + ' deylan-sidebar-nav'} aria-label="MCP & integrations">
    <SidebarHeader>MCP & integrations</SidebarHeader>
    <ScrollArea discord="channelScroller" className="sidebar-content">
      <Category label="Integrations"/>
      {['roblox', 'blender'].map(kind => { const c = state.connections[kind]; return <SidebarItem key={kind} icon={kind === 'roblox' ? 'code' : 'cube'} label={c.name} detail={c.status === 'connected' ? `${c.tools.length} tools` : c.status.replace('-', ' ')} selected={nav.connection === kind} onClick={() => select(kind)} trailing={<Presence status={connectionPresence(c.status)} label={c.status}/>}/>; })}
      <Category label="MCP servers" action={<IconButton icon="plus" size="sm" iconSize={16} label="Add MCP server" onClick={() => select('add')}/>}/>
      {servers.map(c => { const status = state.mcpStatus[c.id]?.status || 'disconnected'; return <SidebarItem key={c.id} icon="plug" label={c.name} detail={c.transport || 'stdio'} selected={nav.connection === c.id} onClick={() => select(c.id)} trailing={<Presence status={connectionPresence(status)} label={status}/>}/>; })}
      {!servers.length && <p className="sidebar-hint">Add local or remote MCP servers to give agents more tools.</p>}
      <Category label="Roblox cloud"/>
      <SidebarItem icon="external" label="Roblox Open Cloud" detail={state.openCloud.connected ? 'Key saved' : 'Uploads, publishing, DataStores'} selected={nav.connection === 'opencloud'} onClick={() => select('opencloud')}/>
      <SidebarItem icon="search" label="Discover existing setups" selected={nav.connection === 'discover'} onClick={() => select('discover')}/>
    </ScrollArea>
  </nav>;
}

/** The asset library's sidebar: icon sets to download and filter by. */
function AssetsSidebar() {
  const { state, action, safely, nav, navigate, openSettings } = useApp(); const sets = useIconSets(); const [busy, setBusy] = useState(null);
  const filter = nav.iconSets || [];
  const [sources, setSources] = useState([]);
  useEffect(() => { api.call('robloxIconSources').then(setSources, () => {}); }, [state.pro.active]);
  const install = id => { setBusy(id); safely(action('installIconSet', { id }, 'Icon set downloaded').then(() => setsEvents.dispatchEvent(new Event('changed'))).finally(() => setBusy(null))); };
  return <nav className={dc('guildChannels') + ' deylan-sidebar-nav'} aria-label="Asset library">
    <SidebarHeader>Asset library</SidebarHeader>
    <ScrollArea discord="channelScroller" className="sidebar-content">
      <Category label="Roblox icons"/>
      {sources.map(s => <div key={s.id} className={'icon-set-row' + (nav.robloxSource === s.id ? ' active' : '')}>
        <button type="button" className="icon-set-name" aria-pressed={nav.robloxSource === s.id} onClick={() => s.locked ? openSettings('Deylan Pro') : navigate({ robloxSource: s.id })}>
          <strong>{s.name}{s.locked && <Badge tone="accent">Pro</Badge>}</strong><small>{s.description}</small>
        </button>
      </div>)}
      <Category label="Icon sets"/>
      {!sets ? <p className="sidebar-hint">Loading…</p> : sets.map(s => <div key={s.id} className={'icon-set-row' + (filter.includes(s.id) ? ' active' : '')}>
        <button type="button" className="icon-set-name" disabled={!s.installed || s.locked} aria-pressed={filter.includes(s.id)} onClick={() => navigate({ robloxSource: null, iconSets: filter.includes(s.id) ? filter.filter(x => x !== s.id) : [...filter, s.id] })}>
          <strong>{s.name}{s.locked && <Badge tone="accent">Pro</Badge>}</strong><small>{s.installed ? `${s.count.toLocaleString()} icons · ${s.license}` : s.description}</small>
        </button>
        {!s.installed && <Button size="sm" variant="secondary" disabled={busy === s.id} onClick={() => install(s.id)}>{busy === s.id ? 'Downloading…' : 'Get'}</Button>}
      </div>)}
      <p className="sidebar-hint">Every set is free to use in games. When you save an icon, Deylan adds the credit line its set asks for to the project's CREDITS.md.</p>
    </ScrollArea>
  </nav>;
}

/** Account area pinned to the bottom of the sidebar. */
function UserPanel() {
  const { state, action, safely, openSettings } = useApp();
  const accounts = PROVIDERS.filter(p => state.accounts[p]);
  const email = state.subscriptionAccounts?.openai?.email || state.subscriptionAccounts?.anthropic?.email;
  return <section className={dc('panels') + ' deylan-panels'} aria-label="Account">
    <div className={dc('accountContainer') + ' deylan-user-panel'} data-deylan-region="user-panel">
      <button type="button" className={dc('accountAvatarWrapper') + ' account'} onClick={() => openSettings('Accounts')} aria-label="Accounts">
        <Avatar kind="deylan" size={32} status={accounts.length ? 'online' : 'offline'} className={dc('accountAvatar')}/>
        <span className={dc('nameTag') + ' member-text'}><strong className={dc('panelTitle')}>{email || (accounts.length ? 'Signed in' : 'Not signed in')}</strong><small className={dc('panelSubtext')}>{accounts.length ? accounts.map(providerLabel).join(' · ') : 'Sign in to start'}</small></span>
      </button>
      <div className={dc('panelButtons') + ' user-panel-buttons'}>
        <Tooltip text={state.autoApprove ? 'Approve everything is on' : 'Approve everything is off'} detail="Applies to this session only">
          <button type="button" className={dc('panelButton') + ' deylan-icon-button ' + (state.autoApprove ? 'on' : '')} aria-label="Toggle approve everything" aria-pressed={Boolean(state.autoApprove)} onClick={() => safely(action('setAutoApprove', { enabled: !state.autoApprove }))}><Icon name={state.autoApprove ? 'shieldCheck' : 'shield'} size={20}/></button>
        </Tooltip>
      </div>
    </div>
  </section>;
}

export function Sidebar() {
  const { nav, project } = useApp();
  return <SelectionProvider key={`${nav.area}:${nav.projectId}`}><aside className={dc('sidebar') + ' deylan-sidebar'} data-deylan-region="sidebar" aria-label="Sidebar">
    <div className={dc('sidebarList') + ' deylan-sidebar-list'}>
      {nav.area === 'agents' ? <AgentsSidebar/> : nav.area === 'assets' ? <AssetsSidebar/> : nav.area === 'connections' ? <ConnectionsSidebar/> : (['project', 'script', 'tasks', 'history', 'reviews'].includes(nav.area) || (nav.area === 'devteam' && project?.id)) ? <ProjectSidebar/> : <HomeSidebar/>}
    </div>
    <SelectionBar/>
    <UserPanel/>
  </aside></SelectionProvider>;
}
