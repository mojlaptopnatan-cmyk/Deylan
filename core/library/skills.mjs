// The built-in skill library: tested know-how members equip, or any chat
// loads on demand with the use_skill tool. Each skill is a short playbook
// (rules, pitfalls, a checklist) and may ship Luau modules to copy in.
import { PLAYER_DATA, REMOTE_GUARD, ROUND_SYSTEM, LEADERSTATS } from './templates.mjs';

const skill = (id, name, group, description, instructions, extra = {}) => ({ id, name, group, description, instructions: instructions.trim(), builtin: true, ...extra });

export const BUILTIN_SKILLS = [
  skill('luau-style', 'Clean Luau', 'Code', 'Typed, modular Luau that reads well and does not leak.', `
- Start modules with \`--!strict\` and type public functions. Fix type errors instead of casting them away.
- One responsibility per ModuleScript. Server code in ServerScriptService, shared modules in ReplicatedStorage, client code in StarterPlayerScripts. Never put secrets or server logic in ReplicatedStorage.
- Get services once at the top with \`game:GetService\`. Never index \`workspace.Part.Child\` blindly: use \`WaitForChild\` (client) or \`FindFirstChild\` and handle nil.
- Use \`task.wait\`, \`task.spawn\`, \`task.delay\`, \`task.defer\`. Never \`wait\`, \`spawn\`, \`delay\` (deprecated, throttled).
- Every \`:Connect\` you make for a temporary object must be disconnected (store the connection, or destroy the instance). Clean up per-player tables on \`PlayerRemoving\`.
- No globals (\`_G\`, \`shared\`) for state; pass modules. Constants in UPPER_CASE, functions camelCase, modules PascalCase.
- Wrap every yielding web call (DataStore, MarketplaceService, HttpService, TeleportService) in \`pcall\` with retries.
- Prefer early returns over deep nesting. Keep functions under ~40 lines.`),

  skill('secure-remotes', 'Secure remotes', 'Security', 'Server authority for every RemoteEvent and RemoteFunction.', `
Exploiters can fire any remote, any number of times, with any arguments. The client asks; the server decides.
- Never accept prices, damage, rewards, positions or cooldowns from the client. Send intent ("buy item X"), and the server looks up the price, checks money and distance, then applies it.
- Validate every argument: \`typeof\`, finite numbers (reject NaN/inf), string length, Instance arguments must be descendants you expect (\`target:IsDescendantOf(workspace.Enemies)\`).
- Rate-limit each remote per player. Check cooldowns on the server.
- Check distance for interactions: the player's character must be near the thing they use.
- Do not use RemoteFunctions server -> client (the client can yield forever); use events instead.
- Use the RemoteGuard module for every handler.
Checklist: list every remote; for each, write which arguments are checked and why the server can trust the result.`, { templates: [{ name: 'RemoteGuard', path: 'ServerScriptService/Modules/RemoteGuard.luau', code: REMOTE_GUARD }] }),

  skill('datastore-sessions', 'Safe player data', 'Data', 'DataStores with session locking, retries, autosave and migration.', `
- Load and save through the PlayerData module (session lock, retries, autosave, BindToClose). Never call SetAsync for player data: use UpdateAsync.
- One key per player ("Player_<UserId>"), one table per player. Keep it under 4 MB; store ids and counts, not Instances.
- Add new fields to the template; reconcile fills them for old saves. Rename or reshape with a Version field and a migration step, never by deleting old keys in place.
- If data fails to load, do not let the player play on a blank profile (that overwrites their save). The module kicks with a friendly message.
- Respect request budgets: no saves on every coin change; autosave on an interval and on leave.
- Test in Studio with API access enabled (Game Settings -> Security). Use a separate store name (e.g. PlayerData_dev) while developing.`, { templates: [{ name: 'PlayerData', path: 'ServerScriptService/Modules/PlayerData.luau', code: PLAYER_DATA }, { name: 'Leaderstats', path: 'ServerScriptService/Modules/Leaderstats.luau', code: LEADERSTATS }] }),

  skill('round-system', 'Round system', 'Gameplay', 'Intermission, rounds, results, with state replicated through attributes.', `
- Use the RoundSystem module: a single server loop owns the phase. Clients only read the RoundState attributes and show UI.
- Teleport players into the map in startRound and return a cleanup function that removes the map clone, resets characters and gives rewards.
- Eliminate players on death or when they leave the arena; end early when one (or zero) remains.
- Never trust the client about who won. Rewards go through PlayerData on the server.
- Handle players joining mid-round (spectate until next round) and leaving (remove from alive list).`, { templates: [{ name: 'RoundSystem', path: 'ServerScriptService/Modules/RoundSystem.luau', code: ROUND_SYSTEM }] }),

  skill('economy-design', 'Game economy', 'Design', 'Currencies, prices, progression curves and sinks that stay balanced.', `
- List every source (how players earn) and every sink (how they spend). An economy with no sinks inflates and rewards stop meaning anything.
- Price curve: cost(n) = base * growth^n with growth 1.12–1.35 for upgrades; income should grow slower than cost so each upgrade takes a little longer (target: next upgrade in 30 s early, 3–5 min mid-game).
- Rebirth/prestige: reset progress for a permanent multiplier (e.g. +25% per rebirth); require roughly 2–3x the time of the previous rebirth.
- Keep all prices and rates in one config ModuleScript so balancing is one file.
- Simulate before shipping: write a small Luau function that plays the curve for 2 hours of play and print time-to-each-upgrade.
- Every currency change happens on the server; log big jumps (possible exploit).`),

  skill('mobile-ui', 'Mobile-ready UI', 'UI', 'ScreenGuis that fit phones, tablets and PCs.', `
- Size and position with Scale, not Offset, for containers. Add UIAspectRatioConstraint to things that must keep their shape (buttons, icons, panels).
- Text: TextScaled with a UITextSizeConstraint (MaxTextSize) so it does not get huge on PC.
- Respect the safe area: ScreenGui.ScreenInsets = DeviceSafeInsets; keep buttons out of the top-left Roblox menu area and the bottom-right jump button.
- Touch targets at least ~44 px on a phone; spacing between buttons.
- Use UIListLayout/UIGridLayout + UIPadding instead of hand-placing items.
- One style: a shared colour/corner/stroke set (UICorner, UIStroke) in a module so every screen matches.
- Test in Studio Device Emulator: a small phone (landscape), a tablet and 1080p.`),

  skill('monetization', 'Fair monetization', 'Business', 'Game passes and developer products done right (and fairly).', `
- Developer products: handle MarketplaceService.ProcessReceipt on the server. Grant once per PurchaseId: record the PurchaseId in the player's data before returning PurchaseGranted. If the player's data is not loaded or saving fails, return NotProcessedYet so Roblox retries.
- Only one script may set ProcessReceipt.
- Game passes: check UserOwnsGamePassAsync on join (pcall, cache the result) and grant on PromptGamePassPurchaseFinished when wasPurchased is true.
- Never sell pay-to-win power that ruins fairness for free players; sell time-savers, cosmetics, extra slots. Show prices clearly; no fake timers.
- Never put purchase grants on the client.`),

  skill('anti-exploit', 'Anti-exploit', 'Security', 'Server-side checks against speed, teleport, noclip and fake rewards.', `
- The server owns money, items, damage and progress. Most exploits are bad remote design; fix that first (see Secure remotes).
- Movement checks on the server: compare a character's position between Heartbeats; if it moves much faster than its WalkSpeed allows (plus a margin for lag, falling and vehicles), move it back instead of kicking.
- Do not kick on a single suspicious frame; count strikes over time. False positives drive players away.
- Damage: the server raycasts or checks distance and cooldown; never apply damage the client reports.
- Keep anti-cheat logic on the server only; client "anti-cheat" can be deleted.`),

  skill('luau-testing', 'Luau tests', 'Quality', 'Small Luau tests in .deylan/tests that prove behaviour.', `
- Put pure logic (prices, damage formulas, inventory rules) in ModuleScripts with no Instance side effects so it is easy to test.
- One test file per behaviour in .deylan/tests/. Use assert(condition, "message") and test edge cases: zero, negative, max values, missing data.
- Run them with roblox_run_tests after every change to that logic and fix the code (or a wrong test) until they pass.
- Test the bug you fixed so it cannot return.`),

  skill('performance', 'Performance', 'Code', 'Smooth frame rate on low-end phones.', `
- Turn on Workspace.StreamingEnabled for big maps; set ModelStreamingMode on models that must stay together.
- Avoid per-frame work: no loops over all parts in RenderStepped/Heartbeat. Use events, CollectionService tags and spatial checks.
- Fewer, bigger parts; anchor everything that does not move; turn off CanTouch/CanQuery on decoration.
- Pool frequently spawned things (projectiles, coins) instead of creating and destroying them every time.
- Set network ownership of server-controlled NPCs to the server (SetNetworkOwner(nil)).
- Measure with the MicroProfiler and Developer Console (Memory, Scripts) before and after optimizing.`),

  skill('level-building', 'Level building', 'Build', 'Readable, good-looking maps that run well.', `
- Block out first with grey parts, playtest the route, then detail.
- Group by purpose: Workspace/Map/{Spawn, Areas, Decoration}. Name things you script against.
- Lighting: Lighting.Technology = Future (or ShadowMap for many lights), add Atmosphere, Sky, Bloom subtle, ColorCorrection light touch.
- Guide players with light, colour and paths; important things contrast with the background.
- Collision: CanCollide off for small decoration; use CollisionGroups for players vs NPCs.
- Keep part count and unique meshes reasonable; reuse models.`),

  skill('npc-ai', 'NPC behaviour', 'Gameplay', 'Pathfinding NPCs that do not get stuck.', `
- Use PathfindingService with an agent size matching the NPC (AgentRadius, AgentHeight, AgentCanJump).
- Follow waypoints with Humanoid:MoveTo and a timeout per waypoint (MoveToFinished can hang); recompute when Path.Blocked fires or the target moves far.
- Throttle path recomputation (e.g. every 0.5–1 s), not every frame.
- Server owns NPCs: SetNetworkOwner(nil) on the root part.
- Use a simple state machine: Idle -> Patrol -> Chase -> Attack -> Return.`),

  skill('blender-to-roblox', 'Blender to Roblox', 'Art', 'Models from Blender that import cleanly.', `
- Apply scale (Ctrl+A -> All Transforms) before export. A stud is roughly 0.28 m, so a 1.8 m human is about 6.4 studs; check the size after import and use the importer's scale option if needed.
- Keep each mesh under Roblox's triangle limit (about 20,000) and use one material/texture per MeshPart where possible.
- Unwrap UVs without overlaps for baked textures; 1024x1024 textures are plenty for most props.
- Set the origin where the object should pivot (doors at the hinge).
- Export FBX (or OBJ) with only the selected objects; name objects as they should appear in Studio.`),

  skill('ui-feel', 'Game feel', 'UI', 'Juice: tweens, sounds and feedback that make actions feel good.', `
- Every action gets feedback within 100 ms: a sound, a small tween (scale 1 -> 1.1 -> 1 with Back easing), a particle burst or number popup.
- Use TweenService with Quad/Back easing, 0.15–0.3 s for UI. Do not tween layout properties every frame.
- Reward moments are bigger: screen shake (small), confetti, a sound with higher pitch for bigger rewards.
- Keep it short and skippable; never block input with long animations.`),
];

export const SKILL_GROUPS = [...new Set(BUILTIN_SKILLS.map(s => s.group))];
