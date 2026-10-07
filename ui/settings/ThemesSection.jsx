import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { Badge, Notice } from '../components/Display.jsx';
import { Switch, Tabs, TextInput, NativeSelect } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useMenu } from '../components/Menu.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api, cleanError } from '../lib/api.js';
import { validateCSS } from '../../core/theme-css.mjs';
import { previewCustomCSS, restoreCustomCSS } from '../theme/engine.js';
import { ThemeSwatch } from './AppearanceSection.jsx';
import { ThemeStore } from './ThemeStore.jsx';
import { ThemeOptions } from './ThemeOptions.jsx';

export const THEME_TYPES = {
  builtin: ['Built-in', 'neutral'],
  native: ['Deylan Native', 'accent'],
  compatible: ['BetterDiscord', 'success'],
  partial: ['BetterDiscord · imports missing', 'warning'],
};
/** Warns when a theme's images, fonts or imports could not be loaded, with the first reason. */
export function reportProblems(toast, problems, what) {
  if (!problems?.length) return;
  const first = problems[0];
  toast(`${problems.length} ${problems.length === 1 ? 'file' : 'files'} in ${what} could not be loaded, so ${problems.length === 1 ? 'it does' : 'they do'} not show. ${first.url.slice(0, 80)}: ${first.reason}`, { tone: 'warning', sticky: true });
}
const themeProblems = theme => [...(theme.report?.importsFailed || []), ...(theme.report?.assetsBlocked || [])];

export const themeType = theme => theme.kind === 'builtin' ? THEME_TYPES.builtin : theme.format === 'native' ? THEME_TYPES.native : THEME_TYPES[theme.compatibility] || THEME_TYPES.partial;
const MAX_FILE = 1_500_000;

export function ThemesSection() {
  const [tab, setTab] = useState('installed');
  return <>
    <Tabs label="Themes" value={tab} onChange={setTab} items={[{ value: 'installed', label: 'Installed' }, { value: 'browse', label: 'Browse' }, { value: 'custom', label: 'Custom CSS' }]}/>
    {tab === 'installed' ? <InstalledThemes/> : tab === 'browse' ? <ThemeStore/> : <CustomCSS/>}
  </>;
}

