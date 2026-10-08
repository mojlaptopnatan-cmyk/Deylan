import test from 'node:test';
import assert from 'node:assert/strict';
import { createRefresh } from '../ui/lib/refresh.js';
import { createLiveStore } from '../ui/lib/live-store.js';
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(r => setImmediate(r));
test('refresh coalesces bursts and replays newer events over an old snapshot', async () => {
  const requests=[],commits=[];
  const s=createRefresh(()=>{const d=deferred();requests.push(d);return d.promise;},x=>commits.push(x));
  const a=s.refresh(),b=s.refresh();await tick();assert.equal(requests.length,1);
  s.record(value=>({...value, title:'new event', running:false}));
  s.refresh();s.refresh();requests[0].resolve({title:'old snapshot',running:true});await tick();
  assert.deepEqual(commits[0],{title:'new event',running:false});assert.equal(requests.length,2);
  requests[1].resolve({title:'fresh snapshot',running:false});await Promise.all([a,b]);assert.equal(commits.at(-1).title,'fresh snapshot');
});
test('refresh can recover after rejection and ignores commits after disposal', async () => {
  const d=deferred(),commits=[];let fail=true;
  const s=createRefresh(()=>fail?Promise.reject(new Error('fixture')):d.promise,x=>commits.push(x));
  await assert.rejects(s.refresh(),/fixture/);fail=false;const p=s.refresh();await tick();s.dispose();d.resolve({});await p;assert.equal(commits.length,0);
});
test('live notifications are scoped, unchanged patches are skipped, and unsubscribe cleans up', () => {
  const live=createLiveStore();let a=0,b=0;
  const off=live.subscribe('a',()=>a++);live.subscribe('b',()=>b++);
  live.set('a',{text:'hello'});live.set('a',{text:'hello'});assert.equal(a,1);assert.equal(b,0);
  live.clear('a');assert.equal(a,2);off();live.set('a',{text:'bye'});assert.equal(a,2);
});
