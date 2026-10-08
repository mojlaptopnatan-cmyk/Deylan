import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { cleanSchedule, nextRun, describeRepeat } from '../core/scheduler.mjs';
import { RunNotifier } from '../core/notify.mjs';
import { fixture } from './helpers.mjs';

const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test('schedules validate and find their next run in local time', () => {
  const projects = [{ id: 'p1' }];
  assert.throws(() => cleanSchedule({ prompt: 'x', repeat: { type: 'daily', time: '09:00' } }, { projects }), /name/);
  assert.throws(() => cleanSchedule({ name: 'a', prompt: 'x', repeat: { type: 'daily', time: '9am' } }, { projects }), /09:00/);
  assert.throws(() => cleanSchedule({ name: 'a', prompt: 'x', repeat: { type: 'weekly', time: '09:00', days: [] } }, { projects }), /one day/);
  assert.throws(() => cleanSchedule({ name: 'a', prompt: 'x', projectId: 'gone', repeat: { type: 'hours', every: 2 } }, { projects }), /project/);
  assert.throws(() => cleanSchedule({ name: 'a', prompt: 'x', repeat: { type: 'hours', every: 0 } }, { projects }), /1 to 168/);
  const weekdays = cleanSchedule({ name: 'Nightly', prompt: '/playtest', projectId: 'p1', repeat: { type: 'weekly', time: '21:30', days: [5, 1, 3, 1] } }, { projects });
  assert.deepEqual(weekdays.repeat.days, [1, 3, 5]); assert.equal(weekdays.model, 'AUTO'); assert.equal(weekdays.chatMode, 'new');
  // Wednesday 7 Oct 2026, 22:00 → Friday 21:30; at 20:00 the same evening → today.
  assert.equal(nextRun(weekdays, local(2026, 10, 7, 22)), local(2026, 10, 9, 21, 30));
  assert.equal(nextRun(weekdays, local(2026, 10, 7, 20)), local(2026, 10, 7, 21, 30));
  const daily = cleanSchedule({ name: 'd', prompt: 'x', repeat: { type: 'daily', time: '09:00' } }, { projects });
  assert.equal(nextRun(daily, local(2026, 10, 7, 9)), local(2026, 10, 8, 9), 'a run exactly at its time moves to tomorrow');
  const hours = cleanSchedule({ name: 'h', prompt: 'x', repeat: { type: 'hours', every: 3 } }, { projects });
  assert.equal(nextRun(hours, 1000), 1000 + 3 * 3600000);
  assert.equal(nextRun({ ...hours, lastRun: 1000 }, 2000), 1000 + 3 * 3600000);
  const once = cleanSchedule({ name: 'o', prompt: 'x', repeat: { type: 'once', at: new Date(local(2026, 10, 9, 8)).toISOString() } }, { projects });
  assert.equal(nextRun(once, local(2026, 10, 8)), local(2026, 10, 9, 8));
  assert.equal(nextRun({ ...once, lastRun: 1 }, local(2026, 10, 8)), null, 'a one-time task does not repeat');
  assert.equal(cleanSchedule(once, { projects }).repeat.at, once.repeat.at, 'a saved one-time task saves again');
  assert.equal(describeRepeat(weekdays.repeat), 'Mon, Wed, Fri at 21:30');
  assert.equal(describeRepeat({ type: 'weekly', time: '08:00', days: [1, 2, 3, 4, 5] }), 'Weekdays at 08:00');
  assert.equal(describeRepeat(hours.repeat), 'Every 3 hours');
});

