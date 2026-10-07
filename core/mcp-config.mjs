import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { parse } from 'smol-toml';
import { newId } from './store.mjs';
export function validateMCP(input) {
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid MCP configuration.');
 const {name,command,url,args=[],cwd='',env={},headers={}}=input;const transport=input.transport||(url?'http':'stdio');
 if(typeof name!=='string'||!name.trim()||name.length>120||!['stdio','http','sse'].includes(transport))throw new Error('Enter a name and supported transport.');
 const config={id:input.id||newId(),name:name.trim(),transport,enabledGlobally:input.enabledGlobally!==false};
 for(const [kind,values]of Object.entries({env,headers})) {
  if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).length>100)throw new Error('Invalid MCP '+kind);
  for(const[k,v]of Object.entries(values))if(typeof v!=='string'||v.length>16000||(kind==='env'?!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||v.includes('\0'):!/^[A-Za-z0-9-]+$/.test(k)||/[\r\n]/.test(v)))throw new Error('Invalid MCP '+kind+' entry.');
 }
 if(transport==='stdio'){
  if(typeof command!=='string'||!command.trim()||command.length>2000||/[\r\n\0]/.test(command)||!Array.isArray(args)||args.length>100||args.some(a=>typeof a!=='string'||a.length>16000||a.includes('\0'))||typeof cwd!=='string'||cwd.length>2000)throw new Error('Enter a valid executable, arguments and folder.');
  Object.assign(config,{command:command.trim(),args,cwd});
 }else{
  let u;try{u=new URL(url);}catch{throw new Error('Enter an HTTP(S) endpoint.');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw new Error('Use HTTP(S) without embedded credentials.');
  if([...u.searchParams.keys()].some(k=>/^(token|access_token|api[_-]?key|secret|password)$/i.test(k)))throw new Error('Put authentication in encrypted headers.');config.url=u.href;
 }
 return{config,secrets:{env,headers}};
}
export function tokenize(text){const parts=[];let token='',quote='',started=false;for(const c of text.trim()){if(quote){if(c===quote)quote='';else token+=c;started=true;}else if(c==='"'||c==="'"){quote=c;started=true;}else if(/\s/.test(c)){if(started){parts.push(token);token='';started=false;}}else{token+=c;started=true;}}if(quote)throw new Error('Close the quote in the command.');if(started)parts.push(token);return parts;}
export function automaticConfig(source,name){
 if(typeof source!=='string'||!source.trim()||source.length>4000)throw new Error('Enter a package, URL or MCP command.');source=source.trim();
 if(/^(mcp-for-blender|blender-mcp)(==[A-Za-z0-9_.-]+)?$/.test(source))return{name:name||'Blender',command:'uvx',args:['--python','3.11',source]};
 const install=/^(npm\s+(?:install|i)|pip3?\s+install)\s+(?:-[A-Za-z-]+\s+)*([^\s]+)$/.exec(source);if(install)return{name:name||install[2],command:install[1].startsWith('npm')?'npx':'uvx',args:install[1].startsWith('npm')?['-y',install[2]]:[install[2]]};
 if(/^https?:\/\//.test(source)){const u=new URL(source);if(u.hostname==='github.com'){if(/^\/ahujasid\/(mcp-for-blender|blender-mcp)\/?$/.test(u.pathname))return{name:name||'Blender',command:'uvx',args:['--python','3.11','mcp-for-blender==2.1.9']};throw new Error('Unknown project launch command. Choose Local and enter its documented MCP command. Nothing was installed.');}return{name:name||u.hostname,url:source,transport:'http'};}
 if(/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+(?:@[a-z0-9_.^~+-]+)?$/i.test(source))return{name:name||source,command:'npx',args:['-y',source]};
 const[command,...args]=tokenize(source);return{name:name||'MCP server',command,args};
}
export async function discoverConfigs({home=os.homedir(),env=process.env,projects=[]}={}){
 const paths=[path.join(env.APPDATA||path.join(home,'.config'),'Claude','claude_desktop_config.json'),path.join(home,'.claude.json'),path.join(home,'.cursor','mcp.json'),path.join(env.APPDATA||path.join(home,'.config'),'Code','User','mcp.json'),path.join(home,'.config','opencode','opencode.json'),path.join(home,'.codex','config.toml'),...projects.flatMap(p=>[path.join(p.folder,'.mcp.json'),path.join(p.folder,'.cursor','mcp.json'),path.join(p.folder,'.vscode','mcp.json')])];
 const found=[],diagnostics=[];
 for(const file of paths)try{
  const stat=await fs.stat(file);if(!stat.isFile()||stat.size>2000000)continue;const text=await fs.readFile(file,'utf8');const data=file.endsWith('.toml')?parse(text):JSON.parse(text);
  for(const[name,entry]of Object.entries(data.mcpServers||data.servers||data.mcp_servers||data.mcp||{}))try{
   if(!entry||typeof entry!=='object')continue;
   const expand=v=>{const result=String(v).replace(/%([^%]+)%|\$\{(?:env:)?([^}]+)\}/g,(all,a,b)=>env[a||b]??all);if(/%[^%]+%|\$\{[^}]+\}/.test(result))throw new Error('Unresolved variable');return result;};
   const command=Array.isArray(entry.command)?entry.command[0]:entry.command,args=Array.isArray(entry.command)?entry.command.slice(1):entry.args||[];
   const input={name,command:command&&expand(command),args:args.map(expand),env:Object.fromEntries(Object.entries(entry.env||entry.environment||{}).map(([k,v])=>[k,expand(v)])),headers:entry.headers||{},cwd:entry.cwd||'',url:entry.url,transport:entry.type==='sse'?'sse':undefined};
   for(const k of entry.env_vars||[])if(env[k])input.env[k]=env[k];if(entry.bearer_token_env_var&&env[entry.bearer_token_env_var])input.headers.Authorization='Bearer '+env[entry.bearer_token_env_var];validateMCP(input);found.push({key:String(found.length),input,source:file});
  }catch{diagnostics.push({source:file,message:name+': incompatible or unresolved configuration'});}
 }catch(e){if(e.code!=='ENOENT')diagnostics.push({source:file,message:'Configuration could not be parsed. It was left unchanged.'});}
 return{found,diagnostics};
}
