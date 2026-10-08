import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';
import { searchChats } from '../lib/search.js';
import { timestamp } from '../lib/format.js';
import { placeFloating } from '../components/floating.js';
import { layerRoot } from '../theme/discord.js';

/** Header search over every chat (Ctrl F): results open the chat at that message. */
export const SearchBox = forwardRef(function SearchBox(_, inputRef) {
  const { state, navigate } = useApp();
  const [query, setQuery] = useState(''); const [open, setOpen] = useState(false); const [active, setActive] = useState(0);
  const [deferred, setDeferred] = useState('');
  const box = useRef(); const popout = useRef(); const [style, setStyle] = useState(null);
  // Search a moment after typing stops, so long histories never slow typing down.
  useEffect(() => { const timer = setTimeout(() => setDeferred(query), 120); return () => clearTimeout(timer); }, [query]);
  const results = useMemo(() => deferred.trim() ? searchChats(state.chats, deferred) : [], [deferred, state.chats]);
  const projects = useMemo(() => new Map(state.projects.map(p => [p.id, p.name])), [state.projects]);
  useEffect(() => setActive(0), [deferred]);
  useEffect(() => {
    if (!open || !query.trim()) return;
    const place = () => { const rect = box.current.getBoundingClientRect(); const width = Math.min(420, window.innerWidth - 16); const placed = placeFloating(rect, { width, height: popout.current?.offsetHeight || 300 }, { align: 'end', offset: 6 }); setStyle({ left: placed.left, top: placed.top, width }); };
    place(); window.addEventListener('resize', place); return () => window.removeEventListener('resize', place);
  }, [open, query, results.length]);
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!box.current?.contains(event.target) && !popout.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside, true); return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  useEffect(() => { popout.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  // /search from the composer.
  useEffect(() => { const listener = e => { setQuery(e.detail || ''); setOpen(true); inputRef?.current?.focus(); }; window.addEventListener('deylan-search', listener); return () => window.removeEventListener('deylan-search', listener); }, []);
  function choose(result) {
    if (!result) return;
    setOpen(false);
    navigate({ area: result.chat.projectId ? 'project' : 'home', ...(result.chat.projectId ? { projectId: result.chat.projectId } : {}), chatId: result.chat.id, focusMessage: result.message?.id || null });
  }
  function onKeyDown(event) {
    if (event.key === 'Escape') { event.preventDefault(); if (query) setQuery(''); else { setOpen(false); event.currentTarget.blur(); } }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(a => results.length ? (a + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length : 0); }
    else if (event.key === 'Enter') { event.preventDefault(); choose(results[active]); }
  }
  return <div ref={box} className={'deylan-search' + (query ? ' has-query' : '')}>
    <input ref={inputRef} type="search" role="combobox" aria-expanded={open && Boolean(query.trim())} aria-controls="deylan-search-results" aria-label="Search all chats" placeholder="Search" value={query} spellCheck={false}
      onChange={e => { setQuery(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}/>
    {query ? <button type="button" className="clear" aria-label="Clear search" onClick={() => { setQuery(''); inputRef?.current?.focus(); }}><Icon name="close" size={16}/></button> : <Icon name="search" size={16} className="glass"/>}
    {open && query.trim() && createPortal(<div ref={popout} id="deylan-search-results" role="listbox" aria-label="Search results" className="deylan-search-results" style={style || { left: -9999, top: -9999 }}>
      <header>{deferred !== query ? 'Searching…' : results.length ? `${results.length}${results.length === 60 ? '+' : ''} result${results.length === 1 ? '' : 's'}` : 'No results'}</header>
      <div className="list">
        {results.map((r, i) => <button key={`${r.chat.id}:${r.message?.id || 'title'}`} type="button" role="option" aria-selected={i === active} className={'result' + (i === active ? ' active' : '')} onMouseEnter={() => setActive(i)} onClick={() => choose(r)}>
          <span className="where"><Icon name={r.chat.projectId ? 'folder' : 'chat'} size={12}/>{r.chat.projectId ? `${projects.get(r.chat.projectId) || 'Project'} › ` : ''}{r.chat.title}<time>{timestamp(r.at)}</time></span>
          <span className="who">{r.message ? (r.message.role === 'user' ? 'You' : 'Deylan') : 'Chat title'}</span>
          <span className="text">{r.excerpt[0]}<mark>{r.excerpt[1]}</mark>{r.excerpt[2]}</span>
        </button>)}
      </div>
    </div>, layerRoot())}
  </div>;
});
