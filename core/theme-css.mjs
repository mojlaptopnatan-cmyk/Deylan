// Dependency-free CSS structure parser shared by the theme engine (main process)
// and the Custom CSS editor (renderer). It understands enough CSS to split rules,
// rewrite selectors and URLs, and report malformed input with line numbers. It is
// not a full CSS parser: declaration values are kept as opaque text.

export const LIMITS = Object.freeze({ sourceBytes: 1_500_000, compiledBytes: 8_000_000, rules: 40_000, depth: 24 });

const NESTED_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'document', '-moz-document', 'scope', 'starting-style']);

function lineAt(text, index) { let line = 1; for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++; return line; }

// Returns the index just after a string or comment starting at `i`, or -1 if `i` starts neither.
function skipLiteral(text, i, errors) {
  const c = text[i];
  if (c === '/' && text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2);
    if (end === -1) { errors.push({ fatal: true, line: lineAt(text, i), message: 'Unclosed comment.' }); return text.length; }
    return end + 2;
  }
  if (c === '"' || c === "'") {
    let j = i + 1;
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue; }
      if (text[j] === c) return j + 1;
      if (text[j] === '\n') break;
      j++;
    }
    errors.push({ fatal: true, line: lineAt(text, i), message: 'Unclosed string.' });
    return j;
  }
  return -1;
}

export function stripComments(text) {
  let out = ''; const errors = [];
  for (let i = 0; i < text.length;) {
    if (text[i] === '/' && text[i + 1] === '*') { const next = skipLiteral(text, i, errors); i = next; continue; }
    if (text[i] === '"' || text[i] === "'") { const next = skipLiteral(text, i, errors); out += text.slice(i, next); i = next; continue; }
    out += text[i++];
  }
  return out;
}

// Finds the matching close brace for the `{` at `open`. Returns -1 when unbalanced.
function matchBrace(text, open, errors) {
  let depth = 0;
  for (let i = open; i < text.length;) {
    const skipped = skipLiteral(text, i, errors);
    if (skipped !== -1) { i = skipped; continue; }
    if (text[i] === '{') depth++;
    else if (text[i] === '}') { depth--; if (depth === 0) return i; }
    i++;
  }
  return -1;
}

/**
 * Parses a stylesheet into nodes:
 *   { type: 'rule', selector, body }
 *   { type: 'at', name, prelude, body }            body === null for statements (@import …;)
 *   { type: 'at', name, prelude, children: [...] } for conditional group rules
 */
export function parseCSS(source, { offset = 0, depth = 0, errors = [], original = source } = {}) {
  const nodes = [];
  if (depth > LIMITS.depth) { errors.push({ fatal: true, line: lineAt(original, offset), message: 'Rules are nested too deeply.' }); return { nodes, errors }; }
  let i = 0; let start = 0;
  const text = source;
  while (i < text.length) {
    const skipped = skipLiteral(text, i, errors);
    if (skipped !== -1) { i = skipped; continue; }
    const c = text[i];
    if (c === ';') {
      const prelude = stripComments(text.slice(start, i)).trim();
      if (prelude.startsWith('@')) { const [, name, rest] = /^@([\w-]+)\s*([\s\S]*)$/.exec(prelude) || []; if (name) nodes.push({ type: 'at', name: name.toLowerCase(), prelude: rest.trim(), body: null }); }
      else if (prelude) errors.push({ fatal: false, line: lineAt(original, offset + start), message: `Ignored text outside a rule: “${prelude.slice(0, 60)}”.` });
      start = i + 1; i++; continue;
    }
    if (c === '}') {
      errors.push({ fatal: false, line: lineAt(original, offset + i), message: 'Ignored an unexpected “}”.' });
      start = i + 1; i++; continue;
    }
    if (c === '{') {
      const close = matchBrace(text, i, errors);
      const prelude = stripComments(text.slice(start, i)).trim();
      if (close === -1) {
        errors.push({ fatal: true, line: lineAt(original, offset + i), message: `Missing “}” for ${prelude ? `“${prelude.slice(0, 60)}”` : 'a block'}.` });
        break;
      }
      const body = text.slice(i + 1, close);
      if (prelude.startsWith('@')) {
        const [, name = '', rest = ''] = /^@([\w-]+)\s*([\s\S]*)$/.exec(prelude) || [];
        const lower = name.toLowerCase();
        if (NESTED_AT_RULES.has(lower)) nodes.push({ type: 'at', name: lower, prelude: rest.trim(), children: parseCSS(body, { offset: offset + i + 1, depth: depth + 1, errors, original }).nodes });
        else nodes.push({ type: 'at', name: lower, prelude: rest.trim(), body });
      } else if (prelude) nodes.push({ type: 'rule', selector: prelude, body });
      else errors.push({ fatal: false, line: lineAt(original, offset + i), message: 'Ignored a block without a selector.' });
      i = close + 1; start = i; continue;
    }
    i++;
  }
  const rest = stripComments(text.slice(start)).trim();
  if (rest && !errors.some(e => e.fatal)) errors.push({ fatal: false, line: lineAt(original, offset + start), message: `Ignored incomplete text at the end: “${rest.slice(0, 60)}”.` });
  return { nodes, errors };
}

