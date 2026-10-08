// Simulator starter kit: train to gain strength, sell it for coins, buy
// upgrades with growing prices, and rebirth for a permanent bonus.
const CONFIG = String.raw`--!strict
-- SimConfig: all prices and rates. Cost of level n = baseCost * growth^n.
return {
	storeName = "SimData_v1",
	clickRate = 12, -- most training clicks per second the server accepts
	sellRate = 1, -- coins per point of strength
	upgrades = {
		{ id = "gloves", name = "Gloves", baseCost = 20, growth = 1.25, power = 1 },
		{ id = "dumbbell", name = "Dumbbell", baseCost = 200, growth = 1.3, power = 6 },
		{ id = "coach", name = "Coach", baseCost = 2500, growth = 1.35, power = 40 },
		{ id = "gym", name = "Private Gym", baseCost = 40000, growth = 1.4, power = 300 },
	},
	maxLevel = 200,
	rebirth = { baseCost = 50000, growth = 3, bonus = 0.5 }, -- each rebirth: +50% power forever
}
`;

const ECONOMY = String.raw`--!strict
-- Economy: the simulator's rules as pure functions, so they can be tested.
local Economy = {}

export type Data = { Strength: number, Coins: number, Rebirths: number, Upgrades: { [string]: number } }

function Economy.upgradeCost(def: { baseCost: number, growth: number }, level: number): number
	return math.floor(def.baseCost * def.growth ^ level)
end

function Economy.findUpgrade(config: any, id: string): any?
	for _, def in config.upgrades do
		if def.id == id then
			return def
		end
	end
	return nil
end

-- Strength gained per training click.
function Economy.power(config: any, data: Data): number
	local power = 1
	for _, def in config.upgrades do
		power += def.power * (data.Upgrades[def.id] or 0)
	end
	return power * (1 + config.rebirth.bonus * data.Rebirths)
end

function Economy.train(config: any, data: Data): number
	local gained = Economy.power(config, data)
	data.Strength += gained
	return gained
end

function Economy.sell(config: any, data: Data): number
	local coins = math.floor(data.Strength * config.sellRate)
	data.Coins += coins
	data.Strength = 0
	return coins
end

function Economy.buyUpgrade(config: any, data: Data, id: string): (boolean, string?)
	local def = Economy.findUpgrade(config, id)
	if not def then
		return false, "unknown upgrade"
	end
	local level = data.Upgrades[id] or 0
	if level >= config.maxLevel then
		return false, "max level"
	end
	local cost = Economy.upgradeCost(def, level)
	if data.Coins < cost then
		return false, "not enough coins"
	end
	data.Coins -= cost
	data.Upgrades[id] = level + 1
	return true, nil
end

function Economy.rebirthCost(config: any, rebirths: number): number
	return math.floor(config.rebirth.baseCost * config.rebirth.growth ^ rebirths)
end

-- Rebirth: costs coins, resets strength, coins and upgrades, adds a permanent bonus.
function Economy.rebirth(config: any, data: Data): (boolean, string?)
	if data.Coins < Economy.rebirthCost(config, data.Rebirths) then
		return false, "not enough coins"
	end
	data.Rebirths += 1
	data.Coins = 0
	data.Strength = 0
	table.clear(data.Upgrades)
	return true, nil
end

return Economy
`;

