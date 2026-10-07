import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import pin from './uv-package.json' with {type:'json'};
export function zipMember(bytes,member){
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}if(end<0)throw new Error('Invalid UV archive.');
 let offset=bytes.readUInt32LE(end+16);const count=bytes.readUInt16LE(end+10);
 for(let i=0;i<count;i++){
  if(offset+46>bytes.length||bytes.readUInt32LE(offset)!==0x02014b50)throw new Error('Invalid UV directory.');const n=bytes.readUInt16LE(offset+28),extra=bytes.readUInt16LE(offset+30),comment=bytes.readUInt16LE(offset+32);const name=bytes.subarray(offset+46,offset+46+n).toString();
  if(name===member){const packed=bytes.readUInt32LE(offset+20),size=bytes.readUInt32LE(offset+24),method=bytes.readUInt16LE(offset+10),local=bytes.readUInt32LE(offset+42);if(size>100000000||local+30>bytes.length||bytes.readUInt32LE(local)!==0x04034b50)throw new Error('Invalid UV executable.');const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);if(start+packed>bytes.length)throw new Error('Truncated UV archive.');const data=bytes.subarray(start,start+packed),output=method===8?inflateRawSync(data,{maxOutputLength:100000000}):method===0?data:null;if(!output||output.length!==size||output[0]!==77||output[1]!==90)throw new Error('Invalid UV executable.');return output;}
  offset+=46+n+extra+comment;
 }throw new Error('UV executable not found.');
}
export async function ensureUV(directory,signal,fetchFn=fetch){
 if(process.platform!=='win32'||process.arch!=='x64')throw new Error('Automatic UV installation supports Windows x64. Install uv from astral.sh, then reconnect.');
 const folder=path.join(directory,'mcp-runtime','uv-'+pin.version),hash=b=>createHash('sha256').update(b).digest('hex');
 try{const receipt=JSON.parse(await fs.readFile(path.join(folder,'receipt.json'),'utf8'));if(receipt.archive===pin.sha256&&(await Promise.all(Object.entries(pin.members).map(async([name])=>receipt.binaries[name]===hash(await fs.readFile(path.join(folder,name)))))).every(Boolean))return path.join(folder,'uvx.exe');}catch{}
 const response=await fetchFn(pin.url,{redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000)});if(!response.ok)throw new Error('Cannot download Astral UV. Check internet access.');const chunks=[];let size=0;for await(const b of response.body){size+=b.length;if(size>50000000)throw new Error('UV download exceeded its limit.');chunks.push(Buffer.from(b));}const bytes=Buffer.concat(chunks);if(hash(bytes)!==pin.sha256)throw new Error('UV archive verification failed. Nothing was installed.');await fs.mkdir(folder,{recursive:true});const binaries={};for(const[name,member]of Object.entries(pin.members)){const output=zipMember(bytes,member);await fs.writeFile(path.join(folder,name),output,{mode:0o700});binaries[name]=hash(output);}await fs.writeFile(path.join(folder,'receipt.json'),JSON.stringify({archive:pin.sha256,binaries}));return path.join(folder,'uvx.exe');
}
