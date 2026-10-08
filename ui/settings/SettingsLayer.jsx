import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { Badge } from '../components/Display.jsx';
import { useFocusTrap } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { AccountsSection } from './AccountsSection.jsx';
import { ModelsSection, AutoModeSection } from './ModelsSection.jsx';
import { ProjectsSection } from './ProjectsSection.jsx';
import { PermissionsSection } from './PermissionsSection.jsx';
import { ConnectionsSection } from './ConnectionsSection.jsx';
import { AppearanceSection } from './AppearanceSection.jsx';
import { ThemesSection } from './ThemesSection.jsx';
import { AdvancedSection } from './AdvancedSection.jsx';
import { UsageSection } from './UsageSection.jsx';
import { MemorySection } from './MemorySection.jsx';
import { CommandsSection } from './CommandsSection.jsx';
import { SchedulesSection } from './SchedulesSection.jsx';
import { TeamSection, SkillsSection } from './TeamSection.jsx';
import { ProSection } from './ProSection.jsx';
import { PacksSection } from './PacksSection.jsx';
import { BackupSection } from './BackupSection.jsx';
import { VoiceSection } from './VoiceSection.jsx';
import { dc } from '../theme/discord.js';
import { anySignedIn } from '../lib/api.js';

export const GROUPS = [
  ['User settings', [['Accounts', AccountsSection], ['Deylan Pro', ProSection]]],
  ['App settings', [['Appearance', AppearanceSection], ['Themes', ThemesSection], ['Models', ModelsSection], ['Usage', UsageSection], ['Voice', VoiceSection], ['Memory', MemorySection], ['Team', TeamSection], ['Skills', SkillsSection], ['Packs & sync', PacksSection], ['Commands', CommandsSection], ['Schedules', SchedulesSection], ['Dev Mode', AutoModeSection], ['Permissions', PermissionsSection], ['Connections', ConnectionsSection], ['Projects', ProjectsSection]]],
  ['Advanced', [['Backup', BackupSection], ['Advanced', AdvancedSection]]],
];
const SECTIONS = Object.fromEntries(GROUPS.flatMap(([, items]) => items));

/** Full-window settings in the Discord layout: categories left, page right. */
export function SettingsLayer({ initial, close }) {
  const { state } = useApp();
  const [section, setSection] = useState(SECTIONS[initial] ? initial : 'Accounts');
  const ref = useRef(); useFocusTrap(ref);
  useEffect(() => {
    const escape = event => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.deylan-backdrop, .deylan-context-menu, .choice-popup')) { event.preventDefault(); close(); } };
    window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape);
  }, [close]);
  const Section = SECTIONS[section];
  const signedIn = anySignedIn(state);
  // A Discord layer above the base layer: standardSidebarView › sidebar region
  // (tab bar) and content region (page column and close tools).
  return <div ref={ref} className={dc('layer') + ' deylan-settings'} data-deylan-region="settings" role="dialog" aria-modal="true" aria-label="Settings">
    <div className={dc('settingsView') + ' deylan-settings-view'}>
      <div className={dc('settingsSidebarRegion') + ' deylan-settings-sidebar-region'}>
        <ScrollArea discord="settingsSidebarScroller" className="deylan-settings-nav" data-deylan-region="settings-nav">
          <nav className={dc('settingsSidebar')} aria-label="Settings sections">
            <div className={dc('settingsSide') + ' settings-side'}>
              {GROUPS.map(([heading, items], i) => <div key={heading} className={dc('settingsNavSection') + ' nav-group'}>
                {i > 0 && <div className={dc('settingsSeparator') + ' nav-separator'}/>}
                <div className={dc('settingsHeader') + ' nav-heading'}><span className={dc('settingsLabel')}>{heading}</span></div>
                {items.map(([name]) => <button key={name} type="button" className={dc('settingsItem', section === name && 'settingsItemSelected') + ' nav-item ' + (section === name ? 'selected' : '')} aria-current={section === name ? 'page' : undefined} onClick={() => setSection(name)}>
                  {name}{name === 'Accounts' && !signedIn && <Badge tone="danger">!</Badge>}{name === 'Themes' && state.themes.activeId !== 'deylan-default' && <Badge tone="accent">On</Badge>}
                </button>)}
              </div>)}
              <div className={dc('settingsSeparator') + ' nav-separator'}/>
              <div className="nav-footer">Deylan · local projects, your control.<br/>Themes: <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>⌫</kbd> turns them off.</div>
            </div>
          </nav>
        </ScrollArea>
      </div>
      <div className={dc('settingsContentRegion') + ' deylan-settings-content-region'}>
        <div className={dc('settingsTransitionWrap') + ' deylan-settings-transition'}>
          <ScrollArea variant="auto" discord="settingsContentScroller" className="deylan-settings-content" data-deylan-region="settings-content">
            <div className={dc('settingsContentColumn') + ' page'} key={section}><h2 className={dc('settingsContentHeader')}>{section}</h2><Section close={close} go={setSection}/></div>
            <div className={dc('settingsToolsContainer') + ' settings-tools'}>
              <div className={dc('settingsTools') + ' settings-close'}><button type="button" className={dc('settingsCloseButton')} aria-label="Close settings" onClick={close}><Icon name="close" size={18}/></button><span className={dc('settingsKeybind')} aria-hidden="true">ESC</span></div>
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
  </div>;
}
