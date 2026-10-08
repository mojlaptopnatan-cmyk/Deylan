// Game starter kits: working games (obby, tycoon, simulator, round-based PvP,
// tower defense) installed into Roblox Studio or written into a project as a
// Rojo layout. Kits build their maps from code, keep game rules in pure
// modules, and ship Luau tests in .deylan/tests for roblox_run_tests.
import fs from 'node:fs/promises';
import path from 'node:path';
import { OBBY } from './library/kits/obby.mjs';
import { TYCOON } from './library/kits/tycoon.mjs';
import { SIMULATOR } from './library/kits/simulator.mjs';
import { ARENA } from './library/kits/arena.mjs';
import { TOWER_DEFENSE } from './library/kits/tower-defense.mjs';
import { PLAYER_DATA, REMOTE_GUARD, LEADERSTATS, ROUND_SYSTEM } from './library/templates.mjs';
import { runStudio } from './marketplace.mjs';

export const SHARED_MODULES = {
  PlayerData: { path: 'ServerScriptService/Modules/PlayerData.luau', code: PLAYER_DATA },
  RemoteGuard: { path: 'ServerScriptService/Modules/RemoteGuard.luau', code: REMOTE_GUARD },
  Leaderstats: { path: 'ServerScriptService/Modules/Leaderstats.luau', code: LEADERSTATS },
  RoundSystem: { path: 'ServerScriptService/Modules/RoundSystem.luau', code: ROUND_SYSTEM },
};
export const KITS = [OBBY, TYCOON, SIMULATOR, ARENA, TOWER_DEFENSE];

/** Every file a kit installs: its own scripts, the shared modules it uses, and its tests. */
export function kitFiles(kit) {
  return [...kit.uses.map(name => SHARED_MODULES[name]), ...kit.files];
}

const SERVICES = new Set(['ServerScriptService', 'ReplicatedStorage', 'StarterPlayer', 'ServerStorage', 'StarterGui', 'Workspace']);
/** "ServerScriptService/Obby/Main.server.luau" → service, folders, name and class. */
export function instancePath(file) {
  const parts = file.split('/'); const service = parts[0];
  if (!SERVICES.has(service) || parts.length < 2) throw new Error(`Kit file ${file} must start with a Roblox service.`);
  const base = parts.at(-1); const match = /^([A-Za-z][A-Za-z0-9_]*)(\.server|\.client)?\.luau$/.exec(base);
  if (!match) throw new Error(`Kit file ${file} needs a name like Name.luau, Name.server.luau or Name.client.luau.`);
  return { service, folders: parts.slice(1, -1), name: match[1], className: match[2] === '.server' ? 'Script' : match[2] === '.client' ? 'LocalScript' : 'ModuleScript' };
}

/** A Luau long string that cannot be closed by the text inside it. */
export function longString(text) {
  let level = 1; while (text.includes(`]${'='.repeat(level)}]`)) level++;
  const eq = '='.repeat(level);
  return `[${eq}[\n${text}]${eq}]`;
}

/**
 * The Luau Studio runs to install a kit: folders and scripts are created,
 * scripts that already exist are moved to ServerStorage.DeylanBackup first,
 * and it is one undo step.
 */
export function installScript(kit) {
  const files = kitFiles(kit).map(f => ({ ...instancePath(f.path), code: f.code }));
  const entries = files.map(f => `\t{ service = ${JSON.stringify(f.service)}, folders = { ${f.folders.map(x => JSON.stringify(x)).join(', ')} }, name = ${JSON.stringify(f.name)}, className = ${JSON.stringify(f.className)}, source = ${longString(f.code)} },`).join('\n');
  return `local ChangeHistoryService = game:GetService("ChangeHistoryService")
local HttpService = game:GetService("HttpService")
local began, recording = pcall(function() return ChangeHistoryService:TryBeginRecording("Install ${kit.name}") end)
if not began or not recording then recording = nil ChangeHistoryService:SetWaypoint("Before ${kit.name}") end
local files = {
${entries}
}
local backup = game:GetService("ServerStorage"):FindFirstChild("DeylanBackup") or Instance.new("Folder")
backup.Name = "DeylanBackup"
backup.Parent = game:GetService("ServerStorage")
local created, replaced = {}, {}
for _, file in files do
	local parent = game:GetService(file.service)
	for _, folderName in file.folders do
		local folder = parent:FindFirstChild(folderName)
		if not folder then
			folder = Instance.new("Folder")
			folder.Name = folderName
			folder.Parent = parent
		end
		parent = folder
	end
	local existing = parent:FindFirstChild(file.name)
	if existing then
		existing.Parent = backup
		table.insert(replaced, file.name)
	end
	local instance = Instance.new(file.className)
	instance.Name = file.name
	instance.Source = file.source
	instance.Parent = parent
	table.insert(created, instance:GetFullName())
end
local prebuilt, prebuildError = ${kit.prebuild ? `pcall(function()
${kit.prebuild}
end)` : 'false, nil'}
if recording then ChangeHistoryService:FinishRecording(recording, Enum.FinishRecordingOperation.Commit) else ChangeHistoryService:SetWaypoint("Installed ${kit.name}") end
print("DEYLAN_JSON:" .. HttpService:JSONEncode({ created = created, replaced = replaced, prebuilt = prebuilt, prebuildError = prebuildError and tostring(prebuildError) or nil }))`;
}

