// Roblox icons: images that already live on Roblox, so they go straight into
// an ImageLabel with no upload.
// - ready: Lucide icons uploaded as spritesheets by lucide-roblox (MIT/ISC)
// - store: free images (decals) from the Creator Store, searched through Studio
// - builtin: Roblox's own UI images that ship inside the Roblox client
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import lucide from './library/roblox-lucide.json' with { type: 'json' };
import { runStudio, thumbnails, luaString } from './marketplace.mjs';

export const ROBLOX_SOURCES = [
  { id: 'ready', name: 'Ready on Roblox', description: `${Object.keys(lucide.sizes[48]).length.toLocaleString()} clean UI icons already uploaded to Roblox (Lucide, MIT/ISC). No upload needed.`, free: true },
  { id: 'store', name: 'Creator Store images', description: 'Free icons and images other creators shared on Roblox. Needs Roblox Studio connected.', free: false },
  { id: 'builtin', name: 'Roblox built-in', description: "Roblox's own UI images from the Roblox app on this computer (rbxasset://).", free: false },
];

const words = query => String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6);
const matches = (name, terms) => terms.every(t => name.includes(t));

/** Lucide icons on Roblox: asset ID plus where the icon sits on its spritesheet. */
export function readyIcon(name, size = 256) {
  const table = lucide.sizes[size >= 100 ? 256 : 48]; const entry = table[name];
  if (!entry) return null;
  const px = size >= 100 ? 256 : 48;
  return { id: `ready:${name}`, name, image: `rbxassetid://${entry[0]}`, rectOffset: [entry[1], entry[2]], rectSize: [px, px] };
}
export function searchReady(query, limit = 120) {
  const terms = words(query);
  const names = Object.keys(lucide.sizes[256]).filter(n => matches(n, terms));
  names.sort((a, b) => (a.startsWith(terms[0] || '') ? 0 : 1) - (b.startsWith(terms[0] || '') ? 0 : 1) || a.length - b.length);
  return { total: names.length, items: names.slice(0, limit).map(n => readyIcon(n, 256)) };
}

/** Free images on the Creator Store, found by Studio (it is signed in) with thumbnails from Roblox. */
export async function searchStore(client, query, { page = 0, fetchFn = fetch, signal } = {}) {
  const code = `local HttpService = game:GetService("HttpService")
local ok, pages = pcall(function() return game:GetService("InsertService"):GetFreeDecals(${luaString(query)}, ${Math.max(0, Math.floor(page))}) end)
local items, total = {}, 0
if ok and pages and pages[1] then
	total = pages[1].TotalCount or 0
	for _, result in pages[1].Results or {} do
		table.insert(items, { id = result.AssetId, name = result.Name, creator = result.CreatorName })
	end
end
print("DEYLAN_JSON:" .. HttpService:JSONEncode({ ok = ok, total = total, items = items, error = if ok then nil else tostring(pages) }))`;
  const result = await runStudio(client, code, signal);
  if (!result.ok) throw new Error(`Studio could not search the Creator Store: ${result.error || 'unknown error'}`);
  const items = (result.items || []).filter(i => Number.isInteger(i.id) && i.id > 0).slice(0, 60);
  const thumbs = await thumbnails(fetchFn, items.map(i => i.id)).catch(() => ({}));
  return { total: result.total || items.length, items: items.map(i => ({ id: `store:${i.id}`, decalId: i.id, name: String(i.name || '').slice(0, 80), creator: String(i.creator || '').slice(0, 60), preview: thumbs[i.id] || null })) };
}

/** The newest Roblox install's content folder (Studio first), or null. */
export async function robloxContent({ base = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Roblox', 'Versions') : null } = {}) {
  if (!base) return null;
  let entries = []; try { entries = await fs.readdir(base, { withFileTypes: true }); } catch { return null; }
  const found = [];
  for (const entry of entries.filter(e => e.isDirectory())) {
    const content = path.join(base, entry.name, 'content', 'textures');
    try { const stat = await fs.stat(content); const studio = await fs.access(path.join(base, entry.name, 'RobloxStudioBeta.exe')).then(() => true, () => false); found.push({ content: path.dirname(content), studio, at: stat.mtimeMs }); } catch { /* Not an install. */ }
  }
  found.sort((a, b) => Number(b.studio) - Number(a.studio) || b.at - a.at);
  return found[0]?.content || null;
}

/** Lists PNG images under content/textures (cached per folder). */
export async function builtinIndex(content, cache) {
  if (cache.builtin?.content === content) return cache.builtin.files;
  const files = []; const root = path.join(content, 'textures');
  const walk = async (dir, depth) => {
    if (depth > 8 || files.length >= 12000) return;
    let entries = []; try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (/\.png$/i.test(entry.name)) files.push(path.relative(content, full).replaceAll('\\', '/'));
    }
  };
  await walk(root, 0);
  cache.builtin = { content, files }; return files;
}

