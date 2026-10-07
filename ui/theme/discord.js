// Discord DOM vocabulary for the renderer. Components put these class names on
// their elements (see core/discord-classes.mjs) so BetterDiscord themes match
// Deylan the way they match Discord.
export { dc, DISCORD_CLASSES } from '../../core/discord-classes.mjs';

/**
 * Where popouts, menus, tooltips and modals are portalled: Discord's layer
 * container inside #app-mount, so `#app-mount .tooltip_…` theme rules apply.
 */
export function layerRoot() {
  return document.querySelector('.deylan-layer-container') || document.getElementById('app-mount') || document.body;
}

/** Keeps the <html> state classes Discord maintains (platform, window focus). */
export function trackRootClasses() {
  const root = document.documentElement;
  const platform = /Mac/i.test(navigator.platform) ? 'platform-osx' : /Linux/i.test(navigator.platform) ? 'platform-linux' : 'platform-win';
  root.classList.remove('platform-win', 'platform-osx', 'platform-linux'); root.classList.add(platform);
  const focus = () => { root.classList.add('app-focused'); root.classList.remove('app-unfocused'); };
  const blur = () => { root.classList.remove('app-focused'); root.classList.add('app-unfocused'); };
  const mouse = () => { root.classList.add('mouse-mode'); root.classList.remove('keyboard-mode'); };
  const keyboard = event => { if (event.key === 'Tab') { root.classList.add('keyboard-mode'); root.classList.remove('mouse-mode'); } };
  window.addEventListener('focus', focus); window.addEventListener('blur', blur);
  window.addEventListener('mousedown', mouse, true); window.addEventListener('keydown', keyboard, true);
  if (!document.hasFocus()) blur();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const syncMotion = () => { root.classList.toggle('reduce-motion', motion.matches); root.classList.toggle('full-motion', !motion.matches); };
  syncMotion(); motion.addEventListener?.('change', syncMotion);
}
