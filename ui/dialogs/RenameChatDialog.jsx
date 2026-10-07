import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';

export function RenameChatDialog({ chat, close, onSaved }) {
  const { action } = useApp(); const [title, setTitle] = useState(chat.title); const [busy, setBusy] = useState(false);
  async function save(event) { event?.preventDefault(); setBusy(true); try { await action('updateChat', { id: chat.id, title: title.trim() }); onSaved?.(); close(); } catch {} finally { setBusy(false); } }
  return <Modal title="Rename chat" onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button busy={busy} disabled={!title.trim()} onClick={save}>Save</Button></>}>
    <form onSubmit={save}><Field label="Chat name">{id => <TextInput id={id} autoFocus maxLength={120} value={title} onChange={e => setTitle(e.target.value)}/>}</Field></form>
  </Modal>;
}
