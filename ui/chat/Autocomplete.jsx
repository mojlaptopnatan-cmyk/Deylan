import { useEffect, useRef } from 'react';
import { Icon } from '../components/Icon.jsx';
import { MemberAvatar } from '../team/MemberAvatar.jsx';

/** Suggestions above the composer (Discord's autocomplete): @files and /commands. */
export function Autocomplete({ title, items, active, onPick, onHover, empty }) {
  const list = useRef();
  useEffect(() => { list.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return <div className="deylan-autocomplete" role="listbox" aria-label={title}>
    <header>{title}</header>
    <div ref={list} className="list">
      {items.length ? items.map((item, i) => <button key={item.id} type="button" role="option" aria-selected={i === active} className={'option' + (i === active ? ' active' : '')}
        onMouseDown={e => { e.preventDefault(); onPick(item); }} onMouseEnter={() => onHover(i)}>
        {item.member ? <MemberAvatar member={item.member} size={20}/> : item.icon && <Icon name={item.icon} size={16}/>}<span className="label">{item.label}</span>{item.detail && <span className="detail">{item.detail}</span>}
      </button>) : <p className="empty">{empty}</p>}
    </div>
  </div>;
}

/** Ranks `items` for `query`: names that start with it first, then contains, by length. */
export function rank(items, query, key = x => x) {
  const q = query.toLowerCase(); if (!q) return items.slice(0, 50);
  return items.map(item => { const value = key(item).toLowerCase(); const base = value.split('/').pop(); const score = base.startsWith(q) ? 0 : value.startsWith(q) ? 1 : base.includes(q) ? 2 : value.includes(q) ? 3 : -1; return { item, score, length: value.length }; })
    .filter(x => x.score >= 0).sort((a, b) => a.score - b.score || a.length - b.length).slice(0, 50).map(x => x.item);
}

// Files dropped anywhere on the conversation reach the composer through this.
export const composerDrops = new EventTarget();
