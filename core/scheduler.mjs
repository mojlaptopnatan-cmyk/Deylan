// Scheduled tasks: prompts Deylan runs by itself on a schedule while it is
// open (a run missed while it was closed happens once at the next start).
// Each run goes into a new chat (or one chat that continues), follows the
// normal approval rules, and notifies when it finishes.
import { newId } from './store.mjs';
import { allCommands, parseCommand, expandCommand } from './commands.mjs';

const DAY = 86400000;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Checks a schedule from Settings and returns the stored form. */
export function cleanSchedule(input, { projects }) {
  if (!input || typeof input !== 'object') throw new Error('Invalid schedule.');
  const name = String(input.name || '').trim().slice(0, 80); if (!name) throw new Error('Give the scheduled task a name.');
  const prompt = String(input.prompt || '').trim(); if (!prompt || prompt.length > 8000) throw new Error('Write what Deylan should do (up to 8,000 characters).');
  const projectId = input.projectId || null; if (projectId && !projects.some(p => p.id === projectId)) throw new Error('That project no longer exists.');
  const r = input.repeat || {}; let repeat;
  if (r.type === 'daily' || r.type === 'weekly') {
    if (!TIME.test(r.time || '')) throw new Error('Choose a time like 09:00.');
    const days = r.type === 'weekly' ? [...new Set((r.days || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [0, 1, 2, 3, 4, 5, 6];
    if (!days.length) throw new Error('Choose at least one day.');
    repeat = { type: r.type, time: r.time, days };
  } else if (r.type === 'hours') {
    const every = Number(r.every); if (!Number.isInteger(every) || every < 1 || every > 168) throw new Error('Repeat every 1 to 168 hours.');
    repeat = { type: 'hours', every };
  } else if (r.type === 'once') {
    const at = typeof r.at === 'number' ? r.at : Date.parse(r.at); if (!Number.isFinite(at)) throw new Error('Choose a date and time.');
    repeat = { type: 'once', at };
  } else throw new Error('Choose how often it runs.');
  if (input.model !== undefined && input.model !== null && (typeof input.model !== 'string' || input.model.length > 250)) throw new Error('Invalid model.');
  return { id: input.id || newId(), name, prompt, projectId, repeat, chatMode: input.chatMode === 'same' ? 'same' : 'new', model: input.model || 'AUTO', enabled: input.enabled !== false };
}

/** The next run time after `after` (local time), or null when there is none. */
export function nextRun(schedule, after = Date.now()) {
  const r = schedule.repeat;
  if (r.type === 'once') return r.at > after && !schedule.lastRun ? r.at : null;
  if (r.type === 'hours') { const due = (schedule.lastRun || after) + r.every * 3600000; return due > after ? due : after + r.every * 3600000; }
  const [h, m] = r.time.split(':').map(Number);
  for (let i = 0; i <= 7; i++) {
    const d = new Date(after + i * DAY); d.setHours(h, m, 0, 0);
    if (d.getTime() > after && r.days.includes(d.getDay())) return d.getTime();
  }
  return null;
}

export { describeRepeat } from './schedule-format.mjs';

export class Scheduler {
  /** `run(schedule)` starts one run and returns the chat id. */
  constructor({ store, agent, emit, now = Date.now, tick = 30000 }) { Object.assign(this, { store, agent, emit, now, tick }); this.timer = null; this.running = new Set(); }
  list() { return this.store.data.settings.schedules ||= []; }
  start() {
    // Runs missed while Deylan was closed happen once now; the rest wait for their time.
    for (const s of this.list()) if (s.enabled && !s.nextRun) s.nextRun = nextRun(s, this.now());
    this.store.save(); this.check(); this.timer = setInterval(() => this.check(), this.tick); this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  check() {
    const now = this.now();
    for (const s of this.list()) if (s.enabled && s.nextRun && s.nextRun <= now && !this.running.has(s.id)) this.run(s).catch(() => {});
  }
  save(input) {
    const list = this.list(); const existing = input.id ? list.find(s => s.id === input.id) : null;
    const clean = cleanSchedule({ ...existing, ...input }, { projects: this.store.data.projects });
    const entry = { ...existing, ...clean, lastRun: existing?.lastRun || null, lastChatId: existing?.lastChatId || null, lastStatus: existing?.lastStatus || null };
    entry.nextRun = entry.enabled ? nextRun(entry, this.now()) : null;
    if (existing) Object.assign(existing, entry); else { if (list.length >= 50) throw new Error('You can have up to 50 scheduled tasks.'); list.push(entry); }
    this.store.save(); this.emit({ type: 'schedules-updated' }); return existing || entry;
  }
  remove(id) { const list = this.list(); const index = list.findIndex(s => s.id === id); if (index < 0) throw new Error('That scheduled task no longer exists.'); list.splice(index, 1); this.store.save(); this.emit({ type: 'schedules-updated' }); return { removed: true }; }
  async run(schedule) {
    if (this.running.has(schedule.id)) throw new Error('This task is already running.');
    this.running.add(schedule.id);
    const started = this.now();
    schedule.lastRun = started; delete schedule.lastError; schedule.nextRun = schedule.enabled ? nextRun(schedule, started) : null;
    if (schedule.repeat.type === 'once') schedule.enabled = false;
    try {
      let chat = schedule.chatMode === 'same' && schedule.lastChatId ? this.store.data.chats.find(c => c.id === schedule.lastChatId) : null;
      if (chat && this.agent.runs.has(chat.id)) throw new Error('Its chat is still busy from the last run.');
      if (!chat) {
        if (schedule.projectId && !this.store.data.projects.some(p => p.id === schedule.projectId)) throw new Error('Its project no longer exists.');
        chat = this.store.addChat(schedule.projectId || null);
        chat.title = schedule.chatMode === 'same' ? `⏰ ${schedule.name}` : `⏰ ${schedule.name} · ${new Date(started).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
        if (schedule.model && schedule.model !== chat.model) { chat.model = schedule.model; chat.effort = this.store.data.settings.modelEfforts?.[schedule.model] || 'default'; }
      }
      chat.scheduleId = schedule.id; schedule.lastChatId = chat.id; schedule.lastStatus = 'running'; this.store.save();
      this.emit({ type: 'schedules-updated' }); this.agent.changed(chat);
      // A /command in the prompt expands like it does when typed.
      const parsed = parseCommand(schedule.prompt, allCommands(this.store.data.settings.commands));
      const text = parsed?.command.kind === 'prompt' ? expandCommand(parsed.command, parsed.input) : schedule.prompt;
      await this.agent.send(chat.id, text);
      const last = chat.messages.at(-1);
      schedule.lastStatus = last?.role === 'notice' && !last.undoNote ? 'failed' : 'done';
      return chat.id;
    } catch (error) { schedule.lastStatus = 'failed'; schedule.lastError = error.message; throw error; }
    finally { this.running.delete(schedule.id); this.store.save(); this.emit({ type: 'schedules-updated' }); }
  }
}
