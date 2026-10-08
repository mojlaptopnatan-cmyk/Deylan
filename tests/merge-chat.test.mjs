import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeChat } from '../ui/lib/merge-chat.js';

test('a live chat update keeps unchanged messages as the same objects, and takes changed or new ones', () => {
  const before = { id: 'c', messages: [{ id: 'a', role: 'user', text: 'hi', at: 1 }, { id: 'b', role: 'assistant', text: 'Wor', at: 2 }] };
  const clone = value => JSON.parse(JSON.stringify(value));
  const same = mergeChat(before, clone(before));
  assert.equal(same.messages, before.messages, 'nothing changed: the same list');
  const next = clone(before); next.messages[1].text = 'Working'; next.messages.push({ id: 'c', role: 'tool', name: 'write_file', result: { ok: true }, at: 3 });
  const merged = mergeChat(before, next);
  assert.equal(merged.messages[0], before.messages[0]); assert.notEqual(merged.messages[1], before.messages[1]); assert.equal(merged.messages[1].text, 'Working'); assert.equal(merged.messages.length, 3);
  const undone = clone(merged); undone.messages[2].undo = { undoneAt: 5 };
  assert.notEqual(mergeChat(merged, undone).messages[2], merged.messages[2], 'an undo shows up');
  assert.equal(mergeChat({ id: 'other', messages: [] }, next), next);
});
