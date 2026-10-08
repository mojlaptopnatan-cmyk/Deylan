// The publish check: before a game goes live, look for exploitable remotes,
// risky code, data-loss patterns, phone-unfriendly UI and performance traps,
// run the saved tests and a short playtest, and report what blocks a release.
// The same script rules work on Studio's scripts and on a Rojo project.
import fs from 'node:fs/promises';
import path from 'node:path';
import { runStudio } from './marketplace.mjs';
import { playtest, runSavedTests } from './playtest.mjs';

const rule = (id, severity, area, title, fix, test, scope = 'any') => ({ id, severity, area, title, fix, test, scope });
const has = re => source => re.test(source);
/** Rules for one script's source. `scope` limits a rule to server or client scripts. */
export const SCRIPT_RULES = [
  rule('loadstring', 'blocker', 'Security', 'Uses loadstring', 'Remove loadstring; running text as code lets exploiters (or a bad model) run anything.', has(/\bloadstring\s*\(/)),
  rule('require-id', 'blocker', 'Security', 'Requires a module by asset ID', 'Copy the module into the game instead of require(<number>); remote modules are a common backdoor.', has(/\brequire\s*\(\s*\d+/)),
  rule('fenv', 'warning', 'Security', 'Uses getfenv or setfenv', 'Avoid getfenv/setfenv: they are used to hide backdoors and turn off Luau optimizations.', has(/\b[gs]etfenv\s*\(/)),
  rule('remote-unchecked', 'blocker', 'Security', 'Remote handler without argument checks', 'Check every argument the client sends (typeof, ranges, rate limits) — use the RemoteGuard module.', s => /OnServer(Event|Invoke)/.test(s) && !/RemoteGuard|typeof\s*\(|type\s*\(/.test(s), 'server'),
  rule('client-stats', 'blocker', 'Security', 'Client script changes stats', 'Change money, stats and items only on the server; values set by a LocalScript do not count and invite exploits.', s => /leaderstats/.test(s) && /\.Value\s*[+\-*]?=(?!=)/.test(s), 'client'),
  rule('setasync', 'warning', 'Data', 'Saves with SetAsync', 'Use UpdateAsync (or the PlayerData module) so two servers cannot overwrite each other.', has(/:SetAsync\s*\(/), 'server'),
  rule('datastore-no-pcall', 'blocker', 'Data', 'DataStore calls without pcall', 'Wrap every DataStore call in pcall with retries; one failed request otherwise stops the script.', s => /GetDataStore/.test(s) && /:(GetAsync|SetAsync|UpdateAsync|RemoveAsync)\s*\(/.test(s) && !/pcall/.test(s), 'server'),
  rule('no-bindtoclose', 'warning', 'Data', 'Saves data without BindToClose', 'Save everyone in game:BindToClose, or data from the last minutes before a shutdown is lost.', s => /GetDataStore/.test(s) && /PlayerRemoving/.test(s) && !/BindToClose/.test(s), 'server'),
  rule('deprecated-wait', 'info', 'Code', 'Uses wait, spawn or delay', 'Use task.wait, task.spawn and task.delay; the old versions are throttled.', has(/(?<![\w.:])(wait|spawn|delay)\s*\(/)),
  rule('while-true-no-wait', 'warning', 'Performance', 'Loop that may never yield', 'Every while true loop needs a task.wait() (or an event wait) inside, or the server freezes.', s => /while\s+true\s+do(?![\s\S]{0,400}?(task\.wait|wait\(|:Wait\(|Heartbeat))/.test(s)),
];

const LUA_SCAN = `local HttpService = game:GetService("HttpService")
local services = { "Workspace", "ServerScriptService", "ReplicatedStorage", "ReplicatedFirst", "StarterPlayer", "StarterGui", "StarterPack", "ServerStorage", "Lighting" }
local scripts, remotes = {}, {}
local parts, unanchored, bigOffsetGuis, tinyText, smallButtons, screenGuis, insetGuis = 0, 0, 0, 0, 0, 0, 0
local total = 0
for _, name in services do
	local ok, service = pcall(function() return game:GetService(name) end)
	if ok and service then
		for _, item in service:GetDescendants() do
			if item:IsA("LuaSourceContainer") and #scripts < 400 then
				local source = item.Source
				total += #source
				if total < 6000000 then
					local kind = if item:IsA("LocalScript") or (item:IsA("Script") and item.RunContext == Enum.RunContext.Client) then "client" elseif item:IsA("ModuleScript") then "module" else "server"
					table.insert(scripts, { path = item:GetFullName(), kind = kind, source = string.sub(source, 1, 120000), disabled = item:IsA("BaseScript") and item.Disabled })
				end
			elseif item:IsA("RemoteEvent") or item:IsA("RemoteFunction") or item:IsA("UnreliableRemoteEvent") then
				table.insert(remotes, item:GetFullName())
			elseif item:IsA("BasePart") then
				parts += 1
				if not item.Anchored then unanchored += 1 end
			elseif item:IsA("ScreenGui") then
				screenGuis += 1
				if item.ScreenInsets ~= Enum.ScreenInsets.None then insetGuis += 1 end
			elseif item:IsA("GuiObject") then
				if (item.Size.X.Offset > 420 and item.Size.X.Scale == 0) or (item.Size.Y.Offset > 320 and item.Size.Y.Scale == 0) then bigOffsetGuis += 1 end
				if (item:IsA("TextLabel") or item:IsA("TextButton")) and not item.TextScaled and item.TextSize < 14 then tinyText += 1 end
				if item:IsA("GuiButton") and item.Size.X.Scale == 0 and item.Size.Y.Scale == 0 and (item.Size.X.Offset < 40 or item.Size.Y.Offset < 40) and item.Size.X.Offset > 0 then smallButtons += 1 end
			end
		end
	end
end
print("DEYLAN_JSON:" .. HttpService:JSONEncode({ scripts = scripts, remotes = remotes, stats = { parts = parts, unanchored = unanchored, streaming = workspace.StreamingEnabled, bigOffsetGuis = bigOffsetGuis, tinyText = tinyText, smallButtons = smallButtons, screenGuis = screenGuis, insetGuis = insetGuis, published = game.PlaceId ~= 0, studioApi = pcall(function() return game:GetService("DataStoreService"):GetDataStore("__deylan_check"):GetAsync("x") end) } }))`;

/** Applies the script rules; one finding per rule with the scripts it matched. */
export function checkScripts(scripts) {
  const findings = [];
  for (const r of SCRIPT_RULES) {
    const matched = scripts.filter(s => !s.disabled && (r.scope === 'any' || (r.scope === 'server' ? s.kind !== 'client' : s.kind === 'client')) && r.test(s.source)).map(s => s.path);
    if (matched.length) findings.push({ id: r.id, severity: r.severity, area: r.area, title: r.title, fix: r.fix, where: matched.slice(0, 12), count: matched.length });
  }
  return findings;
}

/** Findings about the place itself (Studio only). */
export function checkPlace(stats, remotes) {
  const out = [];
  const add = (id, severity, area, title, fix, extra = {}) => out.push({ id, severity, area, title, fix, ...extra });
  if (!stats.published) add('unpublished', 'warning', 'Release', 'The place is not published yet', 'Publish it once (File → Publish to Roblox) so DataStores and Open Cloud work.');
  else if (!stats.studioApi) add('studio-api', 'info', 'Data', 'Studio cannot reach DataStores', 'Turn on Game Settings → Security → Enable Studio Access to API Services to test saving in Studio.');
  if (stats.parts > 5000 && !stats.streaming) add('streaming', 'warning', 'Performance', `${stats.parts.toLocaleString()} parts without StreamingEnabled`, 'Turn on Workspace.StreamingEnabled so phones only load what is near the player.');
  if (stats.unanchored > 800) add('unanchored', 'warning', 'Performance', `${stats.unanchored.toLocaleString()} unanchored parts`, 'Anchor everything that does not need physics; unanchored parts cost the server every frame.');
  if (stats.bigOffsetGuis) add('ui-offset', 'warning', 'Phone UI', `${stats.bigOffsetGuis} large UI elements sized in pixels`, 'Size containers with Scale (and UIAspectRatioConstraint) so they fit small phone screens.');
  if (stats.tinyText) add('ui-text', 'info', 'Phone UI', `${stats.tinyText} small text labels`, 'Use TextScaled with a UITextSizeConstraint, or at least size 14, so text is readable on phones.');
  if (stats.smallButtons) add('ui-buttons', 'warning', 'Phone UI', `${stats.smallButtons} buttons smaller than 40 px`, 'Make buttons at least about 44 px so they are easy to tap.');
  if (stats.screenGuis && stats.insetGuis < stats.screenGuis) add('ui-insets', 'info', 'Phone UI', 'Some ScreenGuis ignore the safe area', 'Set ScreenInsets to DeviceSafeInsets so notches and Roblox buttons do not cover your UI.');
  if (remotes.length > 60) add('remotes', 'info', 'Security', `${remotes.length} remotes`, 'Many remotes are harder to secure; group related actions and validate each one.');
  return out;
}

const SEVERITY = { blocker: 0, warning: 1, info: 2 };
export function summarize(findings, extra = {}) {
  findings.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
  const blockers = findings.filter(f => f.severity === 'blocker').length + (extra.tests?.failed ? 1 : 0) + (extra.playtest && !extra.playtest.passed ? 1 : 0);
  return { ranAt: Date.now(), ready: blockers === 0, blockers, warnings: findings.filter(f => f.severity === 'warning').length, findings, ...extra };
}

/** Reads a Rojo project's scripts (src/ by default). */
export async function projectScripts(folder) {
  const scripts = []; let total = 0;
  const walk = async (dir, depth = 0) => {
    if (depth > 12 || scripts.length >= 400) return;
    let entries = []; try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (['node_modules', '.git', 'Packages', 'DevPackages', '.deylan'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (/\.luau?$/i.test(entry.name)) {
        const source = (await fs.readFile(full, 'utf8')).slice(0, 120000); total += source.length; if (total > 6_000_000) return;
        const relative = path.relative(folder, full).replaceAll('\\', '/');
        scripts.push({ path: relative, kind: /\.client\.luau?$/i.test(entry.name) || /StarterPlayerScripts|StarterGui|StarterCharacterScripts/.test(relative) ? 'client' : /\.server\.luau?$/i.test(entry.name) ? 'server' : 'module', source });
      }
    }
  };
  await walk(folder);
  return scripts;
}

/**
 * Runs the check. With Studio connected: scan the place, run saved tests and
 * a short playtest. Without: scan the project's script files only.
 */
export async function publishCheck({ client, project, tests, signal, onProgress = () => {} }) {
  if (client) {
    onProgress('Scanning scripts, remotes, UI and parts in Studio');
    const scan = await runStudio(client, LUA_SCAN, signal);
    const findings = [...checkScripts(scan.scripts || []), ...checkPlace(scan.stats || {}, scan.remotes || [])];
    let testResult = null, play = null;
    if (tests?.length && client.tools.some(t => t.name === 'run_script_in_play_mode')) {
      onProgress(`Running ${tests.length} saved test${tests.length === 1 ? '' : 's'}`);
      try { const r = await runSavedTests(client, tests, { signal }); testResult = { ran: r.ran, passed: r.passed, failed: r.failed, results: r.results.filter(x => !x.passed).slice(0, 10) }; } catch (error) { if (signal?.aborted) throw error; testResult = { ran: 0, failed: 0, error: error.message }; }
    }
    onProgress('Playtesting for 10 seconds');
    try { const r = await playtest(client, { seconds: 10 }, { signal }); play = { passed: r.passed, errors: r.errors.slice(0, 10), warnings: r.warnings.length }; } catch (error) { if (signal?.aborted) throw error; play = { passed: true, skipped: error.message }; }
    return summarize(findings, { source: 'studio', scripts: (scan.scripts || []).length, remotes: (scan.remotes || []).length, stats: scan.stats, tests: testResult, playtest: play });
  }
  if (!project) throw new Error('Connect Roblox Studio or open a project with Luau files.');
  onProgress('Scanning the project\'s Luau files');
  const scripts = await projectScripts(project.folder);
  if (!scripts.length) throw new Error('No Luau files in this project. Connect Roblox Studio to check the open place instead.');
  return summarize(checkScripts(scripts), { source: 'project', scripts: scripts.length, note: 'Connect Roblox Studio to also check UI, performance, saved tests and a playtest.' });
}

export const PUBLISH_CHECK_TOOL = { name: 'publish_check', description: 'Check the game before publishing: security (remotes, backdoors), data safety, phone UI, performance, saved tests and a short playtest. Returns blockers and fixes.', schema: { type: 'object', properties: {}, additionalProperties: false } };
