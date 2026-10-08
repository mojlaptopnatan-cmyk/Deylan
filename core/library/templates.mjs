// Luau modules shared by skills and starter kits. They are plain strings so
// the main process can ship them without reading files; Luau backtick strings
// are avoided so they can live in JavaScript template literals.

export const PLAYER_DATA = String.raw`--!strict
-- PlayerData: loads, autosaves and session-locks player data with DataStores.
-- A session lock stops two servers from writing the same player at once
-- (the classic item-duplication bug when a player hops servers quickly).
--
-- Usage (server):
--   local PlayerData = require(path.to.PlayerData)
--   PlayerData.configure({ storeName = "PlayerData_v1", template = { Coins = 0 } })
--   PlayerData.start()
--   PlayerData.loaded:Connect(function(player) local data = PlayerData.get(player) ... end)
--   local data = PlayerData.get(player) -- nil until loaded; edit it in place
--
-- In a place that is not published (or without Studio API access) data is
-- kept in memory only, with a warning, so the game still runs in Studio.

local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")

local PlayerData = {}

local config = {
	storeName = "PlayerData_v1",
	template = {} :: { [string]: any },
	autosaveSeconds = 60,
	lockSeconds = 300, -- a lock not refreshed for this long belongs to a crashed server
	kickOnFailure = true,
}

local store: DataStore? = nil
local memoryOnly = false
local pendingReleases = 0
local profiles: { [Player]: { data: { [string]: any }, key: string, releasing: boolean } } = {}
local loadedEvent = Instance.new("BindableEvent")
PlayerData.loaded = loadedEvent.Event
local jobId = if game.JobId ~= "" then game.JobId else "studio-" .. tostring(math.random(1, 1e9))

local function deepCopy<T>(value: T): T
	if type(value) ~= "table" then
		return value
	end
	local copy = {}
	for k, v in value :: any do
		copy[k] = deepCopy(v)
	end
	return copy :: any
end

-- Fills keys added to the template since the player last saved.
local function reconcile(data: { [string]: any }, template: { [string]: any })
	for key, value in template do
		if data[key] == nil then
			data[key] = deepCopy(value)
		elseif type(data[key]) == "table" and type(value) == "table" then
			reconcile(data[key], value)
		end
	end
end

local function withRetries<T>(operation: () -> T, attempts: number): (boolean, T | string)
	local lastError = ""
	for attempt = 1, attempts do
		local ok, result = pcall(operation)
		if ok then
			return true, result
		end
		lastError = tostring(result)
		task.wait(math.min(2 ^ attempt, 16))
	end
	return false, lastError
end

local function keyFor(player: Player): string
	return "Player_" .. player.UserId
end

local function release(key: string)
	withRetries(function()
		return (store :: DataStore):UpdateAsync(key, function(old)
			if not old or not old.Lock or old.Lock.JobId ~= jobId then
				return nil
			end
			old.Lock = nil
			return old
		end)
	end, 3)
end

local function load(player: Player)
	local key = keyFor(player)
	if memoryOnly then
		profiles[player] = { data = deepCopy(config.template), key = key, releasing = false }
		loadedEvent:Fire(player)
		return
	end
	local stolen = false
	for attempt = 1, 6 do
		local ok, record = withRetries(function()
			return (store :: DataStore):UpdateAsync(key, function(old)
				old = old or { Data = deepCopy(config.template) }
				local lock = old.Lock
				local fresh = lock and os.time() - lock.Time < config.lockSeconds
				if lock and lock.JobId ~= jobId and fresh and not stolen then
					return nil -- another server still owns this player: cancel the write
				end
				old.Lock = { JobId = jobId, Time = os.time() }
				return old
			end)
		end, 3)
		if not player.Parent then
			-- Left while loading: give the lock back so their next server does not wait.
			if ok and type(record) == "table" and record.Lock and record.Lock.JobId == jobId then
				release(key)
			end
			return
		end
		if ok and type(record) == "table" and record.Lock and record.Lock.JobId == jobId then
			local data = record.Data
			reconcile(data, config.template)
			profiles[player] = { data = data, key = key, releasing = false }
			loadedEvent:Fire(player)
			return
		end
		-- The previous server is usually still saving; give it a moment.
		task.wait(attempt * 2)
		if attempt == 5 then
			stolen = true -- after ~30 seconds assume the other server is gone
		end
	end
	if config.kickOnFailure and player.Parent then
		player:Kick("Your saved data could not load. Please rejoin in a minute.")
	end
end

local function save(player: Player, release: boolean): boolean
	local profile = profiles[player]
	if not profile then
		return false
	end
	if memoryOnly then
		return true
	end
	local snapshot = deepCopy(profile.data)
	local ok = withRetries(function()
		return (store :: DataStore):UpdateAsync(profile.key, function(old)
			old = old or {}
			if old.Lock and old.Lock.JobId ~= jobId then
				return nil -- this server lost the lock; never overwrite newer data
			end
			old.Data = snapshot
			old.Lock = if release then nil else { JobId = jobId, Time = os.time() }
			return old
		end)
	end, 4)
	return ok
end

function PlayerData.configure(options: { [string]: any })
	for key, value in options do
		config[key] = value
	end
end

function PlayerData.get(player: Player): { [string]: any }?
	local profile = profiles[player]
	return profile and profile.data
end

-- Yields until the player's data has loaded (or the timeout passes).
function PlayerData.waitFor(player: Player, timeout: number?): { [string]: any }?
	local deadline = os.clock() + (timeout or 60)
	while not profiles[player] and player.Parent and os.clock() < deadline do
		task.wait(0.1)
	end
	return PlayerData.get(player)
end

function PlayerData.saveNow(player: Player): boolean
	return save(player, false)
end

function PlayerData.start()
	local opened, result = pcall(function()
		return DataStoreService:GetDataStore(config.storeName)
	end)
	if opened then
		store = result
		if RunService:IsStudio() and not pcall(function()
			return (store :: DataStore):GetAsync("__deylan_probe")
		end) then
			memoryOnly = true
		end
	else
		memoryOnly = true
	end
	if memoryOnly then
		warn("[PlayerData] DataStores are not available here, so progress will not save. Publish the place and turn on Game Settings > Security > Enable Studio Access to API Services.")
	end
	Players.PlayerAdded:Connect(load)
	for _, player in Players:GetPlayers() do
		task.spawn(load, player)
	end
	Players.PlayerRemoving:Connect(function(player)
		local profile = profiles[player]
		if not profile or profile.releasing then
			return
		end
		profile.releasing = true
		pendingReleases += 1
		save(player, true)
		pendingReleases -= 1
		profiles[player] = nil
	end)
	task.spawn(function()
		while true do
			task.wait(config.autosaveSeconds)
			for player, profile in profiles do
				if not profile.releasing then
					task.spawn(save, player, false)
				end
			end
		end
	end)
	game:BindToClose(function()
		local pending = 0
		for player, profile in profiles do
			if not profile.releasing then
				profile.releasing = true
				pending += 1
				task.spawn(function()
					save(player, true)
					pending -= 1
				end)
			end
		end
		local deadline = os.clock() + 25
		-- Also wait for leave-saves still running (in Studio, players leave just before Stop).
		while (pending > 0 or pendingReleases > 0) and os.clock() < deadline do
			task.wait(0.1)
		end
	end)
end

return PlayerData
`;

