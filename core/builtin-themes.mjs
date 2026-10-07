// Built-in native themes. Kept as module text so they are bundled into the
// main process instead of being read from a folder at run time.
export const BUILTIN_THEMES = Object.freeze({
  daylight: String.raw`/**
 * @name Daylight
 * @author Deylan
 * @description A bright theme for well-lit rooms.
 * @version 1.0.0
 * @deylan-theme true
 */
:root {
  color-scheme: light;
  --background-primary: #ffffff;
  --background-secondary: #f2f3f5;
  --background-secondary-alt: #ebedef;
  --background-tertiary: #e3e5e8;
  --background-floating: #ffffff;
  --modal-background: #ffffff;
  --channeltextarea-background: #ebedef;
  --input-background: #e3e5e8;
  --background-message-hover: rgb(6 6 7 / 3%);
  --background-modifier-hover: rgb(116 127 141 / 16%);
  --background-modifier-active: rgb(116 127 141 / 24%);
  --background-modifier-selected: rgb(116 127 141 / 30%);
  --text-normal: #313338;
  --text-muted: #5c5e66;
  --channels-default: #5c5e66;
  --channel-icon: #6d6f78;
  --channel-text-area-placeholder: #6d6f78;
  --background-accent: #c4c9ce;
  --header-primary: #060607;
  --header-secondary: #4e5058;
  --text-link: #0068e0;
  --interactive-normal: #4e5058;
  --interactive-hover: #313338;
  --interactive-active: #060607;
  --interactive-muted: #c4c9ce;
  --background-modifier-accent: rgb(116 127 141 / 24%);
  --border-strong: rgb(116 127 141 / 40%);
  --brand-500: #6347f5;
  --brand-560: #5236e0;
  --scrollbar-auto-thumb: #c4c9ce;
  --scrollbar-thin-thumb: #c4c9ce;
  --shadow-floating: 0 8px 16px rgb(0 0 0 / 12%), 0 0 0 1px rgb(6 6 7 / 8%);
}
`,
  midnight: String.raw`/**
 * @name Midnight
 * @author Deylan
 * @description Pure black surfaces for OLED displays and late-night sessions.
 * @version 1.0.0
 * @deylan-theme true
 */
:root {
  --background-primary: #000000;
  --background-secondary: #0b0b0d;
  --background-secondary-alt: #070708;
  --background-tertiary: #000000;
  --background-floating: #111214;
  --modal-background: #0b0b0d;
  --channeltextarea-background: #141417;
  --input-background: #000000;
  --background-message-hover: rgb(255 255 255 / 3%);
  --background-modifier-hover: rgb(255 255 255 / 6%);
  --background-modifier-active: rgb(255 255 255 / 9%);
  --background-modifier-selected: rgb(255 255 255 / 12%);
  --background-modifier-accent: rgb(255 255 255 / 8%);
  --scrollbar-auto-thumb: #202024;
  --scrollbar-thin-thumb: #202024;
  --brand-500: #8f7bff;
  --brand-560: #7d67fa;
}
`,
});
