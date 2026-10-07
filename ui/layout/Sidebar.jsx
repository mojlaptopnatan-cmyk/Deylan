import { Icon } from '../components/Icon.jsx';
import { IconButton } from '../components/Button.jsx';
import { ScrollArea, SidebarItem } from '../components/Navigation.jsx';
import { Presence, Avatar } from '../components/Display.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { useMenu, useContextMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { providerLabel } from '../lib/api.js';
import { agentPresence } from '../lib/format.js';
import { RenameChatDialog } from '../dialogs/RenameChatDialog.jsx';
import { useState } from 'react';

const connectionPresence = status => status === 'connected' ? 'online' : status === 'error' ? 'failed' : ['checking', 'installing', 'connecting', 'starting'].includes(status) ? 'working' : 'offline';

function ChatItem({ chat, showProject }) {
  const { state, nav, openChat, action, safely, toast } = useApp(); const confirm = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const running = state.running.includes(chat.id);
  const projectName = showProject && chat.projectId ? state.projects.find(p => p.id === chat.projectId)?.name : null;
  const remove = async () => { if (await confirm({ title: 'Delete chat', body: `Delete “${chat.title}”? Its messages are removed from Deylan. Project files are not affected.`, confirmLabel: 'Delete chat', danger: true })) safely(action('removeChat', { id: chat.id }, 'Chat deleted')); };
  const menu = useContextMenu(() => [
    { label: 'Open', icon: 'chat', onSelect: () => openChat(chat) },
    { label: 'Rename', icon: 'edit', disabled: running, onSelect: () => setRenaming(true) },
    { label: 'Copy title', icon: 'copy', onSelect: () => safely(action('copyText', { text: chat.title }, 'Copied')) },
    { separator: true },
    { label: 'Delete chat', icon: 'trash', danger: true, disabled: running, onSelect: remove },
  ], chat.title);
  const status = running ? 'working' : chat.orchestration ? agentPresence(chat.orchestration.status) : null;
  return <>
    <SidebarItem icon={chat.orchestration ? 'bot' : 'chat'} label={chat.title} detail={projectName} selected={chat.id === nav.chatId} unread={running}
      onClick={() => openChat(chat)} onContextMenu={menu.onContextMenu}
      trailing={status && status !== 'idle' && <Presence status={status} label={running ? 'Working' : chat.orchestration?.status}/>}
      actions={<IconButton icon="close" size="sm" iconSize={14} label="Delete chat" disabled={running} onClick={remove}/>}/>
    {renaming && <RenameChatDialog chat={chat} close={() => setRenaming(false)} onSaved={() => toast('Chat renamed', { tone: 'success' })}/>}
  </>;
}

function Category({ label, action }) {
  return <div className="sidebar-category"><span>{label}</span>{action}</div>;
}

function ConnectionLinks() {
  const { state, navigate } = useApp();
  return <>
    <Category label="Integrations"/>
    {['roblox', 'blender'].map(kind => { const c = state.connections[kind]; return <SidebarItem key={kind} compact icon={kind === 'roblox' ? 'code' : 'cube'} label={c.name} onClick={() => navigate({ area: 'connections', connection: kind })} trailing={<Presence status={connectionPresence(c.status)} label={c.status}/>}/>; })}
  </>;
}

function HomeSidebar() {
  const { state, createChat, safely } = useApp();
  const loose = state.chats.filter(c => !c.projectId); const inProjects = state.chats.filter(c => c.projectId);
  return <>
    <div className="sidebar-header"><button type="button" className="sidebar-search" onClick={() => safely(createChat({ projectId: null }))}><Icon name="plus" size={14}/>New chat<kbd>Ctrl N</kbd></button></div>
    <ScrollArea className="sidebar-content">
      <Category label="Chats" action={<IconButton icon="plus" size="sm" iconSize={16} label="Create chat" onClick={() => safely(createChat({ projectId: null }))}/>}/>
      {loose.map(c => <ChatItem key={c.id} chat={c}/>)}
      {!loose.length && <p className="sidebar-hint">Chats without a project appear here.</p>}
      {inProjects.length > 0 && <><Category label="In projects"/>{inProjects.map(c => <ChatItem key={c.id} chat={c} showProject/>)}</>}
      <ConnectionLinks/>
    </ScrollArea>
  </>;
}