const MAIN = String.raw`-- Simulator: training, selling, upgrades and rebirths, all decided on the server.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Modules = ServerScriptService:WaitForChild("Modules")
local PlayerData = require(Modules:WaitForChild("PlayerData"))
local Leaderstats = require(Modules:WaitForChild("Leaderstats"))
local RemoteGuard = require(Modules:WaitForChild("RemoteGuard"))
local Config = require(ReplicatedStorage:WaitForChild("Simulator"):WaitForChild("SimConfig"))
local Economy = require(ReplicatedStorage.Simulator.Economy)

PlayerData.configure({ storeName = Config.storeName, template = { Strength = 0, Coins = 0, Rebirths = 0, Upgrades = {} } })
Leaderstats.track(PlayerData, { "Coins", "Rebirths" })
PlayerData.start()

local remotes = ReplicatedStorage:FindFirstChild("SimRemotes") or Instance.new("Folder")
remotes.Name = "SimRemotes"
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
local Train, BuyUpgrade, Rebirth = remote("Train"), remote("BuyUpgrade"), remote("Rebirth")
remotes.Parent = ReplicatedStorage

-- The client shows these attributes; it never decides them.
local function sync(player: Player)
	local data = PlayerData.get(player)
	if not data then
		return
	end
	player:SetAttribute("Strength", data.Strength)
	player:SetAttribute("Coins", data.Coins)
	player:SetAttribute("Rebirths", data.Rebirths)
	player:SetAttribute("Power", Economy.power(Config, data))
	for _, def in Config.upgrades do
		player:SetAttribute("Upgrade_" .. def.id, data.Upgrades[def.id] or 0)
	end
	Leaderstats.set(player, "Coins", data.Coins)
	Leaderstats.set(player, "Rebirths", data.Rebirths)
end
PlayerData.loaded:Connect(function(player)
	sync(player)
end)

RemoteGuard.onEvent(Train, { args = {}, rate = Config.clickRate }, function(player)
	local data = PlayerData.get(player)
	if data then
		Economy.train(Config, data)
		sync(player)
	end
end)

RemoteGuard.onEvent(BuyUpgrade, { args = { "string" }, rate = 6, maxStringLength = 40 }, function(player, id)
	local data = PlayerData.get(player)
	if data and Economy.buyUpgrade(Config, data, id) then
		sync(player)
	end
end)

RemoteGuard.onEvent(Rebirth, { args = {}, rate = 1 }, function(player)
	local data = PlayerData.get(player)
	if data and Economy.rebirth(Config, data) then
		sync(player)
	end
end)

-- The sell pad: stand on it to turn strength into coins.
local pad = workspace:FindFirstChild("SellPad")
if not pad then
	pad = Instance.new("Part")
	pad.Name = "SellPad"
	pad.Anchored = true
	pad.Size = Vector3.new(14, 1, 14)
	pad.Position = Vector3.new(0, 0.6, 30)
	pad.Color = Color3.fromRGB(250, 166, 26)
	pad.Material = Enum.Material.Neon
	local board = Instance.new("BillboardGui")
	board.Size = UDim2.fromOffset(220, 60)
	board.StudsOffset = Vector3.new(0, 5, 0)
	local label = Instance.new("TextLabel")
	label.Size = UDim2.fromScale(1, 1)
	label.BackgroundTransparency = 1
	label.Text = "SELL"
	label.Font = Enum.Font.GothamBlack
	label.TextScaled = true
	label.TextColor3 = Color3.new(1, 1, 1)
	label.TextStrokeTransparency = 0.3
	label.Parent = board
	board.Parent = pad
	pad.Parent = workspace
end
local lastSell: { [Player]: number } = {}
pad.Touched:Connect(function(hit)
	local model = hit:FindFirstAncestorOfClass("Model")
	local player = model and Players:GetPlayerFromCharacter(model)
	if not player or os.clock() - (lastSell[player] or 0) < 0.5 then
		return
	end
	lastSell[player] = os.clock()
	local data = PlayerData.get(player)
	if data and data.Strength > 0 then
		Economy.sell(Config, data)
		sync(player)
	end
end)
Players.PlayerRemoving:Connect(function(player)
	lastSell[player] = nil
end)
`;

