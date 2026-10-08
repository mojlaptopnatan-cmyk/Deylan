# Deylan 0.10.1

A portable Windows x64 AI workspace for Roblox Studio, Blender and computer work.
Projects are ordinary folders; Git and API keys are not required. Deylan uses the
user-supplied SVG as its in-app mark and Windows executable icon.

Open **Deylan.exe** directly, without extracting a ZIP. Close an older MyAI/Deylan
instance before opening an update. Account profiles, projects and conversations
remain under `%APPDATA%\MyAI`, so renaming and moving the executable preserves them.
The reusable **Deylan Updates** folder contains the latest executable; this session
cannot directly replace an EXE on the user's Windows Desktop.

## Accounts and conversations

Choose **Settings → Accounts → Sign in with ChatGPT / Sign in with Claude**.
The app downloads and verifies the official native agents, then uses browser
sign-in. Claude may request a code in the app. Saved account profiles persist.
No provider cookies or credentials enter model context. Optional API keys are
available separately and encrypted with Windows DPAPI; subscription disconnect
never silently falls back to paid API billing. Plan access and usage limits apply.

**Gemini** connects with a Gemini API key from your Google account: choose
**Get a Gemini API key** (Google AI Studio, free tier with Google's rate limits),
paste it and choose **Connect Gemini**. The key is checked, encrypted with
Windows DPAPI and never enters model context. Gemini models then appear in the
model menu and are used by Auto and Dev Mode like the others, with tools,
images and Gemini's thinking levels.

One assistant answers questions and performs requested work in the same chat.
The model menu in the prompt bar starts with **Auto**, which reads each message
and picks both the model and the reasoning level: quick replies get a fast
model with little or no reasoning, long coding, debugging or planning requests
get the strongest available model with high reasoning, and images or project
tools restrict the choice to models that support them. Choosing a specific model
shows its reasoning levels next to it and sends exactly that model and level.

Dev Mode puts one lead on your strongest connected model. The lead sees the
whole conversation, uses every tool its permissions allow (with room for long
scripts), does the work itself, hands independent parts to teammates who work
at the same time, and checks the result with tools before answering. There are
no separate plan or review rounds. Bounds for calls and teammates are in
Settings. Model quality judgments cannot independently guarantee that a real
game works.

## Approve everything

The prompt-bar switch automatically approves **every Deylan action permission**
for the current session, including commands, installs, external paths, deletion,
desktop controls and arbitrary MCP tools. It also overrides saved Deny policies.
Enabling it releases waiting approvals; the approval dialog has the same option.
Turning it off restores existing rules without rewriting them. It starts OFF
when the app restarts. Models cannot invoke approval/settings RPCs.

Argument validation, specialist tool allowlists, private-data protections and
Windows privilege boundaries still apply. The switch controls approvals rather
than granting administrator privileges or creating missing tools. Commands and
third-party MCP servers run outside an operating-system sandbox. File edits and
deletions preserve recovery copies; known credential paths and app-private files
are excluded from ordinary file tools. Stop cancels queued approvals/requests;
a call already delivered to an application may finish, so inspect before retrying.

## Connections

Open **Settings → Connections**, then **Connect** beside Roblox Studio or Blender.
The app detects installations, running processes and common MCP configurations,
configures its own connections, launches servers, discovers their actual tools,
and verifies a live application request before reporting Connected. Existing
Claude Desktop, Claude Code, Codex, Cursor, VS Code, OpenCode and project JSON/TOML
configs can be imported without modifying the originals. Advanced sections show
actual capabilities and diagnostics. Repair restarts only the owned MCP client;
Blender also offers Repair installation.

### Roblox Studio

Uses [Roblox's built-in MCP](https://github.com/Roblox/creator-docs/blob/main/content/en-us/studio/mcp.md)
through the official `%LOCALAPPDATA%\Roblox\mcp.bat` launcher. Open Studio and enable
**Assistant → … → Manage MCP Servers → Enable Studio as MCP server** once. There
is no supported API here to turn that setting on automatically. Reconnect in Deylan.
The health check calls `list_roblox_studios` and `get_studio_state`. Multiple windows
require explicit selection; the router injects that Studio ID on each call and
rejects attempts to target a different window until the user selects it.

### Blender

Uses community [MCP for Blender](https://github.com/ahujasid/mcp-for-blender) **2.1.9**,
with the upstream addon and a standard stdio server. Install Blender and open it
once first. **Install & connect** installs the package/addon and invokes the
upstream addon-only setup, leaving other client configs untouched. If needed,
Astral UV **0.12.23** is installed into the app's private runtime from its pinned,
SHA256-verified official distribution. No proprietary Deylan plugin is created.

The upstream setup can enable the addon when Blender is closed and initialized.
If Blender is open, enable **Preferences → Add-ons → MCP for Blender**, then
**N → MCP for Blender → Start MCP Server** if needed, and reconnect. Setup does
not kill Blender or discard unsaved scenes. `get_scene_info` must succeed before
Connected is shown. Available tools determine actual operations.

### Additional MCP

**+ Add → Automatic / Local / Remote**. Automatic accepts packages, known project
URLs or MCP commands; unknown GitHub repositories need their documented launch
command rather than guessed installation. Local accepts executable, arguments,
working directory and encrypted environment. Remote supports Streamable HTTP and
legacy SSE with encrypted headers. Put authentication in headers, not endpoint URLs.
Connecting explicitly starts the specified executable/package. Generic connections
are verified by MCP initialize and tool discovery; there is no invented application
probe for arbitrary servers. Automatic MCP OAuth, sampling and elicitation are
not implemented. Missing auth produces an actionable diagnostic.

Connections are global by default; legacy project-scoped enablement remains.
The director sees actual connected inventory and gives each specialist an explicit
allowlist of necessary tools. Backend execution rejects unassigned tools even
with Approve everything active. Read-only specialists have another restriction;
arbitrary server read-only hints are not proof that an operation is harmless.
MCP secrets are encrypted and excluded from events/model tool descriptions. Local
servers do not inherit provider API keys from the app environment. Tool aliases
remain stable when a server reorders its tool list.

## Models, Auto and Dev Mode

With **Auto** selected, Deylan rates each message locally (length, code, and
words that signal complex, design or analysis work) and picks a connected model
and reasoning effort for it: quick replies go to fast models at low effort, hard
multi-file work to the strongest models at high effort. **Dev Mode** in the
composer runs a lead with teammates instead. Models that bill usage
credits, such as Fable, are locked in every model menu and skipped by Auto and
Dev Mode until you turn on usage credits for that provider in Settings → Models.
If a provider refuses a model for missing credits, Deylan locks that model too,
and Auto retries the message on the next best model.

Chats can be grouped into collapsible categories in the Home and project
sidebars. Create one from the layers button next to **Chats** or from the
project menu, then drag chats onto it or use **Move to category** in a chat's
menu.

## Appearance and themes

Deylan uses a chat-app style desktop layout: projects in the left rail, chats and
connections in the sidebar, agents in the member list. Settings → Themes imports
Deylan themes and BetterDiscord `.theme.css` files by file, drag-and-drop or link,
and has a Custom CSS editor with live preview. Deylan's window is built from
Discord's own class names, nesting, `#app-mount`, `.theme-dark`/`.theme-light`
and CSS variables, so BetterDiscord themes apply exactly as written, as they do
in Discord; class names from older Discord builds are upgraded automatically.
Themes are CSS only; they are validated and their imports, images and fonts are
downloaded and embedded by the main process, so they never run code or reach
accounts and files. If a theme hides the workspace, Deylan reverts to its
default; **Ctrl+Shift+Backspace** also resets.
See [docs/THEMES.md](docs/THEMES.md) and [docs/DESIGN.md](docs/DESIGN.md).

## Build and validation

### GitHub development

Keep this source in a private repository named `deylan`, with `main` as the
default branch. Commit source, assets and `package-lock.json`; generated builds,
dependencies, local environment files and account profiles are excluded by
`.gitignore`. Accounts and chats stay on the user's computer, outside the source.

The **Build Deylan for Windows** workflow runs on pushes to `main`, pull requests
and manual runs. It installs locked dependencies, runs the backend tests and
source checks, builds on Windows, and saves `Deylan.exe` with a SHA256 checksum
under the run's artifacts. GitHub supplies its own workflow token; no ChatGPT or
Claude credentials are needed. The workflow has read-only repository permissions.
The first hosted run must pass before its build is considered verified. The EXE
and checksum are uploaded individually without ZIP wrapping. This workflow does
not update a Desktop EXE automatically.

Node 22+ is required only to develop/build:

```
npm ci
npm run build:ui
npm run build:main
npm test
npm run check
npm run dist:portable -- --config.compression=normal
```

83 backend tests and the real React/AppService fixture harness verify approvals,
accounts, models/effort, Auto scopes, transport/session/auth behavior, discovery,
secure storage, health gating, Studio targeting and upstream setup/repair, and theme import, Discord class upgrades, network limits and recovery. Native
dialogs, provider replies and app-side health responses use controlled fixtures.
See [docs/VALIDATION.md](docs/VALIDATION.md). Windows launch, real authenticated
inference and live Studio/Blender setup remain unverified in this Linux workspace.
