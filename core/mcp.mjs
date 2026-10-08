import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { ListRootsRequestSchema, ListToolsResultSchema, CallToolResultSchema, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { spawn } from 'node:child_process';
import { commandSpec, runProcess } from './process.mjs';

const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export function mcpLaunchSpec(command, args, platform = process.platform) {
  const spec = commandSpec(command, args, platform);
  if (platform !== 'win32' || !/(?:^|[\\/])cmd(?:\.exe)?$/i.test(spec.command)) return spec;
  // CMD parses its own command string. Node's normal argv escaping inserts
  // backslashes before quotes, which CMD interprets as part of the file name.
  if (/(?:^|[\\/])cmd(?:\.exe)?$/i.test(command)) {
    const index = spec.args.findIndex(a => /^\/c$/i.test(a));
    if (index >= 0 && index < spec.args.length - 1) {
      let tail = spec.args.slice(index + 1).join(' ');
      if (/^"[^"\r\n]+\.(?:bat|cmd|exe)"$/i.test(tail)) tail = '"' + tail + '"';
      else if (/^(?:(?:[a-z]:[\\/]|\\\\|%[^%]+%[\\/])[^"\r\n]*|[^\s"]+)\.(?:bat|cmd|exe)$/i.test(tail)) tail = '""' + tail + '""';
      else if (!(tail.startsWith('"') && tail.endsWith('"'))) tail = '"' + tail + '"';
      spec.args = [...spec.args.slice(0, index + 1), tail];
    }
  }
  return { ...spec, windowsVerbatimArguments: true };
}
export class MCPClient {
  constructor(config, { emit = () => {}, roots = () => [], spawnFn = spawn, platform = process.platform } = {}) {
    this.config = config; this.emit = emit; this.roots = roots; this.spawn = spawnFn; this.platform = platform;
    this.pending = new Map(); this.seq = 0; this.tools = []; this.status = 'disconnected'; this.closed = false; this.retry = 0; this.generation = 0;
  }
  async start() {
    this.closed = false; clearTimeout(this.retryTimer);
    if (this.child || this.sdk) await this.stop(false);
    const generation = ++this.generation;
    const current = () => this.generation === generation && !this.closed;
    const check = () => { if (!current()) throw new Error('MCP connection attempt cancelled.'); };
    this.closed = false; this.status = 'connecting'; this.report();
    if(this.config.transport && this.config.transport !== 'stdio')return this.startRemote(generation);
    this.stderr = ''; this.error = '';
    const spec = mcpLaunchSpec(this.config.command, this.config.args || [], this.platform);
    const child = this.spawn(spec.command, spec.args, { cwd: this.config.cwd || undefined, env: {...serverEnvironment(),...this.config.env}, shell: false, windowsHide: true, windowsVerbatimArguments: spec.windowsVerbatimArguments, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      if (this.child !== child || !current()) return;
      buffer += chunk;
      if (buffer.length > 8000000) { this.fail(new Error('MCP output exceeded its limit.')); this.child?.kill(); return; }
      while (buffer.includes('\n')) {
        const index = buffer.indexOf('\n'); const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        try { this.receive(JSON.parse(line)); } catch { this.fail(new Error('Server stdout contains invalid MCP JSON. Logs must be written to stderr.')); this.child?.kill(); return; }
      }
    });
    child.stdin.on('error', e=>{if(this.child===child&&!this.closed)this.fail(e);});
    child.stderr.on('data', chunk => { if (this.child !== child) return; this.stderr = (this.stderr + chunk.toString()).slice(-4000); this.emit({ type: 'mcp-log', id: this.config.id, text: chunk.toString().slice(-1500) }); });
    child.on('error', error => { if (this.child === child) this.fail(new Error(`MCP launch failed: ${error.message}`)); });
    // close follows stderr drainage; exit can arrive before the useful error text.
    child.on('close', (code, signal) => {
      if (this.child !== child) return;
      const wasConnected = this.status === 'connected';
      const detail = this.stderr.replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-1500);
      const error = this.status === 'error' && this.error ? this.error : `MCP server exited (${signal ? 'signal ' + signal : 'exit code ' + code}).${detail ? ' ' + detail : ''}`;
      this.child = null; this.tools = []; if (this.config.integration) this.healthReady = false; this.fail(new Error(error));
      // Integration reconnects must repeat live health checks in Connections.
      if (wasConnected && !this.config.integration && !this.closed && this.retry < 3) { this.retry++; this.retryTimer = setTimeout(() => this.start().catch(() => {}), 1000 * 2 ** this.retry); }
    });
    try {
      const result = await this.request('initialize', { protocolVersion: SUPPORTED[0], capabilities: { roots: { listChanged: false } }, clientInfo: { name: 'Deylan', version: '0.4.0' } });
      check();
      if (!SUPPORTED.includes(result.protocolVersion)) throw new Error('The MCP server uses an unsupported protocol version.');
      this.write({ jsonrpc: '2.0', method: 'notifications/initialized' });
      const tools = result.capabilities?.tools ? await this.listTools() : [];
      check();this.tools = tools;this.status = 'connected'; this.retry = 0; this.error = ''; this.report(); return this.tools;
    } catch (error) { if(current())this.fail(error); if (this.child === child) child.kill(); throw error; }
  }
  async startRemote(generation) {
    const current=()=>this.generation===generation&&!this.closed;
    const check=()=>{if(!current())throw new Error('MCP connection attempt cancelled.');};
    const sdk=new Client({name:'Deylan',version:'0.4.0'},{capabilities:{roots:{listChanged:false}}});this.sdk=sdk;
    const endpoint=new URL(this.config.url), headers=this.config.headers||{};
    const guardedFetch=(input,init={})=> {
      const target=new URL(typeof input==='string'?input:input.url||input.href);
      if(target.origin!==endpoint.origin)throw new Error('MCP changed origin. Credentials were not forwarded.');
      const merged=new Headers(headers);new Headers(init.headers).forEach((v,k)=>merged.set(k,v));
      return fetch(input,{...init,headers:merged,redirect:'error',signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000)});
    };
    const options={requestInit:{headers},fetch:guardedFetch,eventSourceInit:{fetch:guardedFetch}};
    const transport=this.config.transport==='sse'?new SSEClientTransport(endpoint,options):new StreamableHTTPClientTransport(endpoint,options);
    sdk.setRequestHandler(ListRootsRequestSchema,async()=>({roots:this.roots()}));
    sdk.setNotificationHandler(ToolListChangedNotificationSchema,()=>this.listTools().then(tools=>{if(current()){this.tools=tools;this.report();}}).catch(e=>{if(current())this.fail(e);}));
    sdk.onclose=()=>{if(this.sdk===sdk&&!this.closed){this.tools=[];this.fail(new Error('Remote MCP disconnected. Reconnect in Connections.'));}};
    sdk.onerror=e=>{if(current()&&this.sdk===sdk)this.fail(e);};
    try{await sdk.connect(transport,{timeout:30000});check();const tools=await this.listTools();check();this.tools=tools;this.status='connected';this.error='';this.report();return this.tools;}
    catch(e){if(current())this.fail(e);await sdk.close().catch(()=>{});if(this.sdk===sdk)this.sdk=null;throw e;}
  }
  async listTools() {
    const generation = this.generation, sdk = this.sdk;
    const check = () => { if (generation !== this.generation || this.closed) throw new Error('MCP connection attempt cancelled.'); };
    const tools = []; let cursor; const seen = new Set();
    for (let i = 0; i < 30; i++) {
      check();
      const params=cursor?{cursor}:{}; const page=sdk?await sdk.request({method:'tools/list',params},ListToolsResultSchema,{timeout:30000}):await this.request('tools/list',params);
      check();
      tools.push(...(page.tools || []));
      if (!page.nextCursor) return tools;
      if (seen.has(page.nextCursor)) throw new Error('MCP pagination repeated a cursor.');
      cursor = page.nextCursor; seen.add(cursor);
    }
    throw new Error('MCP tool listing exceeded its page limit.');
  }
  write(value) { if (!this.child || this.child.stdin.destroyed) throw new Error('MCP server is not connected.'); this.child.stdin.write(JSON.stringify(value) + '\n'); }
  request(method, params, signal, timeout = 30000) {
    signal?.throwIfAborted(); const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const finish = (error, result) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.pending.delete(id); error ? reject(error) : resolve(result); };
      const abort = () => { try { this.write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'User stopped the run' } }); } catch {} finish(new Error('MCP request cancelled.')); };
      const timer = setTimeout(() => finish(new Error(`${method} timed out. Check the MCP server.`)), timeout);
      this.pending.set(id, finish); signal?.addEventListener('abort', abort, { once: true });
      try { this.write({ jsonrpc: '2.0', id, method, params }); } catch (e) { finish(e); }
    });
  }
  receive(message) {
    if (Object.hasOwn(message, 'id') && !message.method) { this.pending.get(message.id)?.(message.error ? new Error(message.error.message) : null, message.result); return; }
    if (message.method && Object.hasOwn(message, 'id')) {
      if (message.method === 'roots/list') this.write({ jsonrpc: '2.0', id: message.id, result: { roots: this.roots() } });
      else if (message.method === 'ping') this.write({ jsonrpc: '2.0', id: message.id, result: {} });
      else this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'This client does not support sampling or elicitation.' } });
    }
    if (message.method === 'notifications/tools/list_changed' && this.status === 'connected') { const generation=this.generation; this.listTools().then(tools => { if(generation===this.generation&&!this.closed){this.tools = tools; this.report();} }).catch(e => {if(generation===this.generation&&!this.closed)this.fail(e);}); }
  }
  async call(name, args, signal, timeout=120000) {
    if (this.status !== 'connected') throw new Error('MCP server is disconnected. Reconnect it in Settings.');
    if (!this.tools.some(t => t.name === name)) throw new Error('MCP tool no longer exists.');
    return this.sdk?this.sdk.request({method:'tools/call',params:{name,arguments:args}},CallToolResultSchema,{signal,timeout}):this.request('tools/call',{name,arguments:args},signal,timeout);
  }
  fail(error) { this.status = 'error'; this.error=(error.code===401||error.code===403||/401|unauthorized/i.test(error.message))?'Authentication required. Set an encrypted Authorization header in Advanced, then reconnect.':error.message; for (const fn of [...this.pending.values()]) fn(error); this.report(); }
  report() { this.emit({ type: 'mcp-status', id: this.config.id, status: this.status, error: this.error, tools: this.tools.map(t => ({ name: t.name, description: t.description })) }); }
  async stop(explicit = true) {
    const generation = ++this.generation;
    if (explicit) this.closed = true; clearTimeout(this.retryTimer);
    for (const fn of [...this.pending.values()]) fn(new Error('MCP server stopped.'));
    const sdk=this.sdk;this.sdk=null;
    const child = this.child; this.child = null;
    if(sdk)await sdk.close().catch(()=>{});
    if (child) {
      child.stdin.end();
      if (process.platform === 'win32' && child.pid && child.exitCode === null) {
        try { await runProcess('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { timeout: 10000 }); }
        catch { child.kill(); }
      } else child.kill();
    }
    if (generation === this.generation) { this.tools = []; this.status = 'disconnected'; this.report(); }
  }
}

export function serverEnvironment(source=process.env) {
 const allow=new Set(['PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','TEMP','TMP','TMPDIR','USERPROFILE','HOME','APPDATA','LOCALAPPDATA','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMDATA','LANG','LC_ALL','SSL_CERT_FILE','SSL_CERT_DIR','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','UV_CACHE_DIR']);
 return Object.fromEntries(Object.entries(source).filter(([key])=>allow.has(key.toUpperCase())));
}
