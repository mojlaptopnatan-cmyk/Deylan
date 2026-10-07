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

const GROUPS = [
  ['User settings', [['Accounts', AccountsSection]]],
  ['App settings', [['Appearance', AppearanceSection], ['Themes', ThemesSection], ['Models', ModelsSection], ['Auto Mode', AutoModeSection], ['Permissions', PermissionsSection], ['Connections', ConnectionsSection], ['Projects', ProjectsSection]]],
  ['Advanced', [['Advanced', AdvancedSection]]],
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
  const signedIn = state.accounts.openai || state.accounts.anthropic;
  return <div ref={ref} className="deylan-settings" data-deylan-region="settings" role="dialog" aria-modal="true" aria-label="Settings">
    <ScrollArea className="deylan-settings-nav" data-deylan-region="settings-nav">
      <nav aria-label="Settings sections">
        {GROUPS.map(([heading, items], i) => <div key={heading}>
          {i > 0 && <div className="nav-separator"/>}
          <div className="nav-heading">{heading}</div>
          {items.map(([name]) => <button key={name} type="button" className={'nav-item ' + (section === name ? 'selected' : '')} aria-current={section === name ? 'page' : undefined} onClick={() => setSection(name)}>
            {name}{name === 'Accounts' && !signedIn && <Badge tone="danger">!</Badge>}{name === 'Themes' && state.themes.activeId !== 'deylan-default' && <Badge tone="accent">On</Badge>}
          </button>)}
        </div>)}
        <div className="nav-separator"/>
        <div className="nav-footer">Deylan · local projects, your control.<br/>Themes: <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>⌫</kbd> turns them off.</div>
      </nav>
    </ScrollArea>
    <ScrollArea variant="auto" className="deylan-settings-content" data-deylan-region="settings-content">
      <div className="page" key={section}><h2>{section}</h2><Section close={close} go={setSection}/></div>
      <div className="settings-close"><button type="button" aria-label="Close settings" onClick={close}><Icon name="close" size={18}/></button><span aria-hidden="true">ESC</span></div>
    </ScrollArea>
  </div>;
}
