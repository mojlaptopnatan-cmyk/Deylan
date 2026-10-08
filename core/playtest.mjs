// Roblox playtest loop. One tool, roblox_playtest, runs the game in Roblox
// Studio through Studio's own MCP server, waits, reads the output and returns
// the errors and warnings. The assistant fixes what failed and playtests again,
// up to a few rounds per task. It only uses tools the Studio server offers.

export const PLAYTEST_ROUNDS = 4;
const ERROR = /\b(error|exception|failed|attempt to (index|call|perform|compare|concatenate)|stack begin|stack end|is not a valid member|unable to|expected .* got|invalid argument|cannot|nil value)\b|Script '[^']+', Line \d+|:\d+: /i;
const WARNING = /\b(warn(ing)?|infinite yield possible|deprecated)\b/i;
const NOISE = /^\s*(Stack Begin|Stack End)\s*$/i;

export const PLAYTEST_TOOL = {
  name: 'roblox_playtest',
  description: 'Playtest the game in the connected Roblox Studio: starts play mode, waits, reads the output, stops, and returns errors and warnings. Optionally runs a Luau check script on the server during play (it should print or error to report results). Use after changing scripts; if it reports errors, fix them and playtest again. Limited rounds per task.',
  schema: { type: 'object', additionalProperties: false, required: [], properties: {
    seconds: { type: 'number', description: 'How long to play before reading output, 3-60; default 10' },
    mode: { type: 'string', enum: ['start_play', 'run_server'], description: 'start_play (with a player, default) or run_server (server only)' },
    check: { type: 'string', description: 'Optional Luau to run on the server during play, e.g. assertions that print results' },
  } },
};

const text = result => (result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
const sleep = (ms, signal) => new Promise((resolve, reject) => { const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason || new Error('Stopped.')); }, { once: true }); });

/** Errors and warnings in Studio output. */
export function readOutput(output) {
  const lines = String(output || '').split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim() && !NOISE.test(l));
  const errors = []; const warnings = [];
  for (const line of lines) { if (WARNING.test(line) && !/\berror\b/i.test(line)) warnings.push(line.slice(0, 500)); else if (ERROR.test(line)) errors.push(line.slice(0, 500)); }
  return { errors: [...new Set(errors)].slice(0, 40), warnings: [...new Set(warnings)].slice(0, 20), lines: lines.length };
}

/**
 * The connected Roblox Studio for a project, or null. The project's own
 * Deylan Sync Studio comes first; another project's synced Studio is never
 * used, so several Studios can work side by side.
 */
export function robloxClient(mcp, projectId = null) {
  const sync = projectId ? mcp.get?.(`deylan-sync:${projectId}`) : null; if (sync?.status === 'connected') return sync;
  for (const client of mcp.values()) if (client.config?.integration === 'roblox' && !client.config.syncProjectId && client.status === 'connected' && client.healthReady !== false) return client;
  return null;
}

