// BetterDiscord compatibility layer: selector translation and the Discord
// variable adapter. Pure functions; shared by the main-process compiler and tests.
import { splitTopLevel, customProperties, walkRules, stripComments } from './theme-css.mjs';

// Classes Discord puts on <html>/<body>/app roots. Theme rules scoped to them
// carry the theme's variables, so they are rewritten to :root.
const ROOT_CLASSES = new Set(['theme-dark', 'theme-darker', 'theme-midnight', 'theme-light', 'theme-custom', 'visual-refresh', 'platform-win', 'platform-osx', 'platform-linux', 'platform-web', 'app-focused', 'full-motion', 'reduce-motion', 'mouse-mode', 'keyboard-mode', 'show-redesigned-icons', 'decorations', 'bd-transparency', 'theme-darker-sidebar', 'custom-theme-background', 'density-compact', 'density-default', 'density-cozy', 'font-size-14', 'font-size-16', 'images-dark']);
const ROOT_ATTR = /^\[\s*class\s*[*^~|]?=\s*["']?(theme-|visual-refresh|platform-)/i;
// Discord applies exactly one of these at a time. Deylan behaves like Discord's
// dark appearance, so a theme's light (or other variant) blocks must not apply on
// top of its dark block; see activeThemeClass().
const APPEARANCE_CLASSES = ['theme-dark', 'theme-darker', 'theme-midnight', 'theme-light'];

/**
 * Stable Deylan region selectors for well-known Discord class families. Keys are
 * Discord class names without their build hash (`sidebar_a4d4d9` → `sidebar`).
 */
export const REGION_SELECTORS = Object.freeze({
  appmount: '.deylan-app', app: '.deylan-app', bg: '.deylan-app', layers: '.deylan-app',
  guilds: '.deylan-app-rail', guildsnav: '.deylan-app-rail', tree: '.deylan-app-rail',
  sidebar: '.deylan-sidebar', privatechannels: '.deylan-sidebar', channels: '.deylan-sidebar',
  panels: '.deylan-user-panel', container: null, wrapper: null, content: null,
  chat: '.deylan-chat', chatcontent: '.deylan-chat', messageswrapper: '.deylan-message-list', scrollercontent: null,
  message: '.deylan-message', messagelistitem: '.deylan-message', cozymessage: '.deylan-message', markup: '.deylan-markup',
  channeltextarea: '.deylan-composer', textarea: '.deylan-composer', form: '.deylan-composer-area',
  members: '.deylan-member-list', memberswrap: '.deylan-member-list', member: '.deylan-member',
  titlebar: '.deylan-titlebar', typewindows: '.deylan-titlebar', winbuttons: null,
  standardsidebarview: '.deylan-settings', sidebarregion: '.deylan-settings-nav', contentregion: '.deylan-settings-content',
  modal: '.deylan-modal', backdrop: '.deylan-backdrop', menu: '.deylan-context-menu', tooltip: '.deylan-tooltip',
  toolbar: '.deylan-header-toolbar', codeblock: '.deylan-code', hljs: '.deylan-code',
  scrollbar: null, scroller: null,
});
const ID_SELECTORS = { 'app-mount': '.deylan-app' };

function classBase(name) {
  return name.replace(/(?:_{1,2}[a-zA-Z0-9]{5,6}|-[a-zA-Z0-9]{6})$/, '').replace(/[-_]+$/, '').toLowerCase();
}
const isDeylan = token => /deylan/i.test(token);

// Splits a complex selector into compounds and combinators.
function compounds(selector) {
  const out = []; let current = ''; let depth = 0; let quote = null;
  const push = combinator => { if (current.trim()) out.push({ text: current.trim(), combinator }); current = ''; };
  let pending = ' ';
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (quote) { current += c; if (c === '\\') { current += selector[++i] ?? ''; } else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; current += c; continue; }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (depth === 0 && /[\s>+~]/.test(c)) {
      if (current.trim()) { out.push({ text: current.trim(), combinator: pending }); current = ''; pending = ' '; }
      if (c !== ' ' && c !== '\n' && c !== '\t' && c !== '\r') pending = c;
      continue;
    }
    current += c;
  }
  push(pending);
  return out;
}

// Splits a compound selector into simple selectors.
function simpleSelectors(compound) {
  const parts = []; let i = 0;
  while (i < compound.length) {
    const c = compound[i];
    let j = i + 1;
    if (c === '[') { let depth = 1; let quote = null; while (j < compound.length && depth) { const d = compound[j]; if (quote) { if (d === '\\') j++; else if (d === quote) quote = null; } else if (d === '"' || d === "'") quote = d; else if (d === '[') depth++; else if (d === ']') depth--; j++; } parts.push({ kind: 'attr', text: compound.slice(i, j) }); i = j; continue; }
    if (c === ':') {
      if (compound[j] === ':') j++;
      while (j < compound.length && /[\w-]/.test(compound[j])) j++;
      if (compound[j] === '(') { let depth = 1; j++; while (j < compound.length && depth) { if (compound[j] === '(') depth++; else if (compound[j] === ')') depth--; j++; } }
      parts.push({ kind: 'pseudo', text: compound.slice(i, j) }); i = j; continue;
    }
    if (c === '.' || c === '#') { while (j < compound.length && /[\w\-\\]/.test(compound[j])) { if (compound[j] === '\\') j++; j++; } parts.push({ kind: c === '.' ? 'class' : 'id', text: compound.slice(i, j), name: compound.slice(i + 1, j).replace(/\\(.)/g, '$1') }); i = j; continue; }
    if (c === '*' || c === '&' || /[a-zA-Z]/.test(c)) { while (j < compound.length && /[\w-]/.test(compound[j])) j++; parts.push({ kind: 'element', text: compound.slice(i, j) }); i = j; continue; }
    return null; // Unknown syntax (e.g. namespaces): treat as unsupported.
  }
  return parts;
}

function attrClassBase(text) {
  const match = /^\[\s*class\s*([*^~|$]?=)\s*["']?([^"'\]\s]+)["']?\s*(?:i\s*)?\]$/i.exec(text);
  return match ? classBase(match[2]) : null;
}

/** Classifies a compound selector: root | deylan | generic | translated | unsupported. */
function translateCompound(compound, appearance) {
  if (isDeylan(compound)) return { kind: 'deylan', text: compound };
  const parts = simpleSelectors(compound);
  if (!parts) return { kind: 'unsupported' };
  // Rules for an appearance Deylan is not showing never apply.
  if (parts.some(p => p.kind === 'class' && APPEARANCE_CLASSES.includes(p.name) && p.name !== appearance)) return { kind: 'unsupported' };
  if (parts.some(p => p.kind === 'attr' && /theme-(dark|darker|midnight|light)\b/i.test(p.text) && !p.text.includes(appearance))) return { kind: 'unsupported' };
  const pseudos = parts.filter(p => p.kind === 'pseudo');
  // Pseudo arguments that name Discord classes cannot be honored.
  if (pseudos.some(p => /[.#]|\[class/i.test(p.text) && !isDeylan(p.text))) return { kind: 'unsupported' };
  const rootPseudo = pseudos.some(p => p.text === ':root');
  const identifying = parts.filter(p => p.kind === 'class' || p.kind === 'id' || (p.kind === 'attr' && /^\[\s*class/i.test(p.text)));
  const element = parts.find(p => p.kind === 'element');
  const rootTokens = identifying.filter(p => (p.kind === 'class' && ROOT_CLASSES.has(p.name)) || (p.kind === 'attr' && ROOT_ATTR.test(p.text)));
  const elementIsRoot = element && /^(html|body)$/i.test(element.text);
  if (rootTokens.length === identifying.length && (identifying.length || rootPseudo || element?.text.toLowerCase() === 'html') && (identifying.length > 0 || rootPseudo || elementIsRoot)) {
    const otherPseudos = pseudos.filter(p => p.text !== ':root');
    if (!otherPseudos.length && (!element || elementIsRoot)) {
      if (element?.text.toLowerCase() === 'body' && !identifying.length) return { kind: 'generic', text: compound };
      return { kind: 'root', text: ':root' };
    }
    if (!identifying.length) return { kind: 'generic', text: compound };
  }
  if (!identifying.length) return { kind: 'generic', text: compound };
  let target;
  for (const token of identifying) {
    if (rootTokens.includes(token)) continue;
    const mapped = token.kind === 'id' ? ID_SELECTORS[token.name] : REGION_SELECTORS[token.kind === 'class' ? classBase(token.name) : attrClassBase(token.text)];
    if (!mapped || (target && target !== mapped)) return { kind: 'unsupported' };
    target = mapped;
  }
  if (!target) return { kind: 'unsupported' };
  return { kind: 'translated', text: target + pseudos.map(p => p.text).join('') + parts.filter(p => p.kind === 'attr' && !/^\[\s*class/i.test(p.text)).map(p => p.text).join('') };
}

/**
 * Translates one selector list. Returns { selector, root, kept, translated, dropped }.
 * `selector` is null when nothing in the list can apply to Deylan.
 */
export function translateSelectorList(list, appearance = 'theme-dark') {
  const result = { kept: 0, translated: 0, dropped: 0, root: false };
  const output = [];
  for (const raw of splitTopLevel(list, ',')) {
    const selector = raw.trim(); if (!selector) continue;
    const pieces = compounds(selector).map(c => ({ ...c, ...translateCompound(c.text, appearance) }));
    if (!pieces.length || pieces.some(p => p.kind === 'unsupported')) { result.dropped++; continue; }
    // Strip leading root scopes: `.theme-dark .sidebar_x` → `.deylan-sidebar`.
    let start = 0; while (start < pieces.length - 1 && pieces[start].kind === 'root') start++;
    const rest = pieces.slice(start);
    if (rest.slice(1).some(p => p.kind === 'root')) { result.dropped++; continue; }
    if (rest.length === 1 && rest[0].kind === 'root') { output.push(':root'); result.root = true; result.kept++; continue; }
    const text = rest.map((p, i) => (i === 0 ? '' : p.combinator === ' ' ? ' ' : ` ${p.combinator} `) + p.text).join('');
    if (rest.some(p => p.kind === 'translated')) result.translated++; else result.kept++;
    output.push(text);
  }
  result.selector = output.length ? [...new Set(output)].join(', ') : null;
  return result;
}

/**
 * The Discord appearance class whose rules apply: dark when the theme styles it,
 * otherwise the first variant it does style (a light-only theme stays light).
 */
export function activeThemeClass(nodes) {
  const seen = new Set();
  walkRules(nodes, node => { if (node.type === 'rule') for (const name of APPEARANCE_CLASSES) if (node.selector.includes(name)) seen.add(name); });
  return APPEARANCE_CLASSES.find(name => seen.has(name)) || 'theme-dark';
}

// Properties a translated Discord rule may set on a Deylan element. Discord
// themes size and position Discord's own layout; applying those to Deylan's
// different markup is what breaks the window, so only paint is carried over.
const PAINT = /^(--.*|color|background(-.*)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-(color|style|radius|image))?|border-.*-radius|outline(-color|-style|-offset)?|box-shadow|text-shadow|font(-.*)?|letter-spacing|line-height|text-(decoration|transform|align|indent|rendering|overflow)(-.*)?|-webkit-text-(fill|stroke)(-.*)?|opacity|filter|backdrop-filter|-webkit-backdrop-filter|mix-blend-mode|transition(-.*)?|animation(-.*)?|cursor|fill|stroke(-.*)?|accent-color|caret-color|scrollbar-(color|width)|mask(-.*)?|-webkit-mask(-.*)?|background-clip|-webkit-background-clip|color-scheme|user-select|font-variant(-.*)?|word-spacing)$/i;
const SCROLLBAR = /::-webkit-scrollbar/i;

/** Keeps paint declarations; returns the new body and how many were removed. */
export function paintOnly(body, selector = '') {
  const kept = []; let removed = 0;
  for (const part of splitTopLevel(stripComments(body), ';')) {
    const name = /^\s*([-\w]+)\s*:/.exec(part)?.[1];
    if (!name) { if (part.trim()) removed++; continue; }
    if (PAINT.test(name) || (SCROLLBAR.test(selector) && /^(width|height|display)$/i.test(name))) kept.push(part.trim()); else removed++;
  }
  return { body: kept.length ? ' ' + kept.join('; ') + '; ' : '', removed };
}

/** Applies selector compatibility to parsed nodes in place; returns statistics. */
export function adaptNodes(nodes) {
  const stats = { rules: 0, kept: 0, translated: 0, dropped: 0, rootRules: 0, layoutRemoved: 0, examples: [] };
  const appearance = activeThemeClass(nodes); stats.appearance = appearance;
  const visit = list => list.filter(node => {
    if (node.children) { node.children = visit(node.children); return node.children.length > 0; }
    if (node.type !== 'rule') return true;
    stats.rules++;
    const translated = translateSelectorList(node.selector, appearance);
    stats.kept += translated.kept; stats.translated += translated.translated; stats.dropped += translated.dropped;
    if (translated.root) stats.rootRules++;
    if (!translated.selector) { if (stats.examples.length < 8) stats.examples.push(node.selector.slice(0, 120)); return false; }
    node.selector = translated.selector;
    // Keyframe steps are not selectors; leave them as written.
    if (!/^(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*$/i.test(node.selector.trim())) {
      const { body, removed } = paintOnly(node.body, node.selector);
      stats.layoutRemoved += removed; node.body = body;
      if (!body) return false;
    }
    return true;
  });
  const kept = visit(nodes);
  nodes.splice(0, nodes.length, ...kept);
  return stats;
}

/** Variables declared in :root-scoped rules (after adaptation), last definition wins. */
export function rootVariables(nodes) {
  const vars = new Map();
  walkRules(nodes, node => {
    if (node.type !== 'rule' || !splitTopLevel(node.selector, ',').some(s => /^\s*(:root|html)\s*$/i.test(s))) return;
    for (const { name, value } of customProperties(node.body)) vars.set(name, value);
  });
  return vars;
}

/**
 * Deylan semantic tokens and the Discord / popular-theme variables that feed them,
 * in priority order. A token's own name always wins when a theme sets it directly.
 * `triplet` aliases hold "r, g, b" lists and are wrapped in rgb().
 */
export const TOKEN_ALIASES = Object.freeze({
  '--background-primary': ['--background-base-low', '--bg-base-primary', '--chat-background', '--background-solid', '--background-mobile-primary'],
  '--background-secondary': ['--background-base-lower', '--bg-base-secondary', '--background-solid-dark', '--background-mobile-secondary'],
  '--background-secondary-alt': ['--background-base-lower', '--background-secondary'],
  '--background-tertiary': ['--background-base-lowest', '--bg-base-tertiary', '--background-solid-darker', '--app-frame-background'],
  '--background-floating': ['--background-surface-highest', '--bg-surface-overlay', '--background-surface-higher', '--card-background-default'],
  '--modal-background': ['--background-surface-high', '--bg-surface-raised', '--background-floating'],
  '--channeltextarea-background': ['--background-surface-high', '--input-background', '--textbox-markdown-syntax'],
  '--input-background': ['--deprecated-text-input-bg', '--background-tertiary', '--background-base-lowest'],
  '--message-hover': ['--message-background-hover', '--background-message-hover', '--background-modifier-hover'],
  '--surface-hover': ['--background-modifier-hover', '--interactive-background-hover', '--background-mod-subtle'],
  '--surface-active': ['--background-modifier-active', '--interactive-background-active', '--background-mod-normal'],
  '--surface-selected': ['--background-modifier-selected', '--interactive-background-selected', '--background-mod-strong'],
  '--text-primary': ['--text-normal', '--text-default', '--text-primary'],
  '--text-secondary': ['--header-secondary', '--text-secondary', '--channels-default', '--channel-color'],
  '--text-muted': ['--text-subtle', '--text-tertiary'],
  '--header-primary': ['--text-strong', '--text-normal'],
  '--header-secondary': ['--text-secondary', '--text-muted'],
  '--text-link': ['--link-colour', '--link-color', '--url-color', '--text-link'],
  '--interactive-normal': ['--icon-default', '--channels-default'],
  '--interactive-hover': ['--icon-strong', '--channel-hovered'],
  '--interactive-active': ['--icon-active', '--channel-selected', '--white-500'],
  '--interactive-muted': ['--icon-muted', '--channel-muted'],
  '--border-subtle': ['--background-modifier-accent', '--border-faint', '--border-muted', '--app-frame-border'],
  '--border-strong': ['--border-normal', '--border-muted'],
  '--accent-primary': ['--brand-experiment', '--brand-500', '--brand-experiment-500', '--main-color', '--accent-color', { name: '--accent', triplet: true }, '--accentcolor', '--accent'],
  '--accent-hover': ['--brand-experiment-560', '--brand-560', '--hover-color', { name: '--accent-alt', triplet: true }],
  '--danger': ['--status-danger', '--text-danger', '--button-danger-background', '--danger-color', '--red-400'],
  '--success': ['--status-positive', '--text-positive', '--success-color', '--green-360'],
  '--warning': ['--status-warning', '--text-warning', '--yellow-300'],
  '--status-online': ['--online-color', '--green-360'],
  '--status-idle': ['--idle-color', '--yellow-300'],
  '--status-dnd': ['--dnd-color', '--red-400'],
  '--status-offline': ['--offline-color', '--primary-400'],
  '--scrollbar-thumb': ['--scrollbar-thin-thumb', '--scrollbar-auto-thumb', '--scrollbar-colour', '--scrollbar-color'],
  '--scrollbar-track': ['--scrollbar-auto-track', '--scrollbar-thin-track'],
  '--font-primary': ['--font-primary', '--main-font', '--font', '--font-family'],
  '--font-code': ['--font-code', '--code-font'],
  '--backdrop-image': ['--background-image', '--bg-image', '--app-background-image'],
  '--backdrop-blur': ['--background-blur', '--background-image-blur'],
});
export const TOKENS = Object.freeze(Object.keys(TOKEN_ALIASES));
export const baseToken = token => `--deylan-base-${token.slice(2)}`;

const referencePattern = /var\(\s*(--[\w-]+)/g;
function references(value) { return [...value.matchAll(referencePattern)].map(m => m[1]); }

// True when `name` (transitively, through theme-defined variables) refers back to `target`.
function leadsTo(name, target, vars, seen = new Set()) {
  if (name === target) return true;
  if (seen.has(name) || !vars.has(name)) return false;
  seen.add(name);
  return references(vars.get(name)).some(ref => leadsTo(ref, target, vars, seen));
}

const TRIPLET = /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/;

/**
 * Builds the adapter stylesheet that feeds Deylan tokens from the variables a
 * theme actually defines. Unresolvable theme values fall back to Deylan defaults
 * through var() fallbacks, so a theme can never leave a token empty.
 */
export function buildAdapter(vars, sourceText = '') {
  const lines = []; const mapped = [];
  for (const token of TOKENS) {
    if (vars.has(token)) continue; // The theme sets the token directly.
    const candidates = [];
    for (const alias of TOKEN_ALIASES[token]) {
      const name = typeof alias === 'string' ? alias : alias.name;
      if (!vars.has(name) || name === token || leadsTo(name, token, vars)) continue;
      const triplet = typeof alias === 'object' && Boolean(alias.triplet);
      if (triplet !== TRIPLET.test(vars.get(name))) continue;
      candidates.push({ name, triplet });
    }
    if (!candidates.length) continue;
    // Nest fallbacks: var(--a, var(--b, var(--deylan-base-token))). Triplets end the chain.
    let expression = `var(${baseToken(token)})`;
    for (const c of [...candidates].reverse()) expression = c.triplet ? `rgb(var(${c.name}))` : `var(${c.name}, ${expression})`;
    lines.push(`  ${token}: ${expression};`);
    mapped.push({ token, from: candidates.map(c => c.name) });
  }
  const backdrop = mapped.some(m => m.token === '--backdrop-image') || vars.has('--backdrop-image');
  if (backdrop && !vars.has('--panel-opacity')) lines.push('  --panel-opacity: 78%;');
  // Discord palette primitives that the theme references but never defines.
  const shims = []; const used = new Set(references(sourceText));
  for (const name of used) {
    if (vars.has(name)) continue;
    let m;
    if ((m = /^--opacity-(\d{1,3})$/.exec(name))) shims.push(`  ${name}: rgb(255 255 255 / ${Math.min(100, Number(m[1]))}%);`);
    else if ((m = /^--opacity-black-(\d{1,3})$/.exec(name))) shims.push(`  ${name}: rgb(0 0 0 / ${Math.min(100, Number(m[1]))}%);`);
    else if ((m = /^--neutral-(\d{1,3})$/.exec(name))) shims.push(`  ${name}: hsl(235 6% ${Math.max(1, Math.round((100 - Number(m[1])) * 0.95))}%);`);
    else if ((m = /^--primary-(\d{3})$/.exec(name))) shims.push(`  ${name}: hsl(225 7% ${Math.max(3, Math.min(97, Math.round(100 - Number(m[1]) / 10)))}%);`);
    else if ((m = /^--brand-(?:experiment-)?(\d{3})$/.exec(name))) shims.push(`  ${name}: color-mix(in srgb, var(${baseToken('--accent-primary')}) ${Math.max(10, 100 - Math.abs(500 - Number(m[1])) / 6)}%, ${Number(m[1]) < 500 ? 'white' : 'black'});`);
    else if (name === '--white-500') shims.push('  --white-500: #ffffff;');
    else if (name === '--black-500') shims.push('  --black-500: #000000;');
  }
  const css = lines.length || shims.length ? `:root {\n${[...lines, ...shims].join('\n')}\n}` : '';
  return { css, mapped, backdrop };
}

const LITERAL_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([^()]*\)|[a-z]+)$/i;
/** Literal preview colors (for theme cards) from a theme's root variables, when it has them. */
export function previewColors(vars) {
  const pick = token => {
    for (const name of [token, ...TOKEN_ALIASES[token].map(a => typeof a === 'string' ? a : a.name)]) {
      const value = vars.get(name)?.trim();
      if (!value) continue;
      if (TRIPLET.test(value)) return `rgb(${value})`;
      if (LITERAL_COLOR.test(value) && !/^(inherit|initial|unset|none|transparent|var)$/i.test(value)) return value;
    }
    return null;
  };
  const preview = { primary: pick('--background-primary'), secondary: pick('--background-secondary'), tertiary: pick('--background-tertiary'), accent: pick('--accent-primary') };
  return Object.values(preview).some(Boolean) ? preview : null;
}
