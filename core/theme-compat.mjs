// BetterDiscord compatibility. Deylan's interface renders Discord's DOM
// vocabulary (core/discord-classes.mjs) and reads Discord's CSS variables, so a
// BetterDiscord theme applies verbatim, exactly as it would in Discord. The only
// rewrite is upgrading class names from older Discord builds to their current
// names. Pure functions; shared by the main-process compiler and tests.
import history from './discord-class-history.json' with { type: 'json' };
import { splitTopLevel, customProperties, walkRules } from './theme-css.mjs';
import { RENDERED_CLASSES, RENDERED_BASES, isDiscordClass } from './discord-classes.mjs';
import { DERIVED_VARIABLES, LEGACY_DEYLAN_TOKENS } from './discord-variables.mjs';

/** Historical Discord class name → current name, for every class Deylan renders. */
export const CLASS_HISTORY = Object.freeze(history);

const escapeClass = name => name.replace(/[^\w-]/g, c => `\\${c}`);
const unescape = text => text.replace(/\\(.)/g, '$1');

// Attribute selectors on `class`: [class*="sidebar_"], [class^='chat-'] and so on.
const CLASS_ATTRIBUTE = /^\[\s*class\s*([*^$~|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*(i\s*)?\]$/i;

function upgradeAttribute(text, stats) {
  const match = CLASS_ATTRIBUTE.exec(text);
  if (!match) return text;
  const [, operator, double, single, bare, flag = ''] = match;
  const value = double ?? single ?? bare;
  let upgraded = value;
  if (CLASS_HISTORY[value]) upgraded = CLASS_HISTORY[value];
  // Pre-2023 Discord classes used `name-hash`; current ones use `name_hash`.
  else if ((operator === '*=' || operator === '^=') && /^[a-zA-Z][a-zA-Z0-9]*-$/.test(value) && RENDERED_BASES.has(value.slice(0, -1))) upgraded = `${value.slice(0, -1)}_`;
  if (upgraded === value) return text;
  stats.upgraded++;
  return `[class${operator}"${upgraded}"${flag ? ' i' : ''}]`;
}

/**
 * Upgrades outdated Discord class names in a selector (or any text holding
 * selectors, such as a rule body with nested rules). Strings, attribute values
 * that are not class tests, and declaration values are left untouched except
 * for exact historical class names, which cannot occur anywhere else.
 */
export function upgradeSelectorText(text, stats = { upgraded: 0, classes: new Set() }) {
  let output = '';
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1; while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      output += text.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '[') {
      let j = i + 1; let quote = null;
      while (j < text.length) { const d = text[j]; if (quote) { if (d === '\\') j++; else if (d === quote) quote = null; } else if (d === '"' || d === "'") quote = d; else if (d === ']') break; j++; }
      output += upgradeAttribute(text.slice(i, j + 1), stats); i = j + 1; continue;
    }
    if (c === '.' && /[-_a-zA-Z\\]/.test(text[i + 1] || '') && !/[\d]/.test(text[i - 1] || '')) {
      let j = i + 1;
      while (j < text.length && /[\w\-\\]/.test(text[j])) j += text[j] === '\\' ? 2 : 1;
      const name = unescape(text.slice(i + 1, j));
      const upgraded = CLASS_HISTORY[name];
      if (upgraded) stats.upgraded++;
      const final = upgraded || name;
      if (isDiscordClass(final)) stats.classes.add(final);
      output += upgraded ? `.${escapeClass(upgraded)}` : text.slice(i, j); i = j; continue;
    }
    output += c; i++;
  }
  return output;
}

/**
 * Upgrades class names throughout parsed nodes, in place. Returns
 * { rules, upgraded, classes, matched, unmatched } where `classes` are the
 * Discord classes the theme targets and `matched` those Deylan renders.
 */
