-- Stand-ins for the Roblox APIs Deylan's generated Luau uses, for running it in the Luau CLI (tests only).
-- Minimal stand-ins for the Roblox APIs the scripts use.
local function inst(className, name, props)
	local o = { ClassName = className, Name = name, Parent = nil, Enabled = true, children = {} }
	for k, v in props or {} do o[k] = v end
	function o:IsA(c)
		if c == "LuaSourceContainer" then return className == "Script" or className == "LocalScript" or className == "ModuleScript" end
		if c == "BasePart" then return className == "Part" end
		if c == "PVInstance" then return className == "Model" or className == "Part" end
		return className == c
	end
	function o:GetDescendants() local out = {}; local function walk(x) for _, ch in x.children do table.insert(out, ch); walk(ch) end end; walk(self); return out end
	function o:GetFullName() return "Workspace." .. self.Name end
	function o:PivotTo() end
	return o
end
local model = inst("Model", "Sword")
local function add(parent, child) table.insert(parent.children, child); child.Parent = parent; return child end
add(model, inst("Part", "Handle"))
add(model, inst("Script", "Backdoor", { Source = "local x = require(1234567)\ngetfenv()" }))
add(model, inst("LocalScript", "Swing", { Source = "print('swing')" }))
add(model, inst("ModuleScript", "Config", { Source = "return {}" }))
local workspaceChildren = { Sword = true }
workspace = { CurrentCamera = { ViewportSize = { X = 800, Y = 600 }, CFrame = { Position = 0 }, ViewportPointToRay = function() return { Origin = 0, Direction = 1 } end },
	Raycast = function() return nil end, FindFirstChild = function(_, n) return workspaceChildren[n] end }
CFrame = { new = function(p) return p end }
Instance = { new = function(c) return inst(c, c) end }
local services = {
	HttpService = { JSONEncode = function(_, v) return "JSON" end },
	ChangeHistoryService = { SetWaypoint = function(_, n) print("WAYPOINT " .. n) end },
	InsertService = { GetFreeModels = function(_, q, page) print("SEARCH " .. q .. " page " .. page); return { { TotalCount = 2, Results = { { AssetId = 1, Name = "Sword", CreatorName = "Roblox" }, { AssetId = 2, Name = "Axe", CreatorName = "Builder" } } } } end },
}
game = { GetService = function(_, n) return services[n] end, GetObjects = function(_, url) print("LOAD " .. url); return { model } end }
__model = model
local function encode(v)
	if type(v) == "table" then
		if #v > 0 or next(v) == nil then local p = {}; for _, x in v do table.insert(p, encode(x)) end; return "[" .. table.concat(p, ",") .. "]" end
		local p = {}; for k, x in v do table.insert(p, string.format("%q:%s", tostring(k), encode(x))) end; table.sort(p); return "{" .. table.concat(p, ",") .. "}"
	elseif type(v) == "string" then return string.format("%q", v) else return tostring(v) end
end
game:GetService("HttpService").JSONEncode = function(_, v) return encode(v) end
