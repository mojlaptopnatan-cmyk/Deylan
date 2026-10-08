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

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { testHarness, readTestOutput, runSavedTests, TESTS_FOLDER } from '../core/playtest.mjs';

// A Studio stand-in that "runs" the harness: tests containing BROKEN do not compile, FAIL fails.
function testStudio() {
  const runs = [];
  return { runs, config: { id: 'roblox', name: 'Roblox Studio', integration: 'roblox', studioId: 'S1', enabledGlobally: true }, status: 'connected',
    tools: [{ name: 'run_script_in_play_mode', inputSchema: { type: 'object', properties: { code: {}, studio_id: {} } } }, { name: 'start_stop_play', inputSchema: {} }, { name: 'get_console_output', inputSchema: {} }],
    async call(name, input) {
      runs.push(input);
      if (input.code.includes('BROKEN')) return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: "Expected 'end' (to close 'function'), got <eof>", logs: [], errors: [] }) }] };
      const logs = [...input.code.matchAll(/__deylanRun\("([^"]+)", function\(\)\n([\s\S]*?)\nend\)/g)].map(([, n, code], i) => ({ level: 'Output', ts: i, message: `DEYLAN_TEST|${n}|${code.includes('FAIL') ? 'fail|ServerScript:3: coins should be 10' : 'pass|'}` }));
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, logs: [...logs, { level: 'Output', ts: 99, message: 'DEYLAN_TEST|__done|pass|' }], errors: [] }) }] };
    } };
}

test('the test harness isolates tests and reports each one', () => {
  const script = testHarness([{ name: 'shop buy', code: 'assert(1 == 1)' }]);
  assert.match(script, /__deylanRun\("shop_buy", function\(\)\nassert\(1 == 1\)\nend\)/);
  assert.deepEqual(readTestOutput('noise\nDEYLAN_TEST|a|pass|\nDEYLAN_TEST|b|fail|x: boom', ['a', 'b', 'c']), [
    { name: 'a', passed: true, error: null }, { name: 'b', passed: false, error: 'x: boom' }, { name: 'c', passed: false, error: 'Did not run (the test script stopped before it).' }]);
});

test('saved tests run in one play session; a test that does not compile is found by running each alone', async () => {
  const studio = testStudio();
  const ok = await runSavedTests(studio, [{ name: 'coins', code: 'assert(true)' }, { name: 'shop', code: '-- FAIL' }]);
  assert.equal(studio.runs.length, 1); assert.equal(studio.runs[0].mode, 'run_server'); assert.equal(studio.runs[0].studio_id, 'S1');
  assert.deepEqual([ok.passed, ok.failed], [1, 1]); assert.equal(ok.results[1].error, 'ServerScript:3: coins should be 10'); assert.match(ok.next, /Fix the code/);
  const broken = await runSavedTests(testStudio(), [{ name: 'good', code: 'assert(true)' }, { name: 'bad', code: 'BROKEN function(' }]);
  assert.deepEqual(broken.results.map(r => [r.name, r.passed]), [['good', true], ['bad', false]]); assert.match(broken.results[1].error, /Expected 'end'/);
  assert.match((await runSavedTests(testStudio(), [])).next, /No tests found/);
});

test('roblox_run_tests reads the project tests folder and is offered only with a project and Studio', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-tests-')); t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.mkdir(path.join(folder, TESTS_FOLDER), { recursive: true });
  await fs.writeFile(path.join(folder, TESTS_FOLDER, 'coins.luau'), 'assert(true)'); await fs.writeFile(path.join(folder, TESTS_FOLDER, 'shop.luau'), '-- FAIL'); await fs.writeFile(path.join(folder, TESTS_FOLDER, 'notes.txt'), 'ignored');
  const studio = testStudio(); const approvals = [];
  const store = { directory: path.join(os.tmpdir(), 'deylan-data-x'), data: { settings: {} }, rememberFile() {} };
  const tools = new Tools({ store, permissions: { request: async (p, c, d) => approvals.push(d.arguments) }, mcp: new Map([['roblox', studio]]), desktop: {}, servers: {}, index: { indexes: new Map() }, semantic: {}, vault: null });
  const project = { id: 'p', folder, policies: {} };
  assert.ok(tools.definitions(project).some(d => d.name === 'roblox_run_tests')); assert.ok(!tools.definitions(null).some(d => d.name === 'roblox_run_tests'));
  const result = await tools.run('roblox_run_tests', {}, { project, signal: new AbortController().signal });
  assert.deepEqual(result.results.map(r => [r.name, r.passed]), [['coins', true], ['shop', false]]); assert.deepEqual(approvals[0], { tests: ['coins', 'shop'] });
  assert.deepEqual((await tools.run('roblox_run_tests', { names: ['coins'] }, { project })).results.map(r => r.name), ['coins']);
  await assert.rejects(tools.run('roblox_run_tests', { names: ['nope'] }, { project }), /No saved tests named nope/);
});
