// How the game's scripts map to files, the Rojo way: a folder per container,
// Name.server.luau (Script), Name.client.luau (LocalScript), Name.luau
// (ModuleScript), and init.*.luau for a script that has children. Services map
// to folders through default.project.json; Deylan writes one when missing.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** Containers Deylan Sync keeps in step, in the order they show in the sidebar. */
export const SYNCED_CONTAINERS = ['ServerScriptService', 'ReplicatedStorage', 'ReplicatedFirst', 'ServerStorage', 'StarterPlayer/StarterPlayerScripts', 'StarterPlayer/StarterCharacterScripts', 'StarterGui', 'StarterPack'];
export const SCRIPT_CLASSES = { Script: '.server.luau', LocalScript: '.client.luau', ModuleScript: '.luau' };
const NAME = /^[^/\\:*?"<>|\x00-\x1f]{1,100}$/;
export const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 24);
/** Containers where only tagged models sync (scripts there belong to the models). */
export const MODEL_ONLY = new Set(['Workspace']);
export const MODEL_EXTENSION = '.model.json';

// Models are stored as canonical JSON: sorted keys, two-space indent, numbers
// with at most 4 decimals, number arrays on one line, children sorted by name
// and class. The Studio plugin writes byte-for-byte the same text, so the same
// model hashes the same on both sides.
const NODE_KEYS = ['children', 'properties', 'attributes', 'tags'];
const formatNumber = n => { if (!Number.isFinite(n)) return '0'; let s = n.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''); return s === '-0' ? '0' : s; };
const formatString = text => '"' + text.replace(/[\x00-\x1f\x7f"\\]/g, c => ({ '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c] || `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '"';
const byteCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function encode(value, indent) {
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string') return formatString(value);
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    if (value.every(v => typeof v === 'number')) return `[${value.map(formatNumber).join(', ')}]`;
    return `[\n${value.map(v => indent + '  ' + encode(v, indent + '  ')).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter(k => value[k] !== null && value[k] !== undefined).sort(byteCompare);
    if (!keys.length) return '{}';
    return `{\n${keys.map(k => `${indent}  ${formatString(k)}: ${encode(value[k], indent + '  ')}`).join(',\n')}\n${indent}}`;
  }
  return 'null';
}
function cleanNode(node, root) {
  if (!node || typeof node !== 'object' || Array.isArray(node) || typeof node.className !== 'string' || !/^\w{1,100}$/.test(node.className)) throw new Error('Each item needs a className.');
  const out = { ...node };
  if (root) delete out.name; else if (typeof out.name !== 'string' || !out.name || out.name.length > 100) throw new Error('Each child needs a name.');
  for (const key of NODE_KEYS) { const v = out[key]; if (v === undefined || v === null || (Array.isArray(v) ? !v.length : typeof v === 'object' && !Object.keys(v).length)) delete out[key]; }
  if (out.children) {
    if (!Array.isArray(out.children)) throw new Error('children must be a list.');
    out.children = out.children.map(c => cleanNode(c, false)).sort((a, b) => byteCompare(a.name, b.name) || byteCompare(a.className, b.className));
  }
  if (out.tags) out.tags = [...out.tags].map(String).sort(byteCompare);
  return out;
}
/** A model file's text → its canonical text and root class. Throws on invalid JSON. */
export function canonicalModel(text) {
  const parsed = typeof text === 'string' ? JSON.parse(text) : text;
  const node = cleanNode(parsed, true);
  return { source: encode(node, ''), className: node.className };
}

export function defaultProject(name) {
  const tree = { $className: 'DataModel' };
  for (const container of SYNCED_CONTAINERS) {
    const [service, child] = container.split('/');
    if (child) { tree[service] ||= { $className: service }; tree[service][child] = { $path: `src/${service}/${child}` }; }
    else tree[service] = { $path: `src/${service}` };
  }
  return { name: String(name || 'game').replace(/[^\w -]/g, '').slice(0, 60) || 'game', tree };
}

/** Container instance path → folder (relative to the project), read from default.project.json. */
export function containerFolders(projectJson) {
  const map = {};
  const walk = (node, at) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.$path === 'string' && at.length) map[at.join('/')] = node.$path.replaceAll('\\', '/').replace(/\/$/, '');
    for (const [key, value] of Object.entries(node)) if (!key.startsWith('$')) walk(value, [...at, key]);
  };
  walk(projectJson?.tree, []);
  return map;
}

/** Reads default.project.json, creating it (and src/) when the project has none. */
export async function ensureProject(folder, name) {
  const file = path.join(folder, 'default.project.json');
  let json;
  try { json = JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('default.project.json is not valid JSON. Fix it, or remove it so Deylan can create one.');
    json = defaultProject(name); await fs.writeFile(file, JSON.stringify(json, null, 2) + '\n');
  }
  const folders = containerFolders(json);
  if (!Object.keys(folders).length) throw new Error('default.project.json maps no folders ($path) for Deylan to sync.');
  // Tagged Workspace models live in src/Workspace unless the project maps Workspace itself.
  if (!folders.Workspace) folders.Workspace = 'src/Workspace';
  for (const dir of Object.values(folders)) await fs.mkdir(path.join(folder, dir), { recursive: true });
  return folders;
}

/**
 * An instance path like "ServerScriptService/Shop/Main" with its class → the
 * file relative to the project. `hasChildren` puts a script into an init file.
 */
export function fileFor(folders, instancePath, className, hasChildren = false, model = false) {
  const parts = instancePath.split('/');
  if (parts.some(p => !NAME.test(p) || p === '.' || p === '..')) return null;
  const container = Object.keys(folders).sort((a, b) => b.length - a.length).find(c => instancePath === c || instancePath.startsWith(c + '/'));
  if (!container || container === instancePath) return null;
  const rest = instancePath.slice(container.length + 1).split('/');
  if (model) return `${[folders[container], ...rest.slice(0, -1)].join('/')}/${rest.at(-1)}${MODEL_EXTENSION}`;
  if (MODEL_ONLY.has(container)) return null;
  const extension = SCRIPT_CLASSES[className]; if (!extension) return null;
  const dir = [folders[container], ...rest.slice(0, -1)].join('/');
  return hasChildren ? `${dir}/${rest.at(-1)}/init${extension}` : `${dir}/${rest.at(-1)}${extension}`;
}

/** A file relative to the project → { instancePath, className }, or null for files that are not scripts. */
export function instanceFor(folders, file) {
  const normal = file.replaceAll('\\', '/');
  const entry = Object.entries(folders).sort((a, b) => b[1].length - a[1].length).find(([, dir]) => normal.startsWith(dir + '/'));
  if (!entry) return null;
  const [container, dir] = entry; const rest = normal.slice(dir.length + 1).split('/');
  const base = rest.pop();
  if (base.endsWith(MODEL_EXTENSION)) { const name = base.slice(0, -MODEL_EXTENSION.length); return name ? { instancePath: [container, ...rest, name].join('/'), className: null, model: true } : null; }
  if (MODEL_ONLY.has(container)) return null;
  const match = /^(.+?)(\.server|\.client)?\.luau?$/.exec(base); if (!match) return null;
  const className = match[2] === '.server' ? 'Script' : match[2] === '.client' ? 'LocalScript' : 'ModuleScript';
  const name = match[1] === 'init' ? rest.pop() : match[1];
  if (!name) return null;
  return { instancePath: [container, ...rest, name].join('/'), className };
}

/** Every synced script file: { file, instancePath, className, source, hash }. */
export async function scanFiles(folder, folders) {
  const out = [];
  const walk = async (relative, depth) => {
    if (depth > 20 || out.length > 5000) return;
    let entries = []; try { entries = await fs.readdir(path.join(folder, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(child, depth + 1);
      else if (/\.luau?$/i.test(entry.name) || entry.name.endsWith(MODEL_EXTENSION)) {
        const mapped = instanceFor(folders, child); if (!mapped) continue;
        const stat = await fs.stat(path.join(folder, child)); if (stat.size > 2_000_000) continue;
        const source = await fs.readFile(path.join(folder, child), 'utf8');
        if (!mapped.model) { out.push({ file: child, ...mapped, source, hash: hash(source) }); continue; }
        // A model file that does not parse stays put (and is never taken as a deletion) until it is fixed.
        try { const model = canonicalModel(source); out.push({ file: child, ...mapped, className: model.className, source: model.source, hash: hash(model.source) }); }
        catch (error) { out.push({ file: child, ...mapped, className: 'Model', source, hash: `invalid-${hash(source)}`, invalid: error.message }); }
      }
    }
  };
  for (const dir of new Set(Object.values(folders))) await walk(dir, 0);
  return out;
}

/** The sidebar tree: containers → folders → scripts, from the synced files. */
export function buildTree(files, folders) {
  const roots = Object.keys(folders).map(container => ({ name: container.split('/').at(-1), path: container, kind: 'container', children: [] }));
  for (const f of files) {
    const root = roots.filter(r => f.instancePath.startsWith(r.path + '/')).sort((a, b) => b.path.length - a.path.length)[0]; if (!root) continue;
    const parts = f.instancePath.slice(root.path.length + 1).split('/');
    let node = root;
    parts.forEach((part, i) => {
      const at = `${node.path}/${part}`;
      let child = node.children.find(c => c.name === part);
      if (!child) { child = { name: part, path: at, kind: 'folder', children: [] }; node.children.push(child); }
      if (i === parts.length - 1) Object.assign(child, { kind: f.className, file: f.file, ...(f.model ? { model: true } : {}), ...(f.invalid ? { invalid: f.invalid } : {}) });
      node = child;
    });
  }
  const shown = roots.filter(r => !MODEL_ONLY.has(r.path) || r.children.length);
  const sort = node => { node.children.sort((a, b) => Number(a.kind === 'folder' || a.children.length > 0 && a.kind !== 'folder' ? 0 : 1) - Number(b.kind === 'folder' || b.children.length > 0 && b.kind !== 'folder' ? 0 : 1) || a.name.localeCompare(b.name)); node.children.forEach(sort); return node; };
  return shown.map(sort);
}
