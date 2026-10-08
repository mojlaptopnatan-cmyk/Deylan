const readline = require('node:readline');
let ready = false;
readline.createInterface({ input: process.stdin }).on('line', line => {
  const r = JSON.parse(line);
  if (r.method === 'notifications/initialized') { ready = true; return; }
  if (r.id === undefined) return;
  let result;
  if (r.method === 'initialize') result = { protocolVersion: r.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Studio fixture', version: '1' } };
  else if (!ready) throw new Error('Initialize first');
  else if (r.method === 'tools/list') result = { tools: ['list_roblox_studios', 'get_studio_state'].map(name => ({ name, inputSchema: { type: 'object' } })) };
  else if (r.method === 'tools/call') result = { content: [{ type: 'text', text: JSON.stringify(r.params.name === 'list_roblox_studios' ? { studios: [{ studio_id: 'target', name: 'Test place' }] } : { state: 'edit', studio_id: r.params.arguments.studio_id }) }] };
  else result = {};
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: r.id, result }) + '\n');
});
