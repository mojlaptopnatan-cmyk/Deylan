// Round-based PvP starter kit: lobby, intermission, an arena round with
// swords, eliminations, kill and win rewards.
const CONFIG = String.raw`--!strict
-- ArenaConfig: round timing, sword stats and rewards.
return {
	storeName = "ArenaData_v1",
	minPlayers = 2,
	intermission = 15,
	roundLength = 120,
	results = 6,
	sword = { damage = 25, cooldown = 0.6, range = 7, width = 5 },
	rewards = { kill = 10, win = 50, play = 5 },
	arenaCenter = { x = 0, y = 2, z = 300 },
	arenaSize = 140,
}
`;

const RULES = String.raw`--!strict
-- ArenaRules: round rules as pure functions so they can be tested.
local ArenaRules = {}

-- Spawn points in a ring, one per player, all inside the arena.
function ArenaRules.spawnPoints(count: number, radius: number): { { x: number, z: number } }
	local points = {}
	for i = 1, count do
		local angle = (i - 1) / math.max(count, 1) * math.pi * 2
		table.insert(points, { x = math.cos(angle) * radius, z = math.sin(angle) * radius })
	end
	return points
end

function ArenaRules.canSwing(lastSwing: number?, now: number, cooldown: number): boolean
	return lastSwing == nil or now - lastSwing >= cooldown
end

-- Coins earned for a round.
function ArenaRules.reward(rewards: { kill: number, win: number, play: number }, kills: number, won: boolean): number
	return rewards.play + kills * rewards.kill + (if won then rewards.win else 0)
end

function ArenaRules.roundOver(alive: number, started: number): boolean
	return if started <= 1 then alive == 0 else alive <= 1
end

return ArenaRules
`;

