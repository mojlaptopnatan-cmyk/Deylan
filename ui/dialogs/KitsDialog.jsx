import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { Badge } from '../components/Display.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';

const events = new EventTarget();
export const openKits = () => events.dispatchEvent(new Event('open'));
const ICONS = { obby: '🧗', tycoon: '🏭', simulator: '💪', arena: '⚔️', 'tower-defense': '🏰' };

/** Starter kits: pick a game type, install it into Studio or the project. */
export function KitsDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => { const listener = () => setOpen(true); events.addEventListener('open', listener); return () => events.removeEventListener('open', listener); }, []);
  return open ? <Kits close={() => setOpen(false)}/> : null;
}

function Kits({ close }) {
  const { state, project, action, safely, setDraft, composer, openSettings } = useApp();
  const [kits, setKits] = useState(null); const [chosen, setChosen] = useState(null); const [result, setResult] = useState(null); const [busy, setBusy] = useState(false);
  const studio = state.connections.roblox?.status === 'connected';
  const [target, setTarget] = useState(studio ? 'studio' : 'project'); const [team, setTeam] = useState(true);
  useEffect(() => { api.call('kits').then(setKits, () => setKits([])); }, []);
  const kit = kits?.find(k => k.id === chosen);
  const install = () => { setBusy(true); safely(action('installKit', { kitId: kit.id, projectId: project?.id, target, addTeam: team && Boolean(project) }).then(setResult).finally(() => setBusy(false))); };
  const ask = () => { setDraft(`@everyone We just installed the ${result.kit.name} starter kit. Look through it, tell me how it works in a few lines, then suggest the first three improvements for our game.`); close(); setTimeout(() => composer.current?.focus(), 0); };
  if (result) return <Modal title={`${result.kit.name} installed`} onClose={close} className="deylan-kits" footer={<><Button variant="ghost" onClick={close}>Done</Button>{project && <Button onClick={ask}>Ask the team to continue</Button>}</>}>
    <p>{result.target === 'studio' ? `Created ${result.created?.length || 0} scripts in Roblox Studio${result.replaced?.length ? ` (older copies of ${result.replaced.join(', ')} moved to ServerStorage.DeylanBackup)` : ''}. Press Play to try it.` : `Wrote ${result.written.length} files into the project as a Rojo layout (src/).`}</p>
    {result.team?.length > 0 && <p>New members: {result.team.join(', ')}.</p>}
    {result.teamError && <p className="subtext">{result.teamError}</p>}
    <p className="subtext">Tests are in .deylan/tests; Deylan runs them with Roblox Studio. {result.kit.next}</p>
  </Modal>;
  return <Modal title="Starter kits" size="lg" onClose={close} className="deylan-kits" footer={kit ? <><Button variant="ghost" onClick={() => setChosen(null)}>Back</Button><Button disabled={busy || kit.locked || (target === 'project' && !project)} onClick={install}>{busy ? 'Installing…' : `Install ${kit.name}`}</Button></> : null}>
    {!kits ? <p className="subtext">Loading…</p> : !kit ? <>
      <p className="lead">Start from a working game. Each kit builds its map from code, keeps the rules in tested modules, and saves player progress safely. Your team can take it from there.</p>
      {kits.some(k => k.locked) && <div className="kits-pro"><Badge tone="accent">Pro</Badge><span>Starter kits are part of Deylan Pro.</span><Button size="sm" variant="secondary" onClick={() => { close(); openSettings('Deylan Pro'); }}>See Deylan Pro</Button></div>}
      <div className="kit-grid">{kits.map(k => <button key={k.id} type="button" className="kit-card" onClick={() => setChosen(k.id)} aria-label={`${k.name} kit`}>
        <span className="kit-icon" aria-hidden="true">{ICONS[k.id]}</span><strong>{k.name}{k.locked && <Badge tone="accent">Pro</Badge>}</strong><span>{k.description}</span>
      </button>)}</div>
    </> : <div className="kit-detail">
      <div className="kit-head"><span className="kit-icon" aria-hidden="true">{ICONS[kit.id]}</span><div><h3>{kit.name}</h3><p>{kit.description}</p></div></div>
      <ul className="kit-features">{kit.features.map(f => <li key={f}><Icon name="check" size={16}/>{f}</li>)}</ul>
      <details className="kit-files"><summary>{kit.files.length} scripts and modules · {kit.tests.length} test{kit.tests.length === 1 ? '' : 's'}</summary><ul>{kit.files.map(f => <li key={f}><code>{f}</code></li>)}</ul></details>
      <fieldset className="kit-target"><legend>Install into</legend>
        <label><input type="radio" name="kit-target" checked={target === 'studio'} disabled={!studio} onChange={() => setTarget('studio')}/><span><strong>Roblox Studio</strong><small>{studio ? 'Creates the scripts in the open place (one undo step).' : 'Connect Roblox Studio in Connections first.'}</small></span></label>
        <label><input type="radio" name="kit-target" checked={target === 'project'} disabled={!project} onChange={() => setTarget('project')}/><span><strong>Project folder (Rojo)</strong><small>{project ? `Writes src/ into ${project.name}.` : 'Open a project first.'}</small></span></label>
      </fieldset>
      {project && <label className="kit-team"><input type="checkbox" checked={team} onChange={e => setTeam(e.target.checked)}/><span>Also add the matching team of members</span></label>}
    </div>}
  </Modal>;
}
