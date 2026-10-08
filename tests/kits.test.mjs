import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { KITS, kitFiles, instancePath, installScript, installInStudio, longString, writeKitToProject, publicKit } from '../core/kits.mjs';

const LUAU = process.env.DEYLAN_LUAU;
const compiler = LUAU && path.join(path.dirname(LUAU), 'luau-compile');

test('kits are complete: files map to Roblox instances, tests and a team', () => {
  assert.deepEqual(KITS.map(k => k.id), ['obby', 'tycoon', 'simulator', 'arena', 'tower-defense']);
  for (const kit of KITS) {
    assert.ok(kit.tests.length && kit.features.length >= 4 && kit.next && kit.team, kit.id);
    const names = kitFiles(kit).map(f => f.path); assert.equal(new Set(names).size, names.length, `${kit.id} has no duplicate files`);
    for (const file of kitFiles(kit)) instancePath(file.path);
    assert.ok(kitFiles(kit).some(f => instancePath(f.path).className === 'Script'), `${kit.id} has a server script`);
    for (const file of kitFiles(kit)) assert.doesNotMatch(file.code, /(?<![.:\w])(wait|spawn|delay)\(/, `${file.path} uses the task library`);
    assert.ok(publicKit(kit).files.length > 2);
  }
  assert.deepEqual(instancePath('StarterPlayer/StarterPlayerScripts/Hud.client.luau'), { service: 'StarterPlayer', folders: ['StarterPlayerScripts'], name: 'Hud', className: 'LocalScript' });
  assert.throws(() => instancePath('Lighting/x.luau'), /Roblox service/);
  assert.equal(longString('a ]] b ]=] c'), '[==[\na ]] b ]=] c]==]', 'long strings pick a level the code does not close');
});

test('a kit writes a Rojo project with its tests', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-kit-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const written = await writeKitToProject(dir, KITS[0]);
  assert.ok(written.includes('src/ServerScriptService/Obby/Main.server.luau') && written.includes('.deylan/tests/obby_course_is_beatable.luau') && written.includes('default.project.json'));
  const project = JSON.parse(await fs.readFile(path.join(dir, 'default.project.json'), 'utf8'));
  assert.equal(project.tree.ServerScriptService.$path, 'src/ServerScriptService');
  await fs.writeFile(path.join(dir, 'default.project.json'), '{"name":"mine"}');
  assert.ok(!(await writeKitToProject(dir, KITS[1])).includes('default.project.json'), "an existing Rojo project file is kept");
});

/** Runs a kit test against the kit's real modules, with stand-ins for game and require. */
function harness(kit, testCode) {
  const modules = kitFiles(kit).filter(f => instancePath(f.path).className === 'ModuleScript');
  const strip = code => code.replace(/^--!strict\n/, '').replace(/^export type /gm, 'type ');
  return `local sources = {}
${modules.map(f => `sources[${JSON.stringify(f.path.replace(/\.luau$/, ''))}] = function(game, require)\n${strip(f.code)}\nend`).join('\n')}
local cache = {}
local function node(p)
	return setmetatable({ __path = p }, { __index = function(self, key)
		if key == "WaitForChild" or key == "FindFirstChild" then return function(_, name) return node(p .. "/" .. name) end end
		return node(p .. "/" .. key)
	end })
end
local game = { GetService = function(_, name) return node(name) end }
local function require(target)
	local p = rawget(target, "__path")
	if cache[p] == nil then
		local source = sources[p]
		if not source then error("no module " .. p) end
		cache[p] = source(game, require)
	end
	return cache[p]
end
local run = function(game, require)
${testCode}
end
run(game, require)
print("KIT_TEST_PASSED")`;
}

