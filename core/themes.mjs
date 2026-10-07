// Theme engine (main process). Themes are untrusted CSS: they are validated,
// their @imports and remote assets are resolved here with strict limits and
// inlined, and the renderer only ever receives plain CSS text. Nothing in a
// theme can execute code or reach Node/Electron APIs; the renderer's content
// policy additionally blocks every remote load.
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateCSS, parseMetadata, serializeCSS, replaceURLs, importTarget, parseCSS, byteLength, LIMITS } from './theme-css.mjs';
import { adaptNodes, rootVariables, buildAdapter, previewColors, TOKENS } from './theme-compat.mjs';

export const DEFAULT_THEME = 'deylan-default';
const BUILTIN_DIRECTORY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'builtin-themes');
const NETWORK = Object.freeze({ timeout: 12000, redirects: 5, imports: 24, importDepth: 4, cssBytes: 1_500_000, assetBytes: 2_500_000, assetsTotal: 12_000_000, pageBytes: 3_000_000 });
const CUSTOM_CSS_BYTES = 300_000;
const ASSET_TYPES = /^(image\/(png|jpe?g|gif|webp|avif|svg\+xml|bmp|x-icon|vnd\.microsoft\.icon)|font\/(woff2?|ttf|otf|sfnt)|application\/(font-woff2?|x-font-(woff|ttf|otf)|vnd\.ms-fontobject|font-sfnt))$/;
const FONT_EXTENSIONS = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };

export class ThemeError extends Error {
  constructor(message, details = []) { super(message); this.details = details; }
}

/** True for addresses on the public internet. Blocks loopback, private, link-local and similar ranges. */
export function isPublicAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224);
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower.startsWith('::ffff:')) return isPublicAddress(lower.slice(7));
    return !(lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff') || lower.startsWith('64:ff9b') || lower.startsWith('2001:db8'));
  }
  return false;
}

/** Normalizes user-pasted theme locations to a directly downloadable URL. */
export function normalizeThemeURL(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { throw new ThemeError('Enter a full https:// link to a theme.'); }
  if (url.protocol !== 'https:') throw new ThemeError('Theme links must use https://.');
  if (url.username || url.password) throw new ThemeError('Theme links cannot contain sign-in details.');
  if (url.hostname === 'github.com') {
    const blob = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
    if (blob) return new URL(`https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`);
  }
  return url;
}

export class ThemeManager {
  constructor({ directory, fetchImpl = globalThis.fetch, lookup = (host) => dns.lookup(host, { all: true, verbatim: true }), builtinDirectory = BUILTIN_DIRECTORY, emit = () => {} }) {
    this.directory = path.join(directory, 'themes');
    this.indexFile = path.join(this.directory, 'index.json');
    this.fetchImpl = fetchImpl; this.lookup = lookup; this.builtinDirectory = builtinDirectory; this.emit = emit;
    this.builtins = []; this.safeMode = null;
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.index = { version: 1, activeId: DEFAULT_THEME, themes: [], custom: { enabled: false, source: '', css: '', updatedAt: 0, lastError: null }, pending: null };
    if (fs.existsSync(this.indexFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
        if (parsed?.version === 1 && Array.isArray(parsed.themes)) this.index = { ...this.index, ...parsed, custom: { ...this.index.custom, ...parsed.custom } };
      } catch { this.recoveryNote = 'The theme list could not be read, so Deylan started with its default theme.'; }
    }
  }

  async start() {
    for (const file of fs.existsSync(this.builtinDirectory) ? fs.readdirSync(this.builtinDirectory).filter(f => f.endsWith('.theme.css')).sort() : []) {
      const source = fs.readFileSync(path.join(this.builtinDirectory, file), 'utf8');
      const compiled = await this.compile(source, { offline: true });
      const meta = compiled.meta;
      this.builtins.push({ id: `builtin:${file.replace(/\.theme\.css$/, '')}`, kind: 'builtin', format: 'native', compatibility: 'native', name: meta.name || file, author: meta.author || 'Deylan', description: meta.description || '', version: meta.version || '', preview: compiled.preview, css: compiled.css, adapter: '' });
    }
    // A theme handed to the renderer last time that never confirmed it rendered:
    // start once with themes and Custom CSS off, and tell the user which one.
    const pending = this.index.pending;
    if (pending && (pending.themeId === this.index.activeId || (pending.custom && this.index.custom.enabled))) {
      const theme = this.find(pending.themeId);
      this.safeMode = { themeId: pending.themeId, custom: Boolean(pending.custom), name: pending.themeId !== DEFAULT_THEME ? theme?.name || 'Theme' : 'Custom CSS', reason: 'Deylan did not finish loading with this theme last time, so it started once with themes and Custom CSS turned off.' };
    }
    this.index.pending = null; this.save();
    if (!this.find(this.index.activeId)) { this.index.activeId = DEFAULT_THEME; this.save(); }
  }

