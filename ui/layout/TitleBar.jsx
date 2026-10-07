import { Mark } from '../components/Icon.jsx';
import { IconButton } from '../components/Button.jsx';
import { useApp } from '../AppContext.js';

/** Custom title bar. The OS draws window controls over its right edge. */
export function TitleBar() {
  const { nav, chat, project, openSettings, settingsOpen } = useApp();
  const area = settingsOpen ? 'Settings' : nav.area === 'agents' ? 'Agents' : nav.area === 'connections' ? 'MCP & integrations' : project?.name || 'Home';
  return <header className="deylan-titlebar" data-deylan-region="titlebar">
    <div className="brand"><Mark/><span>Deylan</span></div>
    <div className="location" aria-label="Current location"><span>{area}</span>{!settingsOpen && chat && (nav.area === 'home' || nav.area === 'project') && <><span className="sep">/</span><span>{chat.title}</span></>}</div>
    <div className="actions"><IconButton icon="palette" size="sm" iconSize={15} label="Themes" side="bottom" onClick={() => openSettings('Themes')}/></div>
  </header>;
}