test('a scheduled task runs on time in its own chat, expands commands, and notifies', async t => {
  const f = await fixture(t);
  let now = local(2026, 10, 7, 8, 59);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), schedulerOptions: { now: () => now, tick: 3600000 } });
  await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456'); s.store.data.settings.models.openai = 'gpt-test';
  const prompts = [];
  s.providers.complete = async o => { prompts.push(JSON.stringify(o.messages)); return { text: 'All checks passed.', calls: [] }; };
  s.permissions.setAutoApprove(true);
  const events = []; s.on('event', e => events.push(e));
  const saved = await s.rpc('saveSchedule', { schedule: { name: 'Morning review', prompt: '/review Shop.lua', projectId: f.project.id, repeat: { type: 'daily', time: '09:00' }, model: 'openai:gpt-test' } });
  assert.equal(saved.nextRun, local(2026, 10, 7, 9));
  await assert.rejects(s.rpc('saveSchedule', { schedule: { name: 'x', prompt: 'y', repeat: { type: 'daily', time: '09:00' }, model: 'nope:model' } }), /model/i);

  s.scheduler.check(); assert.equal(prompts.length, 0, 'nothing runs before its time');
  now = local(2026, 10, 7, 9, 0, 10);
  s.scheduler.check(); await waitFor(() => s.scheduler.list()[0].lastStatus === 'done');
  const schedule = s.state().settings.schedules[0];
  const chat = s.store.data.chats.find(c => c.id === schedule.lastChatId);
  assert.equal(chat.projectId, f.project.id); assert.equal(chat.scheduleId, saved.id); assert.match(chat.title, /^⏰ Morning review · /);
  assert.equal(chat.model, 'openai:gpt-test');
  const sent = chat.messages.find(m => m.role === 'user').text;
  assert.match(sent, /Shop\.lua$/); assert.doesNotMatch(sent, /^\/review/, 'the /command expands like it does when typed');
  assert.equal(schedule.nextRun, local(2026, 10, 8, 9)); assert.equal(schedule.lastRun, now);
  assert.ok(events.some(e => e.type === 'schedules-updated'));

  // Scheduled runs always notify, even when quick.
  const shown = []; const notifier = new RunNotifier({ store: s.store, focused: () => false, show: n => shown.push(n), now: () => now });
  notifier.handle({ type: 'run-start', chatId: chat.id }); notifier.handle({ type: 'run-end', chatId: chat.id });
  assert.match(shown[0].title, /Scheduled task done · ⏰ Morning review/);

  // Run now, paused tasks don't run, and "same chat" keeps one chat.
  await s.rpc('saveSchedule', { schedule: { id: saved.id, chatMode: 'same' } });
  await s.rpc('runSchedule', { id: saved.id }); await waitFor(() => prompts.length === 2 && s.scheduler.running.size === 0);
  const sameChat = s.scheduler.list()[0].lastChatId; assert.equal(sameChat, chat.id, 'switching to one chat continues the last run');
  await s.rpc('runSchedule', { id: saved.id }); await waitFor(() => prompts.length === 3 && s.scheduler.running.size === 0);
  assert.equal(s.scheduler.list()[0].lastChatId, sameChat);
  assert.equal(s.store.data.chats.find(c => c.id === sameChat).messages.filter(m => m.role === 'user').length, 3);
  await s.rpc('saveSchedule', { schedule: { id: saved.id, enabled: false } });
  now = local(2026, 10, 9, 9, 30); s.scheduler.check(); await new Promise(r => setTimeout(r, 50));
  assert.equal(prompts.length, 3, 'a paused task does not run');
  assert.equal(s.scheduler.list()[0].nextRun, null);

  // Removing the project pauses its tasks; removing a task keeps its chats.
  await s.rpc('saveSchedule', { schedule: { id: saved.id, enabled: true } });
  await s.rpc('removeProject', { id: f.project.id });
  assert.equal(s.scheduler.list()[0].enabled, false); assert.match(s.scheduler.list()[0].lastError, /project/);
  await s.rpc('removeSchedule', { id: saved.id }); assert.deepEqual(s.state().settings.schedules, []);
  assert.ok(s.store.data.chats.some(c => c.id === sameChat));
});

test('a run missed while Deylan was closed happens once at the next start', async t => {
  const f = await fixture(t);
  f.store.data.settings.schedules = [{ id: 's1', name: 'Nightly', prompt: 'Check the build.', projectId: null, repeat: { type: 'daily', time: '02:00', days: [0, 1, 2, 3, 4, 5, 6] }, chatMode: 'new', model: 'openai:gpt-test', enabled: true, nextRun: local(2026, 10, 5, 2) }];
  f.store.flush();
  const now = local(2026, 10, 7, 10);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), schedulerOptions: { now: () => now, tick: 3600000 } });
  s.vault.set('openai', 'sk-test-openai-key-123456'); s.store.data.settings.models.openai = 'gpt-test';
  let calls = 0; s.providers.complete = async () => { calls++; return { text: 'ok', calls: [] }; };
  await s.start(); t.after(() => s.close());
  await waitFor(() => s.scheduler.list()[0].lastStatus === 'done');
  s.scheduler.check(); await new Promise(r => setTimeout(r, 50));
  assert.equal(calls, 1, 'two missed nights run once, not twice');
  assert.equal(s.scheduler.list()[0].nextRun, local(2026, 10, 8, 2));
});

async function waitFor(condition, ms = 3000) {
  const end = Date.now() + ms;
  while (!condition()) { if (Date.now() > end) throw new Error('Timed out waiting.'); await new Promise(r => setTimeout(r, 10)); }
}