export async function playtest(client, args, { signal, round = 1 } = {}) {
  const has = name => client.tools.some(t => t.name === name);
  const seconds = Math.max(3, Math.min(60, Math.round(Number(args.seconds) || 10)));
  const mode = args.mode === 'run_server' ? 'run_server' : 'start_play';
  // Studio windows are chosen in Connections; tools that take a studio_id get that one.
  const studio = (name, input) => client.config.studioId && client.tools.find(t => t.name === name)?.inputSchema?.properties?.studio_id ? { ...input, studio_id: client.config.studioId } : input;
  const call = async (name, input, timeout) => { const result = await client.call(name, studio(name, input), signal, timeout); if (result.isError) throw new Error(`${name}: ${text(result).slice(0, 600) || 'failed'}`); return text(result); };
  const started = Date.now();
  let output = ''; let checkResult = null;
  if (args.check && !has('run_script_in_play_mode')) throw new Error('This Roblox Studio connection cannot run check scripts during play.');
  if (args.check || (!has('start_stop_play') && has('run_script_in_play_mode'))) {
    // Studio runs the code in play mode and stops by itself; the result lists logs and errors.
    const code = typeof args.check === 'string' && args.check.trim() ? args.check.slice(0, 20000) : `task.wait(${seconds})`;
    const raw = await call('run_script_in_play_mode', { code, timeout: seconds + 30, mode }, (seconds + 60) * 1000);
    let parsed = null; try { parsed = JSON.parse(raw); } catch {}
    if (parsed && typeof parsed === 'object') {
      checkResult = { success: parsed.success !== false && !parsed.error, value: String(parsed.value ?? '').slice(0, 2000), error: String(parsed.error || '').slice(0, 2000), timedOut: Boolean(parsed.isTimeout) };
      output = [...(parsed.logs || []), ...(parsed.errors || [])].sort((a, b) => (a.ts || 0) - (b.ts || 0)).map(l => `${/error/i.test(l.level || '') ? 'Error: ' : /warn/i.test(l.level || '') ? 'Warning: ' : ''}${l.message}`).join('\n');
      if (checkResult.error) output += `\nError: ${checkResult.error}`;
    } else output = raw;
  } else if (has('start_stop_play') && has('get_console_output')) {
    const before = await call('get_console_output', {}, 20000).catch(() => '');
    await call('start_stop_play', { mode }, 30000);
    try { await sleep(seconds * 1000, signal); output = await call('get_console_output', {}, 20000); }
    finally { await call('start_stop_play', { mode: 'stop' }, 30000).catch(() => {}); }
    // Only what was printed during this playtest.
    if (before && output.startsWith(before)) output = output.slice(before.length);
    else if (before) { const tail = before.slice(-400); const at = tail ? output.lastIndexOf(tail) : -1; if (at >= 0) output = output.slice(at + tail.length); }
  } else throw new Error('The Roblox Studio MCP server does not offer play mode tools. Update Roblox Studio and its MCP server.');
  const { errors, warnings, lines } = readOutput(output);
  const passed = !errors.length && (checkResult ? checkResult.success && !checkResult.timedOut : true);
  return {
    passed, mode, seconds: Math.round((Date.now() - started) / 1000), round, roundsLeft: Math.max(0, PLAYTEST_ROUNDS - round),
    errors, warnings, outputLines: lines, output: output.slice(-6000), ...(checkResult ? { check: checkResult } : {}),
    next: passed ? 'No errors in the output. Report what was tested; play testing does not prove gameplay is correct.' : round < PLAYTEST_ROUNDS ? 'Fix the cause of these errors in the scripts, then call roblox_playtest again.' : 'No playtest rounds are left for this task. Report the remaining errors to the user.',
  };
}

// Saved tests: Luau files in the project's .deylan/tests folder, written with the
// normal (approved, undoable) file tools. roblox_run_tests runs them all in one
// play session, each in its own pcall, and reports pass or fail per test.
export const TESTS_FOLDER = '.deylan/tests';
export const RUN_TESTS_TOOL = {
  name: 'roblox_run_tests',
  description: `Run the project's saved Roblox tests in Studio play mode (server side) and report each one as passed or failed. Tests are Luau files in ${TESTS_FOLDER}/ (write them with write_file, e.g. ${TESTS_FOLDER}/shop_buy.luau); each test uses assert(...) or error(...) to fail and may use game services. Run after changing game logic; fix failures and run again. Limited rounds per task.`,
  schema: { type: 'object', additionalProperties: false, required: [], properties: {
    names: { type: 'array', items: { type: 'string' }, description: 'Test names (file names without .luau) to run; default all' },
  } },
};
const MARK = 'DEYLAN_TEST';
const safeName = name => String(name).replace(/[^\w-]/g, '_').slice(0, 80);