const UI = String.raw`-- The simulator's screen: stats, a big Train button, upgrades and rebirth.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Config = require(ReplicatedStorage:WaitForChild("Simulator"):WaitForChild("SimConfig"))
local Economy = require(ReplicatedStorage.Simulator.Economy)
local remotes = ReplicatedStorage:WaitForChild("SimRemotes")
local player = Players.LocalPlayer

local function short(n: number): string
	local units = { "", "K", "M", "B", "T", "Qa" }
	local i = 1
	while n >= 1000 and i < #units do
		n /= 1000
		i += 1
	end
	return if i == 1 then tostring(math.floor(n)) else string.format("%.1f%s", n, units[i])
end

local function round(target: GuiObject, radius: number)
	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, radius)
	corner.Parent = target
end

local function text(parent: Instance, props: { [string]: any }): TextLabel
	local label = Instance.new("TextLabel")
	label.BackgroundTransparency = 1
	label.Font = Enum.Font.GothamBold
	label.TextColor3 = Color3.new(1, 1, 1)
	label.TextScaled = true
	for key, value in props do
		(label :: any)[key] = value
	end
	label.Parent = parent
	return label
end

local function button(parent: Instance, props: { [string]: any }, onClick: () -> ()): TextButton
	local b = Instance.new("TextButton")
	b.Font = Enum.Font.GothamBold
	b.TextColor3 = Color3.new(1, 1, 1)
	b.TextScaled = true
	b.AutoButtonColor = true
	for key, value in props do
		(b :: any)[key] = value
	end
	round(b, 12)
	local limit = Instance.new("UITextSizeConstraint")
	limit.MaxTextSize = 28
	limit.Parent = b
	b.Activated:Connect(onClick)
	b.Parent = parent
	return b
end

local gui = Instance.new("ScreenGui")
gui.Name = "SimulatorUi"
gui.ResetOnSpawn = false
gui.ScreenInsets = Enum.ScreenInsets.DeviceSafeInsets

local stats = Instance.new("Frame")
stats.AnchorPoint = Vector2.new(0, 0.5)
stats.Position = UDim2.fromScale(0.01, 0.4)
stats.Size = UDim2.fromScale(0.2, 0.22)
stats.BackgroundColor3 = Color3.fromRGB(30, 31, 34)
stats.BackgroundTransparency = 0.15
round(stats, 14)
local list = Instance.new("UIListLayout")
list.Padding = UDim.new(0.04, 0)
list.Parent = stats
local pad = Instance.new("UIPadding")
pad.PaddingLeft = UDim.new(0.06, 0)
pad.PaddingTop = UDim.new(0.08, 0)
pad.Parent = stats
stats.Parent = gui
local strengthLabel = text(stats, { Size = UDim2.fromScale(0.9, 0.26), TextXAlignment = Enum.TextXAlignment.Left })
local coinsLabel = text(stats, { Size = UDim2.fromScale(0.9, 0.26), TextXAlignment = Enum.TextXAlignment.Left, TextColor3 = Color3.fromRGB(255, 214, 102) })
local powerLabel = text(stats, { Size = UDim2.fromScale(0.9, 0.2), TextXAlignment = Enum.TextXAlignment.Left, TextColor3 = Color3.fromRGB(181, 186, 193) })

button(gui, { Name = "Train", Text = "TRAIN 💪", AnchorPoint = Vector2.new(0.5, 1), Position = UDim2.fromScale(0.5, 0.95), Size = UDim2.fromScale(0.24, 0.12), BackgroundColor3 = Color3.fromRGB(88, 101, 242) }, function()
	remotes.Train:FireServer()
end)

local shop = Instance.new("Frame")
shop.AnchorPoint = Vector2.new(1, 0.5)
shop.Position = UDim2.fromScale(0.99, 0.45)
shop.Size = UDim2.fromScale(0.24, 0.5)
shop.BackgroundColor3 = Color3.fromRGB(30, 31, 34)
shop.BackgroundTransparency = 0.15
round(shop, 14)
local shopList = Instance.new("UIListLayout")
shopList.Padding = UDim.new(0.02, 0)
shopList.HorizontalAlignment = Enum.HorizontalAlignment.Center
shopList.Parent = shop
local shopPad = Instance.new("UIPadding")
shopPad.PaddingTop = UDim.new(0.03, 0)
shopPad.Parent = shop
shop.Parent = gui
text(shop, { Text = "Upgrades", Size = UDim2.fromScale(0.9, 0.1) })

local upgradeButtons: { [string]: TextButton } = {}
for _, def in Config.upgrades do
	upgradeButtons[def.id] = button(shop, { Name = def.id, Size = UDim2.fromScale(0.92, 0.15), BackgroundColor3 = Color3.fromRGB(59, 165, 92) }, function()
		remotes.BuyUpgrade:FireServer(def.id)
	end)
end
local rebirthButton = button(shop, { Name = "Rebirth", Size = UDim2.fromScale(0.92, 0.15), BackgroundColor3 = Color3.fromRGB(235, 69, 158) }, function()
	remotes.Rebirth:FireServer()
end)

gui.Parent = player:WaitForChild("PlayerGui")

local function update()
	local coins = player:GetAttribute("Coins") or 0
	local rebirths = player:GetAttribute("Rebirths") or 0
	strengthLabel.Text = "💪 " .. short(player:GetAttribute("Strength") or 0)
	coinsLabel.Text = "🪙 " .. short(coins)
	powerLabel.Text = string.format("+%s per click · %d rebirths", short(player:GetAttribute("Power") or 1), rebirths)
	for _, def in Config.upgrades do
		local level = player:GetAttribute("Upgrade_" .. def.id) or 0
		local cost = Economy.upgradeCost(def, level)
		local b = upgradeButtons[def.id]
		b.Text = string.format("%s Lv %d · %s", def.name, level, short(cost))
		b.BackgroundColor3 = if coins >= cost then Color3.fromRGB(59, 165, 92) else Color3.fromRGB(78, 80, 88)
	end
	local cost = Economy.rebirthCost(Config, rebirths)
	rebirthButton.Text = "Rebirth · " .. short(cost)
	rebirthButton.BackgroundColor3 = if coins >= cost then Color3.fromRGB(235, 69, 158) else Color3.fromRGB(78, 80, 88)
end

player.AttributeChanged:Connect(update)
update()
`;

