import { dc } from '../theme/discord.js';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { EmptyState } from '../components/Display.jsx';
import { Button } from '../components/Button.jsx';
import { useApp } from '../AppContext.js';
import { IntegrationPanel, ServerPanel, MCPAddForm, DiscoverPanel } from './ConnectionParts.jsx';
import { OpenCloudPanel } from './OpenCloudPanel.jsx';

/** Main panel for the MCP & integrations area; the sidebar picks what is shown. */
export function ConnectionsView() {
  const { state, nav, navigate } = useApp();
  const selected = nav.connection || 'roblox';
  const server = state.settings.mcp.find(c => c.id === selected && !c.integration);
  const title = selected === 'roblox' || selected === 'blender' ? state.connections[selected].name : selected === 'add' ? 'Add an MCP server' : selected === 'discover' ? 'Discover existing setups' : selected === 'opencloud' ? 'Roblox Open Cloud' : server?.name || 'MCP server';
  return <section className={dc('chat') + ' deylan-chat-view'} aria-label="MCP and integrations">
    <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name={selected === 'roblox' ? 'code' : selected === 'blender' ? 'cube' : 'plug'} size={22}/><h1>{title}</h1><span className="divider" aria-hidden="true"/><span className="topic">Standard MCP · tools are verified before Connected is shown</span></header>
    <ScrollArea variant="auto" className="deylan-page" data-deylan-region="page">
      <div className="page-inner">
        {(selected === 'roblox' || selected === 'blender') && <IntegrationPanel kind={selected}/>}
        {server && <ServerPanel server={server} onRemoved={() => navigate({ connection: 'add' })}/>}
        {selected === 'add' && <MCPAddForm created={config => navigate({ connection: config.id })}/>}
        {selected === 'discover' && <DiscoverPanel/>}
        {selected === 'opencloud' && <OpenCloudPanel/>}
        {!server && !['roblox', 'blender', 'add', 'discover', 'opencloud'].includes(selected) && <EmptyState icon="plug" title="This connection was removed" action={<Button onClick={() => navigate({ connection: 'add' })}>Add a server</Button>}/>}
      </div>
    </ScrollArea>
  </section>;
}
