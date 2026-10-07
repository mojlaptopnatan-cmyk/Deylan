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

1. Deylan base styles (`ui/styles/*.css`, built into `dist/styles.css`), all in
   the `deylan` cascade layer
2. the active theme: a built-in, a native import, or a BetterDiscord theme,
   applied as written
3. variable fixes for the theme (see *Variables* below; usually empty)
4. Custom CSS

Themes and Custom CSS are unlayered, so **any theme rule overrides Deylan's own
styles regardless of selector specificity**, the way BetterDiscord themes
override Discord's styles. Switching is live, needs no restart, and persists.

## Native format

A native theme opts in with `@deylan-theme true` in its leading doc comment. It
sets Discord's variables and can target Discord's classes (below) or the stable
Deylan selectors.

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

Defaults live in `ui/styles/tokens.css`. Token names from Deylan 0.4
(`--text-primary`, `--accent-primary`, `--surface-hover`, …) are renamed to the
Discord variables that replaced them when a native theme is imported.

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

## BetterDiscord themes work as they do in Discord

Deylan's window is built from Discord's own DOM vocabulary, so a BetterDiscord
theme is not translated: it is applied verbatim, and its selectors, variables
and layout changes land where they would in Discord.

- **Document.** `<html>` carries Discord's classes (`theme-dark` or
  `theme-light`, `visual-refresh`, `platform-win`, `app-focused`, `full-motion`,
  `mouse-mode`, …) and the app root is `<div id="app-mount">`.
- **Structure.** The interface is nested like Discord's:
  `#app-mount › appAsidePanelWrapper › notAppAsidePanel › app › bg + layers ›
  baseLayer › container › base › title bar (bar) + content › guilds (server
  list), sidebar (sidebarList, channel list, panels), page › chat (title,
  content › chatContent (messagesWrapper › scroller › scrollerInner ›
  messageListItem › message) + form › channelTextArea) + members`. Settings is a
  second `layer` holding Discord's `standardSidebarView`; menus, tooltips and
  dialogs are portalled into `layerContainer` inside `#app-mount`, and the
  workspace fades back behind Settings as Discord's base layer does.
- **Class names.** Those elements carry the current Discord build's class names
  (`.guilds__5e434`, `.sidebar__5e434`, `.chat_f75fb0`, `.message__5126c`,
  `.members_c8ffbb`, `.tooltip_c36707`, `.menu_c1e9c4`, …; 217 in total, listed
  in `core/discord-classes.mjs`), in Discord's order, so exact selectors and
  `[class*="sidebar_"]` / `[class^="chat"]` both match. Scrollers carry
  `scrollerBase`/`thin`/`auto`/`none`, buttons Discord's button classes, avatars
  `wrapper__44b0c`, code blocks `hljs`. Backgrounds sit on the same elements
  Discord paints, so making `.chat_f75fb0` transparent reveals the theme's
  background as in Discord.
- **Older themes.** Class names from earlier Discord builds (for example
  `.sidebar-1tnWFu` or `.sidebar_a4d4d9`) are upgraded to their current names
  at import, using `core/discord-class-history.json` (883 historical names,
  generated from the community change list by
  `scripts/update-discord-classes.mjs`). Pre-2023 prefix selectors such as
  `[class*="sidebar-"]` are upgraded too.
- **Variables.** Deylan's styles read Discord's CSS variables. Legacy variables
  (`--background-primary`, `--text-normal`, `--interactive-normal`,
  `--channeltextarea-background`, `--brand-500`, `--background-modifier-hover`,
  …) hold the values; visual-refresh variables (`--background-base-low`,
  `--text-default`, `--brand-experiment`, …) are defined from them and are what
  Deylan reads, so a theme may set either. Discord's palette primitives
  (`--primary-*`, `--brand-*`, `--white-500`, …), layout variables
  (`--custom-guild-list-width`, `--custom-member-list-width`,
  `--custom-message-avatar-size`) and fonts (`gg sans`, `Whitney`, `gg mono`,
  mapped to the system UI font) exist too. A theme that points a legacy
  variable at its refresh counterpart without defining the refresh one would
  create a cycle; the compiler adds the refresh variable's default in layer 3
  in that case.
