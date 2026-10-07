import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';

/** Creates a chat category, or renames one when `category` is given. */
export function CategoryDialog({ category, projectId = null, close }) {
  const { action } = useApp(); const [name, setName] = useState(category?.name || ''); const [busy, setBusy] = useState(false);
  async function save(event) {
    event?.preventDefault(); if (!name.trim()) return; setBusy(true);
    try { await (category ? action('updateCategory', { id: category.id, name: name.trim() }) : action('createCategory', { name: name.trim(), projectId }, 'Category created')); close(); } catch {} finally { setBusy(false); }
  }
  return <Modal title={category ? 'Rename category' : 'Create category'} onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button busy={busy} disabled={!name.trim()} onClick={save}>{category ? 'Save' : 'Create category'}</Button></>}>
    <form onSubmit={save}><Field label="Category name">{id => <TextInput id={id} autoFocus maxLength={60} placeholder="New category" value={name} onChange={e => setName(e.target.value)}/>}</Field></form>
  </Modal>;
}