function InstalledThemes() {
  const { state, action, toast } = useApp();
  const [dragging, setDragging] = useState(false); const [url, setURL] = useState(''); const [busy, setBusy] = useState(null);
  const fileInput = useRef();
  const themes = state.themes;
  async function importFiles(files) {
    for (const file of files) {
      if (!/\.css$/i.test(file.name)) { toast(`${file.name} is not a .theme.css file.`, { tone: 'warning' }); continue; }
      if (file.size > MAX_FILE) { toast(`${file.name} is larger than 1.5 MB.`, { tone: 'warning' }); continue; }
      setBusy('file');
      try { const theme = await action('importTheme', { fileName: file.name, content: await file.text() }); reportProblems(toast, themeProblems(theme), theme.name); toast(`Installed ${theme.name}. Turn it on below.`, { tone: 'success', action: { label: 'Use now', run: () => action('setTheme', { id: theme.id }).catch(() => {}) } }); }
      catch {} finally { setBusy(null); }
    }
  }
  async function importURL(event) {
    event.preventDefault(); if (!url.trim()) return; setBusy('url');
    try { const theme = await action('importThemeURL', { url: url.trim() }); setURL(''); reportProblems(toast, themeProblems(theme), theme.name); toast(`Installed ${theme.name}.`, { tone: 'success', action: { label: 'Use now', run: () => action('setTheme', { id: theme.id }).catch(() => {}) } }); }
    catch {} finally { setBusy(null); }
  }
  return <>
    {themes.safeMode && <Notice tone="warning" role="status"><strong>Themes are off for this session.</strong> {themes.safeMode.reason} The theme was “{themes.safeMode.name}”. Turn it back on below, edit it, or remove it.</Notice>}
    <div className={'theme-dropzone ' + (dragging ? 'dragging' : '')} data-deylan-region="theme-dropzone"
      onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={e => { e.preventDefault(); setDragging(false); importFiles([...e.dataTransfer.files]); }}>
      <Icon name="upload" size={24}/>
      <div><strong>Drop a .theme.css file here</strong><p>Deylan themes and BetterDiscord themes are supported. Themes are CSS only; scripts never run.</p></div>
      <input ref={fileInput} type="file" accept=".css,text/css" hidden multiple onChange={e => { importFiles([...e.target.files]); e.target.value = ''; }}/>
      <Button busy={busy === 'file'} onClick={() => fileInput.current.click()}>Import file</Button>
    </div>
    <form className="theme-url-row" onSubmit={importURL}>
      <TextInput aria-label="Theme link" type="url" value={url} onChange={e => setURL(e.target.value)} placeholder="Paste a BetterDiscord theme page, download link or .theme.css URL"/>
      <Button type="submit" variant="secondary" busy={busy === 'url'} disabled={!url.trim()}>Install from link</Button>
    </form>
    <div className="button-row theme-toolbar">
      <Button variant="ghost" size="sm" icon="refresh" disabled={themes.activeId === 'deylan-default'} onClick={() => action('setTheme', { id: 'deylan-default' }, 'Deylan Default is active').catch(() => {})}>Switch to Deylan Default</Button>
      <Button variant="ghost" size="sm" icon="folder" onClick={() => api.call('revealThemes').catch(error => toast(cleanError(error), { tone: 'danger' }))}>Open themes folder</Button>
    </div>
    <SettingsRow title="Discord appearance" description="BetterDiscord themes see Deylan as Discord in this mode. Use Light for themes made for Discord’s light theme (they style .theme-light).">
      <NativeSelect aria-label="Discord appearance" value={themes.mode} onChange={e => action('setThemeMode', { mode: e.target.value }).catch(() => {})}>
        <option value="dark">Dark</option><option value="light">Light</option>
      </NativeSelect>
    </SettingsRow>
    <div className="settings-section-title">Installed — {themes.themes.length}</div>
    {themes.themes.map(theme => <ThemeCard key={theme.id} theme={theme}/>)}
    <div className="settings-section-title">Compatibility</div>
    <p className="subtext">BetterDiscord themes apply exactly as written. Deylan’s window is built from Discord’s own structure: the same class names (current Discord build), nesting, <code>#app-mount</code>, <code>.theme-dark</code> and CSS variables, so a theme’s selectors, variables and layout changes land where they do in Discord. Class names from older Discord builds are upgraded to current ones, and any theme rule overrides Deylan’s own styles. Rules for parts of Discord Deylan does not have, such as voice or the emoji picker, have nothing to style, just as in Discord when those are closed. Remote imports, images and fonts are downloaded once over https and embedded; a theme is marked “imports missing” when one could not be downloaded.</p>
  </>;
}

