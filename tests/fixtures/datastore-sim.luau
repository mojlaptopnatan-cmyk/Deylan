-- Runs the PlayerData template against a simulated DataStore shared by two
-- game servers, with virtual time. The test prepends the module source as
-- the body of makeModule(game, Instance, os, task). Prints one line per check.

local now = 0
local queue = {}
local function schedule(at, co, ...)
	table.insert(queue, { at = at, co = co, args = table.pack(...) })
end
local function resume(co, ...)
	local ok, err = coroutine.resume(co, ...)
	if not ok then
		error("coroutine failed: " .. tostring(err))
	end
end
local task = {
	spawn = function(f, ...)
		local co = coroutine.create(f)
		resume(co, ...)
		return co
	end,
	wait = function(seconds)
		schedule(now + (seconds or 0), coroutine.running())
		return coroutine.yield()
	end,
}
local function runUntil(target)
	while true do
		local best, index = nil, nil
		for i, item in queue do
			if item.at <= target and (not best or item.at < best.at) then
				best, index = item, i
			end
		end
		if not best then
			break
		end
		table.remove(queue, index)
		now = best.at
		resume(best.co, table.unpack(best.args, 1, best.args.n))
	end
	now = target
end
local fakeOs = { clock = function() return now end, time = function() return 1700000000 + math.floor(now) end }

local function copy(v)
	if type(v) ~= "table" then return v end
	local t = {}
	for k, x in v do t[k] = copy(x) end
	return t
end

-- One DataStore shared by every server; each call takes 0.2 s.
local stored = {}
local failing = false
local writes = {}
local store = {
	UpdateAsync = function(_, key, transform)
		task.wait(0.2)
		if failing then error("DataStore request failed") end
		local result = transform(copy(stored[key]))
		if result == nil then return nil end
		stored[key] = copy(result)
		table.insert(writes, { key = key, jobId = result.Lock and result.Lock.JobId or "released", coins = result.Data and result.Data.Coins })
		return copy(result)
	end,
}

local function signal()
	local handlers = {}
	return {
		Connect = function(_, f) table.insert(handlers, f) end,
		Fire = function(_, ...) for _, f in handlers do task.spawn(f, ...) end end,
	}
end
local FakeInstance = {
	new = function(className)
		local event = signal()
		return { ClassName = className, Event = event, Fire = function(_, ...) event:Fire(...) end }
	end,
}

local function makeServer(jobId, noDataStores)
	local added, removing = signal(), signal()
	local players = {}
	local closers = {}
	local game = {
		JobId = jobId,
		BindToClose = function(_, f) table.insert(closers, f) end,
		GetService = function(_, name)
			if name == "DataStoreService" then return { GetDataStore = function() if noDataStores then error("You must publish this place to the web to access DataStore.") end return store end } end
			if name == "RunService" then return { IsStudio = function() return false end } end
			if name == "Players" then
				return { PlayerAdded = added, PlayerRemoving = removing, GetPlayers = function() local list = {} for _, p in players do table.insert(list, p) end return list end }
			end
			error("no service " .. name)
		end,
	}
	local server = { module = makeModule(game, FakeInstance, fakeOs, task, function() end), players = players, closers = closers }
	function server.join(userId)
		local player = { UserId = userId, Name = "P" .. userId, Parent = true, kicked = nil }
		function player:Kick(message) self.kicked = message; self.Parent = nil end
		players[userId] = player
		added:Fire(player)
		return player
	end
	function server.leave(player)
		players[player.UserId] = nil
		player.Parent = nil
		removing:Fire(player)
	end
	function server.shutdown()
		for _, f in closers do task.spawn(f) end
	end
	return server
end

local function check(name, condition)
	print((condition and "PASS " or "FAIL ") .. name)
end

-- 1. Load, change, leave, rejoin elsewhere: data carries over.
local a = makeServer("server-a")
a.module.configure({ template = { Coins = 0, Items = {} }, autosaveSeconds = 60 })
a.module.start()
local p = a.join(1)
runUntil(1)
local data = a.module.get(p)
check("new player gets the template", data ~= nil and data.Coins == 0 and type(data.Items) == "table")
data.Coins = 50
a.leave(p)
runUntil(2)
check("leaving saves and releases the lock", stored.Player_1.Data.Coins == 50 and stored.Player_1.Lock == nil)

-- 2. Fast server hop: B must not load before A finished saving.
local b = makeServer("server-b")
b.module.configure({ template = { Coins = 0, Items = {}, Gems = 5 }, autosaveSeconds = 60 })
b.module.start()
local p2 = a.join(2)
runUntil(3)
a.module.get(p2).Coins = 7
-- A's leave save is held up; B sees A's lock first.
local slow = true
local realUpdate = store.UpdateAsync
store.UpdateAsync = function(self, key, transform)
	if slow and key == "Player_2" then task.wait(1.5) end
	return realUpdate(self, key, transform)
end
a.leave(p2)
local p2b = b.join(2)
runUntil(20)
slow = false
local loaded = b.module.get(p2b)
check("a fast hop waits for the old server's save", loaded ~= nil and loaded.Coins == 7)
check("new template fields are filled in", loaded ~= nil and loaded.Gems == 5)

-- 3. A crashed server never releases; B takes over after the wait, and the old server cannot overwrite.
local c = makeServer("server-c")
c.module.configure({ template = { Coins = 0 }, autosaveSeconds = 5 })
c.module.start()
local p3 = c.join(3)
runUntil(25)
c.module.get(p3).Coins = 100
task.spawn(c.module.saveNow, p3)
runUntil(27)
-- server-c "crashes": it keeps running its autosave but the player is gone from its view of the world.
local p3b = b.join(3)
runUntil(80)
local taken = b.module.get(p3b)
check("a stuck lock is taken over after about 30 seconds", taken ~= nil and taken.Coins == 100)
taken.Coins = 150
task.spawn(b.module.saveNow, p3b)
runUntil(85)
c.module.get(p3).Coins = 1 -- stale server keeps changing its copy
runUntil(100) -- its autosave runs
check("the old server can no longer overwrite the data", stored.Player_3.Data.Coins == 150 and stored.Player_3.Lock.JobId == "server-b")

-- 4. If data cannot load, the player is kicked instead of playing on a blank save.
failing = true
local p4 = b.join(4)
runUntil(400)
check("players are kicked when their data cannot load", p4.kicked ~= nil and b.module.get(p4) == nil)
failing = false

-- 5. Shutdown saves and releases everyone.
local p5 = b.join(5)
runUntil(410)
b.module.get(p5).Coins = 9
b.shutdown()
runUntil(440)
check("shutting down saves and releases players", stored.Player_5.Data.Coins == 9 and stored.Player_5.Lock == nil)

-- 6. An unpublished place: no DataStores, but the game still runs (memory only).
local d = makeServer("server-d", true)
d.module.configure({ template = { Coins = 3 } })
d.module.start()
local p6 = d.join(6)
runUntil(445)
check("without DataStores the game still runs", d.module.get(p6) ~= nil and d.module.get(p6).Coins == 3 and p6.kicked == nil)
