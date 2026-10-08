// Roblox Creator Store (free models) from inside Studio: search with
// InsertService:GetFreeModels and insert with game:GetObjects, the same calls
// Roblox's own Studio MCP plugin uses, run through Studio's code tool. Inserted
// models often carry hidden scripts, so their scripts are switched off and
// checked for common backdoor tricks until the user turns them on.

export const SEARCH_TOOL = {
  name: 'roblox_marketplace_search',
  description: 'Search the Roblox Creator Store for free models (in Studio). Returns asset ids, names and creators; the user sees thumbnails and can insert from the chat. Prefer well-known creators.',
  schema: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string', description: 'What to search for' }, page: { type: 'number', description: 'Result page, from 0' } } },
};
export const INSERT_TOOL = {
  name: 'roblox_insert_asset',
  description: 'Insert a Creator Store model into the open Roblox place by asset id (in front of the camera). Scripts inside it are disabled and checked for backdoors; report anything flagged to the user. Set allowScripts only if the user asked to keep the model\'s scripts running.',
  schema: { type: 'object', additionalProperties: false, required: ['assetId'], properties: { assetId: { type: 'number' }, name: { type: 'string', description: 'Name for the inserted model' }, allowScripts: { type: 'boolean' } } },
};

const CODE_TOOLS = ['run_code', 'execute_luau', 'run_luau', 'execute_code'];
/** Studio's tool for running Luau and the name of its code argument, or null. */
export function codeRunner(client) {
  for (const name of CODE_TOOLS) {
    const tool = client?.tools.find(t => t.name === name); if (!tool) continue;
    const props = tool.inputSchema?.properties || {};
    const arg = ['command', 'code', 'source', 'script'].find(k => props[k]) || Object.keys(props).find(k => props[k]?.type === 'string');
    if (arg) return { name, arg, tool };
  }
  return null;
}

/** A safe Luau string literal (control characters removed). */
export const luaString = value => JSON.stringify(String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200));
const MARK = 'DEYLAN_JSON:';

export function searchScript(query, page = 0) {
  return `
local InsertService = game:GetService("InsertService")
local HttpService = game:GetService("HttpService")
local pages = InsertService:GetFreeModels(${luaString(query)}, ${Math.max(0, Math.min(20, Math.floor(page) || 0))})
local items = {}
for i, r in (pages[1] and pages[1].Results) or {} do
\tif i > 15 then break end
\ttable.insert(items, { id = r.AssetId, name = r.Name, creator = r.CreatorName })
end
print("${MARK}" .. HttpService:JSONEncode({ total = pages[1] and pages[1].TotalCount or 0, items = items }))
`.trim();
}

// Patterns often used by backdoors in free models.
const FLAGS = [
  ['require(<number>)', 'require%s*%(%s*%d+'],
  ['getfenv / setfenv', '[gs]etfenv'],
  ['loadstring', 'loadstring'],
  ['string.reverse or char-code tricks', 'string%.reverse'],
  ['long escaped strings', '\\%d%d%d?\\%d%d%d?\\%d%d%d?\\%d%d%d?'],
  ['HTTP requests', 'HttpService'],
  ['teleporting players', 'TeleportService'],
  ['purchase prompts', 'PromptPurchase'],
  ['admin or kick commands', ':Kick%('],
];

export function insertScript(assetId, { name, allowScripts = false } = {}) {
  return `
local HttpService = game:GetService("HttpService")
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local objects = game:GetObjects("rbxassetid://${Math.floor(assetId)}")
if #objects == 0 then error("The asset could not be loaded (it may not be a free model).") end
local root
if #objects == 1 then root = objects[1] else root = Instance.new("Model"); for _, o in objects do o.Parent = root end end
local base = ${name ? luaString(name) : 'root.Name'}
local unique, i = base, 1
while workspace:FindFirstChild(unique) do unique = base .. i; i += 1 end
root.Name = unique
local camera = workspace.CurrentCamera
local ray = camera:ViewportPointToRay(camera.ViewportSize.X / 2, camera.ViewportSize.Y / 2, 0)
local hit = workspace:Raycast(ray.Origin, ray.Direction * 2048)
local position = hit and hit.Position or (camera.CFrame.Position + ray.Direction * 20)
root.Parent = workspace
if root:IsA("PVInstance") then pcall(function() root:PivotTo(CFrame.new(position)) end) end
local flags = { ${FLAGS.map(([label, pattern]) => `{ ${luaString(label)}, ${luaString(pattern)} }`).join(', ')} }
local scripts, parts = {}, 0
for _, d in root:GetDescendants() do
\tif d:IsA("BasePart") then parts += 1 end
\tif d:IsA("LuaSourceContainer") then
\t\tlocal ok, source = pcall(function() return d.Source end)
\t\tsource = ok and source or ""
\t\tlocal found = {}
\t\tfor _, f in flags do if string.find(source, f[2]) then table.insert(found, f[1]) end end
\t\tlocal disabled = false
\t\tif ${allowScripts ? 'false' : 'true'} and (d:IsA("Script") or d:IsA("LocalScript")) then d.Enabled = false; disabled = true end
\t\tlocal _, lines = string.gsub(source, "\\n", "")
\t\ttable.insert(scripts, { path = d:GetFullName(), class = d.ClassName, lines = lines + 1, flags = found, disabled = disabled })
\tend
end
ChangeHistoryService:SetWaypoint("Deylan inserted " .. unique)
print("${MARK}" .. HttpService:JSONEncode({ inserted = unique, path = root:GetFullName(), class = root.ClassName, parts = parts, scripts = scripts }))
`.trim();
}