  save() {
    const temporary = this.indexFile + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(this.index, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.indexFile);
  }

  find(id) {
    if (id === DEFAULT_THEME) return { id, kind: 'builtin', format: 'native', compatibility: 'native', name: 'Deylan Default', author: 'Deylan', description: 'The standard Deylan dark interface.', preview: { primary: '#313338', secondary: '#2b2d31', tertiary: '#1e1f22', accent: '#7b61ff' }, css: '', adapter: '' };
    return this.builtins.find(t => t.id === id) || this.index.themes.find(t => t.id === id) || null;
  }

  publicTheme(theme) {
    const { css: _css, adapter: _adapter, ...rest } = theme; return { ...rest, active: theme.id === this.index.activeId };
  }

  publicState() {
    return {
      activeId: this.index.activeId,
      themes: [this.find(DEFAULT_THEME), ...this.builtins, ...this.index.themes].map(t => this.publicTheme(t)),
      custom: { enabled: this.index.custom.enabled, source: this.index.custom.source, lastError: this.index.custom.lastError, updatedAt: this.index.custom.updatedAt },
      safeMode: this.safeMode, recoveryNote: this.recoveryNote || null, folder: this.directory,
    };
  }

  /** Stylesheets for the renderer, in cascade order. Marks them pending until confirmed. */
  styles() {
    if (this.safeMode) return { themeId: DEFAULT_THEME, theme: '', adapter: '', custom: '', safeMode: this.safeMode };
    const id = this.index.activeId; const theme = this.find(id) || this.find(DEFAULT_THEME);
    const theme_css = theme.kind === 'builtin' ? theme.css : this.readCompiled(theme)?.css ?? '';
    const adapter = theme.kind === 'builtin' ? '' : this.readCompiled(theme)?.adapter ?? '';
    const custom = this.index.custom.enabled ? this.index.custom.css : '';
    if (id !== DEFAULT_THEME || custom) { this.index.pending = { themeId: id, custom: Boolean(custom), at: Date.now() }; this.save(); }
    return { themeId: theme.id, name: theme.name, format: theme.format, theme: theme_css, adapter, custom, safeMode: null };
  }

  confirm() { if (this.index.pending) { this.index.pending = null; this.save(); } return { confirmed: true }; }

  /** The renderer reports that a theme or Custom CSS broke the interface; fall back to default. */
  reportFailure({ themeId, custom, message }) {
    const text = String(message || 'The theme made the interface unusable.').slice(0, 500);
    if (custom) { this.index.custom.enabled = false; this.index.custom.lastError = text; }
    if (themeId && themeId === this.index.activeId && themeId !== DEFAULT_THEME) {
      const theme = this.index.themes.find(t => t.id === themeId); if (theme) theme.lastError = text;
      this.index.activeId = DEFAULT_THEME;
    }
    this.index.pending = null; this.save(); this.changed();
    return { reverted: true };
  }

  setActive(id) {
    if (typeof id !== 'string' || !this.find(id)) throw new ThemeError('That theme is not installed.');
    this.index.activeId = id; this.safeMode = null;
    const theme = this.index.themes.find(t => t.id === id); if (theme) theme.lastError = null;
    this.save(); this.changed(); return this.publicTheme(this.find(id));
  }

  async importFile({ fileName, content }) {
    if (typeof content !== 'string') throw new ThemeError('Choose a .theme.css file.');
    const name = typeof fileName === 'string' ? path.basename(fileName).slice(0, 200) : 'theme.css';
    if (!/\.css$/i.test(name)) throw new ThemeError('Themes must be .theme.css or .css files.');
    return this.install(content, { fileName: name });
  }

  async importURL(input) {
    const url = await this.resolveThemeURL(normalizeThemeURL(input));
    const { text, url: finalURL } = await this.fetchText(url, { maxBytes: NETWORK.cssBytes, css: true });
    const fileName = decodeURIComponent(finalURL.pathname.split('/').pop() || 'theme.css').replace(/[^\w .()+-]/g, '_') || 'theme.css';
    return this.install(text, { fileName: /\.css$/i.test(fileName) ? fileName : `${fileName}.theme.css`, sourceURL: url.href, baseURL: finalURL });
  }

