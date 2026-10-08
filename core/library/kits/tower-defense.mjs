// Tower defense starter kit: a path, waves of enemies, towers you place,
// upgrade and sell, a base to protect, and wins that save.
const CONFIG = String.raw`--!strict
-- TDConfig: the path, enemies, waves and towers. Waves list groups of
-- { enemy, count, seconds between spawns }.
return {
	storeName = "TDData_v1",
	startCash = 350,
	baseHealth = 100,
	intermission = 10,
	pathWidth = 8,
	mapSize = 220,
	path = { { x = -90, z = -80 }, { x = -90, z = 20 }, { x = -20, z = 20 }, { x = -20, z = -40 }, { x = 50, z = -40 }, { x = 50, z = 60 }, { x = 95, z = 60 } },
	enemies = {
		Grunt = { health = 40, speed = 8, reward = 6, damage = 2, size = 2.5, color = { 120, 200, 90 } },
		Runner = { health = 25, speed = 15, reward = 7, damage = 2, size = 2, color = { 250, 210, 80 } },
		Tank = { health = 260, speed = 5, reward = 25, damage = 8, size = 4, color = { 140, 140, 160 } },
		Boss = { health = 2500, speed = 4, reward = 300, damage = 50, size = 7, color = { 200, 60, 80 } },
	},
	waves = {
		{ { "Grunt", 6, 1.2 } },
		{ { "Grunt", 10, 0.9 } },
		{ { "Grunt", 8, 0.8 }, { "Runner", 5, 0.7 } },
		{ { "Runner", 12, 0.5 } },
		{ { "Grunt", 10, 0.6 }, { "Tank", 2, 3 } },
		{ { "Tank", 5, 2 }, { "Runner", 10, 0.4 } },
		{ { "Grunt", 20, 0.35 }, { "Tank", 4, 1.5 } },
		{ { "Runner", 25, 0.3 }, { "Tank", 6, 1.2 } },
		{ { "Tank", 10, 1 }, { "Grunt", 25, 0.25 } },
		{ { "Boss", 1, 0 }, { "Tank", 8, 1.5 } },
	},
	towers = {
		Archer = { cost = 120, range = 24, damage = 9, rate = 1.2, color = { 88, 101, 242 },
			upgrades = { { cost = 140, damage = 15, range = 27 }, { cost = 300, damage = 26, range = 30, rate = 1.6 } } },
		Cannon = { cost = 260, range = 18, damage = 32, rate = 0.5, splash = 7, color = { 60, 60, 70 },
			upgrades = { { cost = 280, damage = 55, splash = 9 }, { cost = 600, damage = 95, rate = 0.65 } } },
		Sniper = { cost = 400, range = 55, damage = 70, rate = 0.33, color = { 59, 165, 92 },
			upgrades = { { cost = 450, damage = 130 }, { cost = 900, damage = 240, rate = 0.45 } } },
	},
	sellRefund = 0.6,
}
`;

