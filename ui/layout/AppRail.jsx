import { Mark } from '../components/Icon.jsx';
import { RailItem, ScrollArea } from '../components/Navigation.jsx';
import { useContextMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { initials } from '../lib/format.js';

function ProjectRailItem({ project }) {
  const app = useApp(); const confirm = useConfirm();
  const { state, nav, openProject, action, safely, openSettings, createChat } = app;
  const running = state.chats.filter(c => c.projectId === project.id && state.running.includes(c.id)).length;
  const menu = useContextMenu(() => [
    { label: 'New chat', icon: 'plus', onSelect: () => safely(createChat({ projectId: project.id })) },
    { label: 'Project settings', icon: 'settings', onSelect: () => { openProject(project.id); openSettings('Projects'); } },
    { label: 'Index files', icon: 'search', onSelect: () => safely(action('indexProject', { id: project.id }, 'Local search index updated')) },
    { label: 'Open folder', icon: 'folder', onSelect: () => safely(action('revealProject', { id: project.id })) },
    { separator: true },
    { label: 'Remove project', icon: 'trash', danger: true, onSelect: async () => { if (await confirm({ title: `Remove “${project.name}”?`, body: 'Deylan forgets this project. Its folder and files stay on your computer, and its chats move to Home.', confirmLabel: 'Remove project', danger: true })) safely(action('removeProject', { id: project.id }, 'Project removed')); } },
  ], project.name);
  return <RailItem label={project.name} detail={running ? `${running} task${running > 1 ? 's' : ''} running` : project.folder} selected={nav.area === 'project' && nav.projectId === project.id} unread={running > 0}
    badge={running ? '' : undefined} badgeTone="working" onClick={() => openProject(project.id)} onContextMenu={menu.onContextMenu} region="project">
    <span className="rail-initials">{initials(project.name)}</span>
  </RailItem>;
}

/** Primary navigation rail (Discord server-bar layout). */
export function AppRail() {
  const { state, nav, navigate, openNewProject, openSettings } = useApp();
  const runs = state.chats.filter(c => c.orchestration && state.running.includes(c.id)).length;
  const connectionIssues = ['roblox', 'blender'].filter(kind => state.connections[kind]?.status === 'error').length + Object.values(state.mcpStatus).filter(s => s.status === 'error').length;
  const signedIn = state.accounts.openai || state.accounts.anthropic;
  return <nav className="deylan-app-rail" data-deylan-region="app-rail" aria-label="Deylan areas">
    <ScrollArea variant="none" className="rail-scroll">
      <RailItem label="Home" detail="All chats" selected={nav.area === 'home'} className="home" onClick={() => navigate({ area: 'home' })} region="home"><Mark/></RailItem>
      <div className="rail-separator" aria-hidden="true"/>
      {state.projects.map(project => <ProjectRailItem key={project.id} project={project}/>)}
      <RailItem label="New project" icon="plus" className="tool" onClick={openNewProject} region="new-project"/>
      <div className="rail-separator" aria-hidden="true"/>
      <RailItem label="Agents" detail={runs ? `${runs} Auto Mode run${runs > 1 ? 's' : ''} working` : 'Director and specialist runs'} icon="bot" selected={nav.area === 'agents'} unread={runs > 0} badge={runs || undefined} badgeTone="working" onClick={() => navigate({ area: 'agents' })} region="agents"/>
      <RailItem label="MCP & integrations" detail="Roblox Studio, Blender and MCP servers" icon="plug" selected={nav.area === 'connections'} badge={connectionIssues || undefined} badgeTone="warning" onClick={() => navigate({ area: 'connections' })} region="connections"/>
    </ScrollArea>
    <div className="rail-bottom">
      <RailItem label="Settings" detail="Ctrl ," icon="settings" badge={signedIn ? undefined : '!'} onClick={() => openSettings('Accounts')} region="settings"/>
    </div>
  </nav>;
}