export async function searchBuiltin(content, query, cache, limit = 120) {
  const files = await builtinIndex(content, cache); const terms = words(query);
  const hits = files.filter(f => matches(f.toLowerCase(), terms));
  // UI icons first: they are what people look for.
  hits.sort((a, b) => Number(!/^textures\/ui\//i.test(a)) - Number(!/^textures\/ui\//i.test(b)) || a.length - b.length);
  const items = [];
  for (const file of hits.slice(0, limit)) {
    const full = path.join(content, ...file.split('/'));
    let preview = null; try { const stat = await fs.stat(full); if (stat.size < 300_000) preview = `data:image/png;base64,${(await fs.readFile(full)).toString('base64')}`; } catch { /* Skipped. */ }
    items.push({ id: `builtin:${file}`, name: path.basename(file, '.png'), file, image: `rbxasset://${file}`, preview });
  }
  return { total: hits.length, items };
}

/** Luau that puts an icon into the place as an ImageLabel (in StarterGui.DeylanIcons) and selects it. */
export function insertIconScript({ image, rectOffset, rectSize, name }) {
  if (!/^(rbxassetid:\/\/\d{1,20}|rbxasset:\/\/textures\/[\w./ -]{1,300}\.png)$/.test(image)) throw new Error('That is not a Roblox image.');
  const vec = v => Array.isArray(v) && v.length === 2 && v.every(n => Number.isFinite(n) && n >= 0 && n <= 4096) ? `Vector2.new(${v[0]}, ${v[1]})` : 'Vector2.zero';
  return `local StarterGui = game:GetService("StarterGui")
local gui = StarterGui:FindFirstChild("DeylanIcons")
if not gui then
	gui = Instance.new("ScreenGui")
	gui.Name = "DeylanIcons"
	gui.ResetOnSpawn = false
	gui.Parent = StarterGui
end
local count = #gui:GetChildren()
local label = Instance.new("ImageLabel")
label.Name = ${luaString(String(name || 'Icon').replace(/[^\w -]/g, '').slice(0, 50) || 'Icon')}
label.BackgroundTransparency = 1
label.Size = UDim2.fromOffset(64, 64)
label.Position = UDim2.fromOffset(20 + (count % 8) * 72, 20 + math.floor(count / 8) * 72)
label.ScaleType = Enum.ScaleType.Fit
label.Image = ${luaString(image)}
label.ImageRectOffset = ${vec(rectOffset)}
label.ImageRectSize = ${vec(rectSize)}
local ratio = Instance.new("UIAspectRatioConstraint")
ratio.Parent = label
label.Parent = gui
game:GetService("ChangeHistoryService"):SetWaypoint("Insert icon")
game:GetService("Selection"):Set({ label })
print("DEYLAN_JSON:" .. game:GetService("HttpService"):JSONEncode({ path = label:GetFullName() }))`;
}

/** The Luau lines to show an icon on any ImageLabel or ImageButton. */
export function iconSnippet({ image, rectOffset, rectSize }) {
  const lines = [`imageLabel.Image = "${image}"`];
  if (rectSize && (rectSize[0] || rectSize[1])) lines.push(`imageLabel.ImageRectOffset = Vector2.new(${rectOffset[0]}, ${rectOffset[1]})`, `imageLabel.ImageRectSize = Vector2.new(${rectSize[0]}, ${rectSize[1]})`);
  return lines.join('\n');
}

export const ROBLOX_ICON_TOOL = {
  name: 'find_roblox_icons',
  description: 'Find icons that already exist on Roblox, so they can be used in ImageLabels without uploading: source "ready" (clean UI icons, spritesheets: set Image, ImageRectOffset and ImageRectSize), "store" (free Creator Store images; needs Studio), "builtin" (Roblox\'s own rbxasset:// UI images; they can change with Roblox updates). Shows matches in the chat and returns the Luau to use each one.',
  schema: { type: 'object', properties: { query: { type: 'string' }, source: { type: 'string', enum: ['ready', 'store', 'builtin'] } }, required: ['query'], additionalProperties: false },
};

export const LUCIDE_ROBLOX_CREDIT = 'Lucide icons on Roblox via lucide-roblox by Latte Softworks (MIT); Lucide icons, ISC License';
export const lucideInfo = { version: lucide.version, lucide: lucide.lucide, count: Object.keys(lucide.sizes[48]).length };
