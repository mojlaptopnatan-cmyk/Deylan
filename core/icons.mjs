// The icon and asset library: openly licensed icon sets (Iconify packages from
// the npm registry, pinned and checked against their published hashes), found
// by name, styled for games (colour, gradient, outline, shadow, background)
// and rendered to PNG for projects and Roblox. Every saved icon adds its
// set's credit line to the project's CREDITS.md, which the licenses ask for.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { rasterize } from './raster.mjs';

const REGISTRY = 'https://registry.npmjs.org/@iconify-json';
const set = (id, name, version, integrity, kind, license, credit, description, free = false) => ({ id, name, version, integrity, kind, license, credit, description, free });
export const ICON_SETS = [
  set('game-icons', 'Game Icons', '1.2.4', 'sha512-/HDDZxowXgDJcOEwPspUCq5RuDdl25OyZKdtxqqiPJQNTrWIym7r4StLzIVs77DyNzOWWhH5wDqwYR3WHeDfkg==', 'mono', 'CC BY 3.0', 'Game Icons by Lorc, Delapouite and contributors, https://game-icons.net, licensed CC BY 3.0', '4,000+ game icons: weapons, potions, creatures, skills, items.'),
  set('fluent-emoji-flat', 'Fluent Emoji', '1.2.6', 'sha512-RY47RgPb47fYUiyrA64sIOL0+UU02s29sXpNBbIQRBUlPlfNFTKUmZDERGuxDs/7yNGWqQYvuaSYM1M4fRXlUw==', 'color', 'MIT', 'Fluent Emoji by Microsoft, licensed MIT', 'Colourful flat emoji: food, animals, objects, rewards.'),
  set('twemoji', 'Twemoji', '1.2.5', 'sha512-uKpuIEV0v6K5BW3Mjdyl+XKFVAbbcPxAgifKvEMtZoUZB5+YiY5zaMm2uNNCxyXzAWU9yNLlj41WU6/mvgALsw==', 'color', 'CC BY 4.0', 'Twemoji by Twitter, Inc. and contributors, licensed CC BY 4.0', 'Colourful emoji in a bold, simple style.'),
  set('lucide', 'Lucide', '1.2.141', 'sha512-V9IC4cc7giA8PtoSeNc5GbASh4Sc5sRILu3jdGO9TMRWC+4YUeU3I3prNnoAZ5QiRZpfrjBhmXkqIdwfS//PGw==', 'mono', 'ISC', 'Lucide icons, licensed ISC', 'Clean UI icons for menus and buttons.', true),
  set('tabler', 'Tabler', '1.2.42', 'sha512-fObaBh/H2zJphk3lS1dWPUf/buuGaCHQXnB4UYgKOPXQub5Ac1qEu0AHRj/0+E2FEl8pWfgM2xQWzfz7ffcY+A==', 'mono', 'MIT', 'Tabler Icons by Paweł Kuna, licensed MIT', '5,000+ outline and filled UI icons.'),
  set('ph', 'Phosphor', '1.2.2', 'sha512-PgkEZNtqa8hBGjHXQa4pMwZa93hmfu8FUSjs/nv4oUU6yLsgv+gh9nu28Kqi8Fz9CCVu4hj1MZs9/60J57IzFw==', 'mono', 'MIT', 'Phosphor Icons, licensed MIT', 'Friendly UI icons in six weights.'),
  set('mdi', 'Material Design', '1.2.3', 'sha512-O3cLwbDOK7NNDf2ihaQOH5F9JglnulNDFV7WprU2dSoZu3h3cWH//h74uQAB87brHmvFVxIOkuBX2sZSzYhScg==', 'mono', 'Apache 2.0', 'Material Design Icons by Pictogrammers, licensed Apache 2.0', '7,000+ general-purpose icons.'),
];

// Words players and devs use for things icon names spell differently.
const SYNONYMS = { coin: ['coins', 'money', 'gold', 'cash'], money: ['coin', 'cash', 'dollar'], cash: ['money', 'coin'], health: ['heart', 'health'], hp: ['heart', 'health'], heart: ['health'], gem: ['diamond', 'crystal', 'gem'], diamond: ['gem'], shop: ['shop', 'store', 'cart', 'shopping'], store: ['shop'], settings: ['gear', 'cog', 'settings'], gear: ['cog', 'settings'], trophy: ['trophy', 'cup', 'award'], xp: ['star', 'level'], level: ['star', 'up'], pet: ['dog', 'cat', 'paw'], inventory: ['backpack', 'bag', 'chest'], chest: ['chest', 'treasure'], close: ['x', 'cross'], energy: ['lightning', 'bolt', 'battery'], speed: ['lightning', 'run', 'boot'], sword: ['sword', 'blade'], gun: ['pistol', 'rifle'], quest: ['scroll', 'map'], rebirth: ['refresh', 'cycle', 'phoenix'] };
const TAR_BLOCK = 512;
const MONO_DEFAULT = '#ffffff';

