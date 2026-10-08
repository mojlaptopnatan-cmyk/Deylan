import { Mark } from '../components/Icon.jsx';
import { RailItem, ScrollArea } from '../components/Navigation.jsx';
import { useContextMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { initials } from '../lib/format.js';
import { dc } from '../theme/discord.js';
import { anySignedIn } from '../lib/api.js';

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
  return <RailItem label={project.name} detail={running ? `${running} task${running > 1 ? 's' : ''} running` : project.folder} selected={(['project', 'script', 'tasks', 'history', 'reviews'].includes(nav.area) && nav.projectId === project.id) || (nav.area === 'devteam' && nav.projectId === project.id)} unread={running > 0}
    badge={running ? '' : undefined} badgeTone="working" onClick={() => openProject(project.id)} onContextMenu={menu.onContextMenu} region="project">
    <span className={dc('acronym') + ' rail-initials'}>{initials(project.name)}</span>
  </RailItem>;
}

/** Primary navigation rail (Discord server-bar layout). */
export function AppRail() {
  const { state, nav, navigate, openNewProject, openSettings } = useApp();
  const runs = state.chats.filter(c => c.orchestration && state.running.includes(c.id)).length;
  const connectionIssues = ['roblox', 'blender'].filter(kind => state.connections[kind]?.status === 'error').length + Object.values(state.mcpStatus).filter(s => s.status === 'error').length;
  const signedIn = anySignedIn(state);
  const separator = <div className={dc('listItem') + ' deylan-rail-separator'} aria-hidden="true"><div className={dc('guildSeparator') + ' rail-separator'}/></div>;
  // Discord's server list: nav.guilds › tree › itemsContainer › scroller › listItems.
  return <nav className={dc('guilds', 'guildsWrapper') + ' deylan-app-rail'} data-deylan-region="app-rail" aria-label="Deylan areas">
    <div className={dc('tree') + ' deylan-rail-tree'}>
      <div className={dc('itemsContainer') + ' deylan-rail-items'}>
        <ScrollArea variant="none" discord="guildsScroller" className="rail-scroll">
          <div className={dc('tutorialContainer') + ' deylan-rail-home'}>
            <RailItem label="Home" detail="All chats" selected={nav.area === 'home'} className="home" onClick={() => navigate({ area: 'home' })} region="home"><Mark className={dc('homeIcon')}/></RailItem>
          </div>
          {separator}
          {state.projects.map(project => <ProjectRailItem key={project.id} project={project}/>)}
          <RailItem label="New project" icon="plus" className="tool" circle onClick={openNewProject} region="new-project"/>
          {separator}
          <RailItem label="Agents" detail={runs ? `${runs} Dev Mode run${runs > 1 ? 's' : ''} working` : 'Director and specialist runs'} icon="bot" circle selected={nav.area === 'agents'} unread={runs > 0} badge={runs || undefined} badgeTone="working" onClick={() => navigate({ area: 'agents' })} region="agents"/>
          <RailItem label="Asset library" detail="Icons for your game" icon="image" circle selected={nav.area === 'assets'} onClick={() => navigate({ area: 'assets' })} region="assets"/>
          <RailItem label="MCP & integrations" detail="Roblox Studio, Blender and MCP servers" icon="plug" circle selected={nav.area === 'connections'} badge={connectionIssues || undefined} badgeTone="warning" onClick={() => navigate({ area: 'connections' })} region="connections"/>
        </ScrollArea>
        <div className="rail-bottom">
          <RailItem label="Settings" detail="Ctrl ," icon="settings" circle badge={signedIn ? undefined : '!'} onClick={() => openSettings('Accounts')} region="settings"/>
        </div>
      </div>
    </div>
  </nav>;
}