const text = result => (result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
/** Runs Luau in Studio and returns the JSON it printed. */
export async function runStudio(client, code, signal) {
  const runner = codeRunner(client); if (!runner) throw new Error('This Roblox Studio connection cannot run code. Update Roblox Studio and its MCP server.');
  const input = { [runner.arg]: code, ...(client.config.studioId && runner.tool.inputSchema?.properties?.studio_id ? { studio_id: client.config.studioId } : {}) };
  const result = await client.call(runner.name, input, signal, 120000);
  const output = text(result);
  const line = output.split(/\r?\n/).find(l => l.includes(MARK));
  if (result.isError || !line) throw new Error(`Studio could not do that: ${output.replace(MARK, '').slice(0, 600) || 'no output'}`);
  return JSON.parse(line.slice(line.indexOf(MARK) + MARK.length));
}

/** Thumbnails as data: URLs (the window only shows local images); missing ones are skipped. */
export async function thumbnails(fetchFn, ids) {
  if (!ids.length) return {};
  try {
    const response = await fetchFn(`https://thumbnails.roblox.com/v1/assets?assetIds=${ids.join(',')}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`, { signal: AbortSignal.timeout(10000) });
    const data = await response.json(); const out = {};
    await Promise.all((data.data || []).filter(t => t.state === 'Completed' && /^https:\/\/[\w.-]+\.rbxcdn\.com\//.test(t.imageUrl || '')).map(async t => {
      try { const r = await fetchFn(t.imageUrl, { signal: AbortSignal.timeout(10000) }); const b = Buffer.from(await r.arrayBuffer()); if (r.ok && b.length < 500000) out[t.targetId] = `data:image/png;base64,${b.toString('base64')}`; } catch {}
    }));
    return out;
  } catch { return {}; }
}

export async function searchMarketplace(client, { query, page = 0 }, { signal, fetchFn = fetch } = {}) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('Say what to search for.');
  const found = await runStudio(client, searchScript(query.trim(), page), signal);
  const items = (found.items || []).filter(i => Number.isInteger(i.id)).map(i => ({ id: i.id, name: String(i.name || '').slice(0, 100), creator: String(i.creator || '').slice(0, 60) }));
  const thumbs = await thumbnails(fetchFn, items.map(i => i.id));
  return { query: query.trim(), page, total: found.total || items.length, results: items, next: items.length ? 'Show the user the best matches (by name and creator). Insert one with roblox_insert_asset only when the user wants it.' : 'No results. Try other words.',
    __ui: { kind: 'marketplace', items: items.map(i => ({ ...i, thumbnail: thumbs[i.id] || null })) } };
}

export async function insertAsset(client, { assetId, name, allowScripts }, { signal } = {}) {
  if (!Number.isInteger(assetId) || assetId <= 0) throw new Error('Give a Creator Store asset id.');
  const done = await runStudio(client, insertScript(assetId, { name, allowScripts }), signal);
  const flagged = (done.scripts || []).filter(s => s.flags?.length);
  return { ...done, assetId, scriptsDisabled: !allowScripts && (done.scripts || []).some(s => s.disabled), flagged: flagged.length,
    next: flagged.length ? `Warn the user: ${flagged.length} script(s) contain patterns often used by backdoors. They are disabled; do not enable them unless the user reviewed them.` : (done.scripts || []).length && !allowScripts ? 'Scripts in the model are disabled until the user turns them on (Enabled in Properties). Say so.' : 'Inserted. Undo with Ctrl+Z in Studio.' };
}
