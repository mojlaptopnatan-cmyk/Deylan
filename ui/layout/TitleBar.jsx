import { Mark } from '../components/Icon.jsx';
import { IconButton } from '../components/Button.jsx';
import { useApp } from '../AppContext.js';
import { dc } from '../theme/discord.js';

/** Custom title bar (Discord's `bar`). The OS draws window controls over its right edge. */
export function TitleBar() {
  const { nav, chat, project, openSettings, settingsOpen } = useApp();
  const area = settingsOpen ? 'Settings' : nav.area === 'agents' ? 'Agents' : nav.area === 'connections' ? 'MCP & integrations' : project?.name || 'Home';
  return <header className={dc('bar') + ' deylan-titlebar'} data-deylan-region="titlebar">
    <div className={dc('barLeading') + ' brand'}><Mark/><span>Deylan</span></div>
    <div className={dc('barTitle') + ' location'} aria-label="Current location"><span>{area}</span>{!settingsOpen && chat && (nav.area === 'home' || nav.area === 'project') && <><span className="sep">/</span><span>{chat.title}</span></>}</div>
    <div className={dc('barTrailing') + ' actions'}><IconButton icon="palette" size="sm" iconSize={15} label="Themes" side="bottom" onClick={() => openSettings('Themes')}/></div>
  </header>;
}
