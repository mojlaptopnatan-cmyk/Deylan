// Obby starter kit: a generated course with checkpoints that save, kill
// bricks, moving platforms and a stage counter.
const CONFIG = String.raw`--!strict
-- ObbyConfig: change these to reshape the course. Delete Workspace.ObbyCourse
-- in Studio to rebuild it with new settings, or build your own course with
-- parts tagged "Checkpoint" (with a Stage attribute) and "KillBrick".
return {
	stageCount = 15,
	seed = 2024, -- a different seed gives a different course
	maxGap = 6, -- studs between platforms; 6 is comfortable with default jumping
	maxRise = 2, -- studs a platform may be higher than the previous one
	storeName = "ObbyData_v1",
}
`;

const LAYOUT = String.raw`--!strict
-- CourseLayout: plans the course as plain numbers so it can be tested without
-- Roblox. Each stage starts with a checkpoint pad followed by obstacles.
local CourseLayout = {}

export type Piece = { kind: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, stage: number, moveX: number? }
type Rules = { maxGap: number, maxRise: number }

local KINDS = { "jump", "jump", "kill", "narrow", "moving" }
local GRAVITY = 196.2
local JUMP_POWER = 50
local WALK_SPEED = 16

-- Same seed, same course: a tiny deterministic random generator.
local function generator(seed: number)
	local state = seed % 2147483647
	if state <= 0 then
		state += 2147483646
	end
	return function(low: number, high: number): number
		state = (state * 16807) % 2147483647
		return low + state % (high - low + 1)
	end
end

-- How far a player can jump forward while landing "rise" studs higher.
function CourseLayout.reach(rise: number): number
	local discriminant = JUMP_POWER * JUMP_POWER - 2 * GRAVITY * rise
	if discriminant < 0 then
		return 0
	end
	local airTime = (JUMP_POWER + math.sqrt(discriminant)) / GRAVITY
	return airTime * WALK_SPEED
end

function CourseLayout.build(stageCount: number, seed: number, rules: Rules): { Piece }
	local rand = generator(seed)
	local pieces: { Piece } = {}
	local x, y, z = 0, 10, 0
	for stage = 1, stageCount do
		table.insert(pieces, { kind = "checkpoint", x = x, y = y, z = z, sx = 10, sy = 1, sz = 10, stage = stage })
		if stage == stageCount then
			break
		end
		local lastHalf = 5
		for _ = 1, 2 + rand(0, 2) do
			local kind = KINDS[rand(1, #KINDS)]
			local length = if kind == "narrow" then 12 elseif kind == "kill" then 14 else 6
			local width = if kind == "narrow" then 1.5 elseif kind == "moving" then 7 else 6
			local gap = rand(3, rules.maxGap)
			local rise = rand(0, rules.maxRise)
			z += lastHalf + gap + length / 2
			y += rise
			table.insert(pieces, { kind = kind, x = x, y = y, z = z, sx = width, sy = 1, sz = length, stage = stage, moveX = if kind == "moving" then 8 else nil })
			lastHalf = length / 2
		end
		z += lastHalf + rand(3, rules.maxGap) + 5
		y += rand(0, rules.maxRise)
	end
	return pieces
end

return CourseLayout
`;

const BUILD = String.raw`local COLORS = {
	checkpoint = Color3.fromRGB(88, 101, 242),
	jump = Color3.fromRGB(235, 235, 240),
	kill = Color3.fromRGB(235, 235, 240),
	narrow = Color3.fromRGB(250, 166, 26),
	moving = Color3.fromRGB(59, 165, 92),
}

course = Instance.new("Folder")
course.Name = "ObbyCourse"

local function stageLabel(part: BasePart, stage: number)
	local gui = Instance.new("SurfaceGui")
	gui.Face = Enum.NormalId.Top
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	gui.PixelsPerStud = 40
	local label = Instance.new("TextLabel")
	label.Size = UDim2.fromScale(1, 1)
	label.BackgroundTransparency = 1
	label.Text = tostring(stage)
	label.TextScaled = true
	label.Font = Enum.Font.GothamBlack
	label.TextColor3 = Color3.new(1, 1, 1)
	label.TextTransparency = 0.35
	label.Parent = gui
	gui.Parent = part
end

local lowest = math.huge
for _, piece in CourseLayout.build(Config.stageCount, Config.seed, Config) do
	local part = Instance.new("Part")
	part.Anchored = true
	part.Size = Vector3.new(piece.sx, piece.sy, piece.sz)
	part.Position = Vector3.new(piece.x, piece.y, piece.z)
	part.Color = COLORS[piece.kind]
	part.Material = Enum.Material.SmoothPlastic
	part.TopSurface = Enum.SurfaceType.Smooth
	part.Name = piece.kind .. piece.stage
	lowest = math.min(lowest, piece.y)
	if piece.kind == "checkpoint" then
		part.Name = "Checkpoint" .. piece.stage
		part:SetAttribute("Stage", piece.stage)
		CollectionService:AddTag(part, "Checkpoint")
		stageLabel(part, piece.stage)
	elseif piece.kind == "kill" then
		-- A glowing strip across the platform: jump over it.
		local strip = Instance.new("Part")
		strip.Name = "KillStrip" .. piece.stage
		strip.Anchored = true
		strip.Size = Vector3.new(piece.sx, 1, 1.5)
		strip.Position = part.Position + Vector3.new(0, 1, 0)
		strip.Color = Color3.fromRGB(237, 66, 69)
		strip.Material = Enum.Material.Neon
		CollectionService:AddTag(strip, "KillBrick")
		strip.Parent = course
	elseif piece.kind == "moving" and piece.moveX then
		part:SetAttribute("MoveX", piece.moveX)
	end
	part.Parent = course
end

-- Falling off ends the attempt quickly instead of a long fall into the void.
local void = Instance.new("Part")
void.Name = "Void"
void.Anchored = true
void.CanCollide = false
void.Transparency = 1
void.Size = Vector3.new(400, 2, 2000)
void.Position = Vector3.new(0, lowest - 6, 900) -- above a default Baseplate (top at 0)
CollectionService:AddTag(void, "KillBrick")
void.Parent = course

course.Parent = workspace
`;