export function upgradeNodes(nodes) {
  const stats = { rules: 0, upgraded: 0, classes: new Set() };
  walkRules(nodes, node => {
    if (node.type === 'rule') {
      stats.rules++;
      node.selector = upgradeSelectorText(node.selector, stats);
      // Native CSS nesting keeps child rules inside the body.
      if (node.body.includes('{')) node.body = upgradeSelectorText(node.body, stats);
    } else if (node.type === 'at' && /^(scope|document|-moz-document)$/.test(node.name)) node.prelude = upgradeSelectorText(node.prelude, stats);
    else if (node.type === 'at' && node.name === 'supports' && /selector\(/i.test(node.prelude)) node.prelude = upgradeSelectorText(node.prelude, stats);
  });
  const matched = [...stats.classes].filter(name => RENDERED_CLASSES.has(name));
  const unmatched = [...stats.classes].filter(name => !RENDERED_CLASSES.has(name));
  return { rules: stats.rules, upgraded: stats.upgraded, classes: stats.classes.size, matched: matched.length, unmatched: unmatched.length, unmatchedExamples: unmatched.slice(0, 12) };
}

/** Variables declared in rules on the document root (`:root`, `html`, `.theme-dark`, …), last definition wins. */
export function rootVariables(nodes) {
  const vars = new Map();
  const ROOT = /^\s*(:root|html|body|\.theme-dark|\.theme-light|\.visual-refresh|#app-mount|html\.[\w-]+|:root\.[\w-]+)(\s*,|\s*$)/i;
  walkRules(nodes, node => {
    if (node.type !== 'rule' || !splitTopLevel(node.selector, ',').some(s => ROOT.test(s.trim()))) return;
    for (const { name, value } of customProperties(node.body)) vars.set(name, value);
  });
  return vars;
}

const references = value => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map(m => m[1]);
// True when `name` (transitively, through the theme's own variables) refers to `target`.
function leadsTo(name, target, vars, seen = new Set()) {
  if (name === target) return true;
  if (seen.has(name) || !vars.has(name)) return false;
  seen.add(name);
  return references(vars.get(name)).some(ref => leadsTo(ref, target, vars, seen));
}

/**
 * Deylan defines Discord's refresh variables from the legacy ones
 * (`--background-base-low: var(--background-primary)`). A theme that instead
 * points the legacy variable at the refresh one, without setting the refresh
 * one, would form a cycle; this returns CSS giving the refresh variable its
 * Discord default in that case, which is what the theme expects.
 */
export function cycleBreakers(vars) {
  const lines = DERIVED_VARIABLES.filter(({ name, from }) => !vars.has(name) && vars.has(from) && leadsTo(from, name, vars)).map(({ name, fallback }) => `  ${name}: ${fallback};`);
  return lines.length ? `:root {\n${lines.join('\n')}\n}` : '';
}

/** Renames Deylan 0.4 token names in a native Deylan theme to the Discord variables that replaced them. */
export function renameLegacyTokens(nodes) {
  const rename = text => text.replace(/--[\w-]+/g, name => LEGACY_DEYLAN_TOKENS[name] || name);
  walkRules(nodes, node => { if (typeof node.body === 'string') node.body = rename(node.body); });
}

const TRIPLET = /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/;
const LITERAL_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([^()]*\)|[a-z]+)$/i;
// Variables (Discord, popular theme knobs, Deylan) that show a theme's palette, in priority order.
const PREVIEW = {
  primary: ['--background-primary', '--background-base-low', '--bg-base-primary', '--chat-background'],
  secondary: ['--background-secondary', '--background-base-lower', '--bg-base-secondary'],
  tertiary: ['--background-tertiary', '--background-base-lowest', '--bg-base-tertiary'],
  accent: ['--brand-experiment', '--brand-500', '--accent-primary', '--main-color', '--accent-color', '--accent', '--accentcolor'],
};
/** Literal preview colors (for theme cards) from a theme's root variables, when it has them. */
export function previewColors(vars) {
  const pick = names => {
    for (const name of names) {
      const value = vars.get(name)?.trim();
      if (!value) continue;
      if (TRIPLET.test(value)) return `rgb(${value})`;
      if (LITERAL_COLOR.test(value) && !/^(inherit|initial|unset|none|transparent|var)$/i.test(value)) return value;
    }
    return null;
  };
  const preview = Object.fromEntries(Object.entries(PREVIEW).map(([key, names]) => [key, pick(names)]));
  return Object.values(preview).some(Boolean) ? preview : null;
}

