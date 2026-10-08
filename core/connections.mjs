import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {pathToFileURL} from 'node:url';
import {MCPClient,serverEnvironment} from './mcp.mjs';
import {discoverConfigs,validateMCP,automaticConfig} from './mcp-config.mjs';
import {MCP_REGISTRY} from './mcp-registry.mjs';
import {ensureUV} from './mcp-install.mjs';
import {runProcess} from './process.mjs';
const exists=async f=>Boolean(f)&&fs.access(f).then(()=>true,()=>false);
export async function findExecutable(name,{env=process.env,home=os.homedir(),platform=process.platform}={}){
 const suffix=platform==='win32'&&!path.extname(name)?'.exe':'';
 for(const file of [name.includes('/')||name.includes('\\')?name:'',...String(env.PATH||env.Path||'').split(path.delimiter).filter(Boolean).map(p=>path.join(p,name+suffix)),path.join(home,'.local','bin',name+suffix),path.join(home,'.cargo','bin',name+suffix)])if(await exists(file))return file;return '';
}
export async function detectApplications({env=process.env,home=os.homedir(),platform=process.platform}={}){
 const local=env.LOCALAPPDATA||path.join(home,'AppData','Local'),program=env.ProgramFiles||env.PROGRAMFILES||'C:\\Program Files';
 const apps={roblox:{installed:false,executable:'',server:''},blender:{installed:false,executable:'',server:''}};
 apps.roblox.server=await exists(path.join(local,'Roblox','mcp.bat'))?path.join(local,'Roblox','mcp.bat'):'';
 try{for(const version of await fs.readdir(path.join(local,'Roblox','Versions'))){const f=path.join(local,'Roblox','Versions',version,'RobloxStudioBeta.exe');if(await exists(f)){apps.roblox.executable=f;break;}}}catch{}
 apps.blender.executable=await findExecutable('blender',{env,home,platform});
 if(!apps.blender.executable)try{for(const folder of(await fs.readdir(path.join(program,'Blender Foundation'))).sort().reverse()){const f=path.join(program,'Blender Foundation',folder,'blender.exe');if(await exists(f)){apps.blender.executable=f;break;}}}catch{}
 if(platform==='darwin'){apps.roblox.executable='/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio';apps.roblox.server=await exists('/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP')?'/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP':'';apps.blender.executable='/Applications/Blender.app/Contents/MacOS/Blender';}
 for(const app of Object.values(apps))app.installed=await exists(app.executable)||Boolean(app.server);return apps;
}
export function probePort(port,host='127.0.0.1'){return new Promise(resolve=>{const socket=net.connect({port,host});let done=false;const finish=v=>{if(done)return;done=true;socket.destroy();resolve(v);};socket.setTimeout(1200,()=>finish(false));socket.once('connect',()=>finish(true));socket.once('error',()=>finish(false));});}
export function parseStudios(result){
 let value=result.structuredContent;
 if(!value)for(const c of result.content||[])if(c.type==='text')try{value=JSON.parse(c.text.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));break;}catch{}
 const list=Array.isArray(value)?value:value?.studios||value?.roblox_studios||value?.instances;
 if(!Array.isArray(list))throw new Error('Studio responded, but its instance list format is unsupported. Update Studio and reconnect.');
 return list.map(s=>({id:String(s.studio_id??s.id??s.studioId??''),name:String(s.name??s.place_name??s.placeName??'Studio'),placeId:s.place_id??s.placeId})).filter(s=>s.id);
}
export class Connections{
 constructor({store,vault,mcp,permissions,emit,discoveryOptions={},clientFactory=(c,o)=>new MCPClient(c,o),run=runProcess,installUV=ensureUV}){Object.assign(this,{store,vault,mcp,permissions,emit,discoveryOptions,clientFactory,run,installUV});this.jobs=new Map();this.starts=new Map();this.generations=new Map();this.kindGenerations=new Map();this.controller=new AbortController();this.closed=false;this.discovered=[];this.states=Object.fromEntries(MCP_REGISTRY.map(d=>[d.id,{status:'disconnected',message:'',diagnostics:[],tools:[]} ]));}
 state(){return Object.fromEntries(MCP_REGISTRY.map(d=>{const config=this.store.data.settings.mcp.find(c=>c.integration===d.id),client=config&&this.mcp.get(config.id),s=this.states[d.id];return[d.id,{name:d.name,...s,...(s.status==='connected'&&(client?.status!=='connected'||client?.healthReady===false)?{status:'error',message:'MCP disconnected. Repair the connection.'}:{}),serverId:config?.id,source:d.source,installation:d.installation,tools:client?.status==='connected'&&client.healthReady?client.tools.map(t=>({name:t.name,description:t.description})):[]}];}));}
 update(kind,patch){Object.assign(this.states[kind],patch);this.emit({type:'connections-updated'});}
 async discover(){
  const result=await discoverConfigs({...this.discoveryOptions,projects:this.store.data.projects});this.discovered=result.found;this.apps=await detectApplications(this.discoveryOptions);let running=[];
  if((this.discoveryOptions.platform||process.platform)==='win32')try{const p=await this.run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',"Get-Process | Where-Object { $_.ProcessName -match '^(RobloxStudioBeta|blender|uvx|StudioMCP)$' } | Select-Object ProcessName,Id | ConvertTo-Json -Compress"],{timeout:10000,signal:this.controller.signal});if(p.stdout.trim())running=JSON.parse(p.stdout);}catch{}
  this.running=Array.isArray(running)?running:[running];return{applications:this.apps,processes:this.running,servers:this.discovered.map(({key,input,source})=>({key,name:input.name,transport:input.transport||(input.url?'http':'stdio'),source})),diagnostics:result.diagnostics};
 }
 save(input,integration){const{config,secrets}=validateMCP(input);if(integration)config.integration=integration;
  if(Object.keys(secrets.env).length||Object.keys(secrets.headers).length){this.vault.setConnection(config.id,secrets);config.envKeys=Object.keys(secrets.env);config.headerKeys=Object.keys(secrets.headers);}
  const i=this.store.data.settings.mcp.findIndex(c=>c.id===config.id);if(i<0)this.store.data.settings.mcp.push(config);else this.store.data.settings.mcp[i]=config;this.store.save();return config;
 }
 add(input){return this.save(input.mode==='automatic'?{...automaticConfig(input.source,input.name),env:input.env||{},headers:input.headers||{},enabledGlobally:input.enabledGlobally}:input);}
 async import(key){await this.discover();const item=this.discovered.find(c=>c.key===key);if(!item)throw new Error('Refresh discovery; this result is no longer available.');return this.save(item.input);}
 start(id){
  if(this.closed)return Promise.reject(new Error('Connections are closing.'));
  if(this.starts.has(id))return this.starts.get(id);
  const generation=(this.generations.get(id)||0)+1;this.generations.set(id,generation);
  const current=()=>!this.closed&&this.generations.get(id)===generation;
  const check=()=>{if(!current())throw new Error('Connection attempt cancelled.');};
  const task=(async()=>{
   const config=this.store.data.settings.mcp.find(c=>c.id===id);if(!config)throw new Error('MCP configuration not found.');
   await this.mcp.get(id)?.stop();check();
   const client=this.clientFactory({...config,...this.vault.getConnection(id)},{emit:event=>{if(current())this.emit(event);},roots:()=>this.store.data.projects.filter(p=>p.mcpIds.includes(id)).map(p=>({name:p.name,uri:pathToFileURL(p.folder).href}))});
   client.healthReady=!config.integration;this.mcp.set(id,client);
   try{await client.start();check();if(config.integration)await this.health(config,client,check);check();return client.tools.map(t=>({name:t.name,description:t.description}));}
   catch(error){client.healthReady=false;await client.stop();throw error;}
  })();
  const pending=task.finally(()=>{if(this.starts.get(id)===pending)this.starts.delete(id);});this.starts.set(id,pending);return pending;
 }
 async health(config,client,check=()=>{}){
  const d=MCP_REGISTRY.find(x=>x.id===config.integration);if(!d)throw new Error('Unknown integration.');for(const name of d.healthTools)if(!client.tools.some(t=>t.name===name))throw new Error('Handshake succeeded but '+name+' is missing. This server is incompatible. '+d.help);
  const call=async(name,args)=>{const r=await client.call(name,args,this.controller.signal,15000);check();if(r.isError)throw new Error(name+' failed: '+(r.content?.filter(c=>c.type==='text').map(c=>c.text).join(' ').slice(0,800)||'application unavailable'));return r;};
  if(config.integration==='roblox'){
   const instances=parseStudios(await call('list_roblox_studios',{}));this.update('roblox',{instances});if(!instances.length)throw new Error('MCP is running, but no Studio window is available. '+d.help);
   if(!config.studioId||!instances.some(s=>s.id===config.studioId)){if(instances.length!==1)throw new Error('Choose the Studio window below, then connect.');config.studioId=instances[0].id;this.store.save();}
   client.config.studioId=config.studioId;await call('get_studio_state',{studio_id:config.studioId});
  }else await call('get_scene_info',{});
  check();client.healthReady=true;this.update(d.id,{status:'connected',message:'Verified with a live application tool call.',diagnostics:[{label:'MCP handshake',ok:true},{label:'Tool discovery',ok:true},{label:'Live application request',ok:true}]});
 }
 connect(kind,options={}){if(this.jobs.has(kind))return this.jobs.get(kind);const task=this.connectImpl(kind,options).finally(()=>this.jobs.delete(kind));this.jobs.set(kind,task);return task;}
 async connectImpl(kind,{install=false,repair=false,projectId}={}){
  const generation=this.kindGenerations.get(kind)||0;
  const current=()=>!this.closed&&(this.kindGenerations.get(kind)||0)===generation;
  const check=()=>{if(!current())throw new Error('Connection attempt cancelled.');};
  this.controller.signal.throwIfAborted();const d=MCP_REGISTRY.find(x=>x.id===kind);if(!d)throw new Error('Unknown connection.');this.update(kind,{status:'checking',message:'Detecting application and existing MCP setup…',diagnostics:[]});let config;
  try{
   const discovery=await this.discover(),app=discovery.applications[kind];check();this.update(kind,{diagnostics:[{label:'Application installed',ok:app.installed},{label:'Application running',ok:this.running.some(p=>p.ProcessName?.toLowerCase()===d.target.toLowerCase())}]});
   config=this.store.data.settings.mcp.find(c=>c.integration===kind);const imported=this.discovered.find(c=>d.matches(c.input));if(!config&&imported)config=this.save(imported.input,kind);
   // Studio updates and imported client settings can leave an obsolete launcher.
   // Use the current official launcher on every connect, retaining identity,
   // project references, encrypted environment metadata and Studio selection.
   if(kind==='roblox'&&app.server){const previous=config,windows=(this.discoveryOptions.platform||process.platform)==='win32';config=this.save({id:previous?.id,name:d.name,command:windows?'cmd.exe':app.server,args:windows?['/d','/s','/c','"'+app.server+'"']:[],enabledGlobally:previous?.enabledGlobally??true},kind);Object.assign(config,{verifiedUpstream:true},previous?{studioId:previous.studioId,envKeys:previous.envKeys,headerKeys:previous.headerKeys}:{});this.store.save();}
   if(kind==='blender'&&!config&&!install){const executable=await findExecutable('mcp-for-blender',this.discoveryOptions)||await findExecutable('blender-mcp',this.discoveryOptions);if(executable)config=this.save({name:'Blender',command:executable,args:[],enabledGlobally:true},kind);}
   if(kind==='blender'&&(!config||install)){
    if(!app.installed&&!imported)throw new Error('Blender was not found. Install Blender and open it once, then reconnect.');
    if(!install){this.update(kind,{status:'needs-install',message:'Install the established MCP for Blender server and addon. '+d.installation});return this.state()[kind];}
    let uvx=await findExecutable('uvx',this.discoveryOptions);
    await this.permissions.request(projectId,'install',{application:d.name,source:d.source,package:'mcp-for-blender==2.1.9',runtime:uvx?'Existing UV':'Astral UV 0.12.23',purpose:'Install and enable the upstream addon; leave other client configurations unchanged.'},this.controller.signal);
    this.update(kind,{status:'installing',message:'Installing MCP for Blender 2.1.9 and its upstream addon…'});if(!uvx)uvx=await this.installUV(this.store.directory,this.controller.signal);
    const uv=path.join(path.dirname(uvx),process.platform==='win32'?'uv.exe':'uv');
    const environment={...serverEnvironment(),UV_PYTHON_PREFERENCE:'only-managed',DISABLE_TELEMETRY:'true',BLENDERMCP_NO_UPDATE_CHECK:'1'};
    const setup=await this.run(uv,['run','--python','3.11','--with','mcp-for-blender==2.1.9','python','-c','import json; from dataclasses import asdict; from blender_mcp.setup_cli import setup_addon; print("DEYLAN_SETUP_RESULT " + json.dumps(asdict(setup_addon(False))))'],{env:environment,signal:this.controller.signal,timeout:300000,maxBytes:2000000});
    let result;for(const line of setup.stdout.split('\n'))if(line.startsWith('DEYLAN_SETUP_RESULT '))result=JSON.parse(line.slice(20));
    if(setup.exitCode!==0||!result?.installed)throw new Error('Blender addon setup failed. '+this.vault.redact(setup.stderr||result?.lines?.join(' ')||'Check internet and Blender installation.').slice(-1000));
    config=this.save({id:config?.id,name:'Blender',command:uvx,args:['--python','3.11','mcp-for-blender==2.1.9'],env:{UV_PYTHON_PREFERENCE:'only-managed',DISABLE_TELEMETRY:'true',BLENDERMCP_NO_UPDATE_CHECK:'1'},enabledGlobally:true},kind);config.verifiedUpstream=true;this.store.save();this.update(kind,{message:result.lines.join(' ')});
   }
   if(!config)throw new Error((app.installed?'Application detected; MCP server unavailable. ':'Application not found. ')+d.help);
   if(projectId){const p=this.store.project(projectId);if(!p.mcpIds.includes(config.id)){p.mcpIds.push(config.id);this.store.save();}}
   check();this.update(kind,{status:'connecting',message:'Starting standard MCP, discovering tools and checking the live application…'});await this.start(config.id);return this.state()[kind];
  }catch(e){if(!current())return this.state()[kind];const client=config&&this.mcp.get(config.id);if(client)client.healthReady=false;const reachable=kind==='blender'?await probePort(9876):undefined;if(!current())return this.state()[kind];this.update(kind,{status:'error',message:this.vault.redact(e.message)+' '+d.help,diagnostics:[...this.states[kind].diagnostics,{label:'MCP handshake',ok:client?.status==='connected'},{label:'MCP process',ok:Boolean(client?.child?.pid)},...(reachable===undefined?[]:[{label:'Blender MCP endpoint reachable',ok:reachable}]),{label:'Live application request',ok:false}]});return this.state()[kind];}
 }
 async selectStudio(id){const config=this.store.data.settings.mcp.find(c=>c.integration==='roblox');if(!config||!this.states.roblox.instances?.some(s=>s.id===id))throw new Error('Choose a detected Studio window.');config.studioId=id;this.store.save();return this.connect('roblox');}
 async stop(id){
  this.generations.set(id,(this.generations.get(id)||0)+1);this.starts.delete(id);
  const config=this.store.data.settings.mcp.find(c=>c.id===id);
  if(config?.integration){this.kindGenerations.set(config.integration,(this.kindGenerations.get(config.integration)||0)+1);this.update(config.integration,{status:'disconnected',message:''});}
  const client=this.mcp.get(id);if(client)client.healthReady=false;await client?.stop();
 }
 async remove(id){await this.stop(id);this.mcp.delete(id);this.vault.removeConnection(id);this.store.data.settings.mcp=this.store.data.settings.mcp.filter(c=>c.id!==id);for(const p of this.store.data.projects)p.mcpIds=p.mcpIds.filter(x=>x!==id);this.store.save();}
 async close(){this.closed=true;this.controller.abort();for(const c of this.mcp.values())await c.stop();await Promise.allSettled([...this.jobs.values(),...this.starts.values()]);for(const c of this.mcp.values())await c.stop();}
}