  // BetterDiscord store pages link to a download endpoint; resolve them to the CSS itself.
  async resolveThemeURL(url) {
    if (!/(^|\.)betterdiscord\.app$/i.test(url.hostname) || !/^\/(theme|themes)\//i.test(url.pathname)) return url;
    const { text } = await this.fetchText(url, { maxBytes: NETWORK.pageBytes, css: false });
    const link = /href=["']([^"']*\/Download\?id=\d+[^"']*)["']/i.exec(text)?.[1] || /["'](https:\/\/[^"'\s]+\.theme\.css)["']/i.exec(text)?.[1];
    if (!link) throw new ThemeError('No theme download was found on that BetterDiscord page. Paste the theme’s download link instead.');
    return normalizeThemeURL(new URL(link.replace(/&amp;/g, '&'), url).href);
  }

  async install(source, { fileName, sourceURL = null, baseURL = null, existing = null }) {
    const compiled = await this.compile(source, { baseURL });
    const meta = compiled.meta;
    const id = existing?.id || `${(meta.name || fileName.replace(/\.(theme\.)?css$/i, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'theme'}-${randomUUID().slice(0, 8)}`;
    fs.writeFileSync(path.join(this.directory, `${id}.theme.css`), source, { mode: 0o600 });
    fs.writeFileSync(path.join(this.directory, `${id}.compiled.json`), JSON.stringify({ css: compiled.css, adapter: compiled.adapter }), { mode: 0o600 });
    const entry = {
      id, kind: 'imported', format: compiled.native ? 'native' : 'betterdiscord', compatibility: compiled.compatibility,
      name: meta.name || fileName.replace(/\.(theme\.)?css$/i, ''), author: meta.author || '', description: meta.description || '', version: meta.version || '',
      website: meta.website || '', source: meta.source || '', fileName, sourceURL: sourceURL || existing?.sourceURL || null,
      report: compiled.report, preview: compiled.preview, installedAt: existing?.installedAt || Date.now(), updatedAt: Date.now(), lastError: null,
    };
    if (existing) this.index.themes = this.index.themes.map(t => t.id === id ? entry : t);
    else this.index.themes.push(entry);
    this.save(); this.changed();
    return this.publicTheme(entry);
  }

  async reload(id) {
    const theme = this.index.themes.find(t => t.id === id);
    if (!theme) { if (this.find(id)) { this.changed(); return this.publicTheme(this.find(id)); } throw new ThemeError('That theme is not installed.'); }
    let source; let baseURL = null;
    if (theme.sourceURL) {
      try { const fetched = await this.fetchText(await this.resolveThemeURL(new URL(theme.sourceURL)), { maxBytes: NETWORK.cssBytes, css: true }); source = fetched.text; baseURL = fetched.url; }
      catch { source = null; }
    }
    source ??= fs.readFileSync(path.join(this.directory, `${id}.theme.css`), 'utf8');
    return this.install(source, { fileName: theme.fileName, sourceURL: theme.sourceURL, baseURL, existing: theme });
  }

  remove(id) {
    const theme = this.index.themes.find(t => t.id === id);
    if (!theme) throw new ThemeError('Built-in themes cannot be removed.');
    this.index.themes = this.index.themes.filter(t => t.id !== id);
    if (this.index.activeId === id) this.index.activeId = DEFAULT_THEME;
    for (const suffix of ['.theme.css', '.compiled.json']) fs.rmSync(path.join(this.directory, id + suffix), { force: true });
    this.save(); this.changed(); return { removed: true };
  }

  async setCustomCSS({ source, enabled }) {
    const custom = this.index.custom;
    if (source !== undefined) {
      if (typeof source !== 'string' || byteLength(source) > CUSTOM_CSS_BYTES) throw new ThemeError(`Custom CSS must be text under ${CUSTOM_CSS_BYTES / 1000} KB.`);
      const compiled = source.trim() ? await this.compile(source, { custom: true }) : { css: '' };
      custom.source = source; custom.css = compiled.css; custom.updatedAt = Date.now(); custom.lastError = null;
    }
    if (enabled !== undefined) { if (typeof enabled !== 'boolean') throw new ThemeError('Invalid Custom CSS setting.'); custom.enabled = enabled; if (enabled) { custom.lastError = null; if (this.safeMode?.custom) this.safeMode = null; } }
    this.save(); this.changed();
    return { enabled: custom.enabled, source: custom.source, updatedAt: custom.updatedAt };
  }

  readCompiled(theme) {
    try { return JSON.parse(fs.readFileSync(path.join(this.directory, `${theme.id}.compiled.json`), 'utf8')); } catch { return null; }
  }

  changed() { this.emit({ type: 'themes-updated' }); }

