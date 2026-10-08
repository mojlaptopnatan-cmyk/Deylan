// Requests for the icon library and Roblox Open Cloud settings.
// `assetRPC` returns undefined for methods it does not handle.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ICON_SETS, addCredit, slug } from './icons.mjs';
import { cleanOpenCloud, cleanPlace } from './opencloud.mjs';
import { imageIdFor } from './asset-tools.mjs';
import { robloxClient } from './playtest.mjs';
import { within } from './tools.mjs';
import { KITS, publicKit, installInStudio, writeKitToProject, writeKitTests } from './kits.mjs';
import { codeRunner } from './marketplace.mjs';
import { teamRPC } from './team-rpc.mjs';
import { publishCheck } from './publish-check.mjs';
import { ROBLOX_SOURCES, searchReady, searchStore, searchBuiltin, robloxContent, readyIcon, insertIconScript, iconSnippet } from './roblox-icons.mjs';
import { runStudio } from './marketplace.mjs';

export function assetState(service) {
  const settings = service.store.data.settings;
  return { openCloud: { connected: service.openCloud.connected(), ...cleanOpenCloud(settings.openCloud) } };
}

const allowedSet = (service, id) => { const meta = ICON_SETS.find(s => s.id === id); if (!meta) throw new Error('Unknown icon set.'); if (!meta.free) service.license.require('icons'); return meta; };
const size = value => Math.max(64, Math.min(1024, Math.round(Number(value) || 512)));

export async function assetRPC(service, method, p) {
  switch (method) {
    case 'iconSets': { const pro = service.license.active; return (await service.icons.status()).map(s => ({ ...s, locked: !pro && !s.free })); }
    case 'installIconSet': { allowedSet(service, p.id); return service.icons.install(p.id); }
    case 'removeIconSet': { if (!ICON_SETS.some(s => s.id === p.id)) throw new Error('Unknown icon set.'); return service.icons.remove(p.id); }
    case 'searchIcons': {
      const pro = service.license.active;
      return service.icons.search(typeof p.query === 'string' ? p.query.slice(0, 100) : '', { sets: Array.isArray(p.sets) && p.sets.length ? p.sets : null, allowed: meta => pro || meta.free, limit: Math.min(Number(p.limit) || 120, 300), offset: Math.max(0, Number(p.offset) || 0) });
    }
    case 'renderIcon': {
      allowedSet(service, String(p.id).split(':')[0]);
      const { png } = await service.icons.render(p.id, p.style || {}, size(p.size));
      return { url: `data:image/png;base64,${png.toString('base64')}` };
    }
    case 'saveIcon': {
      // The user picked this icon and place in the library, so it is saved without an approval prompt.
      const meta = allowedSet(service, String(p.id).split(':')[0]); const project = service.store.project(p.projectId);
      const relative = typeof p.path === 'string' && p.path.trim() ? p.path.trim() : `assets/icons/${slug(String(p.id).split(':')[1])}.png`;
      if (!/\.png$/i.test(relative)) throw new Error('Icons are saved as .png files.');
      const file = path.resolve(project.folder, relative); if (!within(project.folder, file)) throw new Error('Save icons inside the project folder.');
      const { png } = await service.icons.render(p.id, p.style || {}, size(p.size));
      await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, png);
      await addCredit(project.folder, meta.id);
      return { saved: relative.replaceAll('\\', '/') };
    }
    case 'uploadIcon': {
      service.license.require('openCloud'); allowedSet(service, String(p.id).split(':')[0]);
      const { png } = await service.icons.render(p.id, p.style || {}, size(p.size));
      const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : String(p.id).split(':')[1];
      const uploaded = await service.openCloud.uploadImage({ png, name, description: 'Uploaded with Deylan' });
      const studio = robloxClient(service.mcp, p.projectId || null);
      return { ...uploaded, imageId: studio ? await imageIdFor(studio, uploaded.decalId) : null };
    }
    case 'setOpenCloud': {
      service.license.require('openCloud');
      if (p.key !== undefined) service.openCloud.setKey(p.key);
      if (p.creatorType !== undefined || p.creatorId !== undefined) service.store.data.settings.openCloud = cleanOpenCloud({ ...service.store.data.settings.openCloud, ...p });
      service.store.save(); service.emitEvent({ type: 'settings-updated' }); return assetState(service).openCloud;
    }
    case 'kits': { const pro = service.license.active; return KITS.map(kit => ({ ...publicKit(kit), locked: !pro })); }
    case 'installKit': {
      service.license.require('kits');
      const kit = KITS.find(k => k.id === p.kitId); if (!kit) throw new Error('Unknown starter kit.');
      const project = p.projectId ? service.store.project(p.projectId) : null;
      let result;
      if (p.target === 'studio') {
        const studio = robloxClient(service.mcp, project?.id || null);
        if (!studio || !codeRunner(studio)) throw new Error('Connect Roblox Studio (with its MCP plugin) in Connections first, or write the kit into the project folder.');
        result = { target: 'studio', ...(await installInStudio(studio, kit)), tests: project ? await writeKitTests(project.folder, kit) : [] };
      } else {
        if (!project) throw new Error('Open a project to write the kit into its folder.');
        result = { target: 'project', written: await writeKitToProject(project.folder, kit) };
      }
      if (p.addTeam && project) { try { result.team = (await teamRPC(service, 'addTeam', { projectId: project.id, templateId: kit.team })).added.map(m => m.name); } catch (error) { result.teamError = error.message; } }
      return { ...result, kit: publicKit(kit) };
    }
    case 'publishCheck': {
      service.license.require('publishCheck');
      const project = p.projectId ? service.store.project(p.projectId) : null;
      const studio = robloxClient(service.mcp, project?.id || null); const client = studio && codeRunner(studio) ? studio : null;
      const tests = client && project ? await service.tools.savedTests(project).catch(() => []) : [];
      const report = await publishCheck({ client, project, tests, onProgress: text => service.emitEvent({ type: 'publish-progress', text }) });
      if (project) { project.lastPublishCheck = report; service.store.save(); }
      return report;
    }
    case 'robloxIconSources': { const pro = service.license.active; return ROBLOX_SOURCES.map(s => ({ ...s, locked: !pro && !s.free })); }
    case 'robloxIconSearch': return robloxIconSearch(service, p);
    case 'robloxIconUse': return robloxIconUse(service, p.id, p.projectId || null);
    case 'robloxIconInsert': {
      const studio = robloxClient(service.mcp, p.projectId || null); if (!studio || !codeRunner(studio)) throw new Error('Connect Roblox Studio in Connections to insert icons.');
      const use = await robloxIconUse(service, p.id, p.projectId || null);
      return { ...(await runStudio(studio, insertIconScript({ ...use, name: p.name || use.name }))), ...use };
    }
    case 'setProjectPlace': { const project = service.store.project(p.projectId); project.roblox = cleanPlace(p); service.store.save(); return project.roblox; }
    default: return undefined;
  }
}

