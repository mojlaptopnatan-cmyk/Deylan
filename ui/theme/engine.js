// Renderer side of the theme engine. Compiled CSS arrives from the main process
// and is applied through constructable stylesheets (CSSOM), so themes never add
// <style> or <link> elements and the strict content policy stays in force.
//
// Cascade, lowest to highest: base Deylan styles (styles.css, in the `deylan`
// cascade layer) → active theme (built-in, native or BetterDiscord, applied as
// written) → variable fixes for the theme → Custom CSS. Replacing a layer's text
// fully removes the previous theme's state.

const layers = { theme: null, adapter: null, custom: null };
let applied = { themeId: 'deylan-default', custom: '' };

function ensureLayers() {
  if (layers.theme) return;
  for (const key of Object.keys(layers)) layers[key] = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, layers.theme, layers.adapter, layers.custom];
}

function write(sheet, css) { sheet.replaceSync(resolveAssets(css || '')); }

// Theme images and fonts arrive once as base64 and become blob: URLs, which
// compiled CSS refers to as `deylan-asset:<id>`. Short URLs keep themes that pass
// an image through a CSS variable working, as links do in Discord.
const assetURLs = new Map();
const ASSET_REFERENCE = /deylan-asset:([0-9a-f]{64}\.[a-z0-9]{2,5})/g;
export function knownAssets() { return [...assetURLs.keys()]; }
export function addAssets(assets = {}) {
  for (const [id, { type, data }] of Object.entries(assets)) {
    if (assetURLs.has(id)) continue;
    const binary = atob(data); const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    assetURLs.set(id, URL.createObjectURL(new Blob([bytes], { type })));
  }
}
function resolveAssets(css) { return css.includes('deylan-asset:') ? css.replace(ASSET_REFERENCE, (match, id) => assetURLs.get(id) || 'about:blank') : css; }

const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/**
 * Detects a theme that made the interface unusable. Returns a description of
 * the problem, or null when the workspace is visible and usable. Only the
 * workspace, the message composer and Settings are required: themes may
 * legitimately collapse, move or hide the server list, sidebar or member list,
 * as they can in Discord.
 */
export function checkInterface() {
  // While Settings is open the workspace behind it is faded out on purpose.
  const regions = document.querySelector('[data-deylan-region="settings"]') ? ['settings'] : ['main', 'composer'];
  for (const region of regions) {
    const node = document.querySelector(`[data-deylan-region="${region}"]`);
    if (!node) continue;
    const rect = node.getBoundingClientRect(); const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.15) return `The ${region.replace('-', ' ')} was hidden.`;
    if (rect.width < 24 || rect.height < 24) return `The ${region.replace('-', ' ')} collapsed.`;
    if (rect.right < 0 || rect.bottom < 0 || rect.left > window.innerWidth || rect.top > window.innerHeight) return `The ${region.replace('-', ' ')} moved off screen.`;
  }
  const body = getComputedStyle(document.body);
  if (Number(body.opacity) < 0.15 || body.visibility === 'hidden') return 'The window content was hidden.';
  return null;
}

/**
 * Applies the stylesheets returned by `themeStyles`. Verifies the result and
 * removes the offending layer when the interface becomes unusable.
 * Resolves to { ok } or { ok: false, culprit: 'theme' | 'custom', reason }.
 */
export async function applyThemeStyles(styles) {
  ensureLayers();
  addAssets(styles.assets);
  try {
    write(layers.theme, styles.theme); write(layers.adapter, styles.adapter); write(layers.custom, styles.custom);
  } catch (error) {
    write(layers.theme, ''); write(layers.adapter, ''); write(layers.custom, '');
    return { ok: false, culprit: styles.custom ? 'custom' : 'theme', reason: error.message };
  }
  const root = document.documentElement;
  setMode(styles.mode);
  root.dataset.deylanTheme = styles.themeId || 'deylan-default';
  root.dataset.deylanThemeFormat = styles.format || 'native';
  applied = { themeId: styles.themeId, custom: styles.custom || '' };
  await nextFrame();
  let problem = checkInterface();
  if (!problem) return { ok: true };
  if (styles.custom) {
    write(layers.custom, ''); await nextFrame();
    if (!checkInterface()) return { ok: false, culprit: 'custom', reason: problem };
  }
  write(layers.theme, ''); write(layers.adapter, ''); write(layers.custom, '');
  root.dataset.deylanTheme = 'deylan-default';
  await nextFrame();
  problem = problem || checkInterface();
  return { ok: false, culprit: 'theme', reason: problem };
}

/** Discord's appearance class on <html>: `.theme-dark` or `.theme-light`. */
export function setMode(mode) {
  const light = mode === 'light'; const root = document.documentElement;
  root.classList.toggle('theme-light', light); root.classList.toggle('theme-dark', !light);
  root.classList.toggle('images-light', light); root.classList.toggle('images-dark', !light);
}

/** Live preview for the Custom CSS editor. Returns false if the result hid the interface. */
export async function previewCustomCSS(css) {
  ensureLayers();
  try { write(layers.custom, css); } catch { return false; }
  await nextFrame();
  if (checkInterface()) { write(layers.custom, applied.custom); return false; }
  return true;
}
export function restoreCustomCSS() { ensureLayers(); write(layers.custom, applied.custom); }

/** Emergency switch: drop every theme layer immediately. */
export function clearThemeLayers() {
  ensureLayers(); write(layers.theme, ''); write(layers.adapter, ''); write(layers.custom, '');
  document.documentElement.dataset.deylanTheme = 'deylan-default';
}

function toHex(color) {
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?/.exec(color);
  if (!match) return null;
  return '#' + match.slice(1, 4).map(v => Math.round(Number(v)).toString(16).padStart(2, '0')).join('');
}

/** Colors for the native window controls, read from the title bar as the theme draws it. */
export function windowChromeColors() {
  const bar = document.querySelector('.deylan-titlebar');
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;background:var(--background-base-lowest);color:var(--interactive-normal)';
  (document.querySelector('.deylan-app') || document.body).append(probe);
  const style = getComputedStyle(probe); const barStyle = bar ? getComputedStyle(bar) : null;
  const opaque = value => value && !/rgba\([^)]*,\s*0(\.\d+)?\)|transparent/.test(value);
  const background = opaque(barStyle?.backgroundColor) ? barStyle.backgroundColor : style.backgroundColor;
  // Translucent backgrounds (image themes) cannot tint native controls.
  const colors = { color: (opaque(background) && toHex(background)) || '#1e1f22', symbolColor: toHex(style.color) };
  probe.remove();
  return colors.symbolColor ? colors : null;
}
