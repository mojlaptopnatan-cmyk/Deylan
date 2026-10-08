import { newId } from './store.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';

export const CATEGORIES = {
  read_project: 'Read project files', write_project: 'Create or edit project files',
  outside_project: 'Access outside the project', delete: 'Delete files or objects',
  command: 'Run a command', install: 'Install software', admin: 'Administrator action',
  credentials: 'Access credential files', network: 'Send a network request',
  computer: 'Control the computer', screenshot: 'Capture the desktop', external_tool: 'Run an MCP tool',
  publish: 'Upload or publish to Roblox, or change live game data',
};
export const ALWAYS_ASK = new Set(['outside_project', 'delete', 'command', 'install', 'admin', 'credentials', 'computer', 'external_tool', 'publish']);
export class Permissions {
  constructor(store, emit) { this.store = store; this.emit = emit; this.pending = new Map(); this.session = new Set(); this.autoApprove = false; this.activity = new AsyncLocalStorage(); this.expiry = 300000; }
  withActivity(callback, operation) { return this.activity.run(callback, operation); }
  setAutoApprove(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Invalid approval mode.');
    this.autoApprove = enabled;
    if (enabled) for (const id of [...this.pending.keys()]) this.respond(id, 'once');
    this.emit({ type:'approval-mode', enabled }); return {enabled};
  }
  policy(projectId, category) {
    return (projectId && this.store.project(projectId).policies?.[category]) || this.store.data.settings.policies?.[category] || 'ask';
  }
  async request(projectId, category, details, signal) {
    if (!Object.hasOwn(CATEGORIES, category)) throw new Error('Unknown permission category.');
    signal?.throwIfAborted();
    if (this.autoApprove) { this.emit({type:'action-auto-approved',category,projectId}); return; }
    const key = `${projectId || 'global'}:${category}`;
    if (!ALWAYS_ASK.has(category) && (this.policy(projectId, category) === 'allow' || this.session.has(key))) return;
    if (this.policy(projectId, category) === 'deny') throw new Error(`Permission denied: ${CATEGORIES[category]}.`);
    const id = newId();
    this.activity.getStore()?.(`Waiting for approval · ${CATEGORIES[category]}`, 'approval');
    await new Promise((resolve, reject) => {
      const abort = () => { this.pending.delete(id); clearTimeout(timer); reject(new Error('Action cancelled.')); this.emit({ type: 'permission-closed', id }); };
      const timer = setTimeout(() => { this.pending.delete(id); signal?.removeEventListener('abort', abort); reject(new Error('Approval expired. No action was taken.')); this.emit({ type: 'permission-closed', id }); }, this.expiry);
      this.pending.set(id, { projectId, category, key, resolve, reject, timer, signal, abort });
      signal?.addEventListener('abort', abort, { once: true });
      this.emit({ type: 'permission', id, projectId, category, label: CATEGORIES[category], details, alwaysAsk: ALWAYS_ASK.has(category) });
    });
    this.activity.getStore()?.(`Approved · ${CATEGORIES[category]}`, 'tool');
  }
  respond(id, choice) {
    const pending = this.pending.get(id);
    if (!pending) throw new Error('This approval is no longer active.');
    if (!['deny', 'once', 'session', 'project', 'always'].includes(choice)) throw new Error('Invalid approval choice.');
    if (ALWAYS_ASK.has(pending.category) && !['deny', 'once'].includes(choice)) throw new Error('This action requires approval every time.');
    if (choice === 'project' && !pending.projectId) throw new Error('Choose a project before saving project permissions.');
    clearTimeout(pending.timer); pending.signal?.removeEventListener('abort', pending.abort); this.pending.delete(id);
    if (choice === 'deny') pending.reject(new Error('The user denied this action.'));
    else {
      if (choice === 'session') this.session.add(pending.key);
      if (choice === 'project') { this.store.project(pending.projectId).policies[pending.category] = 'allow'; this.store.save(); }
      if (choice === 'always') { this.store.data.settings.policies[pending.category] = 'allow'; this.store.save(); }
      pending.resolve();
    }
    this.emit({ type: 'permission-closed', id });
  }
  close() { for (const id of [...this.pending.keys()]) this.respond(id, 'deny'); this.session.clear(); this.autoApprove = false; }
}
