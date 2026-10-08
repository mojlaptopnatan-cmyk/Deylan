// Isolated Windows Electron startup/idle measurements; no account calls.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require=createRequire(path.resolve(process.env.MYAI_TEST_MODULES||'package.json'));
const {_electron:electron}=require('playwright');
const results=[];
for(let trial=0;trial<3;trial++){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'deylan-desktop-bench-'));
  const start=performance.now();let application;
  try{
    application=await electron.launch({executablePath:path.resolve('node_modules/electron/dist',process.platform==='win32'?'electron.exe':'electron'),args:['--no-sandbox',path.resolve('.')],env:{...process.env,MYAI_TEST_DATA_DIR:directory},timeout:30000});
    const page=await application.firstWindow();await page.getByRole('heading',{name:'What are we working on?'}).waitFor();
    const startupMs=performance.now()-start;
    await application.evaluate(()=>{globalThis.auditDelay=process.getBuiltinModule('node:perf_hooks').monitorEventLoopDelay({resolution:10});globalThis.auditDelay.enable();});
    await page.waitForTimeout(1000);
    await application.evaluate(({app})=>app.getAppMetrics());
    await page.waitForTimeout(2000);
    const idle=await application.evaluate(({app})=>{const metrics=app.getAppMetrics();const delay=globalThis.auditDelay;delay.disable();return{processes:metrics.map(m=>({type:m.type,cpuPercent:m.cpu.percentCPUUsage,workingSetKB:m.memory.workingSetSize})),eventLoopP99Ms:delay.percentile(99)/1e6};});
    results.push({startupMs,...idle});
  }finally{await application?.close();await fs.rm(directory,{recursive:true,force:true,maxRetries:5});}
}
const report={platform:process.platform,cpu:os.cpus()[0]?.model,logicalCPUs:os.cpus().length,results};console.log(JSON.stringify(report,null,2));
if(process.env.DEYLAN_BENCH_OUTPUT)await fs.writeFile(process.env.DEYLAN_BENCH_OUTPUT,JSON.stringify(report,null,2));