const LOGIC = String.raw`--!strict
-- TDLogic: path maths, placement, targeting and waves as pure functions
-- (positions are plain { x, z } numbers), so they can be tested.
local TDLogic = {}

type Point = { x: number, z: number }

function TDLogic.pathLength(path: { Point }): number
	local total = 0
	for i = 2, #path do
		total += math.sqrt((path[i].x - path[i - 1].x) ^ 2 + (path[i].z - path[i - 1].z) ^ 2)
	end
	return total
end

-- Where an enemy is after travelling "distance" along the path; done at the end.
function TDLogic.positionAt(path: { Point }, distance: number): (number, number, boolean)
	local left = math.max(distance, 0)
	for i = 2, #path do
		local a, b = path[i - 1], path[i]
		local length = math.sqrt((b.x - a.x) ^ 2 + (b.z - a.z) ^ 2)
		if left <= length then
			local t = if length > 0 then left / length else 0
			return a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, false
		end
		left -= length
	end
	local last = path[#path]
	return last.x, last.z, true
end

-- Shortest distance from a point to a segment.
function TDLogic.segmentDistance(px: number, pz: number, a: Point, b: Point): number
	local dx, dz = b.x - a.x, b.z - a.z
	local lengthSquared = dx * dx + dz * dz
	local t = if lengthSquared > 0 then math.clamp(((px - a.x) * dx + (pz - a.z) * dz) / lengthSquared, 0, 1) else 0
	local cx, cz = a.x + dx * t, a.z + dz * t
	return math.sqrt((px - cx) ^ 2 + (pz - cz) ^ 2)
end

-- Towers go on open ground: inside the map, off the path, not on another tower.
function TDLogic.canPlace(config: any, x: number, z: number, towers: { Point }): (boolean, string?)
	if x ~= x or z ~= z or math.abs(x) > config.mapSize / 2 - 4 or math.abs(z) > config.mapSize / 2 - 4 then
		return false, "outside the map"
	end
	for i = 2, #config.path do
		if TDLogic.segmentDistance(x, z, config.path[i - 1], config.path[i]) < config.pathWidth / 2 + 3 then
			return false, "on the path"
		end
	end
	for _, tower in towers do
		if math.sqrt((tower.x - x) ^ 2 + (tower.z - z) ^ 2) < 6 then
			return false, "too close to another tower"
		end
	end
	return true, nil
end

export type Enemy = { x: number, z: number, progress: number, health: number }

-- The enemy furthest along the path within range (the usual "first" targeting).
function TDLogic.pickTarget(x: number, z: number, range: number, enemies: { Enemy }): Enemy?
	local best: Enemy? = nil
	for _, enemy in enemies do
		if enemy.health > 0 and (enemy.x - x) ^ 2 + (enemy.z - z) ^ 2 <= range * range then
			if not best or enemy.progress > best.progress then
				best = enemy
			end
		end
	end
	return best
end

-- A tower's stats at an upgrade level (0 = as bought).
function TDLogic.stats(def: any, level: number): { range: number, damage: number, rate: number, splash: number }
	local stats = { range = def.range, damage = def.damage, rate = def.rate, splash = def.splash or 0 }
	for i = 1, math.min(level, #def.upgrades) do
		for key, value in def.upgrades[i] do
			if key ~= "cost" then
				(stats :: any)[key] = value
			end
		end
	end
	return stats
end

-- Cash spent on a tower so far (price plus upgrades), for selling.
function TDLogic.spent(def: any, level: number): number
	local total = def.cost
	for i = 1, math.min(level, #def.upgrades) do
		total += def.upgrades[i].cost
	end
	return total
end

-- The spawn schedule of a wave: { name, delay before it } in order.
function TDLogic.waveSpawns(wave: { { any } }): { { name: string, delay: number } }
	local list = {}
	for _, group in wave do
		for _ = 1, group[2] do
			table.insert(list, { name = group[1], delay = group[3] })
		end
	end
	return list
end

return TDLogic
`;

