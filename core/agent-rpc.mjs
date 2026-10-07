import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
export function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) { const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); killer.on('error', () => child.kill()); }
  else child.kill('SIGKILL');
}
export class AgentRPC extends EventEmitter {
  constructor(command, args, options, spawnFn = spawn) {
    super(); this.sequence = 0; this.pending = new Map(); this.closed = false; this.buffer = '';
    this.child = spawnFn(command, args, { ...options, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8'); this.child.stdout.on('data', chunk => this.read(chunk));
    this.child.stderr.resume(); this.child.stdin.on('error', () => {});
    this.child.on('error', () => this.fail(new Error('The official agent could not start. Reconnect the account to retry.')));
    this.child.on('close', () => this.fail(new Error('The official agent stopped. Reconnect the account to retry.')));
  }
  read(chunk) {
    this.buffer += chunk; if (this.buffer.length > 24_000_000) { this.close(); return; }
    let end;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1); let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.method && m.id !== undefined) {
        // Native tools cannot bypass Deylan's own permissions, including unexpected future tools.
        if (/requestApproval|approval/.test(m.method)) this.write({ id: m.id, result: { decision: 'decline' } });
        else if (m.method === 'item/tool/call') this.write({ id: m.id, result: { success: false, contentItems: [{ type: 'inputText', text: 'Use Deylan structured action requests; direct agent tools are disabled.' }] } });
        else this.write({ id: m.id, error: { code: -32601, message: 'This host does not support direct agent actions.' } });
      } else if (m.id !== undefined) {
        const p = this.pending.get(m.id); if (!p) continue; this.pending.delete(m.id); clearTimeout(p.timer);
        m.error ? p.reject(new Error(safeAgentError(m.error.message))) : p.resolve(m.result);
      } else if (m.method) this.emit('notification', m);
    }
  }
  write(message) { if (this.closed) throw new Error('Agent connection closed.'); this.child.stdin.write(JSON.stringify(message) + '\n'); }
  request(method, params = {}, timeout = 60000) {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error('Agent connection closed.')); return; }
      const id = ++this.sequence; const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('The official agent did not respond. Reconnect and try again.')); }, timeout);
      this.pending.set(id, { resolve, reject, timer }); try { this.write({ id, method, params }); } catch (e) { this.pending.delete(id); clearTimeout(timer); reject(e); }
    });
  }
  fail(error) { if (this.closed) return; this.closed = true; for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear(); this.emit('stopped'); }
  close() { stopChild(this.child); this.fail(new Error('Agent connection closed.')); }
}
export function safeAgentError(text) { return String(text || 'The provider request failed.').replace(/\b(?:sk-[\w-]+|eyJ[\w.-]{20,}|access_token[=:][^\s,]+|refresh_token[=:][^\s,]+)/g, '[credential removed]').slice(0, 1500); }
