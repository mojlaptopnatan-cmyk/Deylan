import { Button } from '../components/Button.jsx';
import { Avatar, Badge } from '../components/Display.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useApp } from '../AppContext.js';

/** Small three-panel preview drawn from a theme's own colors. */
export function ThemeSwatch({ theme }) {
  const paint = el => {
    if (!el) return; const p = theme.preview || {}; const [rail, side, main] = el.children;
    rail.style.background = p.tertiary || 'var(--background-base-lowest)'; side.style.background = p.secondary || 'var(--background-base-lower)'; main.style.background = p.primary || 'var(--background-base-low)';
    main.style.borderTop = `6px solid ${p.accent || 'var(--brand-experiment)'}`;
  };
  return <span ref={paint} className="swatch" aria-hidden="true"><i/><i/><i/></span>;
}

export function AppearanceSection({ go }) {
  const { state, action } = useApp();
  const builtins = state.themes.themes.filter(t => t.kind === 'builtin');
  const imported = state.themes.themes.filter(t => t.kind === 'imported');
  const active = state.themes.themes.find(t => t.active);
  return <>
    <div className="settings-section-title">Theme</div>
    <div className="theme-swatches" role="group" aria-label="Built-in themes">
      {builtins.map(theme => <button key={theme.id} type="button" className="theme-swatch" aria-pressed={theme.active} aria-label={theme.name} onClick={() => action('setTheme', { id: theme.id }).catch(() => {})}><ThemeSwatch theme={theme}/>{theme.name}</button>)}
    </div>
    {active?.kind === 'imported' && <p className="subtext appearance-active">Imported theme <strong>{active.name}</strong> is active. Pick a built-in theme above or manage it in Themes.</p>}
    <div className="appearance-preview" aria-hidden="true">
      <div className="deylan-message group-start"><div className="message-contents"><div className="gutter"><Avatar kind="user" name="You"/></div><div className="content"><div className="message-header"><span className="author">You</span><time>Today at 9:41 AM</time></div><div className="deylan-markup"><div className="markup-text">Add a sprint mechanic to the player controller.</div></div></div></div></div>
      <div className="deylan-message assistant group-start"><div className="message-contents"><div className="gutter"><Avatar kind="deylan"/></div><div className="content"><div className="message-header"><span className="author">Deylan</span><Badge tone="subtle">Auto · High</Badge><time>Today at 9:41 AM</time></div><div className="deylan-markup"><div className="markup-text">I’ll read the existing input handling first, then add sprint with a stamina limit.</div></div></div></div></div>
    </div>
    <div className="settings-section-title">More themes</div>
    <SettingsRow title="Themes and Custom CSS" description={`${imported.length} imported theme${imported.length === 1 ? '' : 's'}. Import native Deylan themes or BetterDiscord .theme.css files, or write your own CSS.`}>
      <Button variant="secondary" onClick={() => go('Themes')}>Open Themes</Button>
    </SettingsRow>
  </>;
}
