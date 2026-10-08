import { Modal } from '../components/Modal.jsx';
import { Button } from '../components/Button.jsx';
import { useApp } from '../AppContext.js';
import { allCommands } from '../../core/commands.mjs';

const GROUP_ORDER = ['Coding', 'Roblox', 'Blender', 'Create', 'Team', 'Chat', 'Memory', 'Your commands'];

/** Every slash command with what it does and an example, grouped. */
export function CommandsPanel({ close, onUse }) {
  const { state, openSettings } = useApp();
  const commands = allCommands(state.settings.commands);
  const groups = GROUP_ORDER.map(group => [group, commands.filter(c => c.group === group)]).filter(([, list]) => list.length);
  return <Modal title="Commands" size="large" onClose={close} className="deylan-commands-modal" footer={<><Button variant="secondary" icon="plus" onClick={() => { close(); openSettings('Commands'); }}>Create your own command</Button><Button onClick={close}>Done</Button></>}>
    <p className="subtext">Type <kbd>/</kbd> at the start of a message to use one. <strong>Prompt</strong> commands send a ready-made request (what you type after the command fills it in); <strong>action</strong> commands do something right away. Type <kbd>@</kbd> to mention a project file.</p>
    {groups.map(([group, list]) => <section key={group} className="commands-group" aria-label={group}>
      <h3>{group}</h3>
      {list.map(c => <div key={c.name} className="command-row">
        <div className="command-text">
          <div className="command-title"><code>/{c.name}</code>{c.input && <span className="command-input">{c.input}</span>}<span className={'command-kind ' + c.kind}>{c.kind === 'action' ? 'action' : 'prompt'}</span></div>
          <p>{c.description}</p>
          {c.example && <small>Example: <code>{c.example}</code></small>}
        </div>
        <Button variant="secondary" size="sm" onClick={() => { onUse(c); close(); }}>Use</Button>
      </div>)}
    </section>)}
  </Modal>;
}
