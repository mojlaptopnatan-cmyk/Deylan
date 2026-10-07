# Themes

Deylan restyles itself with CSS themes. Themes are untrusted input: they are
CSS only, they never run code, and they never reach Node, Electron, the file
system, credentials or the network from the renderer.

## Where themes live

Settings → Themes. The **Installed** tab imports themes by file picker,
drag-and-drop or link, and lists every theme with its metadata, format
(Deylan or BetterDiscord) and compatibility. Each theme has a switch, and a menu
with Reload, Details and Remove. **Custom CSS** is an editor with line numbers,
validation, live preview, Save, Revert and Clear.

Imported files are stored in `%APPDATA%\MyAI\themes` (the **Open themes folder**
button opens it) as the original `<id>.theme.css` plus a compiled
`<id>.compiled.json`. `index.json` records the active theme and Custom CSS.

## Cascade

Each layer is a constructable stylesheet adopted by the document, so the strict
`style-src 'self'` content policy stays in place:

1. Deylan base styles (`ui/styles/*.css`, built into `dist/styles.css`)
2. the active theme: a built-in, a native import, or a translated BetterDiscord theme
3. the BetterDiscord variable adapter, for BetterDiscord themes only
4. Custom CSS

Switching is live, needs no restart, and persists.

## Native format

A native theme opts in with `@deylan-theme true` in its leading doc comment and
overrides Deylan's semantic tokens or targets the stable selectors below.

```css
/**
 * @name Ember
 * @author You
 * @version 1.0.0
 * @description Warm surfaces.
 * @deylan-theme true
 */
:root {
  --background-primary: #2a2320;
  --background-secondary: #221c1a;
  --background-tertiary: #1a1513;
  --text-normal: #f3e9e4;
  --brand-500: #ff7a59;
}
.deylan-composer { border-radius: 12px; }
```

Tokens are defined in `ui/styles/tokens.css`. Every `--deylan-base-*` value is
the fallback the semantic tokens resolve to, so a theme only needs to set what
it changes.

### Stable selectors

Use these instead of internal class names; they are kept across releases.

| Region | Selector | `data-deylan-region` |
| --- | --- | --- |
| Whole app | `.deylan-app` | `app` |
| Title bar | `.deylan-titlebar` | `titlebar` |
| App rail | `.deylan-app-rail` | `app-rail` |
| Sidebar | `.deylan-sidebar` | `sidebar` |
| Account panel | `.deylan-user-panel` | `user-panel` |
| Chat | `.deylan-chat`, `.deylan-message-list`, `.deylan-message` | `chat` |
| Composer | `.deylan-composer` | `composer` |
| Agent list | `.deylan-member-list`, `.deylan-member` | `member-list` |
| Settings | `.deylan-settings`, `.deylan-settings-nav`, `.deylan-settings-content` | `settings` |
| Overlays | `.deylan-modal`, `.deylan-context-menu`, `.deylan-tooltip`, `.deylan-toast` | |
| Message text | `.deylan-markup`, `.deylan-code` | |

## BetterDiscord compatibility

BetterDiscord themes are translated, not injected verbatim
(`core/theme-compat.mjs`):

- **Metadata.** `@name`, `@author`, `@version`, `@description`, `@website` and
  `@source` are read from the leading doc comment.
- **Variables.** Root-like selectors (`:root`, `html`, `.theme-dark`,
  `.theme-light`, `.visual-refresh`, `.theme-midnight` and similar) become
  `:root`. A generated adapter maps Discord variable names onto Deylan tokens
  with `var()` fallback chains that end at Deylan's defaults, so a theme that
  sets only a few variables still produces a complete palette. Common
  "knob" variables (`--accent`, `--background-image` and friends) and
  Discord primitive scales (`--primary-500`, `--brand-500`, …) are shimmed.
- **Selectors.** Hashed Discord classes are matched by their stable prefix
  (`.sidebar_a4d4d9` → `.deylan-sidebar`, `.chat_…` → `.deylan-chat`,
  `.channelTextArea_…` → `.deylan-composer`, `#app-mount` → `.deylan-app`, and
  so on). Rules that only target Discord-specific elements are skipped and
  listed in the theme's details.
- **Appearance.** Discord applies one of `.theme-dark`, `.theme-darker`,
  `.theme-midnight` or `.theme-light` at a time, and Deylan behaves like
  Discord's dark appearance. Rules for the other appearances are skipped, so a
  theme's light palette never overrides its dark one. A theme that only styles
  a light (or midnight) appearance uses that one.
- **Paint only.** Discord themes size and position Discord's own markup. On a
  translated rule Deylan keeps colors, backgrounds, borders, radii, shadows,
  fonts, opacity, filters and transitions, and drops layout properties such as
  `display`, `position`, `width`, `height`, `margin` and `padding`, which would
  otherwise break Deylan's different layout. Settings also hides the workspace
  behind it, so a theme that makes Settings translucent can't show the chat
  through it.
- **Compatibility.** *Compatible* means at least six tokens mapped, at least
  half the rules applied and every import resolved; otherwise *Partial*. Color
  and background themes usually land as Compatible; themes that rebuild
  Discord's layout land as Partial.

### Links

The link field accepts a BetterDiscord store page (resolved to its download
link), a direct download URL, a `.theme.css` URL, or a GitHub `blob` URL
(rewritten to `raw.githubusercontent.com`).

## Security

All network and validation work happens in the main process
(`core/themes.mjs`); the renderer only receives finished CSS text and its
content policy blocks every remote load (`connect-src 'none'`, `img-src 'self'
data:`, `font-src 'self' data:`).

- Input is rejected if it is binary, contains HTML or `<script`, has unclosed
  comments, strings or blocks, or exceeds 1.5 MB. Errors carry line numbers.
- `@import` and `url()` are resolved only over `https://`. `file:`, `http:`,
  `javascript:`, relative paths and URLs with credentials are dropped.
- Hosts must resolve to public addresses. Loopback, private, link-local, CGNAT,
  multicast and `.local`/`.internal`-style names are blocked, and every redirect
  hop is re-checked.
- Imports nest at most 4 deep and 24 in total, so recursive imports stop.
  Downloads time out after 12 seconds and are capped per file and in total.
- Images and fonts are downloaded once, type-checked and embedded as data URIs.
- The compiled theme is capped at 8 MB and 40,000 rules.
- Themes cannot reach preload APIs, IPC, API keys, tokens, environment
  variables or local files: there is no code path from CSS to any of them.

## Recovery

- Deylan marks a theme as pending when it hands it to the window and clears the
  mark once the interface confirms it rendered. If Deylan exits before that,
  the next start runs once with themes and Custom CSS off and says which one
  caused it.
- After applying a theme the window checks that the app rail, sidebar, chat and
  composer are visible. If a theme hides them, Deylan reverts to Deylan Default
  (and turns Custom CSS off), records why on the theme card, and shows a notice.
- A theme that fails to compile is never installed or activated.
- **Ctrl+Shift+Backspace** switches to Deylan Default and turns Custom CSS off
  at any time.
- A corrupt `index.json` starts Deylan with its default theme.