  /**
   * Compiles theme source into { css, adapter, meta, native, compatibility, report }.
   * Throws ThemeError with line-numbered details for malformed CSS.
   */
  async compile(source, { baseURL = null, offline = false, custom = false } = {}) {
    const checked = validateCSS(source);
    if (!checked.ok) throw new ThemeError(`This file is not a valid theme: ${checked.errors[0].message}${checked.errors[0].line ? ` (line ${checked.errors[0].line})` : ''}`, checked.errors);
    const meta = Object.fromEntries(Object.entries(parseMetadata(source)).map(([k, v]) => [k, v.replace(/[\u0000-\u001f\u007f]/g, '')]));
    const native = custom || meta['deylan-theme'] === 'true';
    if (!custom && !checked.ruleCount && !Object.keys(meta).length && !checked.nodes.some(n => n.name === 'import')) throw new ThemeError('This file has no CSS rules or theme information.');
    const report = { imports: [], importsFailed: [], assets: 0, assetsBlocked: [], warnings: checked.warnings.slice(0, 20), rules: 0, kept: 0, translated: 0, ignored: 0, ignoredExamples: [], tokens: [] };
    const context = { offline, report, imports: 0, assetBytes: 0, cache: new Map() };
    const nodes = await this.resolveSheet(checked.nodes, baseURL ? new URL(baseURL) : null, 0, context);
    let adapter = ''; let compatibility = 'native';
    if (!native) {
      const stats = adaptNodes(nodes);
      Object.assign(report, { rules: stats.rules, kept: stats.kept, translated: stats.translated, ignored: stats.dropped, ignoredExamples: stats.examples });
      const vars = rootVariables(nodes);
      const css = serializeCSS(nodes);
      const built = buildAdapter(vars, css);
      adapter = built.css;
      report.tokens = [...new Set([...built.mapped.map(m => m.token), ...TOKENS.filter(t => vars.has(t))])];
      report.backdrop = built.backdrop;
      const applied = stats.kept + stats.translated; const total = applied + stats.dropped;
      compatibility = report.tokens.length >= 6 && (total === 0 || applied / total >= 0.5) && !report.importsFailed.length ? 'compatible' : 'partial';
    } else report.rules = checked.ruleCount;
    const preview = previewColors(rootVariables(nodes));
    const css = serializeCSS(nodes);
    if (byteLength(css) + byteLength(adapter) > LIMITS.compiledBytes) throw new ThemeError('The theme and its downloaded assets are too large.');
    return { css, adapter, meta, native, compatibility, report, preview };
  }

