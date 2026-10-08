# Validation record

## 0.10.1 Theme surfaces, free presets and Dev Mode progress — 2026-10-08

Based on latest main `7bbdba459353be45b138f636d58f79a9c1d3c5d5`
(Claude's 0.10.0 merged with the 0.9.2/0.9.3 fixes). All 250 source
files in that snapshot were preserved; overlapping changes retain member
usage, daily limits, voices, history, reviews and task-board behavior.

- Disconnect uses Discord's outlined danger look. Check connection comes
  last in ChatGPT, Claude and Gemini account actions. Added Discord's outline
  text token, which ClearVision expects, to keep the label visible.
- Welcome, Dev Mode, preset/team, Pro and usage cards use theme card shading.
  Assets, Agents, Connections, work views and the script editor expose the
  same Discord workspace/header surfaces as chat, without an opaque page
  painted over the wallpaper. Added theme shading fallbacks for GGO's
  Deylan-specific surfaces. Custom CSS still applies last.
- Free presets equip only unlocked skills. Existing paid choices are kept
  for license changes, displayed unchecked and labeled Pro/inactive while
  locked; the director only sees usable skills in a member's capabilities.
- Dev Mode reports stages, elapsed time, each active worker's model/effort,
  response character/token counts, tool starts/results, approval waits,
  retries, errors and a bounded activity history in chat and Agents.
  Provider reasoning content is never added to this history. The wait
  indicator states when no update has arrived for 45 seconds.
- Director effort is proportional to the request, capped at High for
  coordination. A 90-second decision deadline cancels a stalled request
  and allows one visible retry. Credit-refused models are locked and
  excluded from later specialist selection in the same run. Approval,
  tool assignment, call/revision limits and final QA still apply.
- `npm test`: 207 tests, 200 passed, 7 skipped, no failures on Linux.
  The skipped cases require Windows or installed Blender/Roblox runtimes.
- `npm run build:ui`, `npm run build:main` and `npm run check` passed.
- `scripts/test-settings-themes.mjs` passed with its legacy/modern fixtures
  and upstream ClearVision v7 CSS.
- `scripts/test-run-ui.mjs` passed in actual Chromium against upstream
  ClearVision and GGO Kirito styles: button order and visible outline text,
  card/usage shading, Assets/Agents transparency, default theme restoration,
  elapsed-time and provider-wait display, response counts, history and an
  incomplete run's visible error. External wallpaper URLs were replaced
  by gradients for offline QA; app rendering and theme rules were real.
- The first Windows build caught a review-path mismatch between a stored
  project folder and canonical tool paths. Review proposals and reads now
  resolve the root with the same async realpath API as file tools. Added a
  folder-alias/junction regression covering relative keys and proposed reads.
  All 20 focused file/review/history/task-board tests passed locally.
- Live authenticated model responses and the user's Windows Studio were
  not available in this environment. Execution regression tests use real
  file tools and approvals with controlled provider fixtures.

## 0.9.3 Settings theme compatibility — 2026-10-08

Based on latest main `50858736bdc8b670abc31f50fc2249dedb204ec3`
(0.9.2, including the Windows Roblox MCP startup fix).

- Reproduced the Settings sidebar wrapper painting an opaque default background
  behind a translucent BetterDiscord scroller in actual Chromium.
- Structural Settings wrappers are transparent. The default sidebar color is
  painted on the scroller, which themes already target, and still fills the
  entire sidebar without changing its default palette.
- Settings exposes both standard and newer Discord user-settings class names
  for the sidebar, headings, active items and content. Account/model cards and
  MCP cards shown inside Settings expose Discord's card classes. MCP cards in
  the main workspace keep their previous class list.
- `scripts/test-settings-themes.mjs` passed in Chromium with older and newer
  selector fixtures: navigation/content/card transparency, live Custom CSS,
  switching sections, restoring the default, and unchanged chat styling.
- Also rendered and visually inspected upstream ClearVision v7's actual
  stylesheet and configuration with an offline gradient backdrop. Background,
  translucent cards, section labels and selected navigation were themed. Remote
  fonts/icons/wallpaper were excluded from this offline check.
- All 29 theme/Discord DOM/store tests and the JavaScript check passed.
- The broad all-feature UI harness was stopped after the headless graphics
  runtime stalled; it did not complete. The focused Settings harness above
  completed, and no full Windows GUI check on the user's PC is claimed.

## 0.9.2 Roblox MCP startup repair — 2026-10-08

Based on latest main `b7c94807a962f4c38809fd1eb3c3405481561f9d`
(Claude's 0.9.1 release). Existing features and UI are retained.

- Reproduced missing Windows CMD verbatim quoting and loss of launcher stderr
  in new regression tests before changing the implementation.
- MCP CMD commands now use CMD command-string quoting without Node argv
  backslash escaping, including the official Roblox batch launcher.
- Connect refreshes the installed official launcher, preserving the saved
  server ID, selected Studio, project references and connection settings.
- Failed startup reports the exit code and bounded stderr after stream drainage;
  failed startup no longer schedules blind retries. Integration reconnection
  repeats live application health checks.
- Added a Windows-only actual batch-process test under a path with spaces,
  an ampersand and Unicode. It verifies the original escaping fails, the new
  launch reaches initialize/tool discovery/live state, and a stale saved
  launcher is repaired by ordinary Connect.
- Local verification: 194 tests, 188 passed, six platform/environment skips,
  no failures; JavaScript check and renderer/main builds passed.
- A real connection to the user's Roblox Studio is still a user-side check;
  this environment cannot operate their Windows desktop.

## Earlier validation — 2026-10-07

This is an implemented first build. It is not a fully validated Windows release.

## Passed

- 38 Node tests: project/history persistence; encrypted vault adapter and refusal
  without protection; approvals/denial/session/project scopes; cancellation;
  recovery copies; exact-match edits; non-overwriting moves; deletion boundaries;
  symlink escapes; credential/private data blocking; text index exclusions;
  conversation compaction; process timeout; configurable routing; authenticated
  local bridge and place checking; bridge cancellation; owned-server lifecycle;
  real stdio MCP fixture handshake/pagination/calls/reconnection; agent editing
  a real fixture file after approval; Chat mode blocking actions; stopped-run
  history repair; bounded second-provider review; RPC/settings validation;
  embedding cache/vector lookup; semantic read-denial enforcement; tool argument
  validation before approval.
- Real OpenAI/Anthropic HTTP protocol adapters exercised against localhost mock
  endpoints, including headers, tool shapes/results, reasoning-item replay,
  pagination, provider error redaction, and invalid argument handling.
- Built React bundle and source syntax checks.
- Chromium browser UI test with the real React interface and AppService:
  new project; both API accounts; discovered models; chat; Agent denial/approval;
  real fixture-file creation; command rules; MCP fixture discovery; Blender
  addon export; persisted history after reload. Native dialogs, crypto adapter,
  and provider responses in this UI harness were controlled test fixtures.
- Python addon syntax compilation.
- Windows x64 Electron packaging and portable executable compilation completed.

The native Electron startup/IPC smoke now passes under a Linux virtual display:
actual desktop window shown, sandboxed preload/IPC working, unknown operations
rejected, and projects/chats persisted. The prior startup entry used top-level
await on app.whenReady(), which held ESM evaluation open while Electron waited
for evaluation to finish before emitting ready. Version 0.1.1 uses a synchronous
bootstrap and schedules initialization after ready, without blocking evaluation.
Startup stages and failures are recorded in the app's startup.log.

This is a Linux native test, not a genuine Windows launch test.

## Not established by those tests

- A successful launch of the delivered executable on genuine Windows hardware.
- Actual Windows DPAPI credential roundtrip or SendInput/PowerShell automation.
- Successful calls to paid OpenAI/Anthropic endpoints with a real account.
- Roblox plugin behavior inside an actual Roblox Studio session, including
  Studio plugin permission prompts, undo, and source/property mutation.
- Blender addon registration, bpy edits, undo, or renders inside actual Blender.
- End-to-end in-game equip testing, Play/Stop, or character navigation.
- Code signing: the executable is unsigned.

The packaged installer target was attempted on Linux and required Wine to
generate its uninstaller. It was not completed. The delivered portable target
compiled successfully and requires no installation/extraction by the user.

These limitations are explicit rather than represented as working demo results.
The application reports missing accounts, unsupported tools, disconnected
integrations, approval denial, timeouts, and provider errors in the conversation.

## Version 0.1.2 startup revision — 2026-10-07

- Main process bundled as CommonJS; bootstrap uses synchronous require and no
  runtime ESM loading.
- Software rendering enabled before Electron readiness. Native window is shown
  before workspace/bridge initialization. Startup errors and a 30-second startup
  watchdog use built-in native error dialogs.
- Chromium runtime/instance lock moved beneath the existing app data directory
  to avoid an older background-only build holding the new app's instance lock.
- The 28 backend tests and syntax checks passed after the startup revision.
- Genuine Windows EXE launch and Windows graphics/crypto remain unverified here.

- Version 0.1.2 packaged app.asar passed the native Electron window/IPC test on
  Linux, including an explicit check that the window is visible. Project/chat
  persistence and rejection of unknown renderer operations passed.

## Version 0.2.0 account connection validation

- Additional backend tests cover profile isolation and credential/environment
  filtering; pinned package-integrity checks; safe exact-member extraction;
  ChatGPT browser login, model discovery, inference, and logout protocol fixtures;
  refusal to fall back to API billing after subscription disconnect;
  Claude image input and disabled tools/settings; code entry and cancellation;
  account RPC/model routing; and large stdin prompts without a shell.
- React UI: ChatGPT browser sign-in and Claude code sign-in through real backend
  with controlled agent fixtures; disconnect; both optional API connections;
  project/chat/agent approval and denial; file creation; MCP; history reload.
  One optional screenshot capture timed out; functional UI checks passed.
- Actual official Linux binaries: Codex 0.160.1 initialize/account/model RPC,
  environment-free read-only thread creation, browser login URL and cancellation;
  Claude Code 2.1.292 account status, actual browser URL generation/cancellation,
  and subscription-compatible streaming-input/structured-output flags accepted.
  No real account signed in and no paid model request was performed.
- Real Electron native window and sandboxed IPC smoke passed on Linux.
- Windows native package SHA-512 integrity and expected executable members
  verified; Windows packaging completed for version 0.2.0.

Actual Windows execution, browser OAuth completion with a real account, provider
refresh-token rotation, and signed-in subscription model replies remain
unverified here. The app exposes connection errors and a Check connection
button; these tests do not establish those account-authorized behaviors.

## Version 0.2.1 UI and saved-account restoration

- Neutral dark interface and cohesive sidebar/settings styles; existing model,
  Chat/Agent and AUTO TEAM controls moved into the composer. No new product functions.
- Composer model choices and settings default choices use compact styled menus.
  Real React/AppService tests cover selection, keyboard navigation and Escape
  focus return, a long model list with a scroll area, and bounds at 900x640.
  Existing chat, agent approvals, file, MCP and history workflows still pass.
- Native Electron window/IPC passes on Linux. Actual UI and model menu screenshots
  were captured from the native app. The built Windows app.asar is also checked
  using Linux Electron; that does not establish execution of the Windows EXE.
- Fresh service instances restore both official-agent account profiles using
  protocol fixtures, retain model defaults and can send through the restored
  ChatGPT fixture without another browser login. Explicit API selection is retained.
- Saved credentials stay in the existing application-data directory, independent
  of EXE location. Real accounts were not accessed from this environment.
- The reusable MyAI Updates folder stores MyAI.exe. It is a ChatGPT folder;
  this session has no access to the user's Windows Desktop and cannot replace
  the existing Desktop EXE or automatically sync future updates there.

## Version 0.3.0 reasoning and orchestration

- 49 backend tests pass. Saved-account restoration and catalog initialization
  settle before service shutdown; closing cannot leave a background catalog write
  racing profile removal. Manual requests retain exact model and supported effort;
  preferences persist at provider, project and chat scope. API fixtures verify
  OpenAI reasoning payloads, Claude adaptive output effort and legacy thinking
  budgets. Native protocol fixtures verify Codex turn effort and Claude CLI flags.
- Capability discovery reads Codex model metadata and Claude's initialization
  control response. Unknown support stays at Default. Workload ratings are
  estimates; uncertain context limits remain unspecified.
- Auto uses structured dynamic planning and an acyclic task graph, shared
  architecture and relevant dependency results. Model ranking uses capability
  metadata. Parallel specialist inference retains serialized existing tools
  and approvals. Each specialist is reviewed before its consumers run.
- Fixture scenarios write actual files, reject/revise a weak result, wait for
  QA dependencies, switch models, split a failed task and rerun downstream work
  after a final-review failure. Cancellation, denied actions, global call and
  revision limits remain incomplete rather than receiving a false completion.
- React/AppService tests cover compact supported effort choices, saved defaults,
  Auto progress, project/chat history and existing approval/denial workflows.
  Provider responses, native dialogs and the encrypted vault adapter are fixtures.
- Official Codex and Claude Linux binaries initialize and discover models;
  Claude high-effort CLI flags are accepted. No real account was signed in and
  no paid inference was performed.
- Native Electron and Windows app.asar smoke checks use Linux Electron, showing
  an actual visible window and verifying sandboxed IPC and persistence.
  Screenshots of Auto Team use the fixture-backed React test, not real inference.

Windows executable execution, authenticated inference, administrator effort
restrictions and actual Roblox/Blender runtime work remain unverified. A director
review is a model judgment, not an independent guarantee of correctness. The
call limit counts MyAI provider requests, not provider-internal turns or billing.
The existing MyAI Updates/MyAI.exe is replaced in place; no Windows Desktop
automation or automatic download sync is established.

## Version 0.3.1 unified assistant

The Chat/Agent toggle is removed. Every conversation can answer questions and
use the existing tool loop when work requires it. Old mode fields are removed
from saved chats, preserving history, model choices, effort and account profiles.
The assistant is instructed to answer questions directly and make changes only
when requested; backend approvals remain enforced independently of that prompt.

50 backend tests pass, including an answer and approved real-file edit in the
same conversation without changing mode, legacy history migration, denial and
cancellation. The React UI verifies no Chat/Agent buttons and transitions from
an answer to a denied write and an approved write without switching modes.
The current environment blocks X11 sockets, so the new native Electron smoke
could not complete. Earlier 0.3.0 native startup checks passed on Linux; startup
code is unchanged in 0.3.1. Packaged version and final bundled code are inspected.
Current UI screenshots come from the real React/AppService browser harness.
Actual Windows launch and authenticated inference remain unverified.

## Deylan 0.4.0: branding, approvals and standard MCP

62 backend tests pass. The SVG supplied by the user is copied unchanged into
assets and used in the renderer, with a 1024px raster and multi-size Windows ICO
for the native window/executable. Branding is Deylan while the existing MyAI
profile directory is retained, including subscription profiles and project data.

Approval tests exercise every category, Deny rules, pending requests, cancellation,
turning the switch off and resetting it on a new session. No model tool can set
approval mode. An unassigned specialist write is rejected even with the mode ON.

MCP tests exercise real stdio, HTTP sessions, SSE endpoint events and headers,
auth errors, JSON/TOML discovery, source-config preservation, encryption and
redaction. App fixtures verify detection, health gating, multiple Studio windows,
per-call IDs, stable tool aliases, owned-client repair and pinned upstream Blender
addon-only setup. Live capabilities are discovered, rather than fabricated.

The real React/AppService fixture harness checks Deylan branding/title and SVG,
account sign-in/logout, saved defaults, model/effort menus and long-list bounds,
Auto Team, unified answers/actions, denial/approval, automatically approved writes,
standard Connections, additional local MCP and reloaded history. Provider/native
replies are controlled fixtures. Current screenshots show this real renderer.

Windows execution, live application response formats, Blender installation and
account-authorized inference remain unverified here. App-side enable steps are
shown when upstream installation cannot enable them automatically. MCP OAuth,
sampling and elicitation are not implemented. Historical custom plugins are no
longer shipped or used; unrelated user files are not deleted.

## Deylan 0.4.1: initial GitHub Windows runner fixes

The first actual Windows run installed dependencies and ran all 62 backend tests.
It found seven failures: long/short Windows path aliases caused unnecessary
outside-project approvals, a symlink assertion compared lexical paths, the
Blender fixture counted Windows process discovery as an installation, and three
account tests removed a workspace before its owned agent finished exiting.

The patch canonicalizes both project/private roots, awaits owned-agent closure
during subscription/service shutdown, and corrects the platform-specific
fixture assertions. Two regressions cover alias boundaries and delayed shutdown.
The Windows workflow is rerun against this patch; its result must be inspected
before treating the Windows build as passing. App launch and real signed-in
inference remain separate from build/test validation.

## Deylan 0.4.1: BetterDiscord themes as in Discord

Deylan now renders Discord's DOM vocabulary (217 current class names, Discord's
nesting, `#app-mount`, `.theme-dark`/`.theme-light`, Discord's CSS variables and
layout variables) with its base styles in a cascade layer, and applies
BetterDiscord themes verbatim, upgrading 883 historical class names.

Node tests cover verbatim output, class upgrades in every selector form
(classes, `[class*=]`/`[class^=]` prefixes, nesting, `:not()`), variable-cycle
fixes, native token renames, rebuilding themes compiled by the previous
translator, appearance mode persistence, that every listed Discord class is
rendered by the interface, and that `tokens.css` matches the variable table. The
React/AppService UI harness imports a fixture theme and checks a 2024 class name,
an `#app-mount` descendant selector, a single-class rule overriding Deylan's own
styles, `--custom-guild-list-width`, variable propagation to `.chat_f75fb0`,
the layer container inside `#app-mount`, and the Light/Dark switch.

The published SoftX, Frosted Glass, ClearVision v7, Catppuccin Mocha and
Midnight themes were also rendered in the real interface (Chromium) with their
imports served from their GitHub sources; all applied without errors or safety
reverts, including Frosted Glass's translucent settings layer and menus and
Midnight's floating-panel layout. Remote images blocked in this workspace were
replaced by a local test image. Windows rendering remains to be checked on the
Windows build.
