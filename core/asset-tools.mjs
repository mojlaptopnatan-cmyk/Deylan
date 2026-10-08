// Agent tools for the icon library and Roblox Open Cloud.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ICON_SETS, addCredit, slug } from './icons.mjs';
import { OPENCLOUD_TOOLS } from './opencloud.mjs';
import { runStudio } from './marketplace.mjs';
import { robloxClient } from './playtest.mjs';
import { hashText } from './undo.mjs';
import { KITS, installInStudio, writeKitToProject, writeKitTests } from './kits.mjs';
import { publishCheck, PUBLISH_CHECK_TOOL } from './publish-check.mjs';
import { ROBLOX_ICON_TOOL, iconSnippet } from './roblox-icons.mjs';
import { codeRunner } from './marketplace.mjs';

const style = { type: 'string', description: 'Hex colour like #ffcc00' };
export const ICON_TOOLS = [
  { name: 'find_icons', description: 'Search the icon library (game icons, colour emoji and UI icons) by name. Shows the matches in the chat. Use English words like "sword", "coin", "health potion", "settings".', schema: { type: 'object', properties: { query: { type: 'string' }, set: { type: 'string', enum: ICON_SETS.map(s => s.id) }, limit: { type: 'number', description: '1-40, default 24' } }, required: ['query'], additionalProperties: false } },
  { name: 'save_icon', description: 'Style an icon from the library and save it as a PNG in the project (default assets/icons/<name>.png). Credits the icon set in CREDITS.md. Mono icons take colours; colour emoji keep theirs.', schema: { type: 'object', properties: { id: { type: 'string', description: 'Icon id from find_icons, like game-icons:crossed-swords' }, path: { type: 'string' }, size: { type: 'number', description: '64-1024, default 512' }, color: style, gradientTo: style, outline: style, outlineWidth: { type: 'number' }, shadow: { type: 'boolean' }, background: { type: 'string', enum: ['none', 'circle', 'square', 'rounded'] }, backgroundColor: style, padding: { type: 'number', description: 'Percent, 0-40' } }, required: ['id'], additionalProperties: false } },
];
export const KIT_TOOL = { name: 'install_starter_kit', description: `Install a working starter game into Roblox Studio (target "studio") or the project folder as a Rojo layout (target "project"). Kits: ${KITS.map(k => `${k.id} (${k.description})`).join(' ')} Each ships Luau tests in .deylan/tests. Only install when the user asks to start from a kit.`, schema: { type: 'object', properties: { kit: { type: 'string', enum: KITS.map(k => k.id) }, target: { type: 'string', enum: ['studio', 'project'] } }, required: ['kit', 'target'], additionalProperties: false } };
export { PUBLISH_CHECK_TOOL };
export { ROBLOX_ICON_TOOL };
export const ASSET_TOOL_NAMES = new Set([...ICON_TOOLS, ...OPENCLOUD_TOOLS, KIT_TOOL, PUBLISH_CHECK_TOOL, ROBLOX_ICON_TOOL].map(t => t.name));

/** Asks Studio for the image behind a decal (ImageLabels need the image ID, not the decal ID). */
export async function imageIdFor(client, decalId, signal) {
  const code = `local ok, model = pcall(function() return game:GetService("InsertService"):LoadAsset(${Number(decalId)}) end)
local id = nil
if ok and model then
	local decal = model:FindFirstChildWhichIsA("Decal", true)
	if decal then id = string.match(decal.Texture, "%d+") end
	model:Destroy()
end
print("DEYLAN_JSON:" .. game:GetService("HttpService"):JSONEncode({ imageId = id }))`;
  try { return (await runStudio(client, code, signal)).imageId || null; } catch { return null; }
}

