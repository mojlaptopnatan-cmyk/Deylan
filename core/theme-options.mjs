// Theme options: the custom properties a theme declares on :root (its "knobs",
// like --accent or --background-image) become controls in Settings. Overrides
// are validated so they can only ever be a single CSS value.

const COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\(\s*[\d.\s,%/+-]+\)|transparent)$/i;
const LENGTH = /^-?\d*\.?\d+(px|em|rem|%|vh|vw|s|ms|deg)?$/i;
const IMAGE = /^url\(/i;

/** Root variables declared by `source`: [{ name, label, type, value }]. */
export function themeOptions(source) {
  const options = new Map(); const text = String(source || '');
  const blocks = text.matchAll(/(?:^|[}\s;])(?::root|html|\.theme-dark|\.theme-light|body)(?:\s*,\s*[^{]+)?\s*\{([^{}]*)\}/g);
  for (const [, body] of blocks) {
    let label = '';
    for (const part of body.split(/(\/\*[\s\S]*?\*\/|;)/)) {
      if (part.startsWith('/*')) { label = part.slice(2, -2).trim().replace(/^[*\s]+|[*\s]+$/g, '').slice(0, 80); continue; }
      const m = /^\s*(--[\w-]{1,80})\s*:\s*([\s\S]+?)\s*$/.exec(part);
      if (!m) { if (part.trim() && part !== ';') label = ''; continue; }
      const [, name, value] = m; if (options.has(name) || value.length > 2000) { label = ''; continue; }
      const type = COLOR.test(value) ? 'color' : IMAGE.test(value) && !/,|gradient/i.test(value) ? 'image' : LENGTH.test(value) ? 'number' : 'text';
      options.set(name, { name, label: /^[\w\s.,:()'&/-]{2,80}$/.test(label) && !/[{};]/.test(label) ? label : '', type, value });
      label = '';
      if (options.size >= 200) return [...options.values()];
    }
  }
  return [...options.values()];
}

/** A safe override value, or throws. Images must be stored assets. */
export function validateOption(type, value) {
  const v = String(value ?? '').trim();
  if (!v || v.length > 300 || /[;{}<>\\\n\r]|\/\*|!important/i.test(v)) throw new Error('That value cannot be used.');
  if (/url\s*\(/i.test(v) && !/^url\("deylan-asset:[0-9a-f]{64}\.[a-z0-9]{2,5}"\)$/.test(v)) throw new Error('Choose an image file for image options.');
  if (type === 'color' && !COLOR.test(v)) throw new Error('Enter a color like #5865f2.');
  if (type === 'number' && !LENGTH.test(v)) throw new Error('Enter a number with an optional unit, like 12px.');
  return v;
}

/** CSS that applies `overrides` above the theme's own values. */
export function overrideCSS(overrides) {
  const entries = Object.entries(overrides || {}).filter(([name]) => /^--[\w-]{1,80}$/.test(name));
  return entries.length ? `\n:root:root:root{${entries.map(([name, value]) => `${name}:${value}`).join(';')}}\n` : '';
}