export function serializeCSS(nodes, indent = '') {
  return nodes.map(node => {
    if (node.type === 'rule') return `${indent}${node.selector} {${node.body}}`;
    if (node.children) return `${indent}@${node.name} ${node.prelude} {\n${serializeCSS(node.children, indent + '  ')}\n${indent}}`;
    if (node.body === null) return `${indent}@${node.name} ${node.prelude};`;
    return `${indent}@${node.name}${node.prelude ? ' ' + node.prelude : ''} {${node.body}}`;
  }).join('\n');
}

export function walkRules(nodes, visit) {
  for (const node of nodes) { visit(node); if (node.children) walkRules(node.children, visit); }
}

// Splits on a separator at depth 0, respecting strings, comments, (), [] and {}.
export function splitTopLevel(text, separator) {
  const parts = []; let depth = 0; let start = 0; const errors = [];
  for (let i = 0; i < text.length;) {
    const skipped = skipLiteral(text, i, errors);
    if (skipped !== -1) { i = skipped; continue; }
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === separator && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
    i++;
  }
  parts.push(text.slice(start));
  return parts;
}

/** Custom property declarations (`--name: value`) at the top level of a rule body. */
export function customProperties(body) {
  const output = [];
  for (const part of splitTopLevel(stripComments(body), ';')) {
    const match = /^\s*(--[\w-]+)\s*:([\s\S]*)$/.exec(part);
    if (!match) continue;
    const value = match[2].trim();
    output.push({ name: match[1], value: value.replace(/\s*!important\s*$/i, ''), important: /!important\s*$/i.test(value) });
  }
  return output;
}

/** BetterDiscord / Deylan metadata from the leading JSDoc-style comment. */
export function parseMetadata(source) {
  const match = /^﻿?\s*\/\*\*([\s\S]*?)\*\//.exec(source);
  const meta = {};
  if (!match) return meta;
  for (const line of match[1].split('\n')) {
    const field = /^\s*\*?\s*@([\w-]+)\s+(.*?)\s*$/.exec(line);
    if (field) meta[field[1]] = field[2].slice(0, 500);
  }
  return meta;
}

/**
 * Validates text meant to be a stylesheet. Returns { ok, errors, warnings, nodes }.
 * `ok` is false for content that is not CSS or that is structurally broken.
 */
export function validateCSS(source) {
  if (typeof source !== 'string') return { ok: false, errors: [{ line: 1, message: 'The theme is not text.' }], warnings: [], nodes: [] };
  if (new TextEncoder().encode(source).length > LIMITS.sourceBytes) return { ok: false, errors: [{ line: 1, message: `The stylesheet is larger than ${Math.round(LIMITS.sourceBytes / 1000)} KB.` }], warnings: [], nodes: [] };
  if (source.includes('\u0000')) return { ok: false, errors: [{ line: 1, message: 'The file contains binary data, not CSS.' }], warnings: [], nodes: [] };
  const head = stripComments(source).trimStart().slice(0, 400).toLowerCase();
  if (/^<(!doctype|html|head|body|script|\?xml)/.test(head) || /<script[\s>]/i.test(source)) return { ok: false, errors: [{ line: 1, message: 'This is a web page or script, not a CSS theme.' }], warnings: [], nodes: [] };
  const { nodes, errors } = parseCSS(source);
  let count = 0; walkRules(nodes, () => count++);
  const fatal = errors.filter(e => e.fatal);
  if (count > LIMITS.rules) fatal.push({ line: 1, message: `The stylesheet has more than ${LIMITS.rules} rules.` });
  return { ok: fatal.length === 0, errors: fatal.map(({ line, message }) => ({ line, message })), warnings: errors.filter(e => !e.fatal).map(({ line, message }) => ({ line, message })), nodes, ruleCount: count };
}

const URL_PATTERN = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"'\s]*))\s*\)/gi;
/** Rewrites every url(...) with `replace(url) => string` returning a full CSS value (e.g. `url("data:…")` or `none`). */
export async function replaceURLs(text, replace) {
  const matches = [...text.matchAll(URL_PATTERN)];
  if (!matches.length) return text;
  const replacements = [];
  for (const match of matches) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    // Windows paths keep their backslashes, which CSS would otherwise read as escapes.
    replacements.push(await replace(/^[a-zA-Z]:\\/.test(raw) ? raw : raw.replace(/\\(.)/g, '$1'), raw));
  }
  let index = 0;
  return text.replace(URL_PATTERN, () => replacements[index++]);
}
export function listURLs(text) { return [...text.matchAll(URL_PATTERN)].map(m => (m[1] ?? m[2] ?? m[3] ?? '').trim()); }

/** Target of an @import prelude: `url(x) …` or `"x" …`. Returns { url, rest }. */
export function importTarget(prelude) {
  const quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*([\s\S]*)$/.exec(prelude);
  if (quoted) return { url: (quoted[1] ?? quoted[2]).trim(), rest: quoted[3].trim() };
  const wrapped = /^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"'\s]*))\s*\)\s*([\s\S]*)$/i.exec(prelude);
  if (wrapped) return { url: (wrapped[1] ?? wrapped[2] ?? wrapped[3]).trim(), rest: wrapped[4].trim() };
  return null;
}

export function byteLength(text) { return new TextEncoder().encode(text).length; }