/** Reads the named files out of an npm tarball (gzip + tar). */
export function untar(gz, wanted) {
  const tar = gunzipSync(gz); const out = {};
  for (let offset = 0; offset + TAR_BLOCK <= tar.length;) {
    const header = tar.subarray(offset, offset + TAR_BLOCK); if (header.every(b => b === 0)) break;
    const field = (start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
    const name = (field(345, 155) ? field(345, 155) + '/' : '') + field(0, 100);
    const size = parseInt(field(124, 12).trim() || '0', 8);
    offset += TAR_BLOCK;
    if (wanted.includes(name)) out[name] = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  return out;
}

const COLOR = /^#[0-9a-f]{6}$/i;
/** Checks icon styling from the editor or the agent. */
export function cleanStyle(input = {}) {
  const color = c => COLOR.test(c || '') ? c : null;
  const shape = ['none', 'circle', 'square', 'rounded'].includes(input.background) ? input.background : 'none';
  return {
    color: color(input.color) || MONO_DEFAULT,
    gradientTo: color(input.gradientTo),
    outline: color(input.outline), outlineWidth: Math.max(0, Math.min(40, Number(input.outlineWidth) || 16)),
    shadow: input.shadow === true,
    background: shape, backgroundColor: color(input.backgroundColor) || '#2b2d31',
    padding: Math.max(0, Math.min(40, Number.isFinite(Number(input.padding)) ? Number(input.padding) : shape === 'none' ? 6 : 18)),
  };
}

/** Plain SVG for a preview. */
export const plainSVG = icon => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left || 0} ${icon.top || 0} ${icon.width} ${icon.height}" width="${icon.width}" height="${icon.height}" color="${icon.kind === 'mono' ? '#dbdee1' : '#000'}">${icon.body}</svg>`;

/** The icon on a 512 px canvas with the style applied. */
export function styledSVG(icon, input) {
  const s = cleanStyle(input); const S = 512; const pad = Math.round(S * s.padding / 100); const inner = S - pad * 2;
  const paint = s.gradientTo ? 'url(#deylan-fill)' : s.color;
  const body = icon.kind === 'mono' ? icon.body.replaceAll('currentColor', paint) : icon.body;
  const defs = [];
  if (s.gradientTo) defs.push(`<linearGradient id="deylan-fill" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="${s.color}"/><stop offset="1" stop-color="${s.gradientTo}"/></linearGradient>`);
  const effects = [];
  if (s.outline && s.outlineWidth) effects.push(`<feMorphology in="SourceAlpha" operator="dilate" radius="${s.outlineWidth / 2}" result="grown"/><feFlood flood-color="${s.outline}"/><feComposite in2="grown" operator="in" result="outline"/>`);
  if (s.shadow) effects.push(`<feDropShadow dx="0" dy="10" stdDeviation="8" flood-color="#000" flood-opacity="0.45" result="shadow"/>`);
  if (effects.length) defs.push(`<filter id="deylan-fx" x="-20%" y="-20%" width="140%" height="140%">${effects.join('')}<feMerge>${s.shadow ? '<feMergeNode in="shadow"/>' : ''}${s.outline ? '<feMergeNode in="outline"/>' : ''}<feMergeNode in="SourceGraphic"/></feMerge></filter>`);
  const backdrop = s.background === 'circle' ? `<circle cx="256" cy="256" r="256" fill="${s.backgroundColor}"/>` : s.background === 'square' ? `<rect width="512" height="512" fill="${s.backgroundColor}"/>` : s.background === 'rounded' ? `<rect width="512" height="512" rx="96" fill="${s.backgroundColor}"/>` : '';
  // Room for the outline so it is not cut off at the edge.
  const grow = s.outline ? Math.round(s.outlineWidth * inner / 512) : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${backdrop}<g${effects.length ? ' filter="url(#deylan-fx)"' : ''}><svg x="${pad + grow}" y="${pad + grow}" width="${inner - grow * 2}" height="${inner - grow * 2}" viewBox="${icon.left || 0} ${icon.top || 0} ${icon.width} ${icon.height}">${body}</svg></g></svg>`;
}

const SAFE_BODY = /<(script|foreignObject|iframe|image)\b|\bon\w+\s*=|href\s*=\s*(?!["']?#)/i;

export class IconLibrary {
  constructor({ directory, fetchFn = fetch, now = Date.now }) { Object.assign(this, { fetchFn, now }); this.folder = path.join(directory, 'icons'); this.loaded = new Map(); this.names = new Map(); }
  file(id, kind) { return path.join(this.folder, `${id}.${kind}.json`); }
  async status() {
    return Promise.all(ICON_SETS.map(async s => { const names = await this.nameIndex(s.id).catch(() => null); return { ...s, installed: Boolean(names), count: names?.length || 0 }; }));
  }
  /** Downloads a set from the npm registry and checks it against the pinned hash. */
  async install(id, signal) {
    const meta = ICON_SETS.find(s => s.id === id); if (!meta) throw new Error('Unknown icon set.');
    const response = await this.fetchFn(`${REGISTRY}/${id}/-/${id}-${meta.version}.tgz`, { signal: signal || AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`Could not download ${meta.name} (HTTP ${response.status}).`);
    const archive = Buffer.from(await response.arrayBuffer());
    if (`sha512-${createHash('sha512').update(archive).digest('base64')}` !== meta.integrity) throw new Error(`${meta.name} did not match its published checksum, so it was not installed.`);
    const files = untar(archive, ['package/icons.json']);
    if (!files['package/icons.json']) throw new Error(`${meta.name} is missing its icons.`);
    const data = JSON.parse(files['package/icons.json'].toString('utf8'));
    const names = [...Object.keys(data.icons || {}), ...Object.keys(data.aliases || {})].filter(n => /^[a-z0-9-]+$/.test(n));
    await fs.mkdir(this.folder, { recursive: true });
    await fs.writeFile(this.file(id, 'icons'), JSON.stringify({ width: data.width || 16, height: data.height || 16, icons: data.icons, aliases: data.aliases || {} }));
    await fs.writeFile(this.file(id, 'names'), JSON.stringify(names.sort()));
    this.names.set(id, names); this.loaded.delete(id);
    return { id, count: names.length };
  }
  async remove(id) { await Promise.all(['icons', 'names'].map(k => fs.rm(this.file(id, k), { force: true }))); this.names.delete(id); this.loaded.delete(id); return { removed: true }; }
  async nameIndex(id) {
    if (!this.names.has(id)) this.names.set(id, JSON.parse(await fs.readFile(this.file(id, 'names'), 'utf8')));
    return this.names.get(id);
  }
  /** A set's icons, kept in memory for a minute after last use. */
  async load(id) {
    let entry = this.loaded.get(id);
    if (!entry) { entry = { data: JSON.parse(await fs.readFile(this.file(id, 'icons'), 'utf8')) }; this.loaded.set(id, entry); }
    clearTimeout(entry.timer); entry.timer = setTimeout(() => this.loaded.delete(id), 60000); entry.timer.unref?.();
    return entry.data;
  }
  async icon(fullId) {
    const [id, name] = String(fullId).split(':'); const meta = ICON_SETS.find(s => s.id === id);
    if (!meta || !/^[a-z0-9-]+$/.test(name || '')) throw new Error('Unknown icon.');
    let data; try { data = await this.load(id); } catch { throw new Error(`Download ${meta.name} in the icon library first.`); }
    let entry = data.icons[name]; let alias = data.aliases[name]; let flips = 0;
    while (!entry && alias && flips++ < 5) { entry = data.icons[alias.parent]; alias = data.aliases[alias.parent]; }
    if (!entry) throw new Error(`There is no icon called ${name} in ${meta.name}.`);
    if (SAFE_BODY.test(entry.body)) throw new Error('That icon contains content Deylan does not render.');
    return { id: `${id}:${name}`, set: id, name, kind: meta.kind, body: entry.body, width: entry.width || data.width, height: entry.height || data.height, left: entry.left || 0, top: entry.top || 0 };
  }
  /** Finds icons by name in the installed sets the user may use. */
  async search(query, { sets = null, allowed = () => true, limit = 120, offset = 0 } = {}) {
    const words = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6);
    const expand = word => [word, word.replace(/s$/, ''), ...(SYNONYMS[word] || [])];
    const results = [];
    for (const meta of ICON_SETS) {
      if ((sets && !sets.includes(meta.id)) || !allowed(meta)) continue;
      let names; try { names = await this.nameIndex(meta.id); } catch { continue; }
      for (const name of names) {
        const parts = name.split('-'); let score = 0; let ok = true;
        for (const word of words) {
          const options = expand(word);
          const best = Math.max(...options.map(o => parts.includes(o) ? 3 : parts.some(p => p.startsWith(o)) ? 2 : name.includes(o) ? 1 : 0));
          if (!best) { ok = false; break; } score += best;
        }
        if (ok) results.push({ id: `${meta.id}:${name}`, set: meta.id, name, score: score - parts.length * 0.1 + (meta.kind === 'color' ? 0.05 : 0) });
      }
    }
    results.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
    const page = results.slice(offset, offset + Math.min(limit, 300));
    const items = await Promise.all(page.map(async r => { const icon = await this.icon(r.id); return { id: r.id, set: r.set, name: r.name, kind: icon.kind, svg: plainSVG(icon) }; }));
    return { total: results.length, items };
  }
  async render(fullId, style, size = 512) {
    const icon = await this.icon(fullId); const svg = styledSVG(icon, style);
    return { icon, svg, png: await rasterize(svg, size) };
  }
}

/** Adds the set's credit line to the project's CREDITS.md once. */
export async function addCredit(folder, setId) {
  const meta = ICON_SETS.find(s => s.id === setId); if (!meta) return false;
  const file = path.join(folder, 'CREDITS.md');
  let text = ''; try { text = await fs.readFile(file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (text.includes(meta.credit)) return false;
  const next = (text.trim() ? text.replace(/\s*$/, '\n') : '# Credits\n\nIcons used in this game:\n\n') + `- ${meta.credit}\n`;
  await fs.writeFile(file, next); return true;
}

export const slug = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'icon';