const MAIN = String.raw`-- Tower defense: enemies walk the path; towers you place shoot them.
local Debris = game:GetService("Debris")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local ServerScriptService = game:GetService("ServerScriptService")

local Modules = ServerScriptService:WaitForChild("Modules")
local PlayerData = require(Modules:WaitForChild("PlayerData"))
local Leaderstats = require(Modules:WaitForChild("Leaderstats"))
local RemoteGuard = require(Modules:WaitForChild("RemoteGuard"))
local Config = require(ReplicatedStorage:WaitForChild("TD"):WaitForChild("TDConfig"))
local Logic = require(ReplicatedStorage.TD.TDLogic)

PlayerData.configure({ storeName = Config.storeName, template = { Wins = 0, BestWave = 0 } })
Leaderstats.track(PlayerData, { "Wins" })
PlayerData.start()

local function rgb(c: { number }): Color3
	return Color3.fromRGB(c[1], c[2], c[3])
end

-- Map: ground, the path and the base, built from code.
local map = workspace:FindFirstChild("TDMap") or Instance.new("Folder")
map.Name = "TDMap"
local function block(name: string, size: Vector3, position: Vector3, color: Color3, material: Enum.Material?): Part
	local p = Instance.new("Part")
	p.Name = name
	p.Anchored = true
	p.Size = size
	p.Position = position
	p.Color = color
	p.Material = material or Enum.Material.Grass
	p.Parent = map
	return p
end
if not map:FindFirstChild("Ground") then
	block("Ground", Vector3.new(Config.mapSize, 2, Config.mapSize), Vector3.new(0, -0.9, 0), Color3.fromRGB(86, 140, 70))
	for i = 2, #Config.path do
		local a, b = Config.path[i - 1], Config.path[i]
		local length = math.sqrt((b.x - a.x) ^ 2 + (b.z - a.z) ^ 2) + Config.pathWidth
		local mid = Vector3.new((a.x + b.x) / 2, 0.1, (a.z + b.z) / 2)
		local horizontal = math.abs(b.x - a.x) > math.abs(b.z - a.z)
		block("Path", if horizontal then Vector3.new(length, 0.2, Config.pathWidth) else Vector3.new(Config.pathWidth, 0.2, length), mid, Color3.fromRGB(196, 160, 110), Enum.Material.Sand)
	end
	local last = Config.path[#Config.path]
	block("Base", Vector3.new(14, 10, 14), Vector3.new(last.x, 5, last.z), Color3.fromRGB(88, 101, 242), Enum.Material.SmoothPlastic)
end
map.Parent = workspace
local enemiesFolder = Instance.new("Folder")
enemiesFolder.Name = "Enemies"
enemiesFolder.Parent = map
local towersFolder = Instance.new("Folder")
towersFolder.Name = "Towers"
towersFolder.Parent = map

local state = ReplicatedStorage:FindFirstChild("TDState") or Instance.new("Folder")
state.Name = "TDState"
state.Parent = ReplicatedStorage

local remotes = ReplicatedStorage:FindFirstChild("TDRemotes") or Instance.new("Folder")
remotes.Name = "TDRemotes"
local function remote(name: string): RemoteEvent
	local existing = remotes:FindFirstChild(name)
	if existing and existing:IsA("RemoteEvent") then
		return existing
	end
	local event = Instance.new("RemoteEvent")
	event.Name = name
	event.Parent = remotes
	return event
end
local PlaceTower, UpgradeTower, SellTower = remote("PlaceTower"), remote("UpgradeTower"), remote("SellTower")
remotes.Parent = ReplicatedStorage

type EnemyState = { x: number, z: number, progress: number, health: number, def: any, part: BasePart }
type TowerState = { x: number, z: number, name: string, level: number, owner: Player, model: BasePart, cooldown: number }
local enemies: { EnemyState } = {}
local towers: { [string]: TowerState } = {}
local cash: { [Player]: number } = {}
local baseHealth = Config.baseHealth
local nextTowerId = 0

local function setCash(player: Player, amount: number)
	cash[player] = amount
	player:SetAttribute("Cash", amount)
end
local function resetCash(player: Player)
	setCash(player, Config.startCash)
end
Players.PlayerAdded:Connect(resetCash)
for _, player in Players:GetPlayers() do
	resetCash(player)
end
Players.PlayerRemoving:Connect(function(player)
	cash[player] = nil
	for id, tower in towers do
		if tower.owner == player then
			tower.model:Destroy()
			towers[id] = nil
		end
	end
end)

local function towerPoints(): { { x: number, z: number } }
	local list = {}
	for _, tower in towers do
		table.insert(list, { x = tower.x, z = tower.z })
	end
	return list
end

local function label(target: BasePart, text: string)
	local board = target:FindFirstChildOfClass("BillboardGui") or Instance.new("BillboardGui")
	board.Size = UDim2.fromOffset(120, 30)
	board.StudsOffset = Vector3.new(0, target.Size.Y / 2 + 1.5, 0)
	local textLabel = board:FindFirstChildOfClass("TextLabel") or Instance.new("TextLabel")
	textLabel.Size = UDim2.fromScale(1, 1)
	textLabel.BackgroundTransparency = 1
	textLabel.Font = Enum.Font.GothamBold
	textLabel.TextScaled = true
	textLabel.TextColor3 = Color3.new(1, 1, 1)
	textLabel.TextStrokeTransparency = 0.4
	textLabel.Text = text
	textLabel.Parent = board
	board.Parent = target
end

RemoteGuard.onEvent(PlaceTower, { args = { "string", "number", "number" }, rate = 4, maxStringLength = 30 }, function(player, name, x, z)
	local def = Config.towers[name]
	if not def or (cash[player] or 0) < def.cost then
		return
	end
	if not Logic.canPlace(Config, x, z, towerPoints()) then
		return
	end
	setCash(player, cash[player] - def.cost)
	nextTowerId += 1
	local id = tostring(nextTowerId)
	local model = Instance.new("Part")
	model.Name = name
	model.Anchored = true
	model.Shape = Enum.PartType.Cylinder
	model.Size = Vector3.new(6, 5, 5)
	model.CFrame = CFrame.new(x, 3, z) * CFrame.Angles(0, 0, math.rad(90))
	model.Color = rgb(def.color)
	model.Material = Enum.Material.SmoothPlastic
	model:SetAttribute("TowerId", id)
	model:SetAttribute("Owner", player.UserId)
	model:SetAttribute("Level", 0)
	model.Parent = towersFolder
	label(model, name)
	towers[id] = { x = x, z = z, name = name, level = 0, owner = player, model = model, cooldown = 0 }
end)

RemoteGuard.onEvent(UpgradeTower, { args = { "string" }, rate = 4, maxStringLength = 12 }, function(player, id)
	local tower = towers[id]
	if not tower or tower.owner ~= player then
		return
	end
	local def = Config.towers[tower.name]
	local upgrade = def.upgrades[tower.level + 1]
	if not upgrade or (cash[player] or 0) < upgrade.cost then
		return
	end
	setCash(player, cash[player] - upgrade.cost)
	tower.level += 1
	tower.model:SetAttribute("Level", tower.level)
	tower.model.Size += Vector3.new(0, 1, 1)
	label(tower.model, string.format("%s Lv %d", tower.name, tower.level + 1))
end)

RemoteGuard.onEvent(SellTower, { args = { "string" }, rate = 4, maxStringLength = 12 }, function(player, id)
	local tower = towers[id]
	if not tower or tower.owner ~= player then
		return
	end
	setCash(player, (cash[player] or 0) + math.floor(Logic.spent(Config.towers[tower.name], tower.level) * Config.sellRefund))
	tower.model:Destroy()
	towers[id] = nil
end)

local function spawnEnemy(name: string)
	local def = Config.enemies[name]
	local part = Instance.new("Part")
	part.Name = name
	part.Anchored = true
	part.CanCollide = false
	part.Shape = Enum.PartType.Ball
	part.Size = Vector3.new(def.size, def.size, def.size)
	part.Color = rgb(def.color)
	part.Material = Enum.Material.SmoothPlastic
	local x, z = Logic.positionAt(Config.path, 0)
	part.Position = Vector3.new(x, def.size / 2, z)
	part.Parent = enemiesFolder
	table.insert(enemies, { x = x, z = z, progress = 0, health = def.health, def = def, part = part })
end

local function shotEffect(from: Vector3, to: Vector3, color: Color3)
	local distance = (to - from).Magnitude
	local beam = Instance.new("Part")
	beam.Anchored = true
	beam.CanCollide = false
	beam.CanQuery = false
	beam.Material = Enum.Material.Neon
	beam.Color = color
	beam.Size = Vector3.new(0.3, 0.3, distance)
	beam.CFrame = CFrame.lookAt(from, to) * CFrame.new(0, 0, -distance / 2)
	beam.Parent = map
	Debris:AddItem(beam, 0.08)
end

local function reward(enemy: EnemyState, shooter: Player)
	if cash[shooter] then
		setCash(shooter, cash[shooter] + enemy.def.reward)
	end
end

-- Move enemies, damage the base, and let towers shoot.
RunService.Heartbeat:Connect(function(dt)
	for i = #enemies, 1, -1 do
		local enemy = enemies[i]
		if enemy.health <= 0 then
			enemy.part:Destroy()
			table.remove(enemies, i)
			continue
		end
		enemy.progress += enemy.def.speed * dt
		local x, z, done = Logic.positionAt(Config.path, enemy.progress)
		enemy.x, enemy.z = x, z
		enemy.part.Position = Vector3.new(x, enemy.def.size / 2, z)
		if done then
			baseHealth = math.max(0, baseHealth - enemy.def.damage)
			state:SetAttribute("BaseHealth", baseHealth)
			enemy.part:Destroy()
			table.remove(enemies, i)
		end
	end
	for _, tower in towers do
		tower.cooldown -= dt
		if tower.cooldown <= 0 then
			local stats = Logic.stats(Config.towers[tower.name], tower.level)
			local target = Logic.pickTarget(tower.x, tower.z, stats.range, enemies) :: EnemyState?
			if target then
				tower.cooldown = 1 / stats.rate
				shotEffect(Vector3.new(tower.x, 4, tower.z), target.part.Position, tower.model.Color)
				local hits = if stats.splash > 0 then {} else { target }
				if stats.splash > 0 then
					for _, enemy in enemies do
						if (enemy.x - target.x) ^ 2 + (enemy.z - target.z) ^ 2 <= stats.splash ^ 2 then
							table.insert(hits, enemy)
						end
					end
				end
				for _, enemy in hits do
					if enemy.health > 0 then
						enemy.health -= stats.damage
						if enemy.health <= 0 then
							reward(enemy, tower.owner)
						end
					end
				end
			end
		end
	end
end)

local function clearBoard()
	for _, enemy in enemies do
		enemy.part:Destroy()
	end
	table.clear(enemies)
	for id, tower in towers do
		tower.model:Destroy()
		towers[id] = nil
	end
	for _, player in Players:GetPlayers() do
		resetCash(player)
	end
	baseHealth = Config.baseHealth
	state:SetAttribute("BaseHealth", baseHealth)
end

-- The game: waves with a break between them, until the base falls or every wave is beaten.
task.spawn(function()
	while true do
		clearBoard()
		local won = true
		for waveNumber, wave in Config.waves do
			state:SetAttribute("Wave", waveNumber)
			state:SetAttribute("Waves", #Config.waves)
			state:SetAttribute("Phase", "Break")
			for left = Config.intermission, 1, -1 do
				state:SetAttribute("TimeLeft", left)
				task.wait(1)
			end
			state:SetAttribute("Phase", "Wave")
			for _, spawn in Logic.waveSpawns(wave) do
				if baseHealth <= 0 then
					break
				end
				spawnEnemy(spawn.name)
				task.wait(spawn.delay)
			end
			while #enemies > 0 and baseHealth > 0 do
				task.wait(0.25)
			end
			for _, player in Players:GetPlayers() do
				local data = PlayerData.get(player)
				if data and waveNumber > data.BestWave then
					data.BestWave = waveNumber
				end
			end
			if baseHealth <= 0 then
				won = false
				break
			end
		end
		state:SetAttribute("Phase", if won then "Victory" else "Defeat")
		if won then
			for _, player in Players:GetPlayers() do
				local data = PlayerData.get(player)
				if data then
					Leaderstats.set(player, "Wins", data.Wins + 1)
				end
			end
		end
		task.wait(10)
	end
end)
`;