function ThemeCard({ theme }) {
  const { action, toast } = useApp(); const menu = useMenu(); const confirm = useConfirm();
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [options, setOptions] = useState(false);
  const [type, tone] = themeType(theme);
  const r = theme.report;
  async function reload() { setBusy(true); try { await action('reloadTheme', { id: theme.id }, `${theme.name} reloaded`); } catch {} finally { setBusy(false); } }
  async function remove() { if (await confirm({ title: `Remove ${theme.name}?`, body: theme.active ? 'This theme is active. Deylan switches back to Deylan Default.' : 'The theme file is deleted from Deylan’s themes folder.', confirmLabel: 'Remove theme', danger: true })) action('removeTheme', { id: theme.id }, 'Theme removed').catch(() => {}); }
  const items = () => [
    theme.kind === 'imported' && { label: options ? 'Hide theme options' : 'Theme options', icon: 'sliders', onSelect: () => setOptions(o => !o) },
    { label: open ? 'Hide details' : 'View details', icon: 'info', onSelect: () => setOpen(o => !o) },
    theme.kind === 'imported' && { label: 'Reload', icon: 'refresh', hint: theme.sourceURL ? 'Downloads again' : 'From file', onSelect: reload },
    theme.sourceURL && { label: 'Copy source link', icon: 'link', onSelect: () => action('copyText', { text: theme.sourceURL }, 'Copied').catch(() => {}) },
    theme.kind === 'imported' && { separator: true },
    theme.kind === 'imported' && { label: 'Remove theme', icon: 'trash', danger: true, onSelect: remove },
  ];
  return <section className={'deylan-theme-card ' + (theme.active ? 'active' : '')} aria-label={theme.name}>
    <div className="card-main">
      <span className="theme-swatch"><ThemeSwatch theme={theme}/></span>
      <div className="card-text">
        <div className="card-title">{theme.name}<Badge tone={tone}>{type}</Badge>{theme.active && <Badge tone="success">Active</Badge>}</div>
        <div className="card-meta">{[theme.author && `by ${theme.author}`, theme.version && `v${theme.version}`, theme.fileName].filter(Boolean).join(' · ')}</div>
        {theme.description && <div className="card-description">{theme.description}</div>}
      </div>
      {busy && <span className="spinner" aria-label="Working"/>}
      {theme.kind === 'imported' && <IconButton icon="sliders" label={`${theme.name} theme options`} active={options} aria-expanded={options} onClick={() => setOptions(o => !o)}/>}
      <IconButton icon="moreVertical" label={`${theme.name} options`} onClick={e => menu.open(e.currentTarget, items().filter(Boolean), { label: `${theme.name} options`, align: 'end' })}/>
      <Switch label={`Use ${theme.name}`} checked={theme.active} onChange={on => action('setTheme', { id: on ? theme.id : 'deylan-default' }).catch(() => {})}/>
    </div>
    {theme.lastError && <div className="card-error"><Notice tone="danger">This theme was turned off: {theme.lastError}</Notice></div>}
    {themeProblems(theme).length > 0 && <div className="card-error"><Notice tone="warning">{themeProblems(theme).length} image, font or import {themeProblems(theme).length === 1 ? 'file' : 'files'} could not be loaded: {themeProblems(theme)[0].reason} Fix the link in the theme and choose Reload.</Notice></div>}
    {options && <div className="card-options"><ThemeOptions theme={theme}/></div>}
    {open && <div className="card-details">
      <dl>
        {theme.website && <><dt>Website</dt><dd>{theme.website}</dd></>}
        {theme.source && <><dt>Source</dt><dd>{theme.source}</dd></>}
        {theme.sourceURL && <><dt>Installed from</dt><dd>{theme.sourceURL}</dd></>}
        {r && <><dt>Rules</dt><dd>{r.rules} applied as written{r.upgraded ? ` · ${r.upgraded} class name${r.upgraded === 1 ? '' : 's'} upgraded from older Discord builds` : ''}</dd>
          {theme.format !== 'native' && r.discordClasses !== undefined && <><dt>Discord classes</dt><dd>{r.matched} of {r.discordClasses} present in Deylan{r.unmatched ? ` · ${r.unmatched} belong to Discord features Deylan does not have` : ''}</dd></>}
          <dt>Imports</dt><dd>{r.imports.length} downloaded{r.importsFailed.length ? ` · ${r.importsFailed.length} failed` : ''}</dd>
          <dt>Assets</dt><dd>{r.assets} embedded{r.assetsBlocked.length ? ` · ${r.assetsBlocked.length} blocked` : ''}</dd></>}
      </dl>
      {r?.importsFailed.length > 0 && <><p className="settings-detail-heading">Imports that failed</p><ul>{r.importsFailed.map((f, i) => <li key={i}>{f.url} — {f.reason}</li>)}</ul></>}
      {r?.assetsBlocked.length > 0 && <><p className="settings-detail-heading">Blocked assets</p><ul>{r.assetsBlocked.slice(0, 8).map((f, i) => <li key={i}>{f.url} — {f.reason}</li>)}</ul></>}
      {r?.unmatchedExamples?.length > 0 && <><p className="settings-detail-heading">Discord classes with no counterpart in Deylan</p><ul>{r.unmatchedExamples.map((s, i) => <li key={i}><code>{s}</code></li>)}</ul></>}
      {r?.warnings?.length > 0 && <><p className="settings-detail-heading">Warnings</p><ul>{r.warnings.map((w, i) => <li key={i}>Line {w.line}: {w.message}</li>)}</ul></>}
    </div>}
  </section>;
}

