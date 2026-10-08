import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { Badge, EmptyState } from '../components/Display.jsx';
import { Button } from '../components/Button.jsx';
import { NativeSelect, Slider, Switch, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { dc } from '../theme/discord.js';

// Icon sets are shared between the sidebar (download, filter) and the page.
export const setsEvents = new EventTarget();
const svgURL = svg => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
const DEFAULT_STYLE = { color: '#ffd166', gradientTo: '#f77f00', outline: '#1e1f22', outlineWidth: 16, shadow: true, background: 'none', backgroundColor: '#5865f2', padding: 8 };

export function useIconSets() {
  const [sets, setSets] = useState(null);
  const load = () => api.call('iconSets').then(setSets, () => setSets([]));
  useEffect(() => { load(); const listener = () => load(); setsEvents.addEventListener('changed', listener); return () => setsEvents.removeEventListener('changed', listener); }, []);
  return sets;
}

/** Find an icon, style it, save it to a project or upload it to Roblox. */
export function AssetsView() {
  const { nav } = useApp();
  return nav.robloxSource ? <RobloxIconsView key={nav.robloxSource} source={nav.robloxSource}/> : <IconSetsView/>;
}

function IconSetsView() {
  const { state, nav, action, safely, openSettings, toast } = useApp(); const sets = useIconSets();
  const [query, setQuery] = useState(''); const [results, setResults] = useState(null); const [selected, setSelected] = useState(null);
  const installed = (sets || []).filter(s => s.installed && !s.locked);
  const filterKey = (nav.iconSets || []).join();
  useEffect(() => {
    if (!installed.length) { setResults(null); return; }
    const timer = setTimeout(() => api.call('searchIcons', { query, sets: nav.iconSets || [], limit: 240 }).then(setResults, () => setResults({ total: 0, items: [] })), 160);
    return () => clearTimeout(timer);
  }, [query, filterKey, installed.length]);
  return <section className={dc('chat') + ' deylan-chat-view deylan-assets'} aria-label="Asset library">
    <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name="image" size={22}/><h1>Asset library</h1>
      <div className="assets-search"><Icon name="search" size={16}/><input aria-label="Search icons" placeholder="Search icons: sword, coin, health potion, settings…" value={query} onChange={e => setQuery(e.target.value)}/></div>
    </header>
    <div className="assets-body">
      <ScrollArea variant="auto" className="assets-results">
        {!sets ? null : !installed.length ? <EmptyState icon="image" title="Download an icon set to start" action={sets.some(s => s.locked) && !state.pro.active ? <Button variant="secondary" onClick={() => openSettings('Deylan Pro')}>See Deylan Pro</Button> : null}>Pick a set on the left: Game Icons for weapons, items and skills; Fluent Emoji for colourful rewards; Lucide for menus and buttons.{!state.pro.active ? ' The free version includes Lucide.' : ''}</EmptyState>
          : <>
            <p className="assets-count">{results ? `${results.total.toLocaleString()} icon${results.total === 1 ? '' : 's'}${query ? ` for “${query}”` : ''}${results.total > results.items.length ? ` · showing ${results.items.length}` : ''}` : 'Searching…'}</p>
            <div className="icon-grid" role="listbox" aria-label="Icons">
              {results?.items.map(icon => <button key={icon.id} type="button" role="option" aria-selected={selected?.id === icon.id} aria-label={icon.name.replaceAll('-', ' ')} title={`${icon.name} · ${icon.set}`} className={'icon-cell' + (selected?.id === icon.id ? ' selected' : '')} onClick={() => setSelected(icon)}>
                <img src={svgURL(icon.svg)} alt=""/>
              </button>)}
            </div>
          </>}
      </ScrollArea>
      {selected && <IconEditor key={selected.id} icon={selected} sets={sets} close={() => setSelected(null)}/>}
    </div>
  </section>;
}

function IconEditor({ icon, sets, close }) {
  const { state, nav, action, safely, toast, openSettings } = useApp();
  const meta = sets?.find(s => s.id === icon.set); const mono = meta?.kind === 'mono';
  const [style, setStyle] = useState(() => ({ ...DEFAULT_STYLE, ...(mono ? {} : { outline: '#ffffff', gradientTo: null }) }));
  const [size, setSize] = useState(512); const [name, setName] = useState(icon.name);
  const [preview, setPreview] = useState(null); const [projectId, setProjectId] = useState(nav.projectId || state.projects[0]?.id || '');
  const [uploaded, setUploaded] = useState(null); const [busy, setBusy] = useState(false);
  const set = patch => setStyle(s => ({ ...s, ...patch }));
  useEffect(() => { const timer = setTimeout(() => api.call('renderIcon', { id: icon.id, style, size: 256 }).then(r => setPreview(r.url), () => {}), 120); return () => clearTimeout(timer); }, [JSON.stringify(style)]);
  const save = () => safely(action('saveIcon', { projectId, id: icon.id, style, size, path: `assets/icons/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png` }).then(r => toast(`Saved ${r.saved} (credit added to CREDITS.md)`, { tone: 'success' })));
  const upload = () => { setBusy(true); safely(action('uploadIcon', { id: icon.id, style, size, name }).then(setUploaded).finally(() => setBusy(false))); };
  const color = (label, key) => <label className="style-color"><span>{label}</span><input type="color" aria-label={label} value={style[key] || '#ffffff'} onChange={e => set({ [key]: e.target.value })}/></label>;
  return <aside className="icon-editor" aria-label="Icon editor">
    <header><strong>{icon.name.replaceAll('-', ' ')}</strong><button type="button" className="close" aria-label="Close editor" onClick={close}><Icon name="close" size={18}/></button></header>
    <div className="preview checker">{preview ? <img src={preview} alt={`Preview of ${icon.name}`}/> : <img src={svgURL(icon.svg)} alt=""/>}</div>
    <div className="editor-scroll">
      {mono && <>{color('Colour', 'color')}
        <div className="style-row"><Switch label="Gradient" checked={Boolean(style.gradientTo)} onChange={on => set({ gradientTo: on ? '#f77f00' : null })}/><span>Gradient</span>{style.gradientTo && <input type="color" aria-label="Gradient end" value={style.gradientTo} onChange={e => set({ gradientTo: e.target.value })}/>}</div></>}
      <div className="style-row"><Switch label="Outline" checked={Boolean(style.outline)} onChange={on => set({ outline: on ? '#1e1f22' : null })}/><span>Outline</span>{style.outline && <input type="color" aria-label="Outline colour" value={style.outline} onChange={e => set({ outline: e.target.value })}/>}</div>
      {style.outline && <div className="style-slider"><span>Outline width</span><Slider label="Outline width" value={style.outlineWidth} min={4} max={40} onChange={v => set({ outlineWidth: v })}/></div>}
      <div className="style-row"><Switch label="Shadow" checked={style.shadow} onChange={on => set({ shadow: on })}/><span>Shadow</span></div>
      <label className="style-select"><span>Background</span><NativeSelect aria-label="Background" value={style.background} onChange={e => set({ background: e.target.value })}><option value="none">None (transparent)</option><option value="circle">Circle</option><option value="rounded">Rounded square</option><option value="square">Square</option></NativeSelect></label>
      {style.background !== 'none' && color('Background colour', 'backgroundColor')}
      <div className="style-slider"><span>Padding</span><Slider label="Padding" value={style.padding} min={0} max={40} format={v => `${v}%`} onChange={v => set({ padding: v })}/></div>
      <label className="style-select"><span>Size</span><NativeSelect aria-label="Size" value={size} onChange={e => setSize(Number(e.target.value))}>{[128, 256, 512, 1024].map(v => <option key={v} value={v}>{v} × {v}</option>)}</NativeSelect></label>
      <label className="style-select"><span>Name</span><TextInput aria-label="Icon name" value={name} onChange={e => setName(e.target.value)}/></label>
      {state.projects.length > 0 && <label className="style-select"><span>Save into</span><NativeSelect aria-label="Save into project" value={projectId} onChange={e => setProjectId(e.target.value)}>{state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</NativeSelect></label>}
      <div className="editor-actions">
        <Button icon="download" disabled={!projectId} onClick={save}>Save to project</Button>
        {state.openCloud.connected ? <Button variant="secondary" icon="upload" disabled={busy} onClick={upload}>{busy ? 'Uploading…' : 'Upload to Roblox'}</Button>
          : <Button variant="ghost" onClick={() => state.pro.active ? toast('Add a Roblox Open Cloud API key in Connections → Roblox Open Cloud to upload.', { tone: 'info' }) : openSettings('Deylan Pro')}>Upload to Roblox…</Button>}
      </div>
      {uploaded && <div className="upload-result" role="status"><strong>Uploaded</strong><span>Decal {uploaded.decalId}{uploaded.imageId ? ` · Image ${uploaded.imageId}` : ''}</span><code>{uploaded.imageId ? `rbxassetid://${uploaded.imageId}` : `Decal ${uploaded.decalId}`}</code><button type="button" className="link-button" onClick={() => safely(api.call('copyText', { text: uploaded.imageId ? `rbxassetid://${uploaded.imageId}` : uploaded.decalId }))}>Copy</button></div>}
      <p className="credit">{meta?.credit}</p>
    </div>
  </aside>;
}

const SOURCE_TEXT = { ready: 'Ready-to-use UI icons already uploaded to Roblox: they go straight into an ImageLabel, no upload needed.', store: 'Free images shared by creators on the Creator Store, searched through Roblox Studio.', builtin: "Roblox's own UI images from the Roblox app on this computer. They can change in Roblox updates." };

/** Icons that already live on Roblox: copy their ID and Luau, or insert them into Studio. */
function RobloxIconsView({ source }) {
  const { state, nav, action, safely, toast } = useApp();
  const [query, setQuery] = useState(source === 'store' ? 'icon' : ''); const [results, setResults] = useState(null); const [error, setError] = useState(null); const [selected, setSelected] = useState(null);
  useEffect(() => {
    setError(null);
    const timer = setTimeout(() => api.call('robloxIconSearch', { source, query, projectId: nav.projectId || null }).then(setResults, e => { setResults({ total: 0, items: [] }); setError(e.message.replace(/^Error: /, '')); }), source === 'store' ? 500 : 160);
    return () => clearTimeout(timer);
  }, [query, source]);
  const title = { ready: 'Ready on Roblox', store: 'Creator Store images', builtin: 'Roblox built-in' }[source];
  return <section className={dc('chat') + ' deylan-chat-view deylan-assets'} aria-label="Roblox icons">
    <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name="image" size={22}/><h1>{title}</h1>
      <div className="assets-search"><Icon name="search" size={16}/><input aria-label="Search Roblox icons" placeholder="Search: shop, coin, settings, arrow, heart…" value={query} onChange={e => setQuery(e.target.value)}/></div>
    </header>
    <div className="assets-body">
      <ScrollArea variant="auto" className="assets-results">
        <p className="assets-count">{SOURCE_TEXT[source]}</p>
        {error ? <EmptyState icon="image" title="Can't search here yet">{error}</EmptyState> : <>
          <p className="assets-count">{results ? `${results.total.toLocaleString()} result${results.total === 1 ? '' : 's'}${query ? ` for “${query}”` : ''}` : 'Searching…'}</p>
          <div className="icon-grid" role="listbox" aria-label="Roblox icons">
            {results?.items.map(icon => <button key={icon.id} type="button" role="option" aria-selected={selected?.id === icon.id} aria-label={icon.name.replaceAll('-', ' ')} title={icon.creator ? `${icon.name} · by ${icon.creator}` : icon.file || icon.name} className={'icon-cell' + (selected?.id === icon.id ? ' selected' : '')} onClick={() => setSelected(icon)}>
              {icon.svg ? <img src={svgURL(icon.svg)} alt=""/> : icon.preview ? <img src={icon.preview} alt=""/> : <span className="icon-name">{icon.name}</span>}
            </button>)}
          </div>
        </>}
      </ScrollArea>
      {selected && <RobloxIconPanel key={selected.id} icon={selected} close={() => setSelected(null)}/>}
    </div>
  </section>;
}

function RobloxIconPanel({ icon, close }) {
  const { state, nav, action, safely, toast } = useApp(); const [use, setUse] = useState(null); const [busy, setBusy] = useState(false);
  const studio = state.connections.roblox?.status === 'connected';
  useEffect(() => { api.call('robloxIconUse', { id: icon.id, projectId: nav.projectId || null }).then(setUse, e => toast(e.message, { tone: 'danger' })); }, [icon.id]);
  const copy = (text, what) => safely(api.call('copyText', { text }).then(() => toast(`${what} copied`, { tone: 'success' })));
  const insert = () => { setBusy(true); safely(action('robloxIconInsert', { id: icon.id, name: icon.name, projectId: nav.projectId || null }).then(r => toast(`Inserted ${r.path}`, { tone: 'success' })).finally(() => setBusy(false))); };
  return <aside className="icon-editor" aria-label="Roblox icon">
    <header><strong>{icon.name.replaceAll('-', ' ')}</strong><button type="button" className="close" aria-label="Close" onClick={close}><Icon name="close" size={18}/></button></header>
    <div className="preview checker">{icon.svg ? <img src={svgURL(icon.svg)} alt={`Preview of ${icon.name}`}/> : icon.preview ? <img src={icon.preview} alt={`Preview of ${icon.name}`}/> : null}</div>
    <div className="editor-scroll">
      {icon.creator && <p className="credit">By {icon.creator} · decal {icon.decalId}</p>}
      {!use ? <p className="subtext">Loading…</p> : <>
        {use.image ? <label className="style-select"><span>Image</span><code className="roblox-id">{use.image}</code></label> : null}
        {use.rectSize?.[0] > 0 && <p className="credit">Spritesheet: offset {use.rectOffset.join(', ')} · size {use.rectSize.join(' × ')}</p>}
        {use.note && <p className="credit">{use.note}</p>}
        <div className="editor-actions">
          {studio ? <Button icon="plus" disabled={busy} onClick={insert}>{busy ? 'Inserting…' : 'Insert into Studio'}</Button> : <p className="subtext">Connect Roblox Studio to insert icons straight into your game.</p>}
          {use.image && <Button variant="secondary" onClick={() => copy(use.image, 'Image ID')}>Copy image ID</Button>}
          {use.snippet && <Button variant="secondary" onClick={() => copy(use.snippet, 'Luau')}>Copy Luau</Button>}
          {use.decalId && !use.image && <Button variant="secondary" onClick={() => copy(use.decalId, 'Decal ID')}>Copy decal ID</Button>}
        </div>
        {icon.id.startsWith('ready:') && <p className="credit">Lucide icons on Roblox by Latte Softworks (MIT) · Lucide (ISC)</p>}
      </>}
    </div>
  </aside>;
}