/** Runs an icon or Open Cloud tool. `tools` is the Tools instance. */
export async function runAssetTool(tools, name, args, { project, signal }) {
  const settings = tools.store.data.settings; const pro = Boolean(tools.license?.active);
  const allowed = meta => pro || meta.free;
  if (name === 'find_icons') {
    const limit = Math.max(1, Math.min(40, Number(args.limit) || 24));
    const found = await tools.icons.search(args.query, { sets: args.set ? [args.set] : null, allowed, limit });
    const installed = (await tools.icons.status()).filter(s => s.installed).map(s => s.id);
    if (!installed.length) throw new Error('No icon sets are downloaded yet. Ask the user to open the Asset library and download one.');
    return { total: found.total, results: found.items.map(i => ({ id: i.id, name: i.name, set: i.set, kind: i.kind })), ...(pro ? {} : { note: 'The free version searches the Lucide set only; Deylan Pro unlocks game icons and emoji.' }),
      __ui: { kind: 'icons', query: args.query, items: found.items.map(i => ({ id: i.id, name: i.name, set: i.set, svg: i.svg })) } };
  }
  if (name === 'save_icon') {
    if (!project) throw new Error('Open a project to save icons into it.');
    const meta = ICON_SETS.find(s => s.id === String(args.id).split(':')[0]);
    if (meta && !allowed(meta)) tools.license.require('icons');
    const size = Math.max(64, Math.min(1024, Math.round(Number(args.size) || 512)));
    const relative = args.path || `assets/icons/${slug(String(args.id).split(':')[1] || 'icon')}.png`;
    if (!/\.png$/i.test(relative)) throw new Error('Icons are saved as .png files.');
    const file = await tools.file(project, relative, signal);
    await tools.permissions.request(project.id, 'write_project', { tool: 'Save an icon', icon: args.id, path: relative }, signal);
    const { png } = await tools.icons.render(args.id, args, size);
    const backup = await tools.backup(file);
    await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, png);
    const credited = await addCredit(project.folder, meta.id);
    return { saved: relative, size, credit: meta.credit, creditsFile: credited ? 'CREDITS.md updated' : 'already credited', image: { url: `data:image/png;base64,${png.toString('base64')}` },
      __undo: { kind: backup ? 'edited' : 'created', file, path: relative, recovery: backup, after: hashText(png) } };
  }
  if (name === 'find_roblox_icons') {
    // Searching is read-only (Creator Store search runs a fixed script in Studio).
    const { robloxIconSearch } = await import('./asset-rpc.mjs');
    const service = { license: tools.license, icons: tools.icons, mcp: tools.mcp, providers: tools.providers, robloxIconCache: tools.robloxIconCache ||= {} };
    const found = await robloxIconSearch(service, { source: args.source || 'ready', query: args.query, projectId: project?.id || null });
    const items = found.items.slice(0, 24);
    return { total: found.total, source: args.source || 'ready', results: items.map(i => ({ id: i.id, name: i.name, ...(i.image ? { use: iconSnippet(i) } : { decalId: i.decalId, use: 'Creator Store decal: insert it with its decal ID in Studio, or load it with InsertService:LoadAsset to read its image ID.' }) })),
      ...(args.source === 'builtin' ? { note: 'Built-in rbxasset:// images can change in Roblox updates.' } : {}),
      __ui: { kind: 'icons', query: args.query, items: items.filter(i => i.svg || i.preview).map(i => ({ id: i.id, name: i.name, set: 'roblox', ...(i.svg ? { svg: i.svg } : { preview: i.preview }) })) } };
  }
  if (name === 'publish_check') {
    tools.license?.require('publishCheck');
    const studio = robloxClient(tools.mcp, project?.id); const client = studio && codeRunner(studio) ? studio : null;
    if (client) await tools.permissions.request(project?.id, 'external_tool', { server: client.config.name, tool: 'Publish check (scan the place, run tests, short playtest)' }, signal);
    const report = await publishCheck({ client, project, tests: client && project ? await tools.savedTests(project, null, signal).catch(() => []) : [], signal });
    if (project) { project.lastPublishCheck = report; tools.store.save(); }
    return report;
  }
  if (name === 'install_starter_kit') {
    tools.license?.require('kits');
    const kit = KITS.find(k => k.id === args.kit); if (!kit) throw new Error('Unknown starter kit.');
    if (args.target === 'studio') {
      const studio = robloxClient(tools.mcp, project?.id); if (!studio) throw new Error('Roblox Studio is not connected.');
      await tools.permissions.request(project?.id, 'external_tool', { server: studio.config.name, tool: `Install the ${kit.name} starter kit`, arguments: { scripts: kit.files.length + kit.uses.length } }, signal);
      const result = await installInStudio(studio, kit, signal);
      return { ...result, tests: project ? await writeKitTests(project.folder, kit) : [], next: kit.next };
    }
    if (!project) throw new Error('Open a project first.');
    await tools.permissions.request(project.id, 'write_project', { tool: `Write the ${kit.name} starter kit`, folder: 'src/' }, signal);
    return { written: await writeKitToProject(project.folder, kit), next: kit.next };
  }
  // Open Cloud
  tools.license?.require('openCloud');
  const place = project?.roblox || {};
  if (name === 'opencloud_upload_image') {
    if (!project) throw new Error('Open a project first.');
    if (!/\.png$/i.test(args.path || '')) throw new Error('Upload a .png file from the project.');
    const file = await tools.file(project, args.path, signal); const png = await fs.readFile(file);
    await tools.permissions.request(project.id, 'publish', { tool: 'Upload an image to Roblox', path: args.path, name: args.name }, signal);
    const uploaded = await tools.openCloud.uploadImage({ png, name: args.name, description: `Uploaded from ${project.name} with Deylan`, signal });
    const studio = robloxClient(tools.mcp, project?.id); const imageId = studio ? await imageIdFor(studio, uploaded.decalId, signal) : null;
    return { ...uploaded, imageId, use: imageId ? `ImageLabel.Image = "rbxassetid://${imageId}"` : `Decal ID ${uploaded.decalId}: paste it into an Image property in Studio and Studio converts it to the image ID.` };
  }
  if (name === 'opencloud_publish_place') {
    if (!project) throw new Error('Open a project first.');
    if (!/\.rbxlx?$/i.test(args.path || '')) throw new Error('Publish a .rbxl or .rbxlx file.');
    const file = await tools.file(project, args.path, signal); const content = await fs.readFile(file);
    await tools.permissions.request(project.id, 'publish', { tool: args.versionType === 'Published' ? 'Publish the place (players get this version)' : 'Save a new place version', path: args.path, universeId: place.universeId, placeId: place.placeId }, signal);
    return tools.openCloud.publishPlace({ universeId: place.universeId, placeId: place.placeId, file: content, xml: /\.rbxlx$/i.test(args.path), versionType: args.versionType, signal });
  }
  if (name === 'opencloud_datastore') {
    const changes = args.action === 'set' || args.action === 'delete';
    await tools.permissions.request(project?.id, changes ? 'publish' : 'network', { tool: changes ? `${args.action === 'set' ? 'Change' : 'Delete'} live player data` : 'Read live DataStores', store: args.store, key: args.key }, signal);
    return tools.openCloud.datastore({ universeId: place.universeId, ...args, signal });
  }
  throw new Error('Unknown asset tool.');
}