const TEST = String.raw`-- Simulator economy: training, selling, prices, max level and rebirth.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Economy = require(ReplicatedStorage.Simulator.Economy)
local Config = require(ReplicatedStorage.Simulator.SimConfig)

local data = { Strength = 0, Coins = 0, Rebirths = 0, Upgrades = {} }
assert(Economy.power(Config, data) == 1, "a new player gains 1 per click")
Economy.train(Config, data)
Economy.train(Config, data)
assert(data.Strength == 2, "training adds power")
assert(Economy.sell(Config, data) == 2 and data.Strength == 0 and data.Coins == 2, "selling turns strength into coins")
local ok, reason = Economy.buyUpgrade(Config, data, "gloves")
assert(not ok and reason == "not enough coins", "upgrades cost coins")
data.Coins = 1000
assert(Economy.buyUpgrade(Config, data, "gloves"), "can buy with enough coins")
assert(data.Coins == 1000 - Config.upgrades[1].baseCost and data.Upgrades.gloves == 1, "the first level costs the base price")
assert(Economy.upgradeCost(Config.upgrades[1], 1) > Config.upgrades[1].baseCost, "prices grow each level")
assert(Economy.power(Config, data) == 2, "gloves add power")
assert(not Economy.buyUpgrade(Config, data, "jetpack"), "unknown upgrades are refused")
data.Upgrades.gloves = Config.maxLevel
data.Coins = 1e300
local _, maxed = Economy.buyUpgrade(Config, data, "gloves")
assert(maxed == "max level", "levels stop at the maximum")
data = { Strength = 5, Coins = Economy.rebirthCost(Config, 0), Rebirths = 0, Upgrades = { gloves = 3 } }
assert(Economy.rebirth(Config, data), "rebirth with enough coins")
assert(data.Rebirths == 1 and data.Coins == 0 and data.Strength == 0 and next(data.Upgrades) == nil, "rebirth resets progress")
assert(Economy.power(Config, data) == 1 + Config.rebirth.bonus, "rebirth gives a permanent bonus")
assert(Economy.rebirthCost(Config, 1) > Economy.rebirthCost(Config, 0), "each rebirth costs more")
`;

export const SIMULATOR = {
  id: 'simulator', name: 'Simulator', genre: 'Simulator',
  description: 'A strength simulator: train to gain strength, sell it for coins, buy upgrades with growing prices and rebirth for a permanent bonus. Fits phones.',
  features: ['Train button and sell pad', 'Four upgrades with price curves in one config', 'Rebirths with a permanent multiplier', 'Server-decided economy with rate-limited remotes', 'Stats and shop UI that scale to phones'],
  team: 'simulator',
  uses: ['PlayerData', 'Leaderstats', 'RemoteGuard'],
  files: [
    { path: 'ReplicatedStorage/Simulator/SimConfig.luau', code: CONFIG },
    { path: 'ReplicatedStorage/Simulator/Economy.luau', code: ECONOMY },
    { path: 'ServerScriptService/Simulator/Main.server.luau', code: MAIN },
    { path: 'StarterPlayer/StarterPlayerScripts/SimulatorUi.client.luau', code: UI },
  ],
  tests: [{ name: 'simulator_economy', code: TEST }],
  next: 'Ask the team to add pets, zones that need strength to enter, a 2x coins game pass, or balance the curve with the economy skill.',
};
