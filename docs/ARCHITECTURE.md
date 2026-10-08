# Implementation map

The Windows application has no public HTTP chat server or renderer dev server.
Its React bundle loads directly from the executable's packaged resources.

| Component | Role |
| --- | --- |
| `app/bootstrap.cjs` | Synchronous bundled startup entry, native startup failures, 30-second watchdog |
| `app/main.mjs` (bundled to `app/main.cjs`) | Electron lifecycle, window, native folder/export dialogs, trusted-frame IPC allowlist |
| `app/preload.cjs` | Minimal isolated renderer bridge; Node is disabled in the renderer |
| `ui/App.jsx` | Workspace state and navigation; see [DESIGN.md](DESIGN.md) for the component layout |
| `ui/theme/engine.js` | Adopts theme layers as constructable stylesheets, renderer self-check, Custom CSS preview |
| `core/themes.mjs` | Theme storage, import, compile, download limits, startup recovery |
| `core/theme-css.mjs`, `core/theme-compat.mjs` | CSS validation/parsing; Discord class-name upgrades and variable cycle fixes |
| `core/discord-classes.mjs`, `core/discord-class-history.json`, `core/discord-variables.mjs` | Discord DOM vocabulary rendered by the UI, historical class names, variable relations |
| `core/service.mjs` | Validated app operations; API keys stay in the main process |
| `core/store.mjs` | Atomic local project/chat/settings JSON persistence |
| `core/vault.mjs` | OS encryption and secret redaction; no plaintext fallback |
| `core/providers.mjs` | OpenAI Responses and Anthropic Messages protocols; model discovery |
| `core/agent.mjs` | Bounded tool loop, cancellation, provider switching, optional independent reviewer |
| `core/permissions.mjs` | Backend decisions, scopes, abort handling, nonpersistent dangerous actions |
| `core/tools.mjs` | Filesystem boundaries, recovery, commands, network, application tools |
| `core/mcp.mjs` | Standard stdio, Streamable HTTP and SSE transports |
| `core/context.mjs` | Bounded local indexing, relevance search, conversation excerpts |
| `core/semantic.mjs` | Optional embedding-based semantic search with approval and vector cache |
| `core/process.mjs`, `core/servers.mjs` | Owned child processes, timeout/cancellation, local server lifecycle |
| `app/desktop.mjs`, `integrations/desktop-action.ps1` | Primary-display capture and Windows input |

Permissions are enforced independently of prompts. Models cannot change app
settings, approve their own requests, save provider credentials, start MCP
servers, or invoke arbitrary IPC operations. External file/tool content is
identified as untrusted in the model's system context. The renderer has a strict
content policy, no remote script loading, no Node access, and no navigation/webviews.

Dev Mode uses core/orchestrator.mjs. One lead on the strongest connected model
runs the normal agent loop with the whole conversation, every tool its member
permissions allow, a 16k-token output allowance and a `delegate` tool. Delegated
tasks run as teammates in parallel, each in its own message context with a
self-contained brief and every tool its permissions allow (read tools only for
read-only checks); their reports return to the lead as the tool result, and the
lead verifies with tools and answers. There are no JSON plans or review rounds.
Notes from the team chat are injected into the lead's next step; a reply cut
off at the output limit runs nothing and the model continues in smaller pieces.
At the call budget the lead is told to wrap up, and a run that still does not
finish ends with what was done instead of an error. Every tool still crosses
the existing permission backend, and an owned action queue serializes tools
across app runs.

core/models.mjs normalizes discovered capability metadata, validates supported
effort, and ranks connected catalog entries by workload requirements. Documented
support and estimated workload profiles are kept in core/model-profiles.json;
ratings are not benchmarks or live prices. Selected effort is sent as Codex
turn/start.effort, Claude --effort (or the documented thinking controls), OpenAI
reasoning.effort, or Anthropic output_config.effort/adaptive thinking. Native
reasoning blocks are not shown as a reasoning transcript. Teammate transcripts
are omitted from renderer state; public status exposes roles, task, model,
effort and status.

API credentials use official key authentication. No provider cookie extraction,
subscription impersonation, embedded consumer-site automation, or unofficial
authentication endpoints are present. Public provider endpoints are fixed in
production. Mock origins/crypto/native dialogs are injected only by test runners.

Official references used during implementation:

- https://developers.openai.com/api/docs/guides/function-calling
- https://platform.openai.com/docs/api-reference/models
- https://developers.openai.com/api/docs/guides/embeddings
- https://platform.claude.com/docs/en/api/overview
- https://platform.claude.com/docs/en/api/messages/create
- https://www.electronjs.org/docs/latest/api/safe-storage
- https://www.electron.build/docs/nsis/
- https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle
- https://create.roblox.com/docs/reference/engine/classes/ScriptEditorService
- https://create.roblox.com/docs/studio/plugins
- https://create.roblox.com/docs/release-notes/release-notes-659
- https://docs.blender.org/api/current/bpy.app.timers.html

The app intentionally supports legacy handshake MCP protocol versions through
2025-11-25. New discovery-only transports/protocols require a future adapter.

Subscription accounts use core/subscriptions.mjs and official native agents. core/agent-install.mjs pins and verifies packages. core/agent-rpc.mjs handles Codex JSON-RPC and rejects native action requests. Structured responses are validated and routed through the existing Agent and Permissions; no OAuth tokens cross the renderer or enter MyAI history. Account-method selection prevents silent fallback from subscription access to API billing.

Reasoning/capability references verified 2026-10-07:
- https://learn.chatgpt.com/docs/app-server
- https://developers.openai.com/api/docs/guides/reasoning
- https://code.claude.com/docs/en/model-config
- https://code.claude.com/docs/en/cli-reference
- https://platform.claude.com/docs/en/api/models
- https://platform.claude.com/docs/en/build-with-claude/effort


Deylan 0.4.0 retains the MyAI profile path. assets/icon.svg is the supplied source;
icon.png and multi-size icon.ico feed the renderer/native window/PE resources.
Connections owns discovery, registry-driven setup, live health, diagnostics and
repair. The SDK supplies remote MCP transports. Encrypted env/headers live in
Vault; standard child environments omit provider credentials. Tools creates
stable aliases, validates schemas and injects explicitly selected Studio IDs.
Member permissions produce each teammate's tool list, enforced before
execution. Permissions.autoApprove is a user-controlled in-memory flag bypassing
all policy categories while active, without rewriting persistent policy.
