import { spawn } from 'node:child_process';
import { newId } from './store.mjs';
import { commandSpec, runProcess } from './process.mjs';

export class Servers {
  constructor(emit = () => {}) { this.emit = emit; this.items = new Map(); }
  async start(executable, args, cwd) {
    const spec = commandSpec(executable, args); const id = newId();
    const child = spawn(spec.command, spec.args, { cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const item = { id, executable, args, cwd, child, pid: child.pid, status: 'starting', output: '' }; this.items.set(id, item);
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', e => { item.status = 'error'; reject(e); }); });
    item.status = 'running';
    const collect = chunk => { item.output = (item.output + chunk).slice(-20000); this.emit({ type: 'server-output', id, text: chunk.toString().slice(-1000) }); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('exit', code => { item.status = 'stopped'; item.exitCode = code; this.emit({ type: 'server-stopped', id, code }); });
    return { id, pid: child.pid, status: item.status };
  }
  list() { return [...this.items.values()].map(({ child, ...item }) => item); }
  async stop(id) {
    const item = this.items.get(id); if (!item) throw new Error('This server was not launched by Deylan.');
    if (item.status !== 'running') return { id, status: item.status };
    if (process.platform === 'win32') await runProcess('taskkill.exe', ['/pid', String(item.pid), '/t', '/f']);
    else item.child.kill('SIGTERM');
    item.status = 'stopped'; return { id, status: 'stopped' };
  }
  async close() { for (const item of this.items.values()) if (item.status === 'running') await this.stop(item.id); }
}
