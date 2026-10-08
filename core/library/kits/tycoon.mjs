// Tycoon starter kit: claimable plots, droppers on a conveyor, purchase
// buttons that unlock in order, and saved progress.
const CONFIG = String.raw`--!strict
-- TycoonConfig: every price and rate in one place. Items unlock when the
-- items they require are owned. Kinds: dropper (makes cash), upgrader
-- (multiplies drops), decor (looks).
return {
	plots = 4,
	storeName = "TycoonData_v1",
	maxDrops = 60, -- live drops per plot, to keep servers smooth
	items = {
		{ id = "dropper1", name = "Dropper", price = 0, kind = "dropper", value = 1, interval = 2, slot = 1, requires = {} },
		{ id = "dropper2", name = "Dropper II", price = 50, kind = "dropper", value = 2, interval = 2, slot = 2, requires = { "dropper1" } },
		{ id = "walls", name = "Walls", price = 120, kind = "decor", requires = { "dropper1" } },
		{ id = "upgrader1", name = "Polisher (x2)", price = 300, kind = "upgrader", multiplier = 2, requires = { "dropper2" } },
		{ id = "dropper3", name = "Big Dropper", price = 600, kind = "dropper", value = 5, interval = 2.5, slot = 3, requires = { "dropper2" } },
		{ id = "dropper4", name = "Golden Dropper", price = 2000, kind = "dropper", value = 15, interval = 3, slot = 4, requires = { "dropper3", "upgrader1" } },
		{ id = "upgrader2", name = "Refinery (x3)", price = 6000, kind = "upgrader", multiplier = 3, requires = { "dropper4" } },
		{ id = "tower", name = "Tower", price = 15000, kind = "decor", requires = { "upgrader2" } },
	},
}
`;

const LOGIC = String.raw`--!strict
-- TycoonLogic: the rules, with no Instances, so they can be tested.
local TycoonLogic = {}

export type Item = { id: string, name: string, price: number, kind: string, requires: { string }, value: number?, interval: number?, multiplier: number?, slot: number? }

function TycoonLogic.find(items: { Item }, id: string): Item?
	for _, item in items do
		if item.id == id then
			return item
		end
	end
	return nil
end

local function owns(owned: { [string]: boolean }, ids: { string }): boolean
	for _, id in ids do
		if not owned[id] then
			return false
		end
	end
	return true
end

-- Items whose buttons show now: not owned yet, with everything they need owned.
function TycoonLogic.available(items: { Item }, owned: { [string]: boolean }): { Item }
	local list = {}
	for _, item in items do
		if not owned[item.id] and owns(owned, item.requires) then
			table.insert(list, item)
		end
	end
	return list
end

function TycoonLogic.canBuy(items: { Item }, owned: { [string]: boolean }, cash: number, id: string): (boolean, string?)
	local item = TycoonLogic.find(items, id)
	if not item then
		return false, "unknown item"
	end
	if owned[id] then
		return false, "already owned"
	end
	if not owns(owned, item.requires) then
		return false, "locked"
	end
	if cash < item.price then
		return false, "not enough cash"
	end
	return true, nil
end

-- Buys an item: marks it owned and returns the cash left.
function TycoonLogic.buy(items: { Item }, owned: { [string]: boolean }, cash: number, id: string): number
	local ok, reason = TycoonLogic.canBuy(items, owned, cash, id)
	if not ok then
		error(reason)
	end
	owned[id] = true
	return cash - (TycoonLogic.find(items, id) :: Item).price
end

-- What one drop from a dropper is worth with the upgraders owned.
function TycoonLogic.dropValue(items: { Item }, owned: { [string]: boolean }, dropper: Item): number
	local value = dropper.value or 0
	for _, item in items do
		if item.kind == "upgrader" and owned[item.id] then
			value *= item.multiplier or 1
		end
	end
	return value
end

-- Cash per second, for the HUD and for balancing.
function TycoonLogic.income(items: { Item }, owned: { [string]: boolean }): number
	local total = 0
	for _, item in items do
		if item.kind == "dropper" and owned[item.id] then
			total += TycoonLogic.dropValue(items, owned, item) / (item.interval or 1)
		end
	end
	return total
end

return TycoonLogic
`;

