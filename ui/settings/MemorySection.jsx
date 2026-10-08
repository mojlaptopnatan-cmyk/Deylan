import { useState } from 'react';
import { Button, IconButton } from '../components/Button.jsx';
import { EmptyState } from '../components/Display.jsx';
import { NativeSelect, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { timestamp } from '../lib/format.js';

/** Long-term memory: what Deylan remembers per project and personally, editable. */
export function MemorySection() {
  const { state, project, action, safely } = useApp();
  const [scope, setScope] = useState(project?.id || '');
  const [draft, setDraft] = useState(''); const [editing, setEditing] = useState(null); const [filter, setFilter] = useState('');
  const owner = scope ? state.projects.find(p => p.id === scope) : null;
  const list = (scope ? owner?.memories : state.settings.memories) || [];
  const shown = [...list].sort((a, b) => Boolean(b.pinned) - Boolean(a.pinned) || b.at - a.at).filter(m => !filter || m.text.toLowerCase().includes(filter.toLowerCase()));
  const projectId = scope || null;
  return <>
    <p className="lead">Facts Deylan keeps across chats: decisions, preferences and naming rules. Deylan saves them when you state or confirm something lasting, and every save shows in the chat. Memory is context, never permission.</p>
    <div className="deylan-memory-toolbar">
      <NativeSelect aria-label="Memory for" value={scope} onChange={e => { setScope(e.target.value); setEditing(null); }}>
        <option value="">Personal (chats outside projects)</option>
        {state.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </NativeSelect>
      {list.length > 6 && <TextInput aria-label="Filter memories" type="search" placeholder="Filter" value={filter} onChange={e => setFilter(e.target.value)}/>}
    </div>
    <form className="input-row" onSubmit={e => { e.preventDefault(); if (!draft.trim()) return; safely(action('addMemory', { projectId, text: draft }, 'Remembered').then(() => setDraft(''))); }}>
      <TextInput aria-label="New memory" placeholder={scope ? 'e.g. Currency is called Gems, never Coins' : 'e.g. I prefer short answers with code first'} value={draft} onChange={e => setDraft(e.target.value)}/>
      <Button type="submit" disabled={!draft.trim()}>Remember</Button>
    </form>
    {!list.length ? <EmptyState icon="brain" title="Nothing remembered yet">Tell Deylan something lasting, like “we always use Luau type annotations”, or add it here.</EmptyState>
      : <ul className="deylan-memory-list" aria-label="Memories">{shown.map(m => <li key={m.id} className={m.pinned ? 'pinned' : ''}>
        {editing?.id === m.id
          ? <form className="input-row" onSubmit={e => { e.preventDefault(); safely(action('updateMemory', { projectId, id: m.id, text: editing.text }).then(() => setEditing(null))); }}>
              <TextInput aria-label="Edit memory" autoFocus value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })} onKeyDown={e => e.key === 'Escape' && setEditing(null)}/>
              <Button type="submit" size="sm">Save</Button><Button variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
            </form>
          : <><div className="memory-text"><span>{m.text}</span><small>{m.source === 'deylan' ? 'Saved by Deylan' : 'Added by you'} · {timestamp(m.at)}</small></div>
            <span className="memory-actions">
              <IconButton icon={m.pinned ? 'check' : 'bolt'} size="sm" label={m.pinned ? 'Unpin' : 'Pin (always kept, listed first)'} active={m.pinned} onClick={() => safely(action('updateMemory', { projectId, id: m.id, pinned: !m.pinned }))}/>
              <IconButton icon="edit" size="sm" label="Edit memory" onClick={() => setEditing({ id: m.id, text: m.text })}/>
              <IconButton icon="trash" size="sm" label="Forget" danger onClick={() => safely(action('removeMemory', { projectId, id: m.id }, 'Forgotten'))}/>
            </span></>}
      </li>)}</ul>}
  </>;
}
