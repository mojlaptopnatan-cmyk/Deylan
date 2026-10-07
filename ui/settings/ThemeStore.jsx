import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { Button } from '../components/Button.jsx';
import { Badge, Notice } from '../components/Display.jsx';
import { TextInput, NativeSelect } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { api, cleanError } from '../lib/api.js';

const SORTS = { popular: (a, b) => b.downloads - a.downloads, liked: (a, b) => b.likes - a.likes, recent: (a, b) => b.updated - a.updated, name: (a, b) => a.name.localeCompare(b.name) };
const PAGE = 24;
const count = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : String(n);

/** Browse and install themes from the BetterDiscord store. */
export function ThemeStore() {
  const { toast } = useApp();
  const [data, setData] = useState(null); const [error, setError] = useState(null); const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState(''); const [sort, setSort] = useState('popular'); const [tag, setTag] = useState(''); const [shown, setShown] = useState(PAGE);
  const load = refresh => { setLoading(true); setError(null); api.call('themeStore', { refresh }).then(setData, e => setError(cleanError(e))).finally(() => setLoading(false)); };
  useEffect(() => load(false), []);
  const tags = useMemo(() => [...new Set((data?.themes || []).flatMap(t => t.tags))].sort(), [data]);
  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.themes || []).filter(t => (!tag || t.tags.includes(tag)) && words.every(w => `${t.name} ${t.author} ${t.description} ${t.tags.join(' ')}`.toLowerCase().includes(w))).sort(SORTS[sort]);
  }, [data, query, sort, tag]);
  useEffect(() => setShown(PAGE), [query, sort, tag]);
  const updates = data ? data.themes.filter(t => data.installed[t.id] && data.installed[t.id].version !== t.version) : [];
  return <>
    <p className="lead">Themes from the BetterDiscord store, installed with one click. They are CSS only and apply as in Discord.</p>
    {updates.length > 0 && <Notice tone="info">{updates.length} installed theme{updates.length === 1 ? ' has an update' : 's have updates'}: {updates.map(t => t.name).join(', ')}.</Notice>}
    <div className="deylan-store-toolbar">
      <TextInput aria-label="Search themes" type="search" placeholder="Search themes" value={query} onChange={e => setQuery(e.target.value)}/>
      <NativeSelect aria-label="Theme tag" value={tag} onChange={e => setTag(e.target.value)}><option value="">All tags</option>{tags.map(t => <option key={t} value={t}>{t}</option>)}</NativeSelect>
      <NativeSelect aria-label="Sort themes" value={sort} onChange={e => setSort(e.target.value)}><option value="popular">Most downloaded</option><option value="liked">Most liked</option><option value="recent">Recently updated</option><option value="name">Name</option></NativeSelect>
      <Button variant="ghost" size="sm" icon="refresh" busy={loading} onClick={() => load(true)}>Refresh</Button>
    </div>
    {error && <Notice tone="danger">The store could not be loaded: {error}</Notice>}
    {!data && !error && <p className="subtext">Loading the BetterDiscord store…</p>}
    {data && <>
      <p className="subtext">{results.length.toLocaleString()} theme{results.length === 1 ? '' : 's'}</p>
      <div className="deylan-store-grid">{results.slice(0, shown).map(theme => <StoreCard key={theme.id} theme={theme} installed={data.installed[theme.id]} onInstalled={(storeId, entry) => setData(d => ({ ...d, installed: { ...d.installed, [storeId]: entry } }))} toast={toast}/>)}</div>
      {shown < results.length && <div className="deylan-store-more"><Button variant="secondary" onClick={() => setShown(n => n + PAGE)}>Show more</Button></div>}
    </>}
  </>;
}

function StoreCard({ theme, installed, onInstalled, toast }) {
  const { action } = useApp();
  const [image, setImage] = useState(undefined); const [busy, setBusy] = useState(false); const ref = useRef();
  // Screenshots load as cards scroll into view.
  useEffect(() => {
    const el = ref.current; if (!el || image !== undefined) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { observer.disconnect(); api.call('themeStoreThumbnail', { id: theme.id }).then(r => setImage(r.url || null), () => setImage(null)); } }, { rootMargin: '300px' });
    observer.observe(el); return () => observer.disconnect();
  }, [theme.id]);
  const update = installed && installed.version !== theme.version;
  async function install(use) {
    setBusy(true);
    try {
      const result = await action('installStoreTheme', { id: theme.id });
      onInstalled(theme.id, { id: result.id, version: theme.version });
      if (use) await action('setTheme', { id: result.id });
      toast(`${update ? 'Updated' : 'Installed'} ${theme.name}.`, { tone: 'success', ...(use ? {} : { action: { label: 'Use now', run: () => action('setTheme', { id: result.id }).catch(() => {}) } }) });
    } catch {} finally { setBusy(false); }
  }
  return <article ref={ref} className="deylan-store-card" aria-label={theme.name}>
    <div className="thumb">{image ? <img src={image} alt={`${theme.name} screenshot`} loading="lazy"/> : <span className="placeholder"><Icon name="palette" size={28}/>{image === null ? 'No preview' : ''}</span>}</div>
    <div className="body">
      <div className="title"><strong>{theme.name}</strong>{theme.version && <small>v{theme.version}</small>}</div>
      <div className="author">by {theme.author || 'unknown'}</div>
      <p className="description">{theme.description}</p>
      <div className="tags">{theme.tags.slice(0, 4).map(t => <Badge key={t} tone="neutral">{t}</Badge>)}</div>
    </div>
    <footer>
      <span className="stats" title={`${theme.downloads.toLocaleString()} downloads · ${theme.likes.toLocaleString()} likes`}><Icon name="upload" size={13}/>{count(theme.downloads)}<Icon name="spark" size={13}/>{count(theme.likes)}</span>
      {installed && !update ? <Badge tone="success">Installed</Badge>
        : <span className="actions"><Button size="sm" variant={update ? 'primary' : 'secondary'} busy={busy} onClick={() => install(false)}>{update ? 'Update' : 'Install'}</Button>{!update && <Button size="sm" busy={busy} onClick={() => install(true)}>Use</Button>}</span>}
    </footer>
  </article>;
}
