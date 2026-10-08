// Desktop notifications: tell the user when a long task finishes or needs an
// approval while Deylan is in the background. The window owner decides how a
// notification is shown (Electron's Notification on Windows).

const LONG_RUN = 20000;
const excerpt = text => { const clean = String(text || '').replace(/```[\s\S]*?```/g, '[code]').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim(); return clean.length > 140 ? clean.slice(0, 139) + '…' : clean; };

export class RunNotifier {
  /** `show({ title, body, chatId })`; `focused()` is true while the window has focus. */
  constructor({ store, focused, show, now = Date.now }) { Object.assign(this, { store, focused, show, now }); this.started = new Map(); }
  handle(event) {
    if (event.type === 'run-start' && !this.started.has(event.chatId)) this.started.set(event.chatId, this.now());
    if (event.type === 'run-end') {
      const started = this.started.get(event.chatId); this.started.delete(event.chatId);
      if (started === undefined || !this.enabled() || this.focused()) return;
      const chat = this.store.data.chats.find(c => c.id === event.chatId); if (!chat) return;
      const team = Boolean(chat.orchestration && chat.orchestration.startedAt >= started);
      // Scheduled tasks always report back; they ran without anyone watching.
      if (this.now() - started < LONG_RUN && !team && !chat.scheduleId) return;
      const last = chat.messages.at(-1);
      const failed = last?.role === 'notice';
      this.show({ title: `${failed ? 'Task stopped' : chat.scheduleId ? 'Scheduled task done' : team ? 'Dev Mode finished' : 'Reply ready'} · ${chat.title}`, body: excerpt(last?.text) || (failed ? 'The task did not finish.' : 'Deylan finished the task.'), chatId: chat.id });
    }
    if (event.type === 'permission' && this.enabled() && !this.focused()) {
      const chat = this.store.data.chats.find(c => this.started.has(c.id) && (c.projectId || null) === (event.projectId || null));
      this.show({ title: `Approval needed · ${event.label}`, body: chat ? `“${chat.title}” is waiting for you to allow or deny an action.` : 'A task is waiting for you to allow or deny an action.', chatId: chat?.id || null, urgent: true });
    }
  }
  enabled() { return this.store.data.settings.notifications !== false; }
}
