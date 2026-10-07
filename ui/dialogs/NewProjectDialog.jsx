import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';

export function NewProjectDialog({ close, created }) {
  const { action } = useApp();
  const [name, setName] = useState(''); const [folder, setFolder] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event) { event.preventDefault(); setBusy(true); try { created(await action('createProject', { name, folder })); } catch {} finally { setBusy(false); } }
  return <Modal title="Create a project" label="New project" centered onClose={close} icon={<span className="dialog-glyph"><Icon name="folder" size={28}/></span>}>
    <p className="dialog-lead">A project is a folder on your computer plus its chats, instructions and connections.</p>
    <form onSubmit={submit}>
      <Field label="Project name">{id => <TextInput id={id} autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Fighters RNG" required maxLength={120}/>}</Field>
      <Field label="Project folder">{id => <div className="input-row"><TextInput id={id} readOnly value={folder} placeholder="Choose a folder on your computer"/><Button variant="secondary" onClick={async () => { try { const selected = await action('chooseFolder'); if (selected) setFolder(selected); } catch {} }}>Browse</Button></div>}</Field>
      <Button type="submit" full size="lg" busy={busy} disabled={!name.trim() || !folder}>Create project</Button>
    </form>
  </Modal>;
}