const COURSE = String.raw`-- Builds Workspace.ObbyCourse from CourseLayout (Deylan also builds it when
-- the kit is installed, so it can be seen and themed before playing).
-- A course that already exists (built or edited by hand) is kept.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Config = require(ReplicatedStorage:WaitForChild("Obby"):WaitForChild("ObbyConfig"))
local CourseLayout = require(ReplicatedStorage.Obby.CourseLayout)

local course = workspace:FindFirstChild("ObbyCourse")
if not course then
${BUILD}end

-- Moving platforms: moved every frame with a matching velocity, so players
-- standing on them are carried along instead of sliding off.
local movers: { { part: BasePart, origin: Vector3, distance: number } } = {}
for _, part in course:GetDescendants() do
	if part:IsA("BasePart") and part:GetAttribute("MoveX") then
		table.insert(movers, { part = part, origin = part.Position, distance = part:GetAttribute("MoveX") })
	end
end
local PERIOD = 5
RunService.Heartbeat:Connect(function(dt)
	local phase = (1 - math.cos(os.clock() * 2 * math.pi / PERIOD)) / 2
	for _, mover in movers do
		local target = mover.origin + Vector3.new(mover.distance * phase, 0, 0)
		local previous = mover.part.Position
		mover.part.CFrame = CFrame.new(target)
		mover.part.AssemblyLinearVelocity = if dt > 0 then (target - previous) / dt else Vector3.zero
	end
end)
`;

const MAIN = String.raw`-- Obby rules: checkpoints save progress, kill bricks reset you, and you
-- respawn at the last checkpoint you reached.
local CollectionService = game:GetService("CollectionService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Modules = ServerScriptService:WaitForChild("Modules")
local PlayerData = require(Modules:WaitForChild("PlayerData"))
local Leaderstats = require(Modules:WaitForChild("Leaderstats"))
local Config = require(ReplicatedStorage:WaitForChild("Obby"):WaitForChild("ObbyConfig"))

PlayerData.configure({ storeName = Config.storeName, template = { Stage = 1, Finishes = 0 } })
Leaderstats.track(PlayerData, { "Stage" })
PlayerData.start()

local course = workspace:WaitForChild("ObbyCourse")

local function checkpoint(stage: number): BasePart?
	local pad = course:FindFirstChild("Checkpoint" .. stage)
	return if pad and pad:IsA("BasePart") then pad else nil
end

local function sendToCheckpoint(player: Player, character: Model)
	local data = PlayerData.waitFor(player, 30)
	local pad = checkpoint(data and data.Stage or 1) or checkpoint(1)
	local root = character:WaitForChild("HumanoidRootPart", 10)
	if pad and root then
		task.wait() -- let Roblox finish placing the character first
		character:PivotTo(CFrame.new(pad.Position + Vector3.new(0, 4, 0)))
	end
end

local function watch(player: Player)
	player.CharacterAdded:Connect(function(character)
		sendToCheckpoint(player, character)
	end)
	if player.Character then
		task.spawn(sendToCheckpoint, player, player.Character)
	end
end
Players.PlayerAdded:Connect(watch)
for _, player in Players:GetPlayers() do
	watch(player)
end

local function touching(hit: BasePart): (Player?, Humanoid?)
	local model = hit:FindFirstAncestorOfClass("Model")
	if not model then
		return nil, nil
	end
	return Players:GetPlayerFromCharacter(model), model:FindFirstChildOfClass("Humanoid")
end

local function onCheckpoint(pad: Instance)
	if not pad:IsA("BasePart") then
		return
	end
	pad.Touched:Connect(function(hit)
		local player, humanoid = touching(hit)
		if not player or not humanoid or humanoid.Health <= 0 then
			return
		end
		local data = PlayerData.get(player)
		local stage = pad:GetAttribute("Stage")
		-- Only the next stage counts: skipping ahead or walking back does nothing.
		if not data or type(stage) ~= "number" or stage ~= data.Stage + 1 then
			return
		end
		Leaderstats.set(player, "Stage", stage)
		if stage == Config.stageCount then
			data.Finishes += 1
			player:SetAttribute("Finished", true)
		end
	end)
end

local function onKillBrick(part: Instance)
	if not part:IsA("BasePart") then
		return
	end
	part.Touched:Connect(function(hit)
		local _, humanoid = touching(hit)
		if humanoid and humanoid.Health > 0 then
			humanoid.Health = 0
		end
	end)
end

for _, pad in CollectionService:GetTagged("Checkpoint") do
	onCheckpoint(pad)
end
CollectionService:GetInstanceAddedSignal("Checkpoint"):Connect(onCheckpoint)
for _, part in CollectionService:GetTagged("KillBrick") do
	onKillBrick(part)
end
CollectionService:GetInstanceAddedSignal("KillBrick"):Connect(onKillBrick)
`;

