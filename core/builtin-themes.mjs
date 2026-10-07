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
  --message-hover: rgb(6 6 7 / 3%);
  --surface-hover: rgb(116 127 141 / 16%);
  --surface-active: rgb(116 127 141 / 24%);
  --surface-selected: rgb(116 127 141 / 30%);
  --text-primary: #313338;
  --text-secondary: #4e5058;
  --text-muted: #5c5e66;
  --header-primary: #060607;
  --header-secondary: #4e5058;
  --text-link: #0068e0;
  --interactive-normal: #4e5058;
  --interactive-hover: #313338;
  --interactive-active: #060607;
  --interactive-muted: #c4c9ce;
  --border-subtle: rgb(116 127 141 / 24%);
  --border-strong: rgb(116 127 141 / 40%);
  --accent-primary: #6347f5;
  --accent-hover: #5236e0;
  --scrollbar-thumb: #c4c9ce;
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
  --message-hover: rgb(255 255 255 / 3%);
  --surface-hover: rgb(255 255 255 / 6%);
  --surface-active: rgb(255 255 255 / 9%);
  --surface-selected: rgb(255 255 255 / 12%);
  --border-subtle: rgb(255 255 255 / 8%);
  --scrollbar-thumb: #202024;
  --accent-primary: #8f7bff;
  --accent-hover: #7d67fa;
}
`,
});
