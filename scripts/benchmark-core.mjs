// Same fixture and sample count for baseline and candidate. No provider calls.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
const { Store } = await import(pathToFileURL(path.resolve('core/store.mjs')));
const { compactConversation } = await import(pathToFileURL(path.resolve('core/context.mjs')));
const directory = await fs.mkdtemp(path.join(os.tmpdir(),'deylan-core-bench-'));
const store = new Store(directory), results = [];
try {
  for (const count of [100,1000,10000]) {
    const messages = Array.from({length:count},(_,i)=>({id:'m'+i,role:i%2?'assistant':'user',text:('Message '+i+' with project context. ').repeat(10)}));
    store.data.chats = [{id:'fixture',messages,summary:'',summarizedCount:0}];
    const trials=[];
    for(let trial=0;trial<3;trial++) {
      const chat = structuredClone(store.data.chats[0]);
      let start=performance.now(); const context=compactConversation(chat,48000); const contextMs=performance.now()-start;
      start=performance.now(); const text=store.serialize(); const serializeMs=performance.now()-start;
      start=performance.now(); await fs.writeFile(path.join(directory,'measurement.tmp'),text); const diskWriteMs=performance.now()-start;
      start=performance.now(); store.flush(); const flushMs=performance.now()-start;
      trials.push({contextMs,retained:context.length,serializeMs,diskWriteMs,flushMs,bytes:Buffer.byteLength(text)});
    }
    results.push({count,trials}); console.log(JSON.stringify(results.at(-1)));
  }
} finally { store.flush(); await fs.rm(directory,{recursive:true,force:true,maxRetries:5}); }
if(process.env.DEYLAN_BENCH_OUTPUT) await fs.writeFile(process.env.DEYLAN_BENCH_OUTPUT,JSON.stringify({platform:process.platform,node:process.version,results},null,2));
