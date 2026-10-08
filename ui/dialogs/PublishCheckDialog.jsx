import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Badge } from '../components/Display.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';

const events = new EventTarget();
export const openPublishCheck = () => events.dispatchEvent(new Event('open'));
export const publishProgress = new EventTarget();
const TONE = { blocker: 'danger', warning: 'warning', info: 'subtle' };
const LABEL = { blocker: 'Blocker', warning: 'Warning', info: 'Tip' };

export function PublishCheckDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => { const listener = () => setOpen(true); events.addEventListener('open', listener); return () => events.removeEventListener('open', listener); }, []);
  return open ? <PublishCheck close={() => setOpen(false)}/> : null;
}

function PublishCheck({ close }) {
  const { state, project, action, safely, setDraft, composer, openSettings } = useApp();
  const [report, setReport] = useState(project?.lastPublishCheck || null); const [running, setRunning] = useState(false); const [step, setStep] = useState('');
  const studio = state.connections.roblox?.status === 'connected';
  useEffect(() => { const listener = e => setStep(e.detail); publishProgress.addEventListener('step', listener); return () => publishProgress.removeEventListener('step', listener); }, []);
  const run = () => { setRunning(true); setStep('Starting'); safely(action('publishCheck', { projectId: project?.id || null }).then(setReport).finally(() => setRunning(false))); };
  const fix = () => {
    const list = report.findings.filter(f => f.severity !== 'info').map(f => `- ${f.title}${f.where?.length ? ` (${f.where.slice(0, 3).join(', ')})` : ''}: ${f.fix}`);
    if (report.tests?.failed) list.push(`- ${report.tests.failed} saved test(s) fail`);
    if (report.playtest && !report.playtest.passed) list.push(`- The playtest shows errors: ${report.playtest.errors.slice(0, 3).join(' | ')}`);
    setDraft(`@everyone The publish check found these problems. Fix them, then run the publish check again:\n${list.join('\n')}`); close(); setTimeout(() => composer.current?.focus(), 0);
  };
  if (!state.pro.active) return <Modal title="Publish check" onClose={close}><p>Check security, saving, phone UI, performance, tests and a playtest before you publish. The publish check is part of Deylan Pro.</p><Button onClick={() => { close(); openSettings('Deylan Pro'); }}>See Deylan Pro</Button></Modal>;
  return <Modal title="Publish check" size="lg" onClose={close} className="deylan-publish-check" footer={<><Button variant="ghost" onClick={close}>Close</Button>{report && !report.ready && project && <Button variant="secondary" onClick={fix}>Ask the team to fix these</Button>}<Button disabled={running} onClick={run}>{running ? 'Checking…' : report ? 'Check again' : 'Run the check'}</Button></>}>
    <p className="lead">{studio ? 'Scans the open place in Roblox Studio (scripts, remotes, UI, parts), runs your saved tests and playtests for 10 seconds.' : project ? `Roblox Studio is not connected, so this scans the Luau files in ${project.name}. Connect Studio to also check UI, performance, tests and a playtest.` : 'Open a project or connect Roblox Studio first.'}</p>
    {running && <p className="check-step" role="status"><span className="spinner" aria-hidden="true"/>{step}…</p>}
    {report && !running && <>
      <div className={'check-verdict ' + (report.ready ? 'ready' : 'blocked')}><Icon name={report.ready ? 'check' : 'shield'} size={24}/><div><strong>{report.ready ? 'Ready to publish' : `${report.blockers} blocker${report.blockers === 1 ? '' : 's'} to fix first`}</strong><span>{report.scripts} scripts checked{report.remotes !== undefined ? ` · ${report.remotes} remotes` : ''}{report.tests ? ` · tests ${report.tests.passed ?? 0}/${report.tests.ran}` : ''}{report.playtest ? ` · playtest ${report.playtest.passed ? 'clean' : 'has errors'}` : ''} · {new Date(report.ranAt).toLocaleTimeString()}</span></div></div>
      {report.note && <p className="subtext">{report.note}</p>}
      <ul className="check-list">
        {report.tests?.failed > 0 && <li><Badge tone="danger">Blocker</Badge><div><strong>{report.tests.failed} saved test{report.tests.failed === 1 ? '' : 's'} fail</strong><span>{report.tests.results.map(r => `${r.name}: ${r.error || 'failed'}`).join(' · ')}</span></div></li>}
        {report.playtest && !report.playtest.passed && <li><Badge tone="danger">Blocker</Badge><div><strong>The playtest shows errors</strong><span>{report.playtest.errors.join(' · ')}</span></div></li>}
        {report.findings.map(f => <li key={f.id}><Badge tone={TONE[f.severity]}>{LABEL[f.severity]}</Badge><div><strong>{f.title}{f.count > 1 ? ` (${f.count})` : ''}</strong><span>{f.fix}</span>{f.where?.length > 0 && <code>{f.where.slice(0, 4).join(', ')}{f.where.length > 4 ? '…' : ''}</code>}</div><small>{f.area}</small></li>)}
        {!report.findings.length && !report.tests?.failed && report.playtest?.passed !== false && <li className="clean"><Icon name="check" size={18}/><div><strong>Nothing found</strong><span>Automatic checks cannot prove a game is fun or bug-free; play it on a phone before you publish.</span></div></li>}
      </ul>
    </>}
  </Modal>;
}
