import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../core/store.mjs';

test('images are kept out of workspace.json (written once as files), come back on load, and unused ones are cleaned up', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deylan-store-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const image = 'data:image/png;base64,' + 'A'.repeat(2_000_000); const small = 'data:image/png;base64,AAAA';
  const store = new Store(dir);
  const chat = store.addChat(null);
  chat.messages.push({ id: 'shot', role: 'user', toolCapture: true, images: [{ url: image }, { url: small }], at: 1 });
  store.flush();
  const saved = fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8');
  assert.ok(saved.length < 20000, `workspace.json stays small (${saved.length})`); assert.match(saved, /deylan-image:[0-9a-f]{64}/); assert.ok(saved.includes(small), 'tiny images stay inline');
  const files = fs.readdirSync(path.join(dir, 'images')); assert.equal(files.length, 1);
  const mtime = fs.statSync(path.join(dir, 'images', files[0])).mtimeMs;
  // Saving again does not rewrite the image; the async save lands too.
  chat.title = 'Renamed'; store.save(); for (let i = 0; i < 100 && !fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8').includes('Renamed'); i++) await new Promise(r => setTimeout(r, 20));
  assert.ok(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8').includes('Renamed'));
  assert.equal(fs.statSync(path.join(dir, 'images', files[0])).mtimeMs, mtime);
  const again = new Store(dir);
  assert.equal(again.data.chats[0].messages[0].images[0].url, image, 'the image is back in memory');
  // The message goes: its image file is removed on the next start.
  again.data.chats[0].messages = []; again.flush();
  new Store(dir);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'images')), []);
});

test('a flush during a background save is never overwritten by the older data', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deylan-store-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir); store.addChat(null).title = 'old';
  const pending = store.persist(); store.data.chats[0].title = 'new'; store.flush(); await pending;
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')).chats[0].title, 'new');
});