  // Inlines @imports and rewrites url()s. `base` is the sheet's own https URL, if any.
  async resolveSheet(nodes, base, depth, context) {
    const output = [];
    for (const node of nodes) {
      if (node.type === 'at' && node.name === 'import' && node.body === null) {
        const target = importTarget(node.prelude);
        const resolved = target && this.resolveReference(target.url, base);
        if (!resolved || context.offline || depth >= NETWORK.importDepth || context.imports >= NETWORK.imports) {
          context.report.importsFailed.push({ url: target?.url?.slice(0, 300) || node.prelude.slice(0, 300), reason: !resolved ? 'Only https:// imports are allowed.' : context.offline ? 'Offline.' : 'Too many nested imports.' });
          continue;
        }
        context.imports++;
        try {
          const { text, url } = await this.fetchText(resolved, { maxBytes: NETWORK.cssBytes, css: true });
          const parsed = parseCSS(text);
          if (parsed.errors.some(e => e.fatal)) throw new Error('The imported stylesheet is malformed.');
          const children = await this.resolveSheet(parsed.nodes, url, depth + 1, context);
          context.report.imports.push(resolved.href.slice(0, 300));
          const condition = target.rest;
          if (condition && !/^(layer|supports)\b/i.test(condition)) output.push({ type: 'at', name: 'media', prelude: condition, children });
          else output.push(...children);
        } catch (error) { context.report.importsFailed.push({ url: resolved.href.slice(0, 300), reason: String(error.message).slice(0, 200) }); }
        continue;
      }
      if (node.children) { output.push({ ...node, children: await this.resolveSheet(node.children, base, depth, context) }); continue; }
      if (typeof node.body === 'string' && /url\(/i.test(node.body)) output.push({ ...node, body: await replaceURLs(node.body, url => this.inlineAsset(url, base, context)) });
      else output.push(node);
    }
    return output;
  }

  resolveReference(reference, base) {
    if (!reference) return null;
    try { const url = base ? new URL(reference, base) : new URL(reference); return url.protocol === 'https:' && !url.username && !url.password ? url : null; } catch { return null; }
  }

  async inlineAsset(reference, base, context) {
    if (reference.startsWith('#') || reference === '') return `url("${reference}")`;
    if (/^data:/i.test(reference)) {
      const type = /^data:([^;,]+)/i.exec(reference)?.[1]?.toLowerCase() || '';
      if (ASSET_TYPES.test(type) && reference.length <= NETWORK.assetBytes * 1.4) return `url("${reference.replace(/"/g, '%22')}")`;
      context.report.assetsBlocked.push({ url: reference.slice(0, 60), reason: 'Unsupported embedded data.' }); return 'none';
    }
    const url = this.resolveReference(reference, base);
    if (!url) { context.report.assetsBlocked.push({ url: reference.slice(0, 300), reason: 'Only https:// assets are allowed.' }); return 'none'; }
    if (context.offline) { context.report.assetsBlocked.push({ url: url.href.slice(0, 300), reason: 'Offline.' }); return 'none'; }
    if (context.cache.has(url.href)) return context.cache.get(url.href);
    let value = 'none';
    try {
      if (context.assetBytes >= NETWORK.assetsTotal) throw new Error('The theme’s assets exceed the total size limit.');
      const { buffer, contentType } = await this.fetchBytes(url, { maxBytes: Math.min(NETWORK.assetBytes, NETWORK.assetsTotal - context.assetBytes), accept: 'image/*,font/*,*/*;q=0.5' });
      let type = contentType;
      if (!ASSET_TYPES.test(type)) type = FONT_EXTENSIONS[/\.(\w+)$/.exec(url.pathname)?.[1]?.toLowerCase()] || type;
      if (!ASSET_TYPES.test(type)) throw new Error(`Unsupported asset type ${type || 'unknown'}.`);
      context.assetBytes += buffer.length; context.report.assets++;
      value = `url("data:${type};base64,${buffer.toString('base64')}")`;
    } catch (error) { context.report.assetsBlocked.push({ url: url.href.slice(0, 300), reason: String(error.message).slice(0, 200) }); }
    context.cache.set(url.href, value);
    return value;
  }

  async fetchText(url, { maxBytes, css }) {
    const { buffer, contentType, url: finalURL } = await this.fetchBytes(url, { maxBytes, accept: css ? 'text/css,text/plain;q=0.9,*/*;q=0.5' : 'text/html,*/*;q=0.5' });
    if (css && /^(image|font|audio|video)\//.test(contentType)) throw new ThemeError('That link is not a stylesheet.');
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    return { text, url: finalURL, contentType };
  }

  // Fetches over https from public hosts only, following redirects manually so
  // every hop is checked, with a timeout and a hard byte limit.
  async fetchBytes(input, { maxBytes, accept }) {
    if (typeof this.fetchImpl !== 'function') throw new ThemeError('Downloading themes is not available.');
    let url = new URL(input);
    for (let hop = 0; hop <= NETWORK.redirects; hop++) {
      await this.checkHost(url);
      const response = await this.fetchImpl(url.href, { redirect: 'manual', headers: { accept, 'user-agent': 'Deylan-Theme-Importer' }, signal: AbortSignal.timeout(NETWORK.timeout) });
      if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
        const next = new URL(response.headers.get('location'), url);
        if (next.protocol !== 'https:') throw new ThemeError('The download redirected to an insecure address.');
        url = next; continue;
      }
      if (!response.ok) throw new ThemeError(`The server answered ${response.status}.`);
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > maxBytes) throw new ThemeError('The download is too large.');
      const chunks = []; let size = 0;
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > maxBytes) { await reader.cancel().catch(() => {}); throw new ThemeError('The download is too large.'); } chunks.push(Buffer.from(value)); }
      } else { const buffer = Buffer.from(await response.arrayBuffer()); if (buffer.length > maxBytes) throw new ThemeError('The download is too large.'); chunks.push(buffer); size = buffer.length; }
      return { buffer: Buffer.concat(chunks, size), contentType: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), url };
    }
    throw new ThemeError('The download redirected too many times.');
  }

  async checkHost(url) {
    if (url.protocol !== 'https:') throw new ThemeError('Only https:// downloads are allowed.');
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host) || !host.includes('.') && !net.isIP(host)) throw new ThemeError('Themes can only be downloaded from public websites.');
    const addresses = net.isIP(host) ? [{ address: host }] : await this.lookup(host).catch(() => { throw new ThemeError(`Could not find ${host}.`); });
    if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new ThemeError('Themes can only be downloaded from public websites.');
  }
}