function CustomCSS() {
  const { state, action, toast } = useApp();
  const saved = state.themes.custom;
  const [source, setSource] = useState(saved.source || ''); const [live, setLive] = useState(true); const [busy, setBusy] = useState(false); const [previewProblem, setPreviewProblem] = useState(false);
  const gutter = useRef(); const timer = useRef();
  const result = useMemo(() => validateCSS(source), [source]);
  const dirty = source !== (saved.source || '');
  const lines = source.split('\n').length;
  const errorLines = new Set(result.errors.map(e => e.line));
  useEffect(() => {
    clearTimeout(timer.current);
    if (!live || !dirty || !result.ok) { if (!dirty || !live) restoreCustomCSS(); return; }
    timer.current = setTimeout(async () => setPreviewProblem(!(await previewCustomCSS(source))), 250);
    return () => clearTimeout(timer.current);
  }, [source, live, result.ok]);
  useEffect(() => () => { clearTimeout(timer.current); restoreCustomCSS(); }, []);
  async function save() { setBusy(true); try { const result = await action('setCustomCSS', { source, enabled: true }, 'Custom CSS saved'); reportProblems(toast, result?.problems, 'Custom CSS'); } catch {} finally { setBusy(false); } }
  return <>
    <SettingsRow title="Enable Custom CSS" description="Applied on top of the active theme. Changes preview live while you type; Save keeps them.">
      <Switch label="Enable Custom CSS" checked={saved.enabled} onChange={enabled => action('setCustomCSS', { enabled }).catch(() => {})}/>
    </SettingsRow>
    {saved.lastError && <Notice tone="danger">Custom CSS was turned off: {saved.lastError}</Notice>}
    <div className="css-editor">
      <div ref={gutter} className="gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => <div key={i} className={errorLines.has(i + 1) ? 'error-line' : undefined}>{i + 1}</div>)}</div>
      <textarea aria-label="Custom CSS" spellCheck={false} value={source} placeholder={':root {\n  --brand-500: #ff7a59;\n  --background-primary: #202225;\n}\n\n/* Discord classes and BetterDiscord snippets work as in Discord: */\n#app-mount .sidebar__5e434 {\n  border-top-left-radius: 16px;\n}'}
        onScroll={e => { if (gutter.current) gutter.current.scrollTop = e.target.scrollTop; }}
        onChange={e => setSource(e.target.value)}
        onKeyDown={e => { if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const el = e.target; const start = el.selectionStart; setSource(v => v.slice(0, start) + '  ' + v.slice(el.selectionEnd)); requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = start + 2; }); } if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (result.ok && dirty) save(); } }}/>
    </div>
    <div className={'css-status ' + (result.ok ? (previewProblem ? 'error' : 'ok') : 'error')} role="status">
      <Icon name={result.ok && !previewProblem ? 'check' : 'warning'} size={16}/>
      {!result.ok ? `${result.errors.length} error${result.errors.length > 1 ? 's' : ''} — fix before saving` : previewProblem ? 'This CSS hides the interface, so the preview was undone.' : `${result.ruleCount} rule${result.ruleCount === 1 ? '' : 's'} · valid${dirty ? ' · unsaved' : ''}`}
    </div>
    {(result.errors.length > 0 || result.warnings.length > 0) && <ul className="css-problems">{[...result.errors.map(e => ({ ...e, fatal: true })), ...result.warnings].slice(0, 12).map((p, i) => <li key={i} className={p.fatal ? 'fatal' : ''}>Line {p.line}: {p.message}</li>)}</ul>}
    <div className="button-row">
      <Button busy={busy} disabled={!dirty || !result.ok || previewProblem} onClick={save}>Save</Button>
      <Button variant="ghost" disabled={!dirty} onClick={() => setSource(saved.source || '')}>Revert</Button>
      <Button variant="ghost" disabled={!source} onClick={() => setSource('')}>Clear</Button>
      <span className="spacer"/>
      <label className="checkbox-row live-toggle"><Switch label="Live preview" checked={live} onChange={setLive}/>Live preview</label>
    </div>
    <p className="subtext css-help">@import and web images or fonts are downloaded and embedded when you save, so the live preview may not show them yet. Discord class names, variables and BetterDiscord snippets apply as they do in Discord. Custom CSS can never run scripts.</p>
  </>;
}
