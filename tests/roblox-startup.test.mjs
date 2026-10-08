import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { MCPClient, mcpLaunchSpec } from '../core/mcp.mjs';
import { Connections } from '../core/connections.mjs';
import { Permissions } from '../core/permissions.mjs';
import { fixture } from './helpers.mjs';

const fixtureFile = path.resolve('tests/roblox-mcp-fixture.cjs');

test('MCP CMD launch accepts documented, older quoted and already repaired batch arguments', () => {
  const batch = 'C:\\Users\\Example Name & ż\\Roblox\\mcp.bat';
  for (const tail of [batch, '"' + batch + '"', '""' + batch + '""']) {
    const spec = mcpLaunchSpec('cmd.exe', ['/d', '/s', '/c', tail], 'win32');
    assert.equal(spec.args.at(-1), '""' + batch + '""');
    assert.equal(spec.windowsVerbatimArguments, true);
  }
  const direct = mcpLaunchSpec('StudioMCP.exe', [], 'win32');
  assert.equal(direct.windowsVerbatimArguments, undefined);
  const npm = mcpLaunchSpec('npx', ['-y', '@scope/server'], 'win32');
  assert.equal(npm.windowsVerbatimArguments, true);
  assert.match(npm.args.at(-1), /npx\.cmd/);
  assert.throws(() => mcpLaunchSpec('npx', ['a&b'], 'win32'), /shell syntax/);
  assert.equal(mcpLaunchSpec('cmd.exe', ['/c', 'node fixture.exe'], 'win32').args.at(-1), '"node fixture.exe"');
});

test('Studio cmd launch preserves CMD quoting instead of Node backslash escaping', async t => {
  let launch;
  const client = new MCPClient({ id: 'studio', command: 'cmd.exe', args: ['/d', '/s', '/c', '"C:\\Users\\Example Name & ż\\Roblox\\mcp.bat"'] }, {
    platform: 'win32',
    spawnFn(command, args, options) { launch = { command, args, options }; return spawn(process.execPath, [fixtureFile], { ...options, windowsVerbatimArguments: false }); }
  });
  t.after(() => client.stop());
  await client.start();
  assert.equal(launch.options.windowsVerbatimArguments, true);
  assert.deepEqual(launch.args, ['/d', '/s', '/c', '""C:\\Users\\Example Name & ż\\Roblox\\mcp.bat""']);
  assert.equal(client.tools.length, 2);
});

test('failed MCP launcher keeps the exit code and stderr instead of generic disconnected', async t => {
  const client = new MCPClient({ id: 'bad', command: process.execPath, args: ['-e', 'process.stderr.write("StudioMCP.exe was not found\\n"); process.exit(7)'] });
  t.after(() => client.stop());
  await assert.rejects(client.start(), /exit code 7.*StudioMCP.exe was not found/s);
  assert.match(client.error, /StudioMCP.exe was not found/);
  assert.equal(client.retryTimer, undefined);
});

test('Windows official mcp.bat connects through a spaced Unicode path and upgrades stale saved launchers', { skip: process.platform !== 'win32' }, async t => {
  const f = await fixture(t), local = path.join(f.root, 'Example Name & ż'), server = path.join(local, 'Roblox', 'mcp.bat');
  await fs.mkdir(path.dirname(server), { recursive: true });
  await fs.writeFile(server, `@echo off\r\n"${process.execPath}" "${fixtureFile}"\r\n`);
  const c = new Connections({ ...f, mcp: new Map(), permissions: new Permissions(f.store, () => {}), emit: () => {}, discoveryOptions: { home: f.root, env: { ...process.env, LOCALAPPDATA: local }, platform: 'win32' }, run: async () => ({ stdout: '[]', exitCode: 0 }) });
  t.after(() => c.close());
  const saved = c.save({ name: 'Roblox Studio', command: 'missing-old-launcher.exe', args: [], enabledGlobally: false }, 'roblox');
  saved.studioId = 'target';
  // Exercise the old behavior with an actual Windows child, then the repaired
  // full connection. A live Studio installation is not required for this test.
  const broken = new MCPClient({ id: 'old', command: 'cmd.exe', args: ['/d', '/s', '/c', '"' + server + '"'] }, {
    spawnFn(command, _args, options) { return spawn(command, ['/d', '/s', '/c', '"' + server + '"'], { ...options, windowsVerbatimArguments: false }); }
  });
  t.after(() => broken.stop());
  await assert.rejects(broken.start(), /exited|launch failed/i);
  const state = await c.connect('roblox', { projectId: f.project.id });
  assert.equal(state.status, 'connected', state.message);
  assert.equal(state.serverId, saved.id);
  assert.equal(state.tools.length, 2);
  assert.equal(f.store.data.settings.mcp[0].studioId, 'target');
  assert.equal(f.store.data.settings.mcp[0].enabledGlobally, false);
  assert.deepEqual(f.project.mcpIds, [saved.id]);
  assert.equal((await c.connect('roblox')).status, 'connected');
});