function ProjectSidebar() {
  const { state, nav, project, createChat, safely, action, openSettings } = useApp(); const menu = useMenu(); const confirm = useConfirm();
  const current = project || state.projects.find(p => p.id === nav.projectId);
  if (!current) return <HomeSidebar/>;
  const chats = state.chats.filter(c => c.projectId === current.id);
  const items = () => [
    { label: 'New chat', icon: 'plus', hint: 'Ctrl N', onSelect: () => safely(createChat({ projectId: current.id })) },
    { label: 'Project settings', icon: 'settings', onSelect: () => openSettings('Projects') },
    { label: 'Index files', icon: 'search', onSelect: () => safely(action('indexProject', { id: current.id }, 'Local search index updated')) },
    { label: 'Open folder', icon: 'folder', onSelect: () => safely(action('revealProject', { id: current.id })) },
    { separator: true },
    { label: 'Remove project', icon: 'trash', danger: true, onSelect: async () => { if (await confirm({ title: `Remove “${current.name}”?`, body: 'Deylan forgets this project. Its folder and files stay on your computer, and its chats move to Home.', confirmLabel: 'Remove project', danger: true })) safely(action('removeProject', { id: current.id }, 'Project removed')); } },
  ];
  return <>
    <button type="button" className="sidebar-header" aria-label={`${current.name} options`} aria-haspopup="menu" aria-expanded={menu.current?.label === current.name}
      onClick={e => menu.open(e.currentTarget, items(), { label: current.name, align: 'center' })}><span>{current.name}</span><Icon name="chevron" size={18}/></button>
    <ScrollArea className="sidebar-content">
      <div className="sidebar-search-wrap"><button type="button" className="sidebar-search" onClick={() => safely(createChat({ projectId: current.id }))}><Icon name="plus" size={14}/>New chat<kbd>Ctrl N</kbd></button></div>
      <Category label="Chats" action={<IconButton icon="plus" size="sm" iconSize={16} label="Create chat" onClick={() => safely(createChat({ projectId: current.id }))}/>}/>
      {chats.map(c => <ChatItem key={c.id} chat={c}/>)}
      {!chats.length && <p className="sidebar-hint">Start a chat to work on {current.name}.</p>}
      <ConnectionLinks/>
      {current.mcpIds?.length > 0 && <><Category label="Project MCP"/>{current.mcpIds.map(id => { const server = state.settings.mcp.find(c => c.id === id); return server && <SidebarItem key={id} compact icon="plug" label={server.name} trailing={<Presence status={connectionPresence(state.mcpStatus[id]?.status)}/>}/>; })}</>}
    </ScrollArea>
  </>;
}

function AgentsSidebar() {
  const { state, nav, navigate, createChat, safely } = useApp();
  const runs = state.chats.filter(c => c.orchestration).sort((a, b) => (b.orchestration.startedAt || 0) - (a.orchestration.startedAt || 0));
  const active = runs.filter(c => state.running.includes(c.id)); const past = runs.filter(c => !state.running.includes(c.id));
  const row = c => <SidebarItem key={c.id} icon="bot" label={c.title} detail={`${c.orchestration.agents.length} agents · ${c.orchestration.status}`} selected={(nav.runChatId || runs[0]?.id) === c.id}
    onClick={() => navigate({ runChatId: c.id })} trailing={<Presence status={state.running.includes(c.id) ? 'working' : agentPresence(c.orchestration.status)} label={c.orchestration.status}/>}/>;
  return <>
    <div className="sidebar-header"><span>Agents</span></div>
    <ScrollArea className="sidebar-content">
      <Category label="Auto Mode" action={<IconButton icon="plus" size="sm" iconSize={16} label="New Auto Mode chat" onClick={() => safely(createChat({ team: true }))}/>}/>
      {active.length > 0 && <><Category label={`Running — ${active.length}`}/>{active.map(row)}</>}
      <Category label={`Runs — ${past.length}`}/>
      {past.map(row)}
      {!runs.length && <p className="sidebar-hint">Auto Mode runs appear here with their Director and specialists.</p>}
    </ScrollArea>
  </>;
}