test('every kit file and installer compiles, and every kit passes its own tests', { skip: !LUAU }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-kits-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const kit of KITS) {
    const files = [...kitFiles(kit).map(f => ({ name: f.path, code: f.code })), ...kit.tests.map(x => ({ name: x.name, code: x.code })), { name: `${kit.id} installer`, code: installScript(kit) }];
    for (const [i, file] of files.entries()) {
      const target = path.join(dir, `${kit.id}-${i}.luau`); await fs.writeFile(target, file.code);
      const result = spawnSync(compiler, ['--text', target], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${file.name} does not compile:\n${result.stderr}${result.stdout.slice(0, 2000)}`);
    }
    for (const kitTest of kit.tests) {
      const target = path.join(dir, `${kit.id}-${kitTest.name}-run.luau`); await fs.writeFile(target, harness(kit, kitTest.code));
      const result = spawnSync(LUAU, [target], { encoding: 'utf8' });
      assert.match(result.stdout, /KIT_TEST_PASSED/, `${kit.id}/${kitTest.name} failed:\n${result.stderr}${result.stdout}`);
    }
  }
});

test('kits install into Studio (with tests saved for the runner) or a project, with the matching team; Pro only', async t => {
  const { AppService } = await import('../core/service.mjs');
  const { fixture } = await import('./helpers.mjs');
  const f = await fixture(t);
  const lemon = async url => Response.json(url.endsWith('activate') ? { activated: true, license_key: { status: 'active', key: 'K' }, instance: { id: 'i' }, meta: { store_id: 1 } } : { valid: true, license_key: { status: 'active' }, meta: { store_id: 1 } });
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), proOptions: { config: { storeId: 1 }, fetchFn: lemon } });
  await s.start(); t.after(() => s.close());
  await assert.rejects(s.rpc('installKit', { kitId: 'obby', projectId: f.project.id, target: 'project' }), /Game starter kits needs Deylan Pro/);
  assert.ok((await s.rpc('kits')).every(k => k.locked));
  await s.rpc('activateLicense', { key: 'DEYLAN-PRO-0000-0000-0000' });
  const local = await s.rpc('installKit', { kitId: 'tycoon', projectId: f.project.id, target: 'project', addTeam: true });
  assert.ok(local.written.includes('src/ServerScriptService/Tycoon/Main.server.luau'));
  assert.deepEqual(local.team, ['Alex', 'Kai', 'Juno', 'Bram', 'Rin'], 'the tycoon team joins');
  await assert.rejects(s.rpc('installKit', { kitId: 'obby', projectId: f.project.id, target: 'studio' }), /Connect Roblox Studio/);
  // A fake Studio: the installer script runs there and reports what it created.
  const scripts = [];
  const client = { config: { id: 'roblox', name: 'Roblox Studio', integration: 'roblox', enabledGlobally: true }, status: 'connected', tools: [{ name: 'run_code', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }],
    async stop() {}, async call(name, input) { scripts.push(input.command); return { content: [{ type: 'text', text: 'DEYLAN_JSON:{"created":["ServerScriptService.Obby.Main"],"replaced":[]}' }] }; } };
  s.mcp.set('roblox', client);
  const studio = await s.rpc('installKit', { kitId: 'obby', projectId: f.project.id, target: 'studio' });
  assert.deepEqual(studio.created, ['ServerScriptService.Obby.Main']); assert.deepEqual(studio.tests, ['.deylan/tests/obby_course_is_beatable.luau']);
  assert.match(scripts[0], /TryBeginRecording\("Install Obby"\)/); assert.match(scripts[0], /name = "CourseLayout", className = "ModuleScript"/);
  assert.ok(await fs.readFile(path.join(f.folder, '.deylan/tests/obby_course_is_beatable.luau'), 'utf8'));
  // The agent's tool asks first.
  const asked = []; s.on('event', e => { if (e.type === 'permission') { asked.push(e.category); s.permissions.respond(e.id, 'once'); } });
  const viaTool = await s.tools.run('install_starter_kit', { kit: 'simulator', target: 'studio' }, { project: s.store.project(f.project.id) });
  assert.deepEqual(asked, ['external_tool']); assert.match(viaTool.next, /pets/);
});

test('the obby course is built on install, and a Studio that prints nothing back is checked instead of failing', async () => {
  assert.match(installScript(KITS[0]), /pcall\(function\(\)[\s\S]*ObbyCourse[\s\S]*prebuilt = prebuilt/, 'the course is built in edit mode right after installing');
  assert.match(kitFiles(KITS[0]).find(f => f.path.endsWith('Course.server.luau')).code, /GetAttribute\("MoveX"\)/, 'a prebuilt course still gets moving platforms');
  const studio = replies => ({ config: { name: 'Roblox Studio' }, tools: [{ name: 'run_code', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }], async call() { return { content: [{ type: 'text', text: replies.shift() || '' }] }; } });
  const all = kitFiles(KITS[0]).map(f => instancePath(f.path)).map(f => [f.service, ...f.folders, f.name].join('.'));
  const checked = await installInStudio(studio(['', `DEYLAN_JSON:${JSON.stringify({ found: all, missing: [] })}`]), KITS[0]);
  assert.equal(checked.verified, true); assert.deepEqual(checked.created, all);
  const silent = await installInStudio(studio(['', '']), KITS[0]);
  assert.equal(silent.unverified, true); assert.match(silent.note, /Do not reinstall[\s\S]*Workspace.ObbyCourse/);
  await assert.rejects(installInStudio(studio(['', `DEYLAN_JSON:${JSON.stringify({ found: [], missing: ['ServerScriptService.Obby.Main'] })}`]), KITS[0]), /missing ServerScriptService.Obby.Main/);
});