/** Checks which of the kit's scripts are in Studio (used when the install printed nothing back). */
export function verifyScript(kit) {
  const paths = kitFiles(kit).map(f => instancePath(f.path)).map(f => `\t{ service = ${JSON.stringify(f.service)}, path = { ${[...f.folders, f.name].map(x => JSON.stringify(x)).join(', ')} } },`).join('\n');
  return `local HttpService = game:GetService("HttpService")
local found, missing = {}, {}
for _, entry in {
${paths}
} do
	local node = game:GetService(entry.service)
	for _, name in entry.path do node = node and node:FindFirstChild(name) end
	table.insert(node and found or missing, entry.service .. "." .. table.concat(entry.path, "."))
end
print("DEYLAN_JSON:" .. HttpService:JSONEncode({ found = found, missing = missing }))`;
}

export async function installInStudio(client, kit, signal) {
  try { return { ...(await runStudio(client, installScript(kit), signal)), ...(kit.prebuild ? {} : { note: 'Parts of this kit (maps, plots) are built by its scripts when the game runs: press Play to see them.' }) }; }
  catch (e) {
    if (!/no output/.test(e.message)) throw e;
    // Some Studio connections run the code but pass no printed output back: check what is there instead of calling it a failure.
    const check = await runStudio(client, verifyScript(kit), signal).catch(() => null);
    if (check?.missing?.length) throw new Error(`Studio did not finish installing ${kit.name}: missing ${check.missing.join(', ')}.`);
    const where = kitFiles(kit).map(f => instancePath(f.path)).map(f => [f.service, ...f.folders, f.name].join('.'));
    return check ? { created: check.found, replaced: [], verified: true, note: 'Studio ran the install without printing a result; every kit script was checked and is in place.' }
      : { created: [], replaced: [], unverified: true, note: `Studio ran the install, but this connection passes no output back, so it was not checked from here. Do not reinstall: look for ${where.join(', ')}${kit.prebuild ? ' and Workspace.ObbyCourse' : ''} with a Studio read tool and continue.` };
  }
}

/** Rojo layout: src/<Service>/... plus a default.project.json when the project has none. */
export async function writeKitToProject(folder, kit) {
  const written = [];
  for (const file of kitFiles(kit)) {
    const target = path.join(folder, 'src', ...file.path.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, file.code); written.push(`src/${file.path}`);
  }
  for (const test of kit.tests) {
    const target = path.join(folder, '.deylan', 'tests', `${test.name}.luau`);
    await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, test.code); written.push(`.deylan/tests/${test.name}.luau`);
  }
  const project = path.join(folder, 'default.project.json');
  try { await fs.access(project); } catch {
    const tree = { $className: 'DataModel' };
    for (const service of ['ServerScriptService', 'ReplicatedStorage', 'ServerStorage']) tree[service] = { $path: `src/${service}` };
    tree.StarterPlayer = { StarterPlayerScripts: { $path: 'src/StarterPlayer/StarterPlayerScripts' } };
    await fs.writeFile(project, JSON.stringify({ name: kit.id, tree }, null, 2) + '\n'); written.push('default.project.json');
  }
  return written;
}

/** Tests also go into Studio's project folder when installing there, so roblox_run_tests finds them. */
export async function writeKitTests(folder, kit) {
  const written = [];
  for (const test of kit.tests) { const target = path.join(folder, '.deylan', 'tests', `${test.name}.luau`); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, test.code); written.push(`.deylan/tests/${test.name}.luau`); }
  return written;
}

export const publicKit = kit => ({ id: kit.id, name: kit.name, genre: kit.genre, description: kit.description, features: kit.features, team: kit.team, files: kitFiles(kit).map(f => f.path), tests: kit.tests.map(t => t.name), next: kit.next });
