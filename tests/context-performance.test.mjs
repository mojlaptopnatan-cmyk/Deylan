import test from 'node:test';
import assert from 'node:assert/strict';
import { compactConversation } from '../core/context.mjs';
import { withoutVersions } from '../core/history.mjs';

// Reference behavior checks complete turns, summaries, versions and Unicode.
function reference(chat, maxChars) {
  const users=chat.messages.map((m,i)=>m.role==='user'&&!m.toolCapture?i:-1).filter(i=>i>=0);
  let start=0;
  for(const index of users.slice(0,-1)){
    if(JSON.stringify(withoutVersions(chat.messages.slice(start))).length<=maxChars)break;
    start=users[users.indexOf(index)+1];
  }
  if(start>chat.summarizedCount){
    const removed=chat.messages.slice(chat.summarizedCount,start).map(m=>m.role==='tool'?`Tool ${m.name}: ${JSON.stringify(m.result).slice(0,350)}`:`${m.role}: ${(m.text||'').slice(0,800)}`).join('\n');
    chat.summary=(chat.summary+'\n'+removed).slice(-8000);chat.summarizedCount=start;
  }
  return withoutVersions(chat.messages.slice(start));
}
test('linear context compaction preserves previous output and summaries at every boundary',()=>{
  const messages=Array.from({length:60},(_,i)=>({id:String(i),role:['user','assistant','tool','user','assistant'][i%5],text:'Zażółć 😀 '+('x'.repeat(i)),...(i%5===2?{name:'read',result:{text:'result'}}:{}),...(i%5===3?{toolCapture:true}:{}),...(i%7===0?{versions:[{text:'old'}],activeVersion:0}:{})}));
  for(const max of [0,1,99,100,500,2000,10000])for(const summarizedCount of [0,10,30]){
    const a={messages:structuredClone(messages),summary:'prior',summarizedCount},b=structuredClone(a);
    assert.deepEqual(compactConversation(a,max),reference(b,max));assert.deepEqual(a,b);
  }
  assert.deepEqual(compactConversation({messages:[],summary:'',summarizedCount:0},0),[]);
});