- **Light themes.** Settings → Themes → **Discord appearance** switches `<html>`
  between `.theme-dark` and `.theme-light` (with Discord's light values). As in
  Discord only the matching appearance block of a theme applies; a theme that
  only styles `.theme-light` switches to light mode while it is active.
- **What does not apply.** Rules for parts of Discord that Deylan does not have
  (voice, server channel types, the emoji picker, profiles, …) have nothing to
  style, as in Discord when those parts are closed. A theme's details list how
  many of its Discord classes exist in Deylan, with examples of the rest.
- **Compatibility label.** *BetterDiscord* when every import was downloaded;
  *BetterDiscord · imports missing* when one could not be fetched (Reload tries
  again).

Themes installed by an earlier Deylan (which translated selectors) are rebuilt
from their saved source in the background on the next start.

### Links

The link field accepts a BetterDiscord store page (resolved to its download
link), a direct download URL, a `.theme.css` URL, or a GitHub `blob` URL
(rewritten to `raw.githubusercontent.com`).

## Security

All network and validation work happens in the main process
(`core/themes.mjs`); the renderer only receives finished CSS text plus the
theme's images and fonts, and its content policy blocks every remote load
(`connect-src 'none'`, `img-src 'self' data: blob:`, `font-src 'self' data:
blob:`).

- Input is rejected if it is binary, contains HTML or `<script`, has unclosed
  comments, strings or blocks, or exceeds 1.5 MB. Errors carry line numbers.
- `@import` and remote `url()` are resolved only over `https://`. `http:`,
  `javascript:`, relative paths and URLs with credentials are dropped.
- Hosts must resolve to public addresses. Loopback, private, link-local, CGNAT,
  multicast and `.local`/`.internal`-style names are blocked, and every redirect
  hop is re-checked.
- Imports nest at most 4 deep and 24 in total, so recursive imports stop.
  Stylesheets time out after 15 seconds; images and fonts after 90 seconds, at
  most 25 MB each and 55 MB per theme, so large wallpapers and GIFs work.
- Images and fonts are downloaded once and identified by their content, whatever
  the server claims. A link to an image's web page (imgur, Pinterest, Tenor, …)
  uses the page's preview image. They are stored in `themes/assets`, referenced
  from the compiled CSS as `deylan-asset:<sha256>.<ext>`, and turned into
  `blob:` URLs in the window. Short URLs matter: Chromium refuses to substitute
  very large CSS variables, so embedding a wallpaper as a `data:` URL would
  break every theme that passes its image through `--background-image`.
- Images on this computer (`C:\Users\…\wallpaper.png`, `C:/…`,
  `file:///…`) work in Custom CSS and in themes imported from a file, because
  the user wrote the path. Only files whose content is an image are read.
  Themes installed from a link cannot read local files.
- Images, fonts or imports that fail are listed on the theme card and announced
  after import or Custom CSS save, with the reason.
- The compiled theme is capped at 8 MB of CSS and 40,000 rules.
- Themes cannot reach preload APIs, IPC, API keys, tokens or environment
  variables: there is no code path from CSS to any of them.

## Recovery

- Deylan marks a theme as pending when it hands it to the window and clears the
  mark once the interface confirms it rendered. If Deylan exits before that,
  the next start runs once with themes and Custom CSS off and says which one
  caused it.
- After applying a theme the window checks that the workspace and the message
  composer (or Settings, while it is open) are visible. If a theme hides them,
  Deylan reverts to Deylan Default (and turns Custom CSS off), records why on
  the theme card, and shows a notice. The server list, sidebar and member list
  may be collapsed, moved or hidden by a theme, as in Discord.
- A theme that fails to compile is never installed or activated.
- **Ctrl+Shift+Backspace** switches to Deylan Default and turns Custom CSS off
  at any time.
- A corrupt `index.json` starts Deylan with its default theme.