export const REMOTE_GUARD = String.raw`--!strict
-- RemoteGuard: the server-side gate for every RemoteEvent and RemoteFunction.
-- Exploiters can fire any remote with any arguments at any rate, so each
-- handler gets type checks, a rate limit and an optional custom check.
--
--   RemoteGuard.onEvent(remote, {
--       args = { "string", "number" },      -- typeof() of each argument
--       rate = 5,                            -- calls per second per player
--       check = function(player, itemId, amount) return amount >= 1 and amount <= 99 end,
--   }, function(player, itemId, amount) ... end)

local Players = game:GetService("Players")

local RemoteGuard = {}

export type Rules = {
	args: { string }?,
	rate: number?,
	maxStringLength: number?,
	check: ((Player, ...any) -> boolean)?,
}

local buckets: { [Player]: { [Instance]: { tokens: number, at: number } } } = {}
local warned: { [Player]: number } = {}

Players.PlayerRemoving:Connect(function(player)
	buckets[player] = nil
	warned[player] = nil
end)

local function allow(player: Player, remote: Instance, rate: number): boolean
	local perPlayer = buckets[player]
	if not perPlayer then
		perPlayer = {}
		buckets[player] = perPlayer
	end
	local now = os.clock()
	local bucket = perPlayer[remote] or { tokens = rate, at = now }
	bucket.tokens = math.min(rate, bucket.tokens + (now - bucket.at) * rate)
	bucket.at = now
	perPlayer[remote] = bucket
	if bucket.tokens < 1 then
		return false
	end
	bucket.tokens -= 1
	return true
end

-- True for real, finite numbers (NaN and inf break comparisons and maths).
function RemoteGuard.finite(value: any): boolean
	return type(value) == "number" and value == value and value ~= math.huge and value ~= -math.huge
end

local function valid(rules: Rules, ...: any): boolean
	local expected = rules.args or {}
	if select("#", ...) > #expected then
		return false
	end
	for index, kind in expected do
		local value = select(index, ...)
		if typeof(value) ~= kind then
			return false
		end
		if kind == "number" and not RemoteGuard.finite(value) then
			return false
		end
		if kind == "string" and #value > (rules.maxStringLength or 200) then
			return false
		end
	end
	return true
end

local function reject(player: Player, remote: Instance, reason: string)
	local count = (warned[player] or 0) + 1
	warned[player] = count
	if count <= 3 then
		warn(string.format("[RemoteGuard] %s rejected on %s: %s", player.Name, remote:GetFullName(), reason))
	end
end

function RemoteGuard.onEvent(remote: RemoteEvent, rules: Rules, handler: (Player, ...any) -> ())
	remote.OnServerEvent:Connect(function(player, ...)
		if not allow(player, remote, rules.rate or 10) then
			return reject(player, remote, "rate limit")
		end
		if not valid(rules, ...) then
			return reject(player, remote, "bad arguments")
		end
		if rules.check and not rules.check(player, ...) then
			return reject(player, remote, "check failed")
		end
		handler(player, ...)
	end)
end

function RemoteGuard.onInvoke(remote: RemoteFunction, rules: Rules, handler: (Player, ...any) -> ...any)
	remote.OnServerInvoke = function(player, ...)
		if not allow(player, remote, rules.rate or 10) then
			reject(player, remote, "rate limit")
			return nil
		end
		if not valid(rules, ...) or (rules.check and not rules.check(player, ...)) then
			reject(player, remote, "bad arguments")
			return nil
		end
		return handler(player, ...)
	end
end

return RemoteGuard
`;