const HUD = String.raw`-- Shows "Stage 3 / 15" at the top of the screen.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Config = require(ReplicatedStorage:WaitForChild("Obby"):WaitForChild("ObbyConfig"))
local player = Players.LocalPlayer

local gui = Instance.new("ScreenGui")
gui.Name = "ObbyHud"
gui.ResetOnSpawn = false
gui.ScreenInsets = Enum.ScreenInsets.DeviceSafeInsets

local label = Instance.new("TextLabel")
label.AnchorPoint = Vector2.new(0.5, 0)
label.Position = UDim2.fromScale(0.5, 0.02)
label.Size = UDim2.fromScale(0.28, 0.07)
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
limit.MaxTextSize = 34
limit.Parent = label
local padding = Instance.new("UIPadding")
padding.PaddingTop = UDim.new(0.15, 0)
padding.PaddingBottom = UDim.new(0.15, 0)
padding.Parent = label

gui.Parent = player:WaitForChild("PlayerGui")

local function update()
	local stats = player:FindFirstChild("leaderstats")
	local stage = stats and stats:FindFirstChild("Stage")
	local value = if stage and stage:IsA("IntValue") then stage.Value else 1
	label.Text = if value >= Config.stageCount then "Finished! 🎉" else string.format("Stage %d / %d", value, Config.stageCount)
end

update()
local stats = player:WaitForChild("leaderstats", 60)
if stats then
	local stage = stats:WaitForChild("Stage", 30)
	if stage and stage:IsA("IntValue") then
		stage.Changed:Connect(update)
	end
	update()
end
`;

const TEST = String.raw`-- The generated course is beatable: every gap fits a default jump.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CourseLayout = require(ReplicatedStorage.Obby.CourseLayout)
local Config = require(ReplicatedStorage.Obby.ObbyConfig)

local pieces = CourseLayout.build(Config.stageCount, Config.seed, Config)
local checkpoints = 0
for index, piece in pieces do
	if piece.kind == "checkpoint" then
		checkpoints += 1
		assert(piece.stage == checkpoints, "checkpoints are numbered in order")
	end
	if index > 1 then
		local previous = pieces[index - 1]
		local gap = (piece.z - piece.sz / 2) - (previous.z + previous.sz / 2)
		local rise = piece.y - previous.y
		assert(gap >= 2, string.format("piece %d overlaps the one before it", index))
		assert(rise <= Config.maxRise, string.format("piece %d is %d studs higher than allowed", index, rise))
		assert(gap <= CourseLayout.reach(rise) - 1, string.format("gap %d at piece %d is too far to jump", gap, index))
	end
end
assert(checkpoints == Config.stageCount, "one checkpoint per stage")
assert(#CourseLayout.build(Config.stageCount, Config.seed, Config) == #pieces, "the same seed builds the same course")
`;

export const OBBY = {
  id: 'obby', name: 'Obby', genre: 'Obby',
  description: 'A complete obstacle course: a generated, beatable course with checkpoints that save, kill bricks, moving platforms and a stage counter.',
  features: ['Generated course you can reshape with a seed', 'Checkpoints saved with session-locked player data', 'Kill bricks and a void that respawn you at your checkpoint', 'Moving platforms and narrow beams', 'Stage counter that fits phones'],
  team: 'obby',
  uses: ['PlayerData', 'Leaderstats'],
  files: [
    { path: 'ReplicatedStorage/Obby/ObbyConfig.luau', code: CONFIG },
    { path: 'ReplicatedStorage/Obby/CourseLayout.luau', code: LAYOUT },
    { path: 'ServerScriptService/Obby/Course.server.luau', code: COURSE },
    { path: 'ServerScriptService/Obby/Main.server.luau', code: MAIN },
    { path: 'StarterPlayer/StarterPlayerScripts/ObbyHud.client.luau', code: HUD },
  ],
  tests: [{ name: 'obby_course_is_beatable', code: TEST }],
  // Built in edit mode right after installing, so the course is in Workspace straight away.
  prebuild: `local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Config = require(ReplicatedStorage.Obby.ObbyConfig)
local CourseLayout = require(ReplicatedStorage.Obby.CourseLayout)
local course = workspace:FindFirstChild("ObbyCourse")
if course then return end
${BUILD}`,
  next: 'Ask the team to theme the course, add a skip-stage developer product, or add timed runs and a leaderboard.',
};