const MAIN = String.raw`-- Arena: rounds of sword fights. The last one standing wins.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Modules = ServerScriptService:WaitForChild("Modules")
local PlayerData = require(Modules:WaitForChild("PlayerData"))
local Leaderstats = require(Modules:WaitForChild("Leaderstats"))
local RoundSystem = require(Modules:WaitForChild("RoundSystem"))
local Config = require(ReplicatedStorage:WaitForChild("Arena"):WaitForChild("ArenaConfig"))
local Rules = require(ReplicatedStorage.Arena.ArenaRules)

PlayerData.configure({ storeName = Config.storeName, template = { Coins = 0, Wins = 0, Kills = 0 } })
Leaderstats.track(PlayerData, { "Wins", "Coins" })
PlayerData.start()

local center = Vector3.new(Config.arenaCenter.x, Config.arenaCenter.y, Config.arenaCenter.z)

-- The arena and a lobby spawn, built once from code.
local function buildArena(): Model
	local existing = workspace:FindFirstChild("Arena")
	if existing and existing:IsA("Model") then
		return existing
	end
	local arena = Instance.new("Model")
	arena.Name = "Arena"
	local function block(name: string, size: Vector3, position: Vector3, color: Color3)
		local p = Instance.new("Part")
		p.Name = name
		p.Anchored = true
		p.Size = size
		p.Position = position
		p.Color = color
		p.Material = Enum.Material.Slate
		p.Parent = arena
	end
	block("Floor", Vector3.new(Config.arenaSize, 2, Config.arenaSize), center - Vector3.new(0, 1, 0), Color3.fromRGB(70, 74, 82))
	for i = 0, 7 do
		local angle = i / 8 * math.pi * 2
		local spot = center + Vector3.new(math.cos(angle) * 30, 4, math.sin(angle) * 30)
		block("Cover", Vector3.new(6, 8, 6), spot, Color3.fromRGB(110, 115, 125))
	end
	local half = Config.arenaSize / 2
	for _, wall in { { Vector3.new(Config.arenaSize, 12, 2), Vector3.new(0, 6, half) }, { Vector3.new(Config.arenaSize, 12, 2), Vector3.new(0, 6, -half) }, { Vector3.new(2, 12, Config.arenaSize), Vector3.new(half, 6, 0) }, { Vector3.new(2, 12, Config.arenaSize), Vector3.new(-half, 6, 0) } } do
		block("Wall", wall[1], center + wall[2], Color3.fromRGB(50, 52, 58))
	end
	arena.Parent = workspace
	if not workspace:FindFirstChildWhichIsA("SpawnLocation", true) then
		local lobby = Instance.new("SpawnLocation")
		lobby.Name = "LobbySpawn"
		lobby.Anchored = true
		lobby.Size = Vector3.new(12, 1, 12)
		lobby.Position = Vector3.new(0, 0.5, 0)
		lobby.Neutral = true
		lobby.Parent = workspace
	end
	return arena
end
buildArena()

local state = ReplicatedStorage:WaitForChild("RoundState")
local kills: { [Player]: number } = {}
local inRound: { [Player]: boolean } = {}
local lastSwing: { [Player]: number } = {}
local roundSize = 0

local function updateAlive()
	state:SetAttribute("Alive", #RoundSystem.alivePlayers())
end

-- A sword: the server checks the cooldown and who is in front of the swinger.
local function makeSword(owner: Player): Tool
	local tool = Instance.new("Tool")
	tool.Name = "Sword"
	tool.CanBeDropped = false
	local handle = Instance.new("Part")
	handle.Name = "Handle"
	handle.Size = Vector3.new(0.6, 4.5, 0.6)
	handle.Color = Color3.fromRGB(200, 205, 215)
	handle.Material = Enum.Material.Metal
	handle.Parent = tool
	tool.GripPos = Vector3.new(0, -1.6, 0)
	tool.Activated:Connect(function()
		local now = os.clock()
		if not inRound[owner] or not Rules.canSwing(lastSwing[owner], now, Config.sword.cooldown) then
			return
		end
		lastSwing[owner] = now
		local character = owner.Character
		local root = character and character:FindFirstChild("HumanoidRootPart")
		if not character or not root or not root:IsA("BasePart") then
			return
		end
		handle.Color = Color3.fromRGB(255, 255, 255)
		task.delay(0.15, function()
			handle.Color = Color3.fromRGB(200, 205, 215)
		end)
		local params = OverlapParams.new()
		params.FilterType = Enum.RaycastFilterType.Exclude
		params.FilterDescendantsInstances = { character }
		local box = root.CFrame * CFrame.new(0, 0, -Config.sword.range / 2)
		local hit: { [Humanoid]: boolean } = {}
		for _, partHit in workspace:GetPartBoundsInBox(box, Vector3.new(Config.sword.width, 6, Config.sword.range), params) do
			local model = partHit:FindFirstAncestorOfClass("Model")
			local humanoid = model and model:FindFirstChildOfClass("Humanoid")
			local victim = model and Players:GetPlayerFromCharacter(model)
			if humanoid and victim and inRound[victim] and not hit[humanoid] and humanoid.Health > 0 then
				hit[humanoid] = true
				humanoid:SetAttribute("LastHitBy", owner.UserId)
				humanoid:TakeDamage(Config.sword.damage)
			end
		end
	end)
	return tool
end

local function credit(victim: Player, humanoid: Humanoid)
	local killerId = humanoid:GetAttribute("LastHitBy")
	local killer = if type(killerId) == "number" then Players:GetPlayerByUserId(killerId) else nil
	if killer and killer ~= victim and inRound[killer] then
		kills[killer] = (kills[killer] or 0) + 1
	end
end

RoundSystem.configure({
	minPlayers = Config.minPlayers,
	intermission = Config.intermission,
	roundLength = Config.roundLength,
	results = Config.results,
	startRound = function(players: { Player })
		buildArena()
		table.clear(kills)
		table.clear(inRound)
		roundSize = #players
		local points = Rules.spawnPoints(#players, Config.arenaSize / 2 - 15)
		local connections = {}
		for i, player in players do
			local character = player.Character
			local humanoid = character and character:FindFirstChildOfClass("Humanoid")
			if not character or not humanoid or humanoid.Health <= 0 then
				RoundSystem.eliminate(player)
				continue
			end
			inRound[player] = true
			local point = points[i]
			character:PivotTo(CFrame.new(center + Vector3.new(point.x, 4, point.z), center))
			makeSword(player).Parent = player:FindFirstChildOfClass("Backpack")
			table.insert(connections, humanoid.Died:Connect(function()
				credit(player, humanoid)
				inRound[player] = nil
				RoundSystem.eliminate(player)
				updateAlive()
			end))
		end
		updateAlive()
		return function()
			for _, connection in connections do
				connection:Disconnect()
			end
			local alive = RoundSystem.alivePlayers()
			local winner = if #alive == 1 then alive[1] else nil
			state:SetAttribute("Winner", if winner then winner.DisplayName else "")
			for _, player in players do
				local data = PlayerData.get(player)
				if data and player.Parent then
					data.Kills += kills[player] or 0
					Leaderstats.set(player, "Coins", data.Coins + Rules.reward(Config.rewards, kills[player] or 0, player == winner))
					if player == winner then
						Leaderstats.set(player, "Wins", data.Wins + 1)
					end
				end
			end
			table.clear(inRound)
			for _, player in players do
				if player.Parent then
					local backpack = player:FindFirstChildOfClass("Backpack")
					for _, holder in { backpack or player, player.Character or player } do
						local sword = holder:FindFirstChild("Sword")
						if sword then
							sword:Destroy()
						end
					end
					player:LoadCharacter() -- back to the lobby
				end
			end
		end
	end,
	shouldEnd = function(alive: { Player })
		return Rules.roundOver(#alive, roundSize)
	end,
})
RoundSystem.start()

Players.PlayerRemoving:Connect(function(player)
	inRound[player] = nil
	lastSwing[player] = nil
	kills[player] = nil
	updateAlive()
end)
`;

