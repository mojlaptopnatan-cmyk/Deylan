const readline = require('node:readline');
let initialized = false; let notified = false;
const send = data => process.stdout.write(JSON.stringify(data) + '\n');
readline.createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') { initialized = true; return send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'test-server', version: '1' } } }); }
  if (message.method === 'notifications/initialized') { notified = true; return; }
  if (!message.id) return;
  if (!initialized || !notified) return send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'Initialize first' } });
  if (message.method === 'tools/list') {
    if (!message.params.cursor) return send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }], nextCursor: 'page-two' } });
    return send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'inspect', inputSchema: { type: 'object', properties: {} } }] } });
  }
  if (message.method === 'tools/call') return send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: message.params.arguments.text || 'inspected' }] } });
  send({ jsonrpc: '2.0', id: message.id, result: {} });
});