export const ROUND_SYSTEM = String.raw`--!strict
-- RoundSystem: a server state machine for round-based games.
-- Phases: Waiting -> Intermission -> InRound -> Results -> Intermission ...
-- The phase and time left are replicated as attributes on the
-- ReplicatedStorage "RoundState" folder, so clients read them without remotes:
--   RoundState:GetAttribute("Phase"), RoundState:GetAttribute("TimeLeft")

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local RoundSystem = {}

local config = {
	minPlayers = 2,
	intermission = 20,
	roundLength = 120,
	results = 8,
	-- Called with the list of players in the round; return a cleanup function.
	startRound = function(_players: { Player }): (() -> ())? return nil end,
	-- Called every second during a round; return true to end it early.
	shouldEnd = function(_alive: { Player }): boolean return false end,
}

local state = ReplicatedStorage:FindFirstChild("RoundState") or Instance.new("Folder")
state.Name = "RoundState"
state.Parent = ReplicatedStorage

local alive: { [Player]: boolean } = {}

local function setPhase(phase: string, seconds: number)
	state:SetAttribute("Phase", phase)
	state:SetAttribute("TimeLeft", seconds)
end

local function countdown(seconds: number, stop: (() -> boolean)?)
	for left = seconds, 1, -1 do
		state:SetAttribute("TimeLeft", left)
		task.wait(1)
		if stop and stop() then
			return
		end
	end
	state:SetAttribute("TimeLeft", 0)
end

function RoundSystem.configure(options: { [string]: any })
	for key, value in options do
		config[key] = value
	end
end

function RoundSystem.alivePlayers(): { Player }
	local list = {}
	for player in alive do
		if player.Parent then
			table.insert(list, player)
		end
	end
	return list
end

-- Call when a player is out (died, fell off, eliminated).
function RoundSystem.eliminate(player: Player)
	alive[player] = nil
end

function RoundSystem.start()
	Players.PlayerRemoving:Connect(function(player)
		alive[player] = nil
	end)
	task.spawn(function()
		while true do
			if #Players:GetPlayers() < config.minPlayers then
				setPhase("Waiting", 0)
				repeat
					task.wait(1)
				until #Players:GetPlayers() >= config.minPlayers
			end
			setPhase("Intermission", config.intermission)
			countdown(config.intermission, function()
				return #Players:GetPlayers() < config.minPlayers
			end)
			if #Players:GetPlayers() < config.minPlayers then
				continue
			end
			table.clear(alive)
			local players = Players:GetPlayers()
			for _, player in players do
				alive[player] = true
			end
			setPhase("InRound", config.roundLength)
			local ok, cleanup = pcall(config.startRound, players)
			if not ok then
				warn("[RoundSystem] startRound failed: " .. tostring(cleanup))
				cleanup = nil
			end
			countdown(config.roundLength, function()
				return config.shouldEnd(RoundSystem.alivePlayers())
			end)
			setPhase("Results", config.results)
			if type(cleanup) == "function" then
				pcall(cleanup)
			end
			countdown(config.results)
		end
	end)
end

return RoundSystem
`;

export const LEADERSTATS = String.raw`--!strict
-- Leaderstats: shows values from PlayerData on the player list and keeps them in sync.
--   Leaderstats.track(PlayerData, { "Coins", "Stage" })
--   Leaderstats.set(player, "Coins", 10)  -- updates data and the board together

local Leaderstats = {}
local source: any = nil

function Leaderstats.track(playerData: any, keys: { string })
	source = playerData
	playerData.loaded:Connect(function(player: Player)
		local data = playerData.get(player) or {}
		local folder = Instance.new("Folder")
		folder.Name = "leaderstats"
		for _, key in keys do
			local value = Instance.new("IntValue")
			value.Name = key
			value.Value = data[key] or 0
			value.Parent = folder
		end
		folder.Parent = player
	end)
end

function Leaderstats.set(player: Player, key: string, amount: number)
	local data = source and source.get(player)
	if not data then
		return
	end
	data[key] = amount
	local folder = player:FindFirstChild("leaderstats")
	local value = folder and folder:FindFirstChild(key)
	if value and value:IsA("IntValue") then
		value.Value = amount
	end
end

function Leaderstats.add(player: Player, key: string, amount: number)
	local data = source and source.get(player)
	if data then
		Leaderstats.set(player, key, (data[key] or 0) + amount)
	end
end

return Leaderstats
`;