const MAIN = String.raw`-- Tycoon: claim a plot, buy droppers, collect cash, keep buying.
local Debris = game:GetService("Debris")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Modules = ServerScriptService:WaitForChild("Modules")
local PlayerData = require(Modules:WaitForChild("PlayerData"))
local Leaderstats = require(Modules:WaitForChild("Leaderstats"))
local Config = require(ReplicatedStorage:WaitForChild("Tycoon"):WaitForChild("TycoonConfig"))
local Logic = require(ReplicatedStorage.Tycoon.TycoonLogic)

PlayerData.configure({ storeName = Config.storeName, template = { Cash = 0, Owned = {} } })
Leaderstats.track(PlayerData, { "Cash" })
PlayerData.start()

local SIZE = 80
local root = workspace:FindFirstChild("Tycoons") or Instance.new("Folder")
root.Name = "Tycoons"
root.Parent = workspace

type Plot = { model: Model, origin: Vector3, owner: Player?, pending: number, built: { Instance }, buttons: { Instance }, drops: number, collect: BasePart, claim: BasePart }
local plots: { Plot } = {}

local function part(props: { [string]: any }): Part
	local p = Instance.new("Part")
	p.Anchored = true
	p.TopSurface = Enum.SurfaceType.Smooth
	p.Material = Enum.Material.SmoothPlastic
	for key, value in props do
		(p :: any)[key] = value
	end
	return p
end

local function sign(target: BasePart, text: string, color: Color3)
	local board = target:FindFirstChild("Sign") :: BillboardGui? or Instance.new("BillboardGui")
	board.Name = "Sign"
	board.Size = UDim2.fromOffset(200, 50)
	board.StudsOffset = Vector3.new(0, 3, 0)
	board.AlwaysOnTop = false
	local label = board:FindFirstChildOfClass("TextLabel") or Instance.new("TextLabel")
	label.Size = UDim2.fromScale(1, 1)
	label.BackgroundTransparency = 1
	label.Font = Enum.Font.GothamBold
	label.TextScaled = true
	label.TextColor3 = color
	label.TextStrokeTransparency = 0.4
	label.Text = text
	label.Parent = board
	board.Parent = target
end

local function playerTouching(hit: BasePart): Player?
	local model = hit:FindFirstAncestorOfClass("Model")
	return if model then Players:GetPlayerFromCharacter(model) else nil
end

-- Builds one empty plot: floor, conveyor, collector, claim and collect pads.
local function makePlot(index: number): Plot
	local origin = Vector3.new((index - 1) * (SIZE + 20) - (Config.plots - 1) * (SIZE + 20) / 2, 0, 120)
	local model = Instance.new("Model")
	model.Name = "Plot" .. index
	part({ Name = "Floor", Size = Vector3.new(SIZE, 1, SIZE), Position = origin, Color = Color3.fromRGB(74, 78, 87), Parent = model })
	local conveyor = part({ Name = "Conveyor", Size = Vector3.new(6, 1, 50), Position = origin + Vector3.new(-20, 1, 0), Color = Color3.fromRGB(40, 40, 46), Material = Enum.Material.DiamondPlate, Parent = model })
	conveyor.AssemblyLinearVelocity = Vector3.new(0, 0, 10) -- moves anything resting on it
	local collector = part({ Name = "Collector", Size = Vector3.new(8, 4, 4), Position = origin + Vector3.new(-20, 2.5, 27), Color = Color3.fromRGB(59, 165, 92), Material = Enum.Material.Neon, Parent = model })
	local collect = part({ Name = "CollectPad", Size = Vector3.new(8, 1, 8), Position = origin + Vector3.new(-6, 1, 32), Color = Color3.fromRGB(250, 166, 26), Material = Enum.Material.Neon, Parent = model })
	local claim = part({ Name = "ClaimPad", Size = Vector3.new(10, 1, 10), Position = origin + Vector3.new(0, 1, -SIZE / 2 + 8), Color = Color3.fromRGB(88, 101, 242), Material = Enum.Material.Neon, Parent = model })
	sign(claim, "Claim this tycoon", Color3.new(1, 1, 1))
	sign(collect, "Collect $0", Color3.fromRGB(255, 230, 150))
	model.Parent = root
	local plot: Plot = { model = model, origin = origin, owner = nil, pending = 0, built = {}, buttons = {}, drops = 0, collect = collect, claim = claim }
	collector.Touched:Connect(function(hit)
		if hit:GetAttribute("Plot") ~= index then
			return
		end
		plot.pending += hit:GetAttribute("Value") or 0
		hit:SetAttribute("Plot", nil)
		hit:Destroy()
		sign(collect, string.format("Collect $%d", plot.pending), Color3.fromRGB(255, 230, 150))
	end)
	return plot
end

local refreshButtons: (Plot) -> ()

local function dropperLoop(plot: Plot, index: number, item: Logic.Item, head: BasePart)
	while head.Parent and plot.owner do
		task.wait(item.interval or 2)
		if plot.drops < Config.maxDrops and plot.owner then
			local owned = (PlayerData.get(plot.owner) or { Owned = {} }).Owned
			local drop = part({ Name = "Drop", Anchored = false, Size = Vector3.new(1.2, 1.2, 1.2), Position = head.Position - Vector3.new(0, 2.8, 0), Color = Color3.fromRGB(255, 214, 102), Material = Enum.Material.Neon })
			drop:SetAttribute("Plot", index)
			drop:SetAttribute("Value", Logic.dropValue(Config.items, owned, item))
			plot.drops += 1
			drop.Destroying:Connect(function()
				plot.drops -= 1
			end)
			drop.Parent = plot.model
			Debris:AddItem(drop, 25)
		end
	end
end

local function build(plot: Plot, index: number, item: Logic.Item)
	local o = plot.origin
	if item.kind == "dropper" then
		local z = -20 + ((item.slot or 1) - 1) * 10
		local head = part({ Name = item.name, Size = Vector3.new(4, 4, 4), Position = o + Vector3.new(-20, 8, z), Color = Color3.fromRGB(150, 155, 170), Parent = plot.model })
		local stand = part({ Name = "Stand", Size = Vector3.new(1, 7, 1), Position = o + Vector3.new(-23, 4, z), Color = Color3.fromRGB(90, 90, 100), Parent = plot.model })
		table.insert(plot.built, head)
		table.insert(plot.built, stand)
		task.spawn(dropperLoop, plot, index, item, head)
	elseif item.kind == "upgrader" then
		local arch = part({ Name = item.name, Size = Vector3.new(8, 6, 1), Position = o + Vector3.new(-20, 4, 12 + #plot.built % 3 * 3), Color = Color3.fromRGB(155, 89, 182), Material = Enum.Material.ForceField, CanCollide = false, Parent = plot.model })
		table.insert(plot.built, arch)
	elseif item.id == "walls" then
		for _, spec in { { Vector3.new(SIZE, 8, 1), Vector3.new(0, 4.5, SIZE / 2) }, { Vector3.new(1, 8, SIZE), Vector3.new(-SIZE / 2, 4.5, 0) }, { Vector3.new(1, 8, SIZE), Vector3.new(SIZE / 2, 4.5, 0) } } do
			table.insert(plot.built, part({ Name = "Wall", Size = spec[1], Position = o + spec[2], Color = Color3.fromRGB(200, 200, 210), Transparency = 0.2, Parent = plot.model }))
		end
	else
		table.insert(plot.built, part({ Name = item.name, Size = Vector3.new(10, 30, 10), Position = o + Vector3.new(25, 15.5, 25), Color = Color3.fromRGB(255, 214, 102), Material = Enum.Material.Glass, Parent = plot.model }))
	end
end

refreshButtons = function(plot: Plot)
	for _, button in plot.buttons do
		button:Destroy()
	end
	table.clear(plot.buttons)
	local owner = plot.owner
	local data = owner and PlayerData.get(owner)
	if not owner or not data then
		return
	end
	local index = table.find(plots, plot) :: number
	for slot, item in Logic.available(Config.items, data.Owned) do
		local button = part({ Name = "Buy_" .. item.id, Size = Vector3.new(6, 1, 6), Position = plot.origin + Vector3.new(8 + ((slot - 1) % 3) * 9, 1, -10 + math.floor((slot - 1) / 3) * 9), Color = Color3.fromRGB(59, 165, 92), Material = Enum.Material.Neon, Parent = plot.model })
		sign(button, string.format("%s  $%d", item.name, item.price), Color3.new(1, 1, 1))
		local busy = false
		button.Touched:Connect(function(hit)
			if busy or playerTouching(hit) ~= plot.owner then
				return
			end
			local current = PlayerData.get(owner)
			if not current then
				return
			end
			local ok = Logic.canBuy(Config.items, current.Owned, current.Cash, item.id)
			if not ok then
				return
			end
			busy = true
			Leaderstats.set(owner, "Cash", Logic.buy(Config.items, current.Owned, current.Cash, item.id))
			build(plot, index, item)
			refreshButtons(plot)
		end)
		table.insert(plot.buttons, button)
	end
end

local function release(plot: Plot)
	plot.owner = nil
	plot.pending = 0
	for _, thing in plot.built do
		thing:Destroy()
	end
	table.clear(plot.built)
	refreshButtons(plot)
	sign(plot.claim, "Claim this tycoon", Color3.new(1, 1, 1))
	sign(plot.collect, "Collect $0", Color3.fromRGB(255, 230, 150))
end

local function plotOf(player: Player): Plot?
	for _, plot in plots do
		if plot.owner == player then
			return plot
		end
	end
	return nil
end

for index = 1, Config.plots do
	local plot = makePlot(index)
	plots[index] = plot
	plot.claim.Touched:Connect(function(hit)
		local player = playerTouching(hit)
		if not player or plot.owner or plotOf(player) then
			return
		end
		local data = PlayerData.get(player)
		if not data then
			return
		end
		plot.owner = player
		sign(plot.claim, player.DisplayName .. "'s tycoon", Color3.fromRGB(255, 230, 150))
		-- Rebuild what the player already owns.
		for _, item in Config.items do
			if data.Owned[item.id] then
				build(plot, index, item)
			end
		end
		refreshButtons(plot)
	end)
	plot.collect.Touched:Connect(function(hit)
		local player = playerTouching(hit)
		if not player or player ~= plot.owner or plot.pending <= 0 then
			return
		end
		local data = PlayerData.get(player)
		if data then
			Leaderstats.set(player, "Cash", data.Cash + plot.pending)
			plot.pending = 0
			sign(plot.collect, "Collect $0", Color3.fromRGB(255, 230, 150))
			refreshButtons(plot)
		end
	end)
end

Players.PlayerRemoving:Connect(function(player)
	local plot = plotOf(player)
	if plot then
		release(plot)
	end
end)
`;