const CLIENT = String.raw`-- Tower defense controls: pick a tower, click the ground to place it; click a
-- tower to upgrade or sell it. Works with mouse and touch.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local UserInputService = game:GetService("UserInputService")

local Config = require(ReplicatedStorage:WaitForChild("TD"):WaitForChild("TDConfig"))
local Logic = require(ReplicatedStorage.TD.TDLogic)
local remotes = ReplicatedStorage:WaitForChild("TDRemotes")
local state = ReplicatedStorage:WaitForChild("TDState")
local player = Players.LocalPlayer
local camera = workspace.CurrentCamera

local placing: string? = nil
local selected: BasePart? = nil

local function round(target: GuiObject)
	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 10)
	corner.Parent = target
end
local function makeButton(parent: Instance, text: string, color: Color3, size: UDim2): TextButton
	local b = Instance.new("TextButton")
	b.Size = size
	b.BackgroundColor3 = color
	b.TextColor3 = Color3.new(1, 1, 1)
	b.Font = Enum.Font.GothamBold
	b.TextScaled = true
	b.Text = text
	round(b)
	local limit = Instance.new("UITextSizeConstraint")
	limit.MaxTextSize = 24
	limit.Parent = b
	b.Parent = parent
	return b
end

local gui = Instance.new("ScreenGui")
gui.Name = "TDUi"
gui.ResetOnSpawn = false
gui.ScreenInsets = Enum.ScreenInsets.DeviceSafeInsets

local top = Instance.new("TextLabel")
top.AnchorPoint = Vector2.new(0.5, 0)
top.Position = UDim2.fromScale(0.5, 0.02)
top.Size = UDim2.fromScale(0.5, 0.06)
top.BackgroundColor3 = Color3.fromRGB(30, 31, 34)
top.BackgroundTransparency = 0.2
top.TextColor3 = Color3.new(1, 1, 1)
top.Font = Enum.Font.GothamBold
top.TextScaled = true
round(top)
top.Parent = gui

local bar = Instance.new("Frame")
bar.AnchorPoint = Vector2.new(0.5, 1)
bar.Position = UDim2.fromScale(0.5, 0.97)
bar.Size = UDim2.fromScale(0.6, 0.1)
bar.BackgroundTransparency = 1
local layout = Instance.new("UIListLayout")
layout.FillDirection = Enum.FillDirection.Horizontal
layout.HorizontalAlignment = Enum.HorizontalAlignment.Center
layout.Padding = UDim.new(0.02, 0)
layout.Parent = bar
bar.Parent = gui

local towerButtons: { [string]: TextButton } = {}
local names = {}
for name in Config.towers do
	table.insert(names, name)
end
table.sort(names, function(a, b)
	return Config.towers[a].cost < Config.towers[b].cost
end)
for _, name in names do
	local def = Config.towers[name]
	local b = makeButton(bar, string.format("%s $%d", name, def.cost), Color3.fromRGB(def.color[1], def.color[2], def.color[3]), UDim2.fromScale(0.3, 1))
	b.Activated:Connect(function()
		placing = if placing == name then nil else name
		selected = nil
	end)
	towerButtons[name] = b
end

local panel = Instance.new("Frame")
panel.AnchorPoint = Vector2.new(1, 0.5)
panel.Position = UDim2.fromScale(0.98, 0.5)
panel.Size = UDim2.fromScale(0.18, 0.2)
panel.BackgroundColor3 = Color3.fromRGB(30, 31, 34)
panel.BackgroundTransparency = 0.15
panel.Visible = false
round(panel)
local panelList = Instance.new("UIListLayout")
panelList.Padding = UDim.new(0.05, 0)
panelList.HorizontalAlignment = Enum.HorizontalAlignment.Center
panelList.VerticalAlignment = Enum.VerticalAlignment.Center
panelList.Parent = panel
local upgradeButton = makeButton(panel, "Upgrade", Color3.fromRGB(59, 165, 92), UDim2.fromScale(0.9, 0.38))
local sellButton = makeButton(panel, "Sell", Color3.fromRGB(237, 66, 69), UDim2.fromScale(0.9, 0.38))
panel.Parent = gui
upgradeButton.Activated:Connect(function()
	if selected then
		remotes.UpgradeTower:FireServer(selected:GetAttribute("TowerId"))
	end
end)
sellButton.Activated:Connect(function()
	if selected then
		remotes.SellTower:FireServer(selected:GetAttribute("TowerId"))
		selected = nil
	end
end)

gui.Parent = player:WaitForChild("PlayerGui")

local function update()
	local money = player:GetAttribute("Cash") or 0
	local phase = state:GetAttribute("Phase") or "Break"
	local wave = state:GetAttribute("Wave") or 1
	local waves = state:GetAttribute("Waves") or #Config.waves
	local base = state:GetAttribute("BaseHealth") or Config.baseHealth
	local status = if phase == "Break" then string.format("next wave in %ds", state:GetAttribute("TimeLeft") or 0) elseif phase == "Victory" then "Victory! 🏆" elseif phase == "Defeat" then "The base fell" else "wave in progress"
	top.Text = string.format("Wave %d/%d · %s · ❤️ %d · 💰 %d", wave, waves, status, base, money)
	for name, b in towerButtons do
		b.BackgroundTransparency = if placing == name then 0 else 0.25
		b.Text = string.format("%s%s $%d", if placing == name then "▶ " else "", name, Config.towers[name].cost)
	end
	panel.Visible = selected ~= nil and selected.Parent ~= nil
	if panel.Visible and selected then
		local def = Config.towers[selected.Name]
		local level = selected:GetAttribute("Level") or 0
		local nextUpgrade = def and def.upgrades[level + 1]
		upgradeButton.Text = if nextUpgrade then string.format("Upgrade $%d", nextUpgrade.cost) else "Max level"
		sellButton.Text = string.format("Sell $%d", math.floor(Logic.spent(def, level) * Config.sellRefund))
	end
end
player.AttributeChanged:Connect(update)
state.AttributeChanged:Connect(update)

-- One click or tap: place the chosen tower, or select one of your towers.
UserInputService.InputBegan:Connect(function(input, processed)
	if processed or (input.UserInputType ~= Enum.UserInputType.MouseButton1 and input.UserInputType ~= Enum.UserInputType.Touch) then
		return
	end
	local ray = camera:ScreenPointToRay(input.Position.X, input.Position.Y)
	local result = workspace:Raycast(ray.Origin, ray.Direction * 1000)
	if not result then
		return
	end
	local hit = result.Instance
	if hit:GetAttribute("TowerId") and hit:GetAttribute("Owner") == player.UserId then
		selected = hit
		placing = nil
	elseif placing then
		remotes.PlaceTower:FireServer(placing, result.Position.X, result.Position.Z)
		placing = nil
	else
		selected = nil
	end
	update()
end)
update()
`;

