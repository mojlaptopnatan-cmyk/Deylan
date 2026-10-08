import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { renamePattern } from '../../core/export.mjs';

/** Renames several chats with one pattern: {n} numbers them, {title} keeps the old title. */
export function BulkRenameDialog({ chats, close, onSaved }) {
  const { action } = useApp(); const [pattern, setPattern] = useState('{title}'); const [busy, setBusy] = useState(false);
  let preview = null; let error = null;
  try { preview = chats.map((c, i) => [c.title, renamePattern(pattern, c.title, i)]); } catch (e) { error = e.message; }
  async function save(event) { event?.preventDefault(); if (error) return; setBusy(true); try { await action('updateChats', { ids: chats.map(c => c.id), renamePattern: pattern }, `${chats.length} chats renamed`); onSaved?.(); close(); } catch {} finally { setBusy(false); } }
  return <Modal title={`Rename ${chats.length} chats`} onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button busy={busy} disabled={Boolean(error)} onClick={save}>Rename</Button></>}>
    <form onSubmit={save}>
      <Field label="New names" description="{n} becomes 1, 2, 3… and {title} the current title. Example: Shop {n}, or {title} (old).">{id => <TextInput id={id} autoFocus maxLength={200} value={pattern} onChange={e => setPattern(e.target.value)}/>}</Field>
    </form>
    {error ? <p className="field-error" role="alert">{error}</p> : <ol className="deylan-rename-preview" aria-label="Preview">{preview.slice(0, 8).map(([before, after], i) => <li key={i}><span>{before}</span><span aria-hidden="true">→</span><strong>{after}</strong></li>)}{preview.length > 8 && <li className="more">and {preview.length - 8} more</li>}</ol>}
  </Modal>;
}