const TEST = String.raw`-- Tycoon rules: unlock order, prices, upgrades and income.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Logic = require(ReplicatedStorage.Tycoon.TycoonLogic)
local Config = require(ReplicatedStorage.Tycoon.TycoonConfig)
local items = Config.items

local owned = {}
local first = Logic.available(items, owned)
assert(#first == 1 and first[1].id == "dropper1", "only the free dropper is offered at the start")
local cash = Logic.buy(items, owned, 0, "dropper1")
assert(cash == 0 and owned.dropper1, "the first dropper is free")
local ok, reason = Logic.canBuy(items, owned, 10, "dropper2")
assert(not ok and reason == "not enough cash", "prices are checked")
ok, reason = Logic.canBuy(items, owned, 99999, "dropper4")
assert(not ok and reason == "locked", "items unlock in order")
cash = Logic.buy(items, owned, 60, "dropper2")
assert(cash == 10, "buying takes the price")
ok, reason = Logic.canBuy(items, owned, 99999, "dropper2")
assert(not ok and reason == "already owned", "an item is bought once")
local before = Logic.dropValue(items, owned, Logic.find(items, "dropper2"))
owned.upgrader1 = true
assert(Logic.dropValue(items, owned, Logic.find(items, "dropper2")) == before * 2, "upgraders multiply drops")
assert(math.abs(Logic.income(items, owned) - (1 * 2 / 2 + 2 * 2 / 2)) < 1e-9, "income adds up every dropper")
-- Every item can eventually be bought.
local all = {}
local guard = 0
while #Logic.available(items, all) > 0 and guard < 100 do
	for _, item in Logic.available(items, all) do
		all[item.id] = true
	end
	guard += 1
end
for _, item in items do
	assert(all[item.id], item.id .. " can be unlocked")
end
`;

export const TYCOON = {
  id: 'tycoon', name: 'Tycoon', genre: 'Tycoon',
  description: 'A classic tycoon: claim a plot, droppers drop cash onto a conveyor, collect it and buy upgrades that unlock in order. Progress saves.',
  features: ['Four claimable plots built from code', 'Droppers, conveyor, collector and a collect pad', 'Purchase buttons that unlock in order', 'Upgraders that multiply drops', 'Owned items rebuilt when you come back'],
  team: 'tycoon',
  uses: ['PlayerData', 'Leaderstats'],
  files: [
    { path: 'ReplicatedStorage/Tycoon/TycoonConfig.luau', code: CONFIG },
    { path: 'ReplicatedStorage/Tycoon/TycoonLogic.luau', code: LOGIC },
    { path: 'ServerScriptService/Tycoon/Main.server.luau', code: MAIN },
  ],
  tests: [{ name: 'tycoon_rules', code: TEST }],
  next: 'Ask the team to theme the plots, balance prices with the economy skill, add rebirths, or add a game pass for double cash.',
};
