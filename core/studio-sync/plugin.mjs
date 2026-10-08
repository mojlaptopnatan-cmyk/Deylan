// The Deylan Sync plugin for Roblox Studio, installed as one .lua file in the
// local Plugins folder. It talks to Deylan on this computer only.
import fs from 'node:fs/promises';
import path from 'node:path';

export const PLUGIN_VERSION = 1;
export const PLUGIN_FILE = 'DeylanSync.lua';
export const PORTS = [34872, 34873, 34874, 34875, 34876];

export const PLUGIN_SOURCE = String.raw`-- Deylan Sync ${PLUGIN_VERSION}: keeps this place's scripts in step with a Deylan project folder
-- (Rojo layout), and lets Deylan run code and run the game for tests.
-- It only talks to Deylan on this computer (localhost), and only for the place it was paired in.
local HttpService = game:GetService("HttpService")
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local LogService = game:GetService("LogService")
local RunService = game:GetService("RunService")
local ServerStorage = game:GetService("ServerStorage")

-- Plugins also load inside play-test sessions; only the editor syncs.
if not RunService:IsEdit() then
	return
end

local PORTS = { ${PORTS.join(', ')} }
local CONTAINERS = {
	{ "ServerScriptService" }, { "ReplicatedStorage" }, { "ReplicatedFirst" }, { "ServerStorage" },
	{ "StarterPlayer", "StarterPlayerScripts" }, { "StarterPlayer", "StarterCharacterScripts" }, { "StarterGui" }, { "StarterPack" },
}
local SCRIPT_CLASSES = { Script = true, LocalScript = true, ModuleScript = true }
local PLACE_ATTRIBUTE = "DeylanSyncPlace"

-- Pairings are kept per place: a token only ever syncs the place it was paired in.
local saved = plugin:GetSetting("DeylanSyncPlaces") or {}
local state = { connected = false, port = nil, cursor = 0, epoch = nil, generation = 0, status = "Not connected", lastError = nil }
local roots = {} -- [Instance] = container path
local known = {} -- [script] = { path, source, hasChildren }
local watched = {} -- [Instance] = { connections }
local structureDirty = true
local dirtyScripts = {} -- [script] = true
local applying = {} -- [script] = source we just set
local flushing = false
local wasRunning = false

local function placeId(): string?
	local id = ServerStorage:GetAttribute(PLACE_ATTRIBUTE)
	return if type(id) == "string" then id else nil
end
local function pairing(): { [string]: any }?
	local id = placeId()
	return id and saved[id] or nil
end

-- ---------- output buffer (for Deylan's playtests) ----------
local output = {}
local lineCount = 0 -- every line ever logged, so a full buffer still knows what is new
LogService.MessageOut:Connect(function(message, kind)
	local prefix = if kind == Enum.MessageType.MessageError then "Error: " elseif kind == Enum.MessageType.MessageWarning then "Warning: " else ""
	lineCount += 1
	output[lineCount] = prefix .. message
	output[lineCount - 600] = nil
end)
local function linesSince(count: number): string
	local lines = {}
	for i = math.max(count + 1, lineCount - 599), lineCount do
		table.insert(lines, output[i])
	end
	return table.concat(lines, "\n")
end

-- ---------- UI ----------
local toolbar = plugin:CreateToolbar("Deylan")
local button = toolbar:CreateButton("Deylan Sync", "Sync this place's scripts with Deylan", "")
local widget = plugin:CreateDockWidgetPluginGui("DeylanSync", DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Float, false, false, 320, 230, 280, 190))
widget.Title = "Deylan Sync"
local frame = Instance.new("Frame")
frame.Size = UDim2.fromScale(1, 1)
frame.BackgroundColor3 = Color3.fromRGB(43, 45, 49)
frame.Parent = widget
local list = Instance.new("UIListLayout")
list.Padding = UDim.new(0, 8)
list.Parent = frame
local pad = Instance.new("UIPadding")
pad.PaddingTop, pad.PaddingLeft, pad.PaddingRight = UDim.new(0, 12), UDim.new(0, 12), UDim.new(0, 12)
pad.Parent = frame
local function label(text: string, size: number): TextLabel
	local l = Instance.new("TextLabel")
	l.Size = UDim2.new(1, 0, 0, size)
	l.BackgroundTransparency = 1
	l.TextColor3 = Color3.fromRGB(219, 222, 225)
	l.Font = Enum.Font.Gotham
	l.TextSize = 14
	l.TextWrapped = true
	l.TextXAlignment = Enum.TextXAlignment.Left
	l.Text = text
	l.Parent = frame
	return l
end
local statusLabel = label("Not connected", 52)
local codeBox = Instance.new("TextBox")
codeBox.Size = UDim2.new(1, 0, 0, 32)
codeBox.PlaceholderText = "Pairing code from Deylan"
codeBox.Text = ""
codeBox.ClearTextOnFocus = false
codeBox.Font = Enum.Font.GothamBold
codeBox.TextSize = 16
codeBox.BackgroundColor3 = Color3.fromRGB(30, 31, 34)
codeBox.TextColor3 = Color3.new(1, 1, 1)
codeBox.Parent = frame
local connectButton = Instance.new("TextButton")
connectButton.Size = UDim2.new(1, 0, 0, 34)
connectButton.BackgroundColor3 = Color3.fromRGB(88, 101, 242)
connectButton.TextColor3 = Color3.new(1, 1, 1)
connectButton.Font = Enum.Font.GothamBold
connectButton.TextSize = 15
connectButton.Text = "Connect"
connectButton.Parent = frame
label("In Deylan, open the project and choose Connect Studio to get a code.", 34)

local function setStatus(text: string)
	state.status = text
	statusLabel.Text = text
	connectButton.Text = if state.connected then "Disconnect" else "Connect"
end
button.Click:Connect(function()
	widget.Enabled = not widget.Enabled
end)

-- ---------- HTTP ----------
local function request(method: string, route: string, body: any?): (boolean, any)
	if not state.port then
		return false, "no port"
	end
	local link = pairing()
	local ok, response = pcall(function()
		return HttpService:RequestAsync({
			Url = "http://localhost:" .. state.port .. "/deylan/" .. route,
			Method = method,
			Headers = { ["Content-Type"] = "application/json", ["X-Deylan-Token"] = link and link.token or "", ["X-Deylan-Place"] = placeId() or "" },
			Body = if body ~= nil then HttpService:JSONEncode(body) else nil,
		})
	end)
	if not ok then
		state.lastError = tostring(response)
		return false, tostring(response)
	end
	local decoded = nil
	pcall(function()
		decoded = HttpService:JSONDecode(response.Body)
	end)
	if not response.Success then
		return false, (decoded and decoded.error) or ("HTTP " .. response.StatusCode)
	end
	return true, decoded
end

local function findDeylan(): boolean
	state.lastError = nil
	for _, port in PORTS do
		state.port = port
		local ok, hello = request("GET", "hello")
		if ok and type(hello) == "table" and hello.app == "Deylan" then
			return true
		end
	end
	state.port = nil
	return false
end

-- ---------- the place's scripts ----------
local function refreshRoots()
	table.clear(roots)
	for _, parts in CONTAINERS do
		local ok, node = pcall(function()
			return game:GetService(parts[1])
		end)
		for i = 2, #parts do
			node = node and node:FindFirstChild(parts[i])
		end
		if ok and node then
			roots[node] = table.concat(parts, "/")
		end
	end
end

-- The path of a script, or nil (and "ambiguous") when a same-named sibling makes it impossible to map.
local function pathOf(instance: Instance): (string?, { [string]: string }, boolean)
	local names, containers = {}, {}
	local node = instance
	local ambiguous = false
	while node and not roots[node] do
		if string.find(node.Name, "/", 1, true) or node.Name == "" then
			return nil, {}, false
		end
		local parent = node.Parent
		if parent then
			local count = 0
			for _, sibling in parent:GetChildren() do
				if sibling.Name == node.Name then
					count += 1
				end
			end
			if count > 1 then
				ambiguous = true
			end
		end
		table.insert(names, 1, node.Name)
		node = parent
	end
	if not node then
		return nil, {}, false
	end
	local base = roots[node]
	local p = base .. "/" .. table.concat(names, "/")
	if ambiguous then
		return nil, {}, true, p
	end
	local walker, walkerPath = instance.Parent, string.match(p, "^(.*)/[^/]*$")
	while walker and walker ~= node do
		if not walker:IsA("Folder") then
			containers[walkerPath] = walker.ClassName
		end
		walker = walker.Parent
		walkerPath = string.match(walkerPath, "^(.*)/[^/]*$") or base
	end
	return p, containers, false
end

local function describe(instance: Instance): ({ [string]: any }?, string?)
	if not SCRIPT_CLASSES[instance.ClassName] then
		return nil
	end
	local p, containers, ambiguous, rawPath = pathOf(instance)
	if not p then
		return nil, if ambiguous then rawPath else nil
	end
	return { path = p, className = instance.ClassName, source = (instance :: any).Source, hasChildren = #instance:GetChildren() > 0, containers = containers }
end

local function unwatch(item: Instance)
	for _, connection in watched[item] or {} do
		connection:Disconnect()
	end
	watched[item] = nil
end
local function watchItem(item: Instance)
	unwatch(item)
	local connections = { item:GetPropertyChangedSignal("Name"):Connect(function()
		structureDirty = true
	end) }
	if SCRIPT_CLASSES[item.ClassName] then
		table.insert(connections, item:GetPropertyChangedSignal("Source"):Connect(function()
			dirtyScripts[item] = true
		end))
	end
	watched[item] = connections
end
local function watchRoot(root: Instance)
	root.DescendantAdded:Connect(function(item)
		structureDirty = true
		watchItem(item)
	end)
	root.DescendantRemoving:Connect(function(item)
		structureDirty = true
		unwatch(item)
	end)
	for _, item in root:GetDescendants() do
		watchItem(item)
	end
end

local function collect(): { { [string]: any } }
	local scripts = {}
	table.clear(known)
	for root in roots do
		for _, item in root:GetDescendants() do
			local info = describe(item)
			if info then
				table.insert(scripts, info)
				known[item] = { path = info.path, source = info.source, hasChildren = info.hasChildren }
			end
		end
	end
	return scripts
end

-- Sends what changed in Studio. Changes count as sent only once Deylan has them.
local function flush()
	if not state.connected or flushing or RunService:IsRunning() then
		return
	end
	if not structureDirty and next(dirtyScripts) == nil then
		return
	end
	flushing = true
	-- Take the dirty flags now: edits made while the request is in flight stay dirty for the next flush.
	local fullScan = structureDirty
	local taken = dirtyScripts
	dirtyScripts = {}
	structureDirty = false
	local ok, problem = pcall(function()
	local changes, nextKnown = {}, {}
	local candidates = {}
	if fullScan then
		for root in roots do
			for _, item in root:GetDescendants() do
				if SCRIPT_CLASSES[item.ClassName] then
					table.insert(candidates, item)
				end
			end
		end
	else
		for item in taken do
			if item.Parent then
				table.insert(candidates, item)
			end
		end
	end
	local seen, suspended = {}, {}
	for _, item in candidates do
		local info, ambiguousPath = describe(item)
		if info then
			seen[info.path] = true
			local before = known[item]
			if applying[item] == info.source then
				applying[item] = nil
			elseif not before or before.path ~= info.path or before.source ~= info.source or before.hasChildren ~= info.hasChildren then
				table.insert(changes, info)
			end
			if before and before.path ~= info.path then
				table.insert(changes, { path = before.path, deleted = true })
			end
			nextKnown[item] = { path = info.path, source = info.source, hasChildren = info.hasChildren }
		elseif ambiguousPath then
			-- Same-named siblings (for example after Ctrl+D): wait until they are renamed; never delete.
			suspended[ambiguousPath] = true
			if known[item] then
				suspended[known[item].path] = true
				nextKnown[item] = known[item]
			end
		end
	end
	if fullScan then
		for item, before in known do
			if not nextKnown[item] and not seen[before.path] and not suspended[before.path] then
				table.insert(changes, { path = before.path, deleted = true })
			end
		end
	end
	local sent = #changes == 0 or (request("POST", "push", { changes = changes }))
	if not sent then
		error("push failed")
	end
	if fullScan then
		known = nextKnown
	else
		for item, value in nextKnown do
			known[item] = value
		end
	end
	end)
	if not ok then
		-- Nothing was lost: try these again on the next flush.
		for item in taken do
			dirtyScripts[item] = true
		end
		structureDirty = structureDirty or fullScan
	end
	flushing = false
end

local function findByPath(p: string): (Instance?, Instance?, string?)
	local bestRoot, bestBase
	for r, b in roots do
		if (p == b or string.sub(p, 1, #b + 1) == b .. "/") and (not bestBase or #b > #bestBase) then
			bestRoot, bestBase = r, b
		end
	end
	if not bestRoot then
		return nil, nil, "outside synced services"
	end
	local node = bestRoot
	for name in string.gmatch(string.sub(p, #bestBase + 2), "[^/]+") do
		local count, found = 0, nil
		for _, child in node:GetChildren() do
			if child.Name == name then
				count += 1
				found = child
			end
		end
		if count > 1 then
			return nil, nil, "two items share the name " .. name
		end
		if not found then
			return nil, node, nil
		end
		node = found
	end
	return node, nil, nil
end

local function setSource(script: Instance, source: string): boolean
	local expected = known[script] and known[script].source or (script :: any).Source
	local conflict = false
	applying[script] = source
	local ok = pcall(function()
		game:GetService("ScriptEditorService"):UpdateSourceAsync(script :: any, function(old)
			if old ~= expected then
				-- Typed in Studio since the last sync: keep it and let Deylan see both versions.
				conflict = true
				return nil
			end
			return source
		end)
	end)
	if not ok then
		if (script :: any).Source ~= expected then
			conflict = true
		else
			(script :: any).Source = source
		end
	end
	if conflict or (script :: any).Source == source then
		applying[script] = nil
	end
	if conflict then
		dirtyScripts[script] = true
	end
	return not conflict
end

local function applyOne(change: { [string]: any }): { [string]: any }?
	if change.deleted then
		local target, _, problem = findByPath(change.path)
		if problem then
			return { path = change.path, skipped = problem }
		end
		if target and SCRIPT_CLASSES[target.ClassName] then
			known[target] = nil
			target:Destroy()
		end
		return { path = change.path, deleted = true }
	end
	local base, root
	for r, b in roots do
		if string.sub(change.path, 1, #b + 1) == b .. "/" and (not base or #b > #base) then
			root, base = r, b
		end
	end
	if not root then
		return { path = change.path, skipped = "outside synced services" }
	end
	local names = {}
	for name in string.gmatch(string.sub(change.path, #base + 2), "[^/]+") do
		table.insert(names, name)
	end
	local node, at = root, base
	for i = 1, #names - 1 do
		at = at .. "/" .. names[i]
		local matches = {}
		for _, child in node:GetChildren() do
			if child.Name == names[i] then
				table.insert(matches, child)
			end
		end
		if #matches > 1 then
			return { path = change.path, skipped = "two items share the name " .. names[i] }
		end
		local child = matches[1]
		if not child then
			local className = (change.parents and change.parents[at]) or "Folder"
			local made, instance = pcall(Instance.new, className)
			child = if made then instance else Instance.new("Folder")
			child.Name = names[i]
			child.Parent = node
		end
		node = child
	end
	local name = names[#names]
	local same = {}
	for _, child in node:GetChildren() do
		if child.Name == name then
			table.insert(same, child)
		end
	end
	if #same > 1 then
		return { path = change.path, skipped = "two items share the name " .. name }
	end
	local target = same[1]
	if target and target.ClassName ~= change.className then
		-- The class changed: a new script takes the old one's place and its children.
		local replacement = Instance.new(change.className)
		replacement.Name = name
		;(replacement :: any).Source = change.source
		for _, child in target:GetChildren() do
			child.Parent = replacement
		end
		known[target] = nil
		target:Destroy()
		replacement.Parent = node
		target = replacement
	elseif not target then
		target = Instance.new(change.className)
		target.Name = name
		;(target :: any).Source = change.source
		target.Parent = node
	elseif not setSource(target, change.source) then
		return nil -- Changed in Studio meanwhile: not acknowledged; the Studio version goes to Deylan.
	end
	known[target] = { path = change.path, source = change.source, hasChildren = #target:GetChildren() > 0 }
	return { path = change.path, hash = change.hash, className = change.className }
end

-- Applies changes from Deylan (files edited by you or the AI).
local function apply(changes: { { [string]: any } })
	local applied = {}
	for _, change in changes do
		local ok, result = pcall(applyOne, change)
		if ok and result then
			table.insert(applied, result)
		elseif not ok then
			table.insert(applied, { path = change.path, skipped = tostring(result) })
		end
	end
	if #applied > 0 then
		ChangeHistoryService:SetWaypoint("Deylan Sync")
		request("POST", "ack", { applied = applied })
	end
end

-- Commands from Deylan: run code in the editor, run the game, read the output. Always answered.
local function runCommand(command: { [string]: any })
	local result = { id = command.id }
	local ok, err = pcall(function()
		if command.kind == "run" then
			local before = lineCount
			local module = Instance.new("ModuleScript")
			module.Name = "DeylanRun"
			module.Source = "return function()\n" .. command.code .. "\nend"
			local loaded, fn = pcall(require, module)
			local ran, runError = false, nil
			if loaded and type(fn) == "function" then
				ran, runError = pcall(fn)
			else
				runError = fn
			end
			module:Destroy()
			task.wait() -- let prints reach the log
			result.output = linesSince(before) .. (if ran then "" else "\nError: " .. tostring(runError))
			result.error = not ran
		elseif command.kind == "play" then
			if not RunService:IsRunning() then
				RunService:Run()
			end
			result.output = "Running (server only: LocalScripts do not run in this mode)"
		elseif command.kind == "stop" then
			if RunService:IsRunning() then
				RunService:Stop()
			end
			result.output = "Stopped"
		elseif command.kind == "output" then
			result.output = linesSince(0)
		else
			result.output = "Unknown command"
			result.error = true
		end
	end)
	if not ok then
		result.output = "Error: " .. tostring(err)
		result.error = true
	end
	request("POST", "result", result)
end

local connect

local function loop(generation: number)
	while state.connected and state.generation == generation do
		flush()
		local ok, data = request("GET", "pull?cursor=" .. state.cursor)
		-- Commands are always answered, even when this loop is about to stop.
		if ok and type(data) == "table" then
			for _, command in data.commands or {} do
				task.spawn(runCommand, command)
			end
		end
		if state.generation ~= generation or not state.connected then
			break
		end
		if not ok then
			local message = tostring(data)
			if string.find(message, "Pro", 1, true) or string.find(message, "token", 1, true) or string.find(message, "paired", 1, true) or string.find(message, "place", 1, true) then
				state.connected = false
				setStatus("Disconnected: " .. message)
				break
			end
			setStatus("Reconnecting…")
			task.wait(2)
			if state.generation == generation then
				task.spawn(connect, true)
			end
			break
		end
		if data.epoch ~= state.epoch or data.resync then
			-- Deylan restarted (or lost track): start over so nothing is skipped.
			task.spawn(connect, true)
			break
		end
		setStatus("Connected to " .. ((pairing() or {}).project or "Deylan"))
		if not RunService:IsRunning() then
			flush()
			if data.changes and #data.changes > 0 then
				apply(data.changes)
			end
			state.cursor = data.cursor or state.cursor
		else
			task.wait(1) -- changes wait until the playtest stops
		end
	end
end

connect = function(automatic: boolean?)
	state.generation += 1
	local generation = state.generation
	state.connected = false
	setStatus("Looking for Deylan…")
	if not findDeylan() then
		local err = string.lower(state.lastError or "")
		local blocked = string.find(err, "not allowed", 1, true) or string.find(err, "permission", 1, true) or string.find(err, "denied", 1, true)
		setStatus(if blocked then "Studio blocked the connection. Allow it in Plugins → Manage Plugins → Deylan Sync → permissions (localhost)." else "Deylan is not running on this computer.")
		if automatic then
			task.delay(5, function()
				if state.generation == generation then
					connect(true)
				end
			end)
		end
		return
	end
	local code = string.gsub(codeBox.Text, "%s", "")
	if code ~= "" then
		local id = placeId()
		if not id then
			id = HttpService:GenerateGUID(false)
			ChangeHistoryService:SetWaypoint("Before pairing with Deylan")
			ServerStorage:SetAttribute(PLACE_ATTRIBUTE, id)
			ChangeHistoryService:SetWaypoint("Paired with Deylan")
		end
		local ok, paired = request("POST", "pair", { code = code, place = id })
		if not ok then
			setStatus("Pairing failed: " .. tostring(paired))
			return
		end
		saved[id] = { token = paired.token, project = paired.project }
		plugin:SetSetting("DeylanSyncPlaces", saved)
		codeBox.Text = ""
		print("Deylan Sync: paired. Save the place (Ctrl+S) so it stays paired next time.")
	end
	if not pairing() then
		setStatus("This place is not paired. Enter the code from Deylan.")
		return
	end
	refreshRoots()
	structureDirty = false
	table.clear(dirtyScripts)
	local ok, result = request("POST", "snapshot", { scripts = collect() })
	if state.generation ~= generation then
		return
	end
	if not ok then
		setStatus("Could not connect: " .. tostring(result))
		return
	end
	if result.refused then
		setStatus(result.refused .. " (Deylan asks again in 30 seconds; press Connect to stop.)")
		state.connected = false
		connectButton.Text = "Stop"
		state.retrying = generation
		task.delay(30, function()
			if state.generation == generation then
				connect(true)
			end
		end)
		return
	end
	state.connected = true
	state.cursor = 0
	state.epoch = result.epoch
	setStatus("Connected to " .. ((pairing() or {}).project or "Deylan"))
	task.spawn(loop, generation)
end

connectButton.Activated:Connect(function()
	if state.connected or state.retrying == state.generation then
		state.retrying = nil
		state.generation += 1
		state.connected = false
		setStatus("Not connected")
	else
		task.spawn(connect, false)
	end
end)

refreshRoots()
for root in roots do
	watchRoot(root)
end
task.spawn(function()
	while true do
		task.wait(0.4)
		local running = RunService:IsRunning()
		if wasRunning and not running and state.connected then
			-- After a playtest Studio reverts the place: compare again instead of trusting old state.
			task.spawn(connect, true)
		end
		wasRunning = running
		pcall(flush)
	end
end)
-- Reconnect by itself when this place was paired before.
if pairing() then
	task.spawn(connect, true)
end
`;

/** The local Plugins folder Studio loads plugins from (Windows), or null. */
export function pluginsFolder() {
  return process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Roblox', 'Plugins') : null;
}
export async function installPlugin(folder = pluginsFolder()) {
  if (!folder) throw new Error('Roblox Studio plugins are installed on Windows. Copy the plugin file into Studio\'s Plugins folder by hand.');
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, PLUGIN_FILE); await fs.writeFile(file, PLUGIN_SOURCE);
  return { installed: file };
}
