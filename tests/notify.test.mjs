import test from 'node:test';
import assert from 'node:assert/strict';
import { RunNotifier } from '../core/notify.mjs';

test('notifies about long tasks and approvals only while Deylan is in the background', () => {
  let now = 0; let focused = false; const shown = [];
  const store = { data: { settings: {}, chats: [{ id: 'c', projectId: 'p', title: 'Fix saving', messages: [{ role: 'assistant', text: 'Saved **the** inventory.\n```lua\nprint(1)\n```' }] }] } };
  const n = new RunNotifier({ store, focused: () => focused, show: note => shown.push(note), now: () => now });
  n.handle({ type: 'run-start', chatId: 'c' }); now = 5000; n.handle({ type: 'run-end', chatId: 'c' });
  assert.equal(shown.length, 0, 'short replies stay quiet');
  n.handle({ type: 'run-start', chatId: 'c' }); now = 40000; n.handle({ type: 'run-end', chatId: 'c' });
  assert.deepEqual(shown.pop(), { title: 'Reply ready · Fix saving', body: 'Saved the inventory. [code]', chatId: 'c' });
  focused = true; n.handle({ type: 'run-start', chatId: 'c' }); now = 90000; n.handle({ type: 'run-end', chatId: 'c' });
  assert.equal(shown.length, 0, 'nothing while the window is focused');
  focused = false; n.handle({ type: 'run-start', chatId: 'c' }); n.handle({ type: 'permission', projectId: 'p', label: 'Create or edit project files' });
  assert.equal(shown.pop().title, 'Approval needed · Create or edit project files');
  store.data.settings.notifications = false; n.handle({ type: 'permission', projectId: 'p', label: 'x' }); now = 200000; n.handle({ type: 'run-end', chatId: 'c' });
  assert.equal(shown.length, 0, 'the setting turns them off');
});
