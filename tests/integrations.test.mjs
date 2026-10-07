import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { MCPClient } from '../core/mcp.mjs';
import { Servers } from '../core/servers.mjs';

test('MCP initializes before discovery, paginates, calls tools, and reconnects without old-process races', async t => {
  const client = new MCPClient({ id: 'server-test', name: 'Fixture', command: process.execPath, args: [fileURLToPath(new URL('./mcp-fixture.cjs', import.meta.url))] }); t.after(() => client.stop());
  const tools = await client.start(); assert.deepEqual(tools.map(x => x.name), ['echo', 'inspect']);
  assert.equal((await client.call('echo', { text: 'studio works' })).content[0].text, 'studio works');
  await client.start(); assert.equal(client.status, 'connected'); assert.equal((await client.call('inspect', {})).content[0].text, 'inspected');
  await client.stop(); assert.equal(client.status, 'disconnected'); await assert.rejects(client.call('echo', {}), /disconnected/);
});
test('local server lifecycle tracks and stops only owned subprocesses', async t => {
  const servers = new Servers(); t.after(() => servers.close());
  const result = await servers.start(process.execPath, ['-e', 'setInterval(()=>{},1000)'], process.cwd()); assert.equal(servers.list()[0].pid, result.pid);
  await assert.rejects(servers.stop('foreign-pid'), /not launched/); await servers.stop(result.id); assert.equal(servers.list()[0].status, 'stopped');
});
