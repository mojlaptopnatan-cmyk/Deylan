import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as templates from '../core/library/templates.mjs';
import { BUILTIN_SKILLS } from '../core/library/skills.mjs';

const LUAU = process.env.DEYLAN_LUAU;
const compiler = LUAU && path.join(path.dirname(LUAU), 'luau-compile');

test('every skill is explained and every template module is listed with a path', () => {
  for (const skill of BUILTIN_SKILLS) {
    assert.ok(skill.description && skill.instructions.length > 200, `${skill.id} has a real playbook`);
    for (const t of skill.templates || []) assert.match(t.path, /^(ServerScriptService|ReplicatedStorage|StarterPlayer)\/.+\.luau$/);
  }
  assert.equal(new Set(BUILTIN_SKILLS.map(s => s.id)).size, BUILTIN_SKILLS.length);
});

// With DEYLAN_LUAU pointing at the Luau CLI, compile every module and run PlayerData against a simulated DataStore.
test('template modules compile and PlayerData keeps data safe across servers', { skip: !LUAU }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-luau-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, code] of Object.entries(templates)) {
    const file = path.join(dir, `${name}.luau`); await fs.writeFile(file, code);
    const result = spawnSync(compiler, ['--text', file], { encoding: 'utf8' }); assert.equal(result.status, 0, `${name}: ${result.stderr}`);
  }
  const sim = await fs.readFile(path.resolve('tests/fixtures/datastore-sim.luau'), 'utf8');
  const file = path.join(dir, 'sim.luau');
  await fs.writeFile(file, `local function makeModule(game, Instance, os, task, warn)\n${templates.PLAYER_DATA}\nend\n${sim}`);
  const result = spawnSync(LUAU, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n').filter(l => /^(PASS|FAIL) /.test(l));
  assert.equal(lines.length, 9, result.stdout);
  assert.deepEqual(lines.filter(l => l.startsWith('FAIL')), [], result.stdout);
});