/** Searches one Roblox icon source; Lucide previews come from the Lucide set (downloaded on first use). */
export async function robloxIconSearch(service, p) {
  const query = typeof p.query === 'string' ? p.query.slice(0, 100) : '';
  if (p.source === 'ready') {
    const found = searchReady(query, 120);
    if (!(await service.icons.status()).find(s => s.id === 'lucide')?.installed) await service.icons.install('lucide').catch(() => {});
    const items = await Promise.all(found.items.map(async item => { try { const { plainSVG } = await import('./icons.mjs'); return { ...item, svg: plainSVG(await service.icons.icon(`lucide:${item.name}`)) }; } catch { return item; } }));
    return { total: found.total, items };
  }
  service.license.require('icons');
  if (p.source === 'store') {
    const studio = robloxClient(service.mcp, p.projectId || null); if (!studio || !codeRunner(studio)) throw new Error('Connect Roblox Studio in Connections to search Creator Store images.');
    if (!query.trim()) return { total: 0, items: [] };
    return searchStore(studio, query, { page: Number(p.page) || 0, fetchFn: service.providers?.fetch || fetch });
  }
  if (p.source === 'builtin') {
    const content = await robloxContent(service.robloxContentOptions || {});
    if (!content) throw new Error('Roblox Studio or the Roblox app is not installed on this computer (or not in the usual place).');
    return searchBuiltin(content, query, service.robloxIconCache ||= {}, 120);
  }
  throw new Error('Unknown icon source.');
}

/** What to put in an ImageLabel for an icon; Creator Store decals are turned into their image ID through Studio. */
export async function robloxIconUse(service, id, projectId = null) {
  const [source, ...rest] = String(id || '').split(':'); const key = rest.join(':');
  let use;
  if (source === 'ready') { use = readyIcon(key, 256); if (!use) throw new Error('Unknown icon.'); }
  else if (source === 'builtin') { service.license.require('icons'); if (!/^textures\/[\w./ -]{1,300}\.png$/.test(key)) throw new Error('Unknown icon.'); use = { id, name: key.split('/').pop().replace(/\.png$/, ''), image: `rbxasset://${key}`, rectOffset: [0, 0], rectSize: [0, 0], note: 'Built-in Roblox images can change or disappear in a Roblox update; upload your own copy for important UI.' }; }
  else if (source === 'store') {
    service.license.require('icons');
    if (!/^\d{1,20}$/.test(key)) throw new Error('Unknown image.');
    const studio = robloxClient(service.mcp, projectId); const imageId = studio ? await imageIdFor(studio, key) : null;
    use = { id, name: `decal-${key}`, decalId: key, image: imageId ? `rbxassetid://${imageId}` : null, rectOffset: [0, 0], rectSize: [0, 0], note: imageId ? null : 'Connect Roblox Studio to turn the decal into an image ID (or paste the decal ID into an Image property in Studio).' };
  } else throw new Error('Unknown icon.');
  return { ...use, snippet: use.image ? iconSnippet(use) : null };
}