const TEST = String.raw`-- Tower defense rules: path walking, placement, targeting, upgrades and waves.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Logic = require(ReplicatedStorage.TD.TDLogic)
local Config = require(ReplicatedStorage.TD.TDConfig)

local length = Logic.pathLength(Config.path)
local x, z, done = Logic.positionAt(Config.path, 0)
assert(x == Config.path[1].x and z == Config.path[1].z and not done, "enemies start at the first point")
x, z, done = Logic.positionAt(Config.path, length + 5)
assert(done and x == Config.path[#Config.path].x, "enemies finish at the base")
x, z = Logic.positionAt(Config.path, 50)
assert(math.abs(x - Config.path[1].x) < 1e-9 and math.abs(z - (Config.path[1].z + 50)) < 1e-9, "enemies follow the first segment")

assert(not Logic.canPlace(Config, Config.path[2].x, Config.path[2].z, {}), "no towers on the path")
assert(not Logic.canPlace(Config, 1000, 0, {}), "no towers outside the map")
assert(not Logic.canPlace(Config, 0 / 0, 0, {}), "NaN positions are refused")
local spotX, spotZ = Config.path[1].x + 15, Config.path[1].z + 10
assert(Logic.canPlace(Config, spotX, spotZ, {}), "open ground next to the path is fine")
assert(not Logic.canPlace(Config, spotX, spotZ, { { x = spotX + 2, z = spotZ } }), "towers do not stack")

local enemies = {
	{ x = 0, z = 0, progress = 10, health = 10 },
	{ x = 5, z = 0, progress = 30, health = 10 },
	{ x = 100, z = 0, progress = 99, health = 10 },
	{ x = 1, z = 1, progress = 50, health = 0 },
}
local target = Logic.pickTarget(0, 0, 10, enemies)
assert(target == enemies[2], "towers shoot the living enemy furthest along within range")
assert(Logic.pickTarget(0, 0, 1, { enemies[3] }) == nil, "nothing out of range is targeted")

local archer = Config.towers.Archer
assert(Logic.stats(archer, 0).damage == archer.damage, "level 0 uses the base stats")
assert(Logic.stats(archer, 1).damage == archer.upgrades[1].damage and Logic.stats(archer, 1).rate == archer.rate, "upgrades change only what they list")
assert(Logic.stats(archer, 99).damage == archer.upgrades[#archer.upgrades].damage, "levels stop at the last upgrade")
assert(Logic.spent(archer, 2) == archer.cost + archer.upgrades[1].cost + archer.upgrades[2].cost, "spent adds price and upgrades")

for number, wave in Config.waves do
	local spawns = Logic.waveSpawns(wave)
	assert(#spawns > 0, "wave " .. number .. " has enemies")
	for _, spawn in spawns do
		assert(Config.enemies[spawn.name], "wave " .. number .. " uses a known enemy: " .. tostring(spawn.name))
	end
end
-- The first tower is affordable at the start.
local cheapest = math.huge
for _, def in Config.towers do
	cheapest = math.min(cheapest, def.cost)
end
assert(cheapest <= Config.startCash, "players can afford a tower at the start")
`;

export const TOWER_DEFENSE = {
  id: 'tower-defense', name: 'Tower defense', genre: 'Tower defense',
  description: 'Defend the base: enemies walk a path in ten waves; place, upgrade and sell three kinds of towers. Wins save.',
  features: ['Path, map and base built from code', 'Ten waves of four enemy types and a boss', 'Archer, Cannon (splash) and Sniper towers with upgrades', 'Server-checked placement, upgrade and sell', 'Click or tap to place and select towers'],
  team: 'combat',
  uses: ['PlayerData', 'Leaderstats', 'RemoteGuard'],
  files: [
    { path: 'ReplicatedStorage/TD/TDConfig.luau', code: CONFIG },
    { path: 'ReplicatedStorage/TD/TDLogic.luau', code: LOGIC },
    { path: 'ServerScriptService/TD/Main.server.luau', code: MAIN },
    { path: 'StarterPlayer/StarterPlayerScripts/TDClient.client.luau', code: CLIENT },
  ],
  tests: [{ name: 'tower_defense_rules', code: TEST }],
  next: 'Ask the team to replace the shapes with models from the Creator Store, add tower range previews, more maps, or co-op cash sharing.',
};