/** One Luau script that runs every test in its own pcall and prints a result line per test. */
export function testHarness(tests) {
  return [
    `local function __deylanRun(name, fn)`,
    `  local ok, err = pcall(fn)`,
    `  local message = ok and "" or (string.gsub(tostring(err), "[\\r\\n]+", " "))`,
    `  print(string.format("${MARK}|%s|%s|%s", name, ok and "pass" or "fail", message))`,
    `end`,
    ...tests.map(t => `__deylanRun("${safeName(t.name)}", function()\n${t.code}\nend)`),
    `print("${MARK}|__done|pass|")`,
  ].join('\n');
}

/** Results per test from the play output; tests with no line did not run. */
export function readTestOutput(output, names) {
  const results = new Map();
  for (const line of String(output || '').split(/\r?\n/)) {
    const at = line.indexOf(`${MARK}|`); if (at < 0) continue;
    const [, name, status, ...rest] = line.slice(at).split('|');
    if (name && name !== '__done') results.set(name, { name, passed: status === 'pass', error: status === 'pass' ? null : rest.join('|').trim().slice(0, 1000) || 'failed' });
  }
  return names.map(n => results.get(safeName(n)) || { name: safeName(n), passed: false, error: 'Did not run (the test script stopped before it).' });
}

async function playScript(client, code, { signal, timeout = 90 }) {
  const call = client.tools.find(t => t.name === 'run_script_in_play_mode');
  if (!call) throw new Error('This Roblox Studio connection cannot run scripts in play mode. Update Roblox Studio and its MCP server.');
  const input = { code, timeout, mode: 'run_server', ...(client.config.studioId && call.inputSchema?.properties?.studio_id ? { studio_id: client.config.studioId } : {}) };
  const result = await client.call('run_script_in_play_mode', input, signal, (timeout + 60) * 1000);
  const raw = text(result); let parsed = null; try { parsed = JSON.parse(raw); } catch {}
  if (!parsed || typeof parsed !== 'object') return { output: raw, error: result.isError ? raw : '' };
  const output = [...(parsed.logs || []), ...(parsed.errors || [])].sort((a, b) => (a.ts || 0) - (b.ts || 0)).map(l => l.message).join('\n');
  return { output, error: String(parsed.error || ''), timedOut: Boolean(parsed.isTimeout) };
}

/** Runs saved tests in one play session; a script that cannot even start is retried one test at a time. */
export async function runSavedTests(client, tests, { signal, round = 1 } = {}) {
  if (!tests.length) return { ran: 0, passed: 0, failed: 0, results: [], next: `No tests found. Write Luau tests to ${TESTS_FOLDER}/<name>.luau with write_file, then run them.` };
  const started = Date.now();
  const names = tests.map(t => t.name);
  const all = await playScript(client, testHarness(tests), { signal });
  let results = readTestOutput(all.output, names);
  const isolated = !all.output.includes(`${MARK}|`) && (all.error || all.timedOut);
  if (isolated && tests.length > 1) {
    // Nothing ran: usually one test does not compile. Run each alone to find it.
    results = [];
    for (const test of tests) { const one = await playScript(client, testHarness([test]), { signal, timeout: 45 }); const [r] = readTestOutput(one.output, [test.name]); results.push(r.error?.startsWith('Did not run') && one.error ? { ...r, error: one.error.slice(0, 1000) } : r); }
  } else if (isolated && all.error) results = results.map(r => ({ ...r, error: all.error.slice(0, 1000) }));
  const failed = results.filter(r => !r.passed).length;
  const { errors, warnings } = readOutput(all.output.split('\n').filter(l => !l.includes(`${MARK}|`)).join('\n'));
  return { ran: results.length, passed: results.length - failed, failed, results, otherErrors: errors.slice(0, 10), warnings: warnings.slice(0, 10), seconds: Math.round((Date.now() - started) / 1000), round, roundsLeft: Math.max(0, PLAYTEST_ROUNDS - round),
    next: !failed ? 'All tests passed. Report which behaviours they cover; passing tests do not prove the whole game works.' : round < PLAYTEST_ROUNDS ? 'Fix the code (or a wrong test), then run the tests again.' : 'No test rounds are left for this task. Report what still fails.' };
}
