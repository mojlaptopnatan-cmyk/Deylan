import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../core/store.mjs';
import { ActionQueue } from '../core/orchestrator.mjs';
import { Connections } from '../core/connections.mjs';
import { mergeChat } from '../ui/lib/merge-chat.js';
import { AppService } from '../core/service.mjs';
import { testCrypto } from './helpers.mjs';
import { MCPClient } from '../core/mcp.mjs';
import { readNDJSON } from '../core/streaming.mjs';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setImmediate(r));
function storeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deylan-audit-'));
  const store = new Store(dir); store.addChat(); store.flush();
  t.after(() => { store.flush(); fs.rmSync(dir, { recursive: true, force: true }); });
  return store;
}
test('message merging retains changed nested data even when lengths match', () => {
  const before = { id: 'chat', messages: [{ id: 'm', role: 'tool', result: { value: 'old' }, images: [{ url: 'old' }], calls: [{ name: 'one' }], tokens: { input: 1, output: 2 } }] };
  for (const patch of [{ result: { value: 'new' } }, { images: [{ url: 'new' }] }, { calls: [{ name: 'two' }] }, { tokens: { input: 3, output: 2 } }]) {
    const after = structuredClone(before); Object.assign(after.messages[0], patch);
    assert.deepEqual(mergeChat(before, after), after);
  }
});
test('failed background persistence stays dirty and retries successfully', async t => {
  const store = storeFixture(t); const original = store.serialize.bind(store); let attempts = 0;
  store.serialize = () => { if (++attempts === 1) throw new Error('disk fixture'); return original(); };
  store.data.chats[0].title = 'unsaved'; store.save(); clearTimeout(store.timer); await store.persist();
  assert.equal(store.dirty, true); assert.match(store.lastSaveError.message, /disk fixture/);
  clearTimeout(store.timer); await store.persist();
  assert.equal(store.lastSaveError, null);
  assert.equal(JSON.parse(fs.readFileSync(store.file)).chats[0].title, 'unsaved');
});
test('failed explicit flush retains dirty data', t => {
  const store = storeFixture(t); const original = store.serialize.bind(store);
  store.serialize = () => { throw new Error('disk fixture'); };
  try { assert.throws(() => store.flush(), /disk fixture/); assert.equal(store.dirty, true); }
  finally { store.serialize = original; }
});

test('an older asynchronous write cannot overwrite a later flush', async t => {
  const store = storeFixture(t), gate = deferred(), entered = deferred();
  const write = fs.promises.writeFile;
  fs.promises.writeFile = async (...args) => { entered.resolve(); await gate.promise; return write(...args); };
  try {
    store.data.chats[0].title = 'old'; store.save(); const pending = store.persist(); await entered.promise;
    store.data.chats[0].title = 'new'; store.flush(); gate.resolve(); await pending;
    assert.equal(JSON.parse(fs.readFileSync(store.file)).chats[0].title, 'new');
    assert.equal(store.dirty, false);
  } finally { fs.promises.writeFile = write; gate.resolve(); }
});

test('missing image files retain their reference through subsequent saves', t => {
  const store = storeFixture(t), ref = 'deylan-image:' + 'a'.repeat(64);
  store.data.chats[0].messages.push({ id: 'image', images: [{ url: ref }] }); store.flush();
  const reopened = new Store(store.directory); reopened.flush();
  assert.equal(JSON.parse(fs.readFileSync(store.file)).chats[0].messages[0].images[0].url, ref);
});

test('stale MCP tool notifications cannot repopulate tools after disconnect', async () => {
  const gate = deferred(), events = [];
  const client = new MCPClient({id:'stale'}, {emit:event=>events.push(event)});
  client.status = 'connected'; client.listTools = () => gate.promise;
  client.receive({method:'notifications/tools/list_changed'}); await client.stop();
  gate.resolve([{name:'stale'}]); await tick();
  assert.deepEqual(client.tools, []); assert.equal(client.status, 'disconnected');
  assert.ok(events.every(event=>event.status==='disconnected'));
});

test('MCP pagination cannot continue on a replacement connection', async () => {
  const gate = deferred(); let calls = 0;
  const client = new MCPClient({id:'pages'});
  client.sdk = {request:()=>{calls++;return gate.promise;},close:async()=>{}};
  const pending = client.listTools(); await client.stop();
  client.sdk = {request:()=>{calls++;throw new Error('wrong connection');}};
  gate.resolve({tools:[],nextCursor:'next'});
  await assert.rejects(pending,/cancelled/); assert.equal(calls,1);
});

