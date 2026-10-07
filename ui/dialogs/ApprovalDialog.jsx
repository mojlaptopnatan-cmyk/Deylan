import { useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';

/** Permission request from the backend. Choices map 1:1 to Permissions.respond. */
export function ApprovalDialog({ approval: a }) {
  const { action } = useApp(); const [busy, setBusy] = useState(false);
  async function respond(choice) { setBusy(true); try { await action('respondPermission', { id: a.id, choice }); } catch {} finally { setBusy(false); } }
  return <Modal title={a.label} label="Action approval" dismissible={false} className="approval" icon={<span className="dialog-glyph warning"><Icon name="shield" size={26}/></span>} centered
    footer={<>
      <Button variant="outline-danger" disabled={busy} onClick={() => respond('deny')}>Deny action</Button>
      <span className="spacer"/>
      {!a.alwaysAsk && <><Button variant="ghost" disabled={busy} onClick={() => respond('session')}>This session</Button>{a.projectId && <Button variant="ghost" disabled={busy} onClick={() => respond('project')}>This project</Button>}<Button variant="ghost" disabled={busy} onClick={() => respond('always')}>Always allow</Button></>}
      <Button disabled={busy} data-autofocus onClick={() => respond('once')}>Allow once</Button>
    </>}>
    <div className="approval-eyebrow">Deylan needs your permission</div>
    <p>{a.alwaysAsk ? 'Review the exact action. This permission is required every time.' : 'Choose how long to allow this kind of action.'}</p>
    <pre className="deylan-pre">{JSON.stringify(a.details, null, 2)}</pre>
    <Button variant="link" className="approve-all" disabled={busy} onClick={() => action('setAutoApprove', { enabled: true }).catch(() => {})}>Approve everything this session</Button>
  </Modal>;
}
