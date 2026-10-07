// Renderer side of the theme engine. Compiled CSS arrives from the main process
// and is applied through constructable stylesheets (CSSOM), so themes never add
// <style> or <link> elements and the strict content policy stays in force.
//
// Cascade, lowest to highest: base Deylan styles (styles.css) → active theme
// (built-in, native or BetterDiscord) → BetterDiscord compatibility adapter →
// Custom CSS. Replacing a layer's text fully removes the previous theme's state.

const layers = { theme: null, adapter: null, custom: null };
let applied = { themeId: 'deylan-default', custom: '' };

function ensureLayers() {
  if (layers.theme) return;
  for (const key of Object.keys(layers)) layers[key] = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, layers.theme, layers.adapter, layers.custom];
}

function write(sheet, css) { sheet.replaceSync(css || ''); }

const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/**
 * Detects a theme that hid or collapsed the interface. Returns a description of
 * the problem, or null when the main regions are visible and usable.
 */
export function checkInterface() {
  for (const region of ['app-rail', 'sidebar', 'main', 'composer', 'settings']) {
    const node = document.querySelector(`[data-deylan-region="${region}"]`);
    if (!node || node.closest('[data-deylan-concealed]')) continue;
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
  try {
    write(layers.theme, styles.theme); write(layers.adapter, styles.adapter); write(layers.custom, styles.custom);
  } catch (error) {
    write(layers.theme, ''); write(layers.adapter, ''); write(layers.custom, '');
    return { ok: false, culprit: styles.custom ? 'custom' : 'theme', reason: error.message };
  }
  const root = document.documentElement;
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

/** Colors for the native window controls, read from the current tokens. */
export function windowChromeColors() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;background:var(--background-tertiary);color:var(--interactive-normal)';
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const colors = { color: toHex(style.backgroundColor), symbolColor: toHex(style.color) };
  probe.remove();
  // Translucent backgrounds (backdrop themes) cannot tint native controls.
  if (!colors.color || /rgba\([^)]*,\s*0(\.\d+)?\)/.test(style.backgroundColor)) colors.color = '#1e1f22';
  return colors.color && colors.symbolColor ? colors : null;
}