test('NDJSON readers release their lock on completion, early return and failure', async () => {
  const complete = new Response('{"text":"ok"}\n');
  assert.equal((await Array.fromAsync(readNDJSON(complete))).length,1); assert.equal(complete.body.locked,false);
  const early = new Response('{"text":"ok"}\n{"text":"next"}\n');
  for await (const _value of readNDJSON(early)) break;
  assert.equal(early.body.locked,false);
  const failed = new Response(new ReadableStream({start(controller){controller.error(new Error('fixture'));}}));
  await assert.rejects(Array.fromAsync(readNDJSON(failed)),/fixture/); assert.equal(failed.body.locked,false);
});
test('cancelled queued actions settle before the active action and preserve serialization', async () => {
  const queue = new ActionQueue(), gate = deferred(), controller = new AbortController(); const order = [];
  const first = queue.run(async () => { order.push('first'); await gate.promise; }, new AbortController().signal);
  await tick(); let settled = false;
  const second = queue.run(() => order.push('cancelled'), controller.signal).catch(() => { settled = true; });
  controller.abort(); await tick();
  const third = queue.run(() => order.push('third'), new AbortController().signal);
  const wasSettled = settled; const beforeRelease = [...order]; gate.resolve(); await Promise.all([first, second, third]);
  assert.equal(wasSettled, true); assert.deepEqual(beforeRelease, ['first']); assert.deepEqual(order, ['first', 'third']);
});
function connectionFixture() {
  const gate = deferred(); let starts = 0; const clients = [];
  const connections = new Connections({ store: { data: { settings: { mcp: [{ id: 'server', command: 'fixture' }] }, projects: [] } }, vault: { getConnection: () => ({}) }, mcp: new Map(), emit: () => {},
    clientFactory: config => { const client = { config, tools: [], status: 'disconnected', start: async () => { starts++; await gate.promise; client.status = 'connected'; }, stop: async () => { client.status = 'disconnected'; } }; clients.push(client); return client; } });
  return { connections, gate, clients, starts: () => starts };
}
test('concurrent connection starts share one client', async () => {
  const f = connectionFixture(); const a = f.connections.start('server'), b = f.connections.start('server'); await tick(); f.gate.resolve();
  await Promise.all([a, b]); await f.connections.close(); assert.equal(f.starts(), 1);
});
test('disconnect during initialization cannot resurrect a connection', async () => {
  const f = connectionFixture(); const pending = f.connections.start('server').catch(e => e); await tick();
  await f.connections.stop('server'); f.gate.resolve(); await pending;
  assert.ok(f.clients.every(c => c.status === 'disconnected')); await f.connections.close();
});
test('shutdown waits for cancelled provider cleanup before the final workspace write', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deylan-shutdown-'));
  const service=new AppService({directory:dir,crypto:testCrypto(),desktop:{},subscriptionsOptions:{installer:{exists:async()=>false,binary:()=> 'unused'}}});
  t.after(async()=>{await service.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});});
  await service.start();service.vault.set('openai','fixture-key');
  service.store.data.settings.accountMethods.openai='api';service.store.data.settings.models.openai='gpt-test';
  const chat=service.store.addChat();chat.model='openai:gpt-test';const entered=deferred();
  service.providers.complete=({signal})=>new Promise((_,reject)=>{entered.resolve();signal.addEventListener('abort',()=>setTimeout(()=>reject(new Error('cancelled')),60),{once:true});});
  const run=service.agent.send(chat.id,'Hello');await entered.promise;await service.close();
  const saved=JSON.parse(fs.readFileSync(service.store.file));const ended=service.agent.runs.size===0;
  await run;assert.equal(ended,true);assert.match(saved.chats[0].messages.at(-1).text,/Stopped/);
});

test('shutdown waits for folder sync before its final workspace write', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deylan-sync-shutdown-'));
  const service=new AppService({directory:dir,crypto:testCrypto(),desktop:{},subscriptionsOptions:{installer:{exists:async()=>false,binary:()=> 'unused'}}});
  t.after(async()=>{await service.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});});
  await service.start(); const gate=deferred();
  service.sync.running=gate.promise.then(()=>{service.store.data.settings.sync={lastSync:123};service.store.save();});
  let closed=false;const closing=service.close().then(()=>{closed=true;});await tick();assert.equal(closed,false);
  gate.resolve();await closing;assert.equal(JSON.parse(fs.readFileSync(service.store.file)).settings.sync.lastSync,123);
});
