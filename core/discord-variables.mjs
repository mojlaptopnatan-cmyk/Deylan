// Discord CSS variables that Deylan's styles read, and how they relate.
//
// Discord defines both its older ("legacy") variables and the newer visual
// refresh variables, and themes set either or both. Deylan's styles read the
// refresh name, which ui/styles/tokens.css defines as `var(<legacy name>)`, so a
// theme that sets either one restyles Deylan. The compiler uses this table to
// break the one cycle that can create: a theme that points the legacy name at
// the refresh name without setting the refresh name itself.
export const DERIVED_VARIABLES = Object.freeze([
  { name: '--background-base-low', from: '--background-primary', fallback: '#313338' },
  { name: '--background-base-lower', from: '--background-secondary', fallback: '#2b2d31' },
  { name: '--background-base-lowest', from: '--background-tertiary', fallback: '#1e1f22' },
  { name: '--background-surface-high', from: '--channeltextarea-background', fallback: '#383a40' },
  { name: '--background-surface-higher', from: '--background-floating', fallback: '#111214' },
  { name: '--background-surface-highest', from: '--background-floating', fallback: '#111214' },
  { name: '--bg-base-primary', from: '--background-base-low', fallback: '#313338' },
  { name: '--bg-base-secondary', from: '--background-base-lower', fallback: '#2b2d31' },
  { name: '--bg-base-tertiary', from: '--background-base-lowest', fallback: '#1e1f22' },
  { name: '--text-default', from: '--text-normal', fallback: '#dbdee1' },
  { name: '--text-strong', from: '--header-primary', fallback: '#f2f3f5' },
  { name: '--text-subtle', from: '--header-secondary', fallback: '#b5bac1' },
  { name: '--icon-default', from: '--interactive-normal', fallback: '#b5bac1' },
  { name: '--brand-experiment', from: '--brand-500', fallback: '#7b61ff' },
  { name: '--brand-experiment-560', from: '--brand-560', fallback: '#6a4ff0' },
  { name: '--message-background-hover', from: '--background-message-hover', fallback: 'rgb(4 4 5 / 7%)' },
  { name: '--interactive-background-hover', from: '--background-modifier-hover', fallback: 'rgb(78 80 88 / 30%)' },
  { name: '--interactive-background-active', from: '--background-modifier-active', fallback: 'rgb(78 80 88 / 48%)' },
  { name: '--interactive-background-selected', from: '--background-modifier-selected', fallback: 'rgb(78 80 88 / 60%)' },
  { name: '--border-subtle', from: '--background-modifier-accent', fallback: 'rgb(78 80 88 / 48%)' },
]);

/**
 * Deylan 0.4 token names that native Deylan themes may still set, and the
 * Discord variable each one now is. Only native themes are renamed; Discord
 * themes keep their own meaning for every name.
 */
export const LEGACY_DEYLAN_TOKENS = Object.freeze({
  '--text-primary': '--text-normal',
  '--text-secondary': '--header-secondary',
  '--surface-hover': '--background-modifier-hover',
  '--surface-active': '--background-modifier-active',
  '--surface-selected': '--background-modifier-selected',
  '--message-hover': '--background-message-hover',
  '--border-subtle': '--background-modifier-accent',
  '--accent-primary': '--brand-experiment',
  '--accent-hover': '--brand-experiment-560',
  '--danger': '--status-danger',
  '--success': '--status-positive',
  '--warning': '--status-warning',
  '--scrollbar-thumb': '--scrollbar-auto-thumb',
  '--scrollbar-track': '--scrollbar-auto-track',
  '--text-on-accent': '--white-500',
});
