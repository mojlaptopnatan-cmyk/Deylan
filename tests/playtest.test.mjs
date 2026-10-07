import test from 'node:test';
import assert from 'node:assert/strict';
import { playtest, readOutput, PLAYTEST_ROUNDS } from '../core/playtest.mjs';
import { Tools } from '../core/tools.mjs';

const reply = text => ({ content: [{ type: 'text', text }] });
function studio({ tools = ['start_stop_play', 'get_console_output', 'run_script_in_play_mode'], console: lines = [], script } = {}) {
  const calls = []; let log = 'Studio started\n';
  return { calls, config: { id: 'roblox', name: 'Roblox Studio', integration: 'roblox', studioId: 'S1', enabledGlobally: true }, status: 'connected',
    tools: tools.map(name => ({ name, inputSchema: { type: 'object', properties: name === 'start_stop_play' ? { mode: { type: 'string' }, studio_id: { type: 'string' } } : {} } })),
    async call(name, input) {
      calls.push([name, input]);
      if (name === 'get_console_output') return reply(log);
      if (name === 'start_stop_play') { if (input.mode !== 'stop') log += lines.join('\n') + '\n'; return reply('ok'); }
      if (name === 'run_script_in_play_mode') return reply(JSON.stringify(script));
      return reply('');
    } };
}

test('output is split into errors and warnings', () => {
  const r = readOutput('Hello\nServerScriptService.Inventory:12: attempt to index nil with \'Coins\'\nStack Begin\nScript \'ServerScriptService.Inventory\', Line 12\nStack End\nInfinite yield possible on \'ReplicatedStorage:WaitForChild("Remotes")\'');
  assert.equal(r.errors.length, 2); assert.equal(r.warnings.length, 1);
});

test('a playtest starts play, reads only the new output, and always stops', async () => {
  const client = studio({ console: ['Loaded 3 items', 'ServerScriptService.Shop:40: attempt to call a nil value'] });
  const result = await playtest(client, { seconds: 3 }, { round: 1 });
  assert.equal(result.passed, false); assert.deepEqual(result.errors, ['ServerScriptService.Shop:40: attempt to call a nil value']);
  assert.doesNotMatch(result.output, /Studio started/);
  assert.deepEqual(client.calls.map(c => c[0]), ['get_console_output', 'start_stop_play', 'get_console_output', 'start_stop_play']);
  assert.deepEqual(client.calls[1][1], { mode: 'start_play', studio_id: 'S1' }); assert.deepEqual(client.calls.at(-1)[1], { mode: 'stop', studio_id: 'S1' });
  assert.equal(result.roundsLeft, PLAYTEST_ROUNDS - 1); assert.match(result.next, /Fix the cause/);
});

test('a check script runs in play mode and its structured result decides the outcome', async () => {
  const client = studio({ script: { success: false, value: '', error: 'assertion failed: coins should be 10', logs: [{ level: 'Output', message: 'checking coins', ts: 1 }], errors: [], duration: 2, isTimeout: false } });
  const result = await playtest(client, { check: 'assert(coins == 10, "coins should be 10")', mode: 'run_server' });
  assert.equal(result.passed, false); assert.equal(result.check.error, 'assertion failed: coins should be 10');
  assert.deepEqual(client.calls[0], ['run_script_in_play_mode', { code: 'assert(coins == 10, "coins should be 10")', timeout: 40, mode: 'run_server' }]);
  const clean = studio({ script: { success: true, value: 'ok', logs: [{ level: 'Output', message: 'all good' }], errors: [], isTimeout: false } });
  assert.equal((await playtest(clean, { check: 'print("all good")' })).passed, true);
  await assert.rejects(playtest(studio({ tools: ['run_code'] }), {}), /does not offer play mode/);
});

test('the playtest tool appears with Roblox Studio, asks approval and is limited per task', async () => {
  const client = studio({ console: ['fine'] }); const approvals = [];
  const tools = new Tools({ store: { directory: '/tmp/x', data: { settings: {} } }, permissions: { request: async (p, category, details) => approvals.push([category, details.round]) }, mcp: new Map([['roblox', client]]), desktop: {}, servers: {}, index: {}, semantic: {}, vault: null });
  client.tools = client.tools.filter(t => t.name !== 'run_script_in_play_mode');
  assert.ok(tools.definitions(null).some(t => t.name === 'roblox_playtest'));
  const signal = new AbortController().signal;
  for (let i = 0; i < PLAYTEST_ROUNDS; i++) assert.equal((await tools.run('roblox_playtest', { seconds: 3 }, { signal })).passed, true);
  await assert.rejects(tools.run('roblox_playtest', { seconds: 3 }, { signal }), /limit/);
  assert.deepEqual(approvals[0], ['external_tool', `1 of ${PLAYTEST_ROUNDS}`]);
  client.status = 'disconnected'; assert.ok(!tools.definitions(null).some(t => t.name === 'roblox_playtest'));
});
