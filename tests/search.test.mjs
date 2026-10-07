import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { searchChats } = await import('data:text/javascript;base64,' + Buffer.from((await build({ entryPoints: ['ui/lib/search.js'], bundle: true, format: 'esm', write: false, platform: 'neutral' })).outputFiles[0].text).toString('base64'));

const chats = [
  { id: 'a', title: 'Inventory saving', projectId: 'p', updatedAt: 5, messages: [{ id: 'm1', role: 'user', text: 'How do I save the **inventory** with DataStore?', at: 1 }, { id: 'm2', role: 'assistant', text: 'Use DataStoreService:GetDataStore and pcall.', at: 2 }] },
  { id: 'b', title: 'Blender lights', projectId: null, updatedAt: 9, messages: [{ id: 'm3', role: 'user', text: 'Make the lights warmer', at: 8 }, { id: 'm4', role: 'tool', text: 'datastore secret tool output', at: 9 }] },
];

test('search finds every word across chats, newest first, with an excerpt', () => {
  const hits = searchChats(chats, 'datastore');
  assert.deepEqual(hits.map(h => h.message.id), ['m2', 'm1'], 'tool output is not searched');
  assert.deepEqual(hits[1].excerpt.map(s => s.toLowerCase().includes('datastore')), [false, true, true].map((_, i) => i === 1));
  assert.equal(searchChats(chats, 'save inventory')[0].message.id, 'm1');
  assert.equal(searchChats(chats, 'save pizza').length, 0);
  // A title-only match points at the chat; title words combine with message words.
  assert.deepEqual(searchChats(chats, 'blender').map(h => [h.chat.id, h.message]), [['b', null]]);
  assert.equal(searchChats(chats, 'blender warmer')[0].message.id, 'm3');
  assert.equal(searchChats(chats, 'lights', { projectId: 'p' }).length, 0);
  assert.equal(searchChats(chats, '   ').length, 0);
});
