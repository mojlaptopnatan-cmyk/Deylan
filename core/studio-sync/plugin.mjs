// The Deylan Sync plugin for Roblox Studio, installed as one .lua file in the
// local Plugins folder. It talks to Deylan on this computer only.
import fs from 'node:fs/promises';
import path from 'node:path';

export const PLUGIN_VERSION = 1;
export const PLUGIN_FILE = 'DeylanSync.lua';
export const PORTS = [34872, 34873, 34874, 34875, 34876];

export const PLUGIN_SOURCE = String.raw`-- Deylan Sync ${PLUGIN_VERSION}: keeps this place's scripts in step with a Deylan project folder
-- (Rojo layout), and lets Deylan run code and run the game for tests.
-- It only talks to Deylan on this computer (localhost).
local HttpService = game:GetService("HttpService")
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local LogService = game:GetService("LogService")
local RunService = game:GetService("RunService")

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

local settings = plugin:GetSetting("DeylanSync") or {}
local state = { connected = false, port = nil, token = settings.token, cursor = 0, status = "Not connected", project = settings.project }
local roots = {} -- [Instance] = container path
local known = {} -- [Instance] = { path = string, source = string }
local dirty = false
local applying = {} -- [Instance] = source we just set

-- ---------- output buffer (for Deylan's playtests) ----------
local output = {}
LogService.MessageOut:Connect(function(message, kind)
	local prefix = if kind == Enum.MessageType.MessageError then "Error: " elseif kind == Enum.MessageType.MessageWarning then "Warning: " else ""
	table.insert(output, prefix .. message)
	if #output > 600 then
		table.remove(output, 1)
	end
end)

-- ---------- UI ----------
local toolbar = plugin:CreateToolbar("Deylan")
local button = toolbar:CreateButton("Deylan Sync", "Sync this place's scripts with Deylan", "")
local widget = plugin:CreateDockWidgetPluginGui("DeylanSync", DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Float, false, false, 320, 210, 280, 180))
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
local statusLabel = label("Not connected", 36)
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
label("Open a project in Deylan and choose Connect Studio to get a code.", 34)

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
	local ok, response = pcall(function()
		return HttpService:RequestAsync({
			Url = "http://localhost:" .. state.port .. "/deylan/" .. route,
			Method = method,
			Headers = { ["Content-Type"] = "application/json", ["X-Deylan-Token"] = state.token or "" },
			Body = if body ~= nil then HttpService:JSONEncode(body) else nil,
		})
	end)
	if not ok then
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

local function pathOf(instance: Instance): (string?, { [string]: string })
	local names, containers = {}, {}
	local node = instance
	while node and not roots[node] do
		if string.find(node.Name, "/", 1, true) or node.Name == "" then
			return nil, {}
		end
		table.insert(names, 1, node.Name)
		node = node.Parent
	end
	if not node then
		return nil, {}
	end
	-- Two siblings with the same name cannot both be files.
	local check = instance
	while check ~= node do
		local parent = check.Parent
		local count = 0
		for _, sibling in parent:GetChildren() do
			if sibling.Name == check.Name then
				count += 1
			end
		end
		if count > 1 then
			return nil, {}
		end
		check = parent
	end
	local base = roots[node]
	local at = base
	for i = 1, #names - 1 do
		at = at .. "/" .. names[i]
	end
	-- Containers that are not plain folders (a ScreenGui, a Tool) are recorded so files can recreate them.
	local walker = instance.Parent
	local walkerPath = at
	while walker and walker ~= node do
		if not walker:IsA("Folder") then
			containers[walkerPath] = walker.ClassName
		end
		walker = walker.Parent
		walkerPath = string.match(walkerPath, "^(.*)/[^/]*$") or base
	end
	return base .. "/" .. table.concat(names, "/"), containers
end

local function describe(instance: Instance): { [string]: any }?
	if not SCRIPT_CLASSES[instance.ClassName] then
		return nil
	end
	local p, containers = pathOf(instance)
	if not p then
		return nil
	end
	return { path = p, className = instance.ClassName, source = (instance :: any).Source, hasChildren = #instance:GetChildren() > 0, containers = containers }
end

local function collect(): { { [string]: any } }
	local scripts = {}
	table.clear(known)
	for root in roots do
		for _, item in root:GetDescendants() do
			local info = describe(item)
			if info then
				table.insert(scripts, info)
				known[item] = { path = info.path, source = info.source }
			end
		end
	end
	return scripts
end

local function watchRoot(root: Instance)
	root.DescendantAdded:Connect(function(item)
		dirty = true
		if SCRIPT_CLASSES[item.ClassName] then
			item:GetPropertyChangedSignal("Source"):Connect(function()
				dirty = true
			end)
		end
		item:GetPropertyChangedSignal("Name"):Connect(function()
			dirty = true
		end)
	end)
	root.DescendantRemoving:Connect(function()
		dirty = true
	end)
	for _, item in root:GetDescendants() do
		if SCRIPT_CLASSES[item.ClassName] then
			item:GetPropertyChangedSignal("Source"):Connect(function()
				dirty = true
			end)
		end
		item:GetPropertyChangedSignal("Name"):Connect(function()
			dirty = true
		end)
	end
end

-- Sends what changed in Studio since the last look.
local function flush()
	if not state.connected or not dirty then
		return
	end
	dirty = false
	local changes = {}
	local seen = {}
	for root in roots do
		for _, item in root:GetDescendants() do
			local info = describe(item)
			if info then
				seen[info.path] = true
				local before = known[item]
				local echo = applying[item] == info.source
				if echo then
					applying[item] = nil
				elseif not before or before.path ~= info.path or before.source ~= info.source then
					table.insert(changes, info)
				end
				if before and before.path ~= info.path then
					table.insert(changes, { path = before.path, deleted = true })
				end
				known[item] = { path = info.path, source = info.source }
			end
		end
	end
	for item, before in known do
		if not seen[before.path] then
			table.insert(changes, { path = before.path, deleted = true })
			known[item] = nil
		end
	end
	if #changes > 0 then
		request("POST", "push", { changes = changes })
	end
end

local function findByPath(p: string): Instance?
	for root, base in roots do
		if p == base or string.sub(p, 1, #base + 1) == base .. "/" then
			local node = root
			for name in string.gmatch(string.sub(p, #base + 2), "[^/]+") do
				node = node and node:FindFirstChild(name)
			end
			return node
		end
	end
	return nil
end

local function setSource(script: Instance, source: string)
	applying[script] = source
	local ok = pcall(function()
		game:GetService("ScriptEditorService"):UpdateSourceAsync(script :: any, function()
			return source
		end)
	end)
	if not ok then
		(script :: any).Source = source
	end
end

-- Applies changes from Deylan (files edited by you or the AI).
local function apply(changes: { { [string]: any } })
	local applied = {}
	for _, change in changes do
		if change.deleted then
			local target = findByPath(change.path)
			if target and SCRIPT_CLASSES[target.ClassName] then
				known[target] = nil
				target:Destroy()
			end
			table.insert(applied, { path = change.path, deleted = true })
		else
			local base
			local root
			for r, b in roots do
				if string.sub(change.path, 1, #b + 1) == b .. "/" and (not base or #b > #base) then
					root, base = r, b
				end
			end
			if root then
				local names = {}
				for name in string.gmatch(string.sub(change.path, #base + 2), "[^/]+") do
					table.insert(names, name)
				end
				local node, at = root, base
				for i = 1, #names - 1 do
					at = at .. "/" .. names[i]
					local child = node:FindFirstChild(names[i])
					if not child then
						child = Instance.new((change.parents and change.parents[at]) or "Folder")
						child.Name = names[i]
						child.Parent = node
					end
					node = child
				end
				local name = names[#names]
				local target = node:FindFirstChild(name)
				if target and target.ClassName ~= change.className then
					for _, child in target:GetChildren() do
						child.Parent = node
					end
					target:Destroy()
					target = nil
				end
				if not target then
					target = Instance.new(change.className)
					target.Name = name
					applying[target] = change.source
					;(target :: any).Source = change.source
					target.Parent = node
				else
					setSource(target, change.source)
				end
				known[target] = { path = change.path, source = change.source }
				table.insert(applied, { path = change.path, hash = change.hash, className = change.className })
			end
		end
	end
	if #applied > 0 then
		ChangeHistoryService:SetWaypoint("Deylan Sync")
		request("POST", "ack", { applied = applied })
	end
end

-- Commands from Deylan: run code in the editor, run the game, read the output.
local function runCommand(command: { [string]: any })
	local result = { id = command.id }
	if command.kind == "run" then
		local before = #output
		local module = Instance.new("ModuleScript")
		module.Name = "DeylanRun"
		module.Source = "return function()\n" .. command.code .. "\nend"
		local ok, fn = pcall(require, module)
		local ran, err = false, nil
		if ok and type(fn) == "function" then
			ran, err = pcall(fn)
		else
			err = fn
		end
		module:Destroy()
		task.wait() -- let prints reach the log
		local lines = {}
		for i = before + 1, #output do
			table.insert(lines, output[i])
		end
		result.output = table.concat(lines, "\n") .. (if ran then "" else "\nError: " .. tostring(err))
		result.error = not ran
	elseif command.kind == "play" then
		RunService:Run()
		result.output = "Running"
	elseif command.kind == "stop" then
		RunService:Stop()
		result.output = "Stopped"
	elseif command.kind == "output" then
		result.output = table.concat(output, "\n")
	end
	request("POST", "result", result)
end

local function loop()
	while state.connected do
		flush()
		local ok, data = request("GET", "pull?cursor=" .. state.cursor)
		if not ok then
			if string.find(tostring(data), "Pro", 1, true) or string.find(tostring(data), "token", 1, true) then
				state.connected = false
				setStatus("Disconnected: " .. tostring(data))
				break
			end
			setStatus("Reconnecting…")
			task.wait(2)
			if not findDeylan() then
				task.wait(3)
			end
		else
			setStatus("Connected to " .. (state.project or "Deylan"))
			state.cursor = data.cursor or state.cursor
			if data.changes and #data.changes > 0 then
				apply(data.changes)
			end
			for _, command in data.commands or {} do
				task.spawn(runCommand, command)
			end
		end
	end
end

local function connect()
	setStatus("Looking for Deylan…")
	if not findDeylan() then
		setStatus("Deylan is not running on this computer.")
		return
	end
	local code = string.gsub(codeBox.Text, "%s", "")
	if code ~= "" then
		local ok, paired = request("POST", "pair", { code = code })
		if not ok then
			setStatus("Pairing failed: " .. tostring(paired))
			return
		end
		state.token = paired.token
		state.project = paired.project
		plugin:SetSetting("DeylanSync", { token = state.token, project = state.project })
		codeBox.Text = ""
	end
	if not state.token then
		setStatus("Enter the pairing code from Deylan.")
		return
	end
	refreshRoots()
	local ok, result = request("POST", "snapshot", { scripts = collect() })
	if not ok then
		setStatus("Could not connect: " .. tostring(result))
		return
	end
	state.connected = true
	state.cursor = 0
	setStatus("Connected to " .. (state.project or "Deylan"))
	task.spawn(loop)
end

connectButton.Activated:Connect(function()
	if state.connected then
		state.connected = false
		setStatus("Not connected")
	else
		task.spawn(connect)
	end
end)

refreshRoots()
for root in roots do
	watchRoot(root)
end
task.spawn(function()
	while true do
		task.wait(0.4)
		pcall(flush)
	end
end)
-- Reconnect by itself when Studio opens and Deylan was paired before.
if state.token then
	task.spawn(connect)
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
