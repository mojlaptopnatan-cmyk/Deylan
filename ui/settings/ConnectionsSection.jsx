import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { useApp } from '../AppContext.js';
import { IntegrationPanel, ServerPanel, MCPAddForm, DiscoverPanel } from '../views/ConnectionParts.jsx';

export function ConnectionsSection() {
  const { state } = useApp(); const [adding, setAdding] = useState(false);
  return <>
    <p className="lead">Connect through standard MCP. Deylan discovers available tools and verifies the live application before showing Connected.</p>
    <div className="settings-section-title">Integrations</div>
    <IntegrationPanel kind="roblox"/>
    <IntegrationPanel kind="blender"/>
    <div className="settings-section-title section-with-action"><span>Additional MCP</span><Button size="sm" variant={adding ? 'ghost' : 'secondary'} onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : '+ Add'}</Button></div>
    {adding && <MCPAddForm created={() => setAdding(false)}/>}
    {state.settings.mcp.filter(c => !c.integration).map(c => <ServerPanel key={c.id} server={c}/>)}
    {!adding && !state.settings.mcp.filter(c => !c.integration).length && <p className="subtext">No additional servers yet.</p>}
    <div className="settings-section-title">Discover existing setups</div>
    <DiscoverPanel/>
  </>;
}
