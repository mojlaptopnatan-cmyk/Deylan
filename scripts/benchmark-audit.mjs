// Controlled offline benchmark. Run from either the baseline or candidate checkout.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(path.resolve(process.env.MYAI_TEST_MODULES || 'package.json'));
const { chromium } = require('playwright');
const { AppService } = await import(pathToFileURL(path.resolve('core/service.mjs')));
const { testCrypto } = await import(pathToFileURL(path.resolve('tests/helpers.mjs')));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-benchmark-'));
const service = new AppService({ directory: root, crypto: testCrypto(), desktop: {}, subscriptionsOptions: { installer: { exists: async () => false, binary: () => 'unused' } } });
const browser = await chromium.launch({ headless: true, executablePath: process.env.MYAI_BROWSER_EXE });
const results = [];
const samples = (fn, n = 5) => { const values = []; for (let i=0;i<n;i++){const start=performance.now();fn();values.push(performance.now()-start);}return values; };
try {
  await service.start();
  for (const count of [100, 1000, 10000]) {
    service.store.data.chats = [];
    const chat = service.store.addChat(); chat.title = 'Benchmark';
    chat.messages = Array.from({length:count}, (_,i)=>({id:'m'+i,role:i%2?'assistant':'user',text:'Message '+i+'\n\n'+('A repeatable conversation with **formatted content** and useful project context. ').repeat(4),at:1700000000000+i*1000}));
    service.store.flush();
    const stateMs = samples(()=>service.state()), serializeMs = samples(()=>service.store.serialize());
    const payloadBytes = Buffer.byteLength(JSON.stringify(service.state()));
    const trials=[];
    for(let trial=0;trial<3;trial++){
      const page=await browser.newPage({viewport:{width:1280,height:860}});page.setDefaultTimeout(60000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.exposeFunction('nativeCall',(m,p)=>m==='setWindowChrome'?{}:service.rpc(m,p));
      await page.addInitScript(()=>{const listeners=new Set();window.myai={call:(m,p)=>window.nativeCall(m,p),onEvent:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}};window.deliver=e=>listeners.forEach(fn=>fn(e));window.longTasks=[];new PerformanceObserver(list=>window.longTasks.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask'});});
      const start=performance.now();await page.goto(pathToFileURL(path.resolve('dist/index.html')).href);
      await page.locator('[data-message-id="m'+(count-1)+'"]').waitFor({timeout:60000});
      const readyMs=performance.now()-start;
      await page.waitForTimeout(200);
      const rendered=await page.locator('[data-message-id]').count();
      const click=performance.now();await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Close settings',exact:true}).waitFor();const settingsMs=performance.now()-click;
      await page.getByRole('button',{name:'Close settings',exact:true}).click();
      // Four concurrent simulated agent streams: one visible, three background.
      await page.evaluate(chatId=>{let sequence=0;const deadline=performance.now()+2000;window.activityTimer=setInterval(()=>{if(performance.now()>deadline){clearInterval(window.activityTimer);return;}sequence++;for(const id of [chatId,'background-a','background-b','background-c']){window.deliver({type:'stream',chatId:id,text:'Fixture stream '+sequence});window.deliver({type:'activity',chatId:id,text:'Working '+sequence});}},20);},chat.id);
      const activeClick=performance.now();await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Close settings',exact:true}).waitFor();const activeSettingsMs=performance.now()-activeClick;
      await page.getByRole('button',{name:'Close settings',exact:true}).click();
      const frames=await page.evaluate(async()=>{const el=document.querySelector('.deylan-message-list');const times=[];let last=performance.now();for(let i=0;i<60;i++){await new Promise(requestAnimationFrame);const now=performance.now();times.push(now-last);last=now;el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight-i*80);}return times;});
      await page.evaluate(()=>clearInterval(window.activityTimer));
      const longTasks=await page.evaluate(()=>window.longTasks);
      trials.push({readyMs,settingsMs,activeSettingsMs,rendered,activeScrollFrameP95:frames.sort((a,b)=>a-b)[56],longTasks,errors});await page.close();
    }
    const result={count,stateMs,serializeMs,payloadBytes,trials};results.push(result);console.log(JSON.stringify(result));
  }
} finally {await browser.close();await service.close();await fs.rm(root,{recursive:true,force:true,maxRetries:5});}
if(process.env.DEYLAN_BENCH_OUTPUT)await fs.writeFile(process.env.DEYLAN_BENCH_OUTPUT,JSON.stringify({platform:process.platform,node:process.version,results},null,2));
