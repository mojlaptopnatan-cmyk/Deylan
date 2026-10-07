# Interface design

Deylan's interface follows a familiar chat-app desktop layout: a custom title
bar, a narrow app rail, a contextual sidebar, the main workspace and a member
list for agents. It uses Deylan's own branding and icons.

## Analysis that shaped the redesign

The 0.4 renderer was one large `ui/App.jsx` with a single stylesheet and
hardcoded colors. Navigation between projects, chats, Auto Mode runs and
connections was spread across modal panels, and agent status was only visible
inside a run. The redesign keeps every service call and feature and changes how
they are presented:

- Projects are app-rail entries; chats, integrations and project MCP live in
  the project's sidebar.
- Auto Mode runs have their own Agents area, and every chat shows its agents in
  the member list, with the Director visually distinct.
- Model, effort, Auto Mode and Auto Approve sit in the composer toolbar.
- Settings is a full-screen layer with grouped navigation, including Themes.

## Structure

```
ui/
  App.jsx              workspace state, navigation, theme application
  AppContext.js        shared context
  layout/              TitleBar, AppRail, Sidebar
  chat/                ChatView, Messages, Composer
  views/               AgentsView, ConnectionsView
  settings/            SettingsLayer and one file per section
  dialogs/             new project, rename chat, action approval
  components/          reusable primitives (below)
  theme/engine.js      adopts theme layers, self-check, Custom CSS preview
  styles/              tokens, base, components, layout, chat, settings
```

## Tokens

`ui/styles/tokens.css` defines every color, radius, shadow and layout size.
Components reference semantic tokens only (`--background-primary`,
`--text-muted`, `--interactive-hover`, `--status-danger`, …); raw values exist
only as `--deylan-base-*` defaults. Themes override the semantic tokens, so a
single variable change propagates everywhere. Translucent panels use
`color-mix()` with `--panel-opacity`, which background-image themes lower.

## Components

| Component | File |
| --- | --- |
| Button, IconButton | `components/Button.jsx` |
| Tooltip | `components/Tooltip.jsx` |
| Menu, context menu | `components/Menu.jsx` |
| Select (listbox) | `components/Select.jsx` |
| Switch, Slider, Field, TextInput, TextArea, NativeSelect, Tabs | `components/Controls.jsx` |
| Badge, Progress, Notice, EmptyState, Presence, Avatar | `components/Display.jsx` |
| ScrollArea, RailItem, SidebarItem, SettingsRow, ComposerControl | `components/Navigation.jsx` |
| Modal, confirm dialog, focus trap | `components/Modal.jsx` |
| Toasts | `components/Toasts.jsx` |
| Model and effort selectors | `components/ModelControls.jsx` |

All overlays position with `components/floating.js`, close on Escape and
outside click, and return focus. Menus and listboxes support arrow keys and
Home/End. The shell is `inert` while a modal layer is open.

## Keyboard

| Keys | Action |
| --- | --- |
| Ctrl+N | New chat in the current project |
| Ctrl+, | Settings |
| Esc | Close the open menu, dialog or settings |
| Ctrl+Shift+Backspace | Reset to Deylan Default and turn Custom CSS off |