const HUD = String.raw`-- Shows the round phase and timer at the top of the screen.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local state = ReplicatedStorage:WaitForChild("RoundState")
local player = Players.LocalPlayer

local gui = Instance.new("ScreenGui")
gui.Name = "RoundHud"
gui.ResetOnSpawn = false
gui.ScreenInsets = Enum.ScreenInsets.DeviceSafeInsets
local label = Instance.new("TextLabel")
label.AnchorPoint = Vector2.new(0.5, 0)
label.Position = UDim2.fromScale(0.5, 0.02)
label.Size = UDim2.fromScale(0.34, 0.07)
label.BackgroundColor3 = Color3.fromRGB(30, 31, 34)
label.BackgroundTransparency = 0.2
label.TextColor3 = Color3.new(1, 1, 1)
label.Font = Enum.Font.GothamBold
label.TextScaled = true
label.Parent = gui
local corner = Instance.new("UICorner")
corner.CornerRadius = UDim.new(0.3, 0)
corner.Parent = label
local limit = Instance.new("UITextSizeConstraint")
limit.MaxTextSize = 32
limit.Parent = label
gui.Parent = player:WaitForChild("PlayerGui")

local function clock(seconds: number): string
	return string.format("%d:%02d", seconds // 60, seconds % 60)
end

local function update()
	local phase = state:GetAttribute("Phase") or "Waiting"
	local left = state:GetAttribute("TimeLeft") or 0
	if phase == "Waiting" then
		label.Text = "Waiting for players…"
	elseif phase == "Intermission" then
		label.Text = "Next round in " .. clock(left)
	elseif phase == "InRound" then
		label.Text = string.format("⚔️ %s · %d left", clock(left), state:GetAttribute("Alive") or 0)
	else
		local winner = state:GetAttribute("Winner")
		label.Text = if winner and winner ~= "" then "🏆 " .. winner .. " wins!" else "Draw!"
	end
end
state.AttributeChanged:Connect(update)
update()
`;

const TEST = String.raw`-- Arena rules: spawn ring, sword cooldown, rewards and when a round ends.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Rules = require(ReplicatedStorage.Arena.ArenaRules)
local Config = require(ReplicatedStorage.Arena.ArenaConfig)

local points = Rules.spawnPoints(6, 50)
assert(#points == 6, "one spawn point per player")
for i, a in points do
	assert(math.abs(math.sqrt(a.x * a.x + a.z * a.z) - 50) < 1e-6, "spawns are on the ring")
	assert(math.abs(a.x) < Config.arenaSize / 2 and math.abs(a.z) < Config.arenaSize / 2, "spawns are inside the arena")
	for j, b in points do
		if i ~= j then
			assert(math.sqrt((a.x - b.x) ^ 2 + (a.z - b.z) ^ 2) > 10, "players do not spawn on top of each other")
		end
	end
end
assert(Rules.canSwing(nil, 5, 0.6), "the first swing is allowed")
assert(not Rules.canSwing(5, 5.3, 0.6), "swings wait for the cooldown")
assert(Rules.canSwing(5, 5.61, 0.6), "swings work again after the cooldown")
assert(Rules.reward(Config.rewards, 2, true) == Config.rewards.play + 2 * Config.rewards.kill + Config.rewards.win, "winner reward adds kills and the win")
assert(Rules.reward(Config.rewards, 0, false) == Config.rewards.play, "everyone gets something for playing")
assert(Rules.roundOver(1, 4) and not Rules.roundOver(2, 4), "a round ends with one player left")
assert(Rules.roundOver(0, 1) and not Rules.roundOver(1, 1), "a solo test round runs until the player dies or time is up")
`;

export const ARENA = {
  id: 'arena', name: 'Round-based PvP', genre: 'PvP',
  description: 'Rounds of sword fights: a lobby, intermission, an arena built from code, eliminations, and coins for kills and wins.',
  features: ['Round system: waiting, intermission, round, results', 'Server-checked swords with cooldown and hit boxes', 'Kill credit and win rewards that save', 'Arena with cover built from code', 'Round timer and players-left HUD'],
  team: 'combat',
  uses: ['PlayerData', 'Leaderstats', 'RoundSystem'],
  files: [
    { path: 'ReplicatedStorage/Arena/ArenaConfig.luau', code: CONFIG },
    { path: 'ReplicatedStorage/Arena/ArenaRules.luau', code: RULES },
    { path: 'ServerScriptService/Arena/Main.server.luau', code: MAIN },
    { path: 'StarterPlayer/StarterPlayerScripts/RoundHud.client.luau', code: HUD },
  ],
  tests: [{ name: 'arena_rules', code: TEST }],
  next: 'Set minPlayers = 1 in ArenaConfig to test alone in Studio. Then ask the team to add sword animations and sounds, more maps with a vote, or a shop for sword skins.',
};