function ConnectionsSidebar() {
  const { state, nav, navigate } = useApp();
  const servers = state.settings.mcp.filter(c => !c.integration);
  const select = connection => navigate({ connection });
  return <>
    <div className="sidebar-header"><span>MCP & integrations</span></div>
    <ScrollArea className="sidebar-content">
      <Category label="Integrations"/>
      {['roblox', 'blender'].map(kind => { const c = state.connections[kind]; return <SidebarItem key={kind} icon={kind === 'roblox' ? 'code' : 'cube'} label={c.name} detail={c.status === 'connected' ? `${c.tools.length} tools` : c.status.replace('-', ' ')} selected={nav.connection === kind} onClick={() => select(kind)} trailing={<Presence status={connectionPresence(c.status)} label={c.status}/>}/>; })}
      <Category label="MCP servers" action={<IconButton icon="plus" size="sm" iconSize={16} label="Add MCP server" onClick={() => select('add')}/>}/>
      {servers.map(c => { const status = state.mcpStatus[c.id]?.status || 'disconnected'; return <SidebarItem key={c.id} icon="plug" label={c.name} detail={c.transport || 'stdio'} selected={nav.connection === c.id} onClick={() => select(c.id)} trailing={<Presence status={connectionPresence(status)} label={status}/>}/>; })}
      {!servers.length && <p className="sidebar-hint">Add local or remote MCP servers to give agents more tools.</p>}
      <SidebarItem icon="search" label="Discover existing setups" selected={nav.connection === 'discover'} onClick={() => select('discover')}/>
    </ScrollArea>
  </>;
}

/** Account area pinned to the bottom of the sidebar. */
function UserPanel() {
  const { state, action, safely, openSettings } = useApp();
  const accounts = ['openai', 'anthropic'].filter(p => state.accounts[p]);
  const email = state.subscriptionAccounts?.openai?.email || state.subscriptionAccounts?.anthropic?.email;
  return <section className="deylan-user-panel" data-deylan-region="user-panel" aria-label="Account">
    <button type="button" className="account" onClick={() => openSettings('Accounts')} aria-label="Accounts">
      <Avatar kind="deylan" size={32} status={accounts.length ? 'online' : 'offline'}/>
      <span className="member-text"><strong>{email || (accounts.length ? 'Signed in' : 'Not signed in')}</strong><small>{accounts.length ? accounts.map(providerLabel).join(' · ') : 'Sign in to start'}</small></span>
    </button>
    <Tooltip text={state.autoApprove ? 'Approve everything is on' : 'Approve everything is off'} detail="Applies to this session only">
      <button type="button" className={'deylan-icon-button ' + (state.autoApprove ? 'on' : '')} aria-label="Toggle approve everything" aria-pressed={Boolean(state.autoApprove)} onClick={() => safely(action('setAutoApprove', { enabled: !state.autoApprove }))}><Icon name={state.autoApprove ? 'shieldCheck' : 'shield'} size={20}/></button>
    </Tooltip>
  </section>;
}

export function Sidebar() {
  const { nav } = useApp();
  return <aside className="deylan-sidebar" data-deylan-region="sidebar" aria-label="Sidebar">
    {nav.area === 'agents' ? <AgentsSidebar/> : nav.area === 'connections' ? <ConnectionsSidebar/> : nav.area === 'project' ? <ProjectSidebar/> : <HomeSidebar/>}
    <UserPanel/>
  </aside>;
}
