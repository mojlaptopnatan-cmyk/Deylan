import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icon.jsx';
import { useFocusTrap } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { allCommands } from '../../core/commands.mjs';
import { GROUPS } from '../settings/SettingsLayer.jsx';
import { MemberAvatar } from '../team/MemberAvatar.jsx';
import { dc, layerRoot } from '../theme/discord.js';

const events = new EventTarget();
export const openQuickSwitcher = () => events.dispatchEvent(new Event('open'));
const CLASS_ICON = { Script: 'serverScript', LocalScript: 'localScript', ModuleScript: 'moduleScript' };

/** Ctrl+K: jump to any project, chat, script, member, setting or command. */
export function QuickSwitcher() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listener = () => setOpen(true); events.addEventListener('open', listener);
    const key = e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(o => !o); } };
    window.addEventListener('keydown', key);
    return () => { events.removeEventListener('open', listener); window.removeEventListener('keydown', key); };
  }, []);
  return open ? <Switcher close={() => setOpen(false)}/> : null;
}

function flatten(nodes, out = []) { for (const n of nodes || []) { if (n.file) out.push(n); flatten(n.children, out); } return out; }

const score = (text, query) => {
  const t = text.toLowerCase(); const q = query.toLowerCase().trim();
  if (!q) return 1;
  if (t.startsWith(q)) return 4;
  if (t.split(/[\s/._-]+/).some(w => w.startsWith(q))) return 3;
  if (t.includes(q)) return 2;
  // Letters in order ("shpsv" finds ShopService).
  let i = 0; for (const ch of t) if (ch === q[i]) i++;
  return i === q.length ? 1 : 0;
};

function Switcher({ close }) {
  const { state, nav, project, navigate, openProject, openChat, openSettings, setDraft, composer } = useApp();
  const [query, setQuery] = useState(''); const [active, setActive] = useState(0); const [scripts, setScripts] = useState([]);
  const ref = useRef(); useFocusTrap(ref);
  const projectId = project?.id || nav.projectId;
  useEffect(() => { if (projectId) api.call('studioSyncState', { projectId }).then(s => setScripts(s.active ? flatten(s.tree) : []), () => {}); }, [projectId]);
  const items = useMemo(() => {
    const list = [];
    for (const p of state.projects) list.push({ id: `p:${p.id}`, group: 'Projects', label: p.name, detail: p.folder, icon: 'folder', run: () => openProject(p.id) });
    for (const c of state.chats) list.push({ id: `c:${c.id}`, group: 'Chats', label: c.title, detail: c.projectId ? state.projects.find(p => p.id === c.projectId)?.name : 'Home', icon: 'chat', run: () => openChat(c) });
    for (const s of scripts) list.push({ id: `s:${s.path}`, group: 'Scripts', label: s.name, detail: s.path, icon: CLASS_ICON[s.kind] || 'code', run: () => navigate({ area: 'script', projectId, scriptPath: s.path, scriptFile: s.file, scriptClass: s.kind }) });
    for (const p of state.projects) for (const m of p.members || []) list.push({ id: `m:${p.id}:${m.id}`, group: 'Members', label: m.name, detail: `${m.role} · ${p.name}`, member: m, run: () => { openProject(p.id); setDraft(d => `${d.trim() ? d.replace(/\s*$/, ' ') : ''}@${m.name} `); setTimeout(() => composer.current?.focus(), 50); } });
    for (const [, sections] of GROUPS) for (const [name] of sections) list.push({ id: `set:${name}`, group: 'Settings', label: name, detail: 'Settings', icon: 'settings', run: () => openSettings(name) });
    for (const c of allCommands(state.settings.commands)) list.push({ id: `cmd:${c.name}`, group: 'Commands', label: `/${c.name}`, detail: c.description, icon: 'terminal', run: () => { setDraft(`/${c.name} `); setTimeout(() => composer.current?.focus(), 50); } });
    for (const [area, label, icon] of [['assets', 'Asset library', 'image'], ['agents', 'Agents', 'bot'], ['connections', 'MCP & integrations', 'plug'], ...(projectId ? [['tasks', 'Task board', 'hash'], ['history', 'History', 'clock'], ['reviews', 'Reviews', 'shieldCheck']] : [])]) list.push({ id: `area:${area}`, group: 'Go to', label, icon, run: () => navigate({ area, ...(projectId ? { projectId } : {}) }) });
    return list;
  }, [state, scripts, projectId]);
  const results = useMemo(() => {
    const ranked = items.map(item => ({ item, s: Math.max(score(item.label, query), score(item.detail || '', query) - 1) })).filter(x => x.s > 0);
    ranked.sort((a, b) => b.s - a.s);
    return ranked.slice(0, query.trim() ? 40 : 14).map(x => x.item);
  }, [items, query]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => { ref.current?.querySelector('.qs-item.active')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const choose = item => { close(); item.run(); };
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(results.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); choose(results[active]); }
  };
  let lastGroup = null;
  return createPortal(<div className={dc('backdrop') + ' deylan-backdrop'} onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section ref={ref} className="deylan-quick-switcher" role="dialog" aria-label="Quick switcher" onKeyDown={key}>
      <input autoFocus aria-label="Where would you like to go?" placeholder="Where would you like to go?" value={query} onChange={e => setQuery(e.target.value)}/>
      <div className="qs-results" role="listbox" aria-label="Results">
        {results.map((item, i) => { const header = item.group !== lastGroup ? item.group : null; lastGroup = item.group; return <div key={item.id}>
          {header && <h3>{header}</h3>}
          <button type="button" role="option" aria-selected={i === active} className={'qs-item' + (i === active ? ' active' : '')} onMouseEnter={() => setActive(i)} onClick={() => choose(item)}>
            {item.member ? <MemberAvatar member={item.member} size={20}/> : <Icon name={item.icon} size={16}/>}<span className="qs-label">{item.label}</span>{item.detail && <span className="qs-detail">{item.detail}</span>}
          </button>
        </div>; })}
        {!results.length && <p className="qs-empty">Nothing matches “{query}”.</p>}
      </div>
      <footer><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>Esc</kbd> to close</footer>
    </section>
  </div>, layerRoot());
}
