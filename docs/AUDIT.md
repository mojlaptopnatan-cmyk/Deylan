# Deylan audit and optimization — 2026-10-08

**Dev Mode freeze follow-up:** the original two-second activity fixture missed a non-terminating Markdown parser and repeated credential reads/decryption for every event string. Both are now fixed, with worker regressions and a 75-second native Electron orchestration acceptance test. See [Dev Mode freeze evidence](DEV-MODE-FREEZE.md) and [native interaction samples](dev-mode-responsiveness.json). The earlier audit did not establish that sustained Dev Mode was responsive.

## Reference and scope

Repository: `mojlaptopnatan-cmyk/Deylan`. Review branch: `codex/deylan-audit-20261008`.

The requested reference, `b76e21a0b116c975fd72093c1716e2818a81a511`, had been superseded by `11a9ff1fcf5996990378ae87343b4668af6da350` on main. The latter is this audit's baseline. Its existing asynchronous persistence, external image storage, message memoization and hook fixes were retained. Main was checked again before publication.

All 265 baseline files were retrieved through the GitHub connection and verified against their Git blob hashes. Work used a separate checkout, outside the read-only ChatGPT project mirror. No installed application, real workspace, credentials, release or main branch was modified.

[File inventory](audit-coverage.csv) records every baseline source, configuration, test, build, document and asset file, plus new implementation files. Generated bundles, package output, installed dependencies and temporary fixtures are excluded. Coverage labels distinguish focused code review from inventory and subsystem regression coverage. **This is not a claim of exhaustive line-by-line verification of every file or every possible application state.**

## Architecture and lifecycle

| Path | Responsibility and audit observations |
| --- | --- |
| `app/bootstrap.cjs`, `app/main.mjs`, `app/preload.cjs` | Synchronous bundled Electron startup, watchdog, trusted-frame IPC, isolated renderer, crash recovery and shutdown. Background chat/stream events are already coalesced in main. |
| `core/service.mjs` | Validated operations, startup restoration, scheduler/sync/accounts/connections, public state and event redaction. Shutdown now waits for agent completion and active folder sync before its final write. |
| `core/store.mjs`, `core/vault.mjs`, `core/backup.mjs` | Workspace JSON with atomic replacement, external images, OS-encrypted secrets and separate backups. Storage version remains 1. Credentials are not copied into renderer fixtures or reports. |
| `ui/App.jsx`, `ui/lib/*` | Workspace snapshots, navigation, events and streaming subscriptions. A single snapshot request runs at a time; events arriving during it are replayed before commit. Activity subscriptions are scoped to chats. |
| `ui/chat/*` | Search, composition, message history, editing, versions, retries and undo. At most 200 historical messages mount at once, with earlier/later/latest controls and search-directed page selection. |
| `core/providers.mjs`, `core/subscriptions.mjs`, `core/models.mjs` | API and official-agent authentication, catalogs, effort selection, provider errors and account-method separation. API/subscription routing and reasoning settings are preserved. |
| `core/agent.mjs`, `core/orchestrator.mjs` | Auto selection and Dev Mode lead/delegation, call/step budgets, truncation handling, credit fallback, cancellation and completion states. Independent provider requests remain concurrent; shared action execution remains serialized. |
| `core/connections.mjs`, `core/mcp.mjs` | Discovery, per-server starts, transport callbacks, owned processes and integration health checks. Handshake success alone does not establish Roblox/Blender readiness. |
| Permissions, tools, work, assets and integrations | Existing backend permission gates, canonical filesystem paths, recovery copies, review/task rules and scoped MCP tools remain in place. Existing regression suites exercise their boundaries. |
| Themes, settings and account UI | Discord classes and theme layers retained. Native Daylight now selects light appearance. Fixture UI harnesses cover account controls, model/effort selection, permission settings and theme recovery. |

API requests already use bounded abortable fetches; native-agent requests have deadlines; Dev Mode has call/step limits and a reserved completion budget. Tests cover parallel delegation, failed teammates, output truncation, budget exhaustion, approval cancellation, credit fallback and incomplete completion. The queue fix affects waiting cancellation only, leaving authorization and execution order intact.

No IPC method or stored format was added. The renderer, service, allowlist and fixture bridge retain their existing contract.

## Confirmed findings and changes

Priorities reflect impact and reproduction evidence, not a claim that every issue is security-related.

| Priority | Defect / root cause | Change and evidence |
| --- | --- | --- |
| High | A failed save cleared dirty state and could disappear from exit flushing. | Preserve dirty/exit registration, expose an actionable error, retry failed background writes, reset error state only after success. Injected failure/retry tests. |
| High | An asynchronous rename could land after a newer explicit flush. | Write asynchronously, then check generation and perform the short rename synchronously. Deterministic overlapping-write regression verifies the newer workspace survives. |
| High | Shutdown flushed before cancelled provider work finished updating messages; folder sync could also finish afterward. | Track agent task promises, abort and await them, and await existing sync before final flush. Delayed-cleanup regressions verify disk contents. |
| High | Multiple MCP starts could create duplicate clients; stale initialization or notification work could restore disconnected state. | Per-server startup deduplication, lifecycle generations, guarded callbacks/pagination, stale-client cleanup and repeated integration health checks. Concurrent-start, disconnect-during-init, stale-notification and replacement-pagination regressions. |
| High | Context compaction repeatedly serialized progressively shorter histories, producing quadratic work. | Count normalized message lengths once and remove complete turns using accumulated lengths. Equivalence tests cover summaries, boundaries, Unicode, versions and tool captures. No context limit or reasoning allowance changed. |
| Medium | Snapshot refreshes overlapped; an older snapshot could overwrite events received during its request. | Single-flight refresh with one trailing refresh for a burst and event replay. Tests cover ordering, failure recovery and disposed commits. |
| Medium | Message equality used an incomplete length-based signature, hiding changes to nested results, images, calls or tokens. | Compare all JSON fields while retaining identical message references. Equal-length nested changes are regression-tested. |
| Medium | Full histories mounted thousands of rows; activity changed root context on each update. | Bounded 200-message pages, independent per-chat live subscriptions and primitive activity subscriptions. Search mounts its target; reading older history suppresses automatic scrolling. Offline browser measurements below. |
| Medium | A cancelled queued action waited for the active action to finish. | Abort-aware queue wait settles immediately without executing cancelled work or releasing later work ahead of the active action. Serialization regression. |
| Medium | Missing image files were replaced with empty strings on load and lost their recovery reference on the next save. | Retain missing-image references. Round-trip regression. |
| Medium | Built-in Daylight discarded appearance information and retained the dark root class. | Preserve compiled metadata and light color-scheme intent. Backend and real-renderer tests. |
| Low | NDJSON readers retained their response lock on completion, early return or failure. | Release the reader in `finally`; tests cover all three paths. |
| Validation | Electron harness assumed a Unix executable; UI optional toast clicks could wait forever; crash recovery assertion could race reload; Dev Mode elapsed-text assertion could precede painting during the Settings transition. | Windows executable selection, bounded optional clicks and waits for restored/painted content. Assertions were retained. A short-history pagination label exposed by existing list CSS was also removed. |

Dependency pins were updated to `@modelcontextprotocol/sdk@1.32.1` and `smol-toml@1.9.0`, with lockfile updates and no new dependency. The original audit reported 10 findings (2 high, 8 moderate); the final audit reports 8 moderate, 0 high, 0 critical. The remaining chain is `sprintf-js` → `roarr` → `global-agent` → Electron/build tooling. It is build-time exposure; those packages are excluded from the distributed app by the existing bundle configuration. No forced downgrade of the packaging toolchain was used.

Primary advisory references: [TOML parser complexity](https://github.com/advisories/GHSA-r4xh-jqrq-34v2), [MCP SDK OAuth issue](https://github.com/advisories/GHSA-6qxp-vccf-f47h). Deylan does not enable the affected SDK OAuth workflow, so the SDK update is defense in depth rather than evidence of an exploited application vulnerability.

## Measurements

[All recorded samples](audit-metrics.json) include the initial idle-renderer pass and the repeated pass with bounded concurrent activity. Values below are medians of three trials; brackets show minimum–maximum. All times are milliseconds.

Environment: Windows 11 build 26200, AMD Ryzen 7 7800X3D (16 logical processors), Node 24.19, Electron 44.5.1 and installed Microsoft Edge. Fresh temporary profiles, fixed viewport 1280×860, deterministic messages, no network inference. Baseline source and candidate used the same installed dependency tree after the two dependency updates; this isolates source behavior but is **not an exact old-lockfile binary comparison**. Runs were sequential on one workstation, not randomized laboratory trials.

### Renderer, repeated scenario

| Messages | Load baseline → candidate | Open Settings baseline → candidate | Settings during activity baseline → candidate |
| --- | --- | --- | --- |
| 100 | 187 [184–240] → 213 [205–222] | 117 [109–138] → 125 [122–127] | 339 [239–358] → 317 [229–320] |
| 1,000 | 384 [380–412] → 231 [222–232] | 423 [418–431] → 136 [135–137] | 1,231 [1,220–1,281] → 332 [330–333] |
| 10,000 | 2,427 [2,397–2,435] → 593 [559–624] | 8,620 [8,567–8,786] → 131 [131–139] | 7,165 [7,144–7,255] → 334 [333–341] |

The activity fixture emits streams and activity for one visible and three background chat IDs every 20 ms, bounded to two seconds. Background IDs test subscription isolation; this does not simulate provider compute or remote application work. Settings timings include automation/actionability overhead and are not pure React commit timings. An initial unbounded baseline stress run stalled and was terminated; it is excluded from the reported comparison.

At 10,000 messages, mounted historical rows fall from 10,000 to 200. The initial idle scroll fixture's median sampled animation-frame p95 falls from 50.9 to 2.9 ms. In the bounded-activity scenario it is 46.9 to 2.9 ms, though activity may finish before all scroll samples. Headless animation timing is **not a display FPS measurement**. Renderer errors were absent in these fixtures.

Full-state transfer remains approximately 4.02 MB at 10,000 messages (4,020,241 baseline; 4,020,636 candidate). The small increase is retained theme metadata. This change reduces DOM work and refresh frequency, not the full-state protocol's payload size. Small conversations do not demonstrate a reliable loading improvement.

### Core preparation and persistence

| Messages | Context preparation baseline → candidate | Candidate serialization | Candidate async disk write | Candidate synchronous flush |
| --- | --- | --- | --- | --- |
| 100 | 0.049 → 0.038 | 0.072 | 3.26 | 0.65 |
| 1,000 | 127.8 → 0.96 | 0.63 | 0.96 | 1.44 |
| 10,000 | 9,309 [9,308–9,563] → 6.55 [5.75–10.28] | 5.60 [5.23–5.66] | 3.17 [3.16–3.29] | 8.32 [8.32–8.53] |

This core fixture uses a different deterministic message body from the renderer fixture. Both implementations retain the same 122 messages at 10,000; comprehensive equivalence is checked separately in tests. Async disk elapsed time is not main-thread blocking time. Serialization and explicit flush are synchronous. The existing adaptive save schedule was retained; no worker/storage migration is justified by these small text-only write costs. Image-heavy serialization, antivirus interference and slow disks still need their own measurements.

### Native Windows empty-profile startup and idle

| Metric | Baseline | Candidate |
| --- | --- | --- |
| Startup median (range), ms | 483 (463–514) | 457 (455–467) |
| Summed process working set, MiB range | 365.7–367.6 | 365.8–368.7 |
| Summed Electron-reported idle CPU percentage range | 0.0250–0.0265 | 0.0250–0.0255 |
| Main event-loop p99, ms range | 16.06–16.15 | 16.06–16.14 |

These three short idle samples show no meaningful CPU, memory or event-loop improvement. The small startup difference is not enough to promise a general startup speedup. Native samples preceded the final narrow reader/sync cleanup and extra regressions; the final native smoke test verifies behavior, not a second performance claim.

## Verification

- Baseline backend: 215 tests, 209 passed, 6 skipped, 0 failed.
- Final backend after Dev Mode follow-up: 236 tests, 230 passed, 6 skipped, 0 failed.
- Source checks after follow-up: 165 JavaScript files passed; renderer content policy present. Renderer modules also compile in the UI build.
- UI and main bundles build successfully. Windows x64 portable packaging succeeds with existing unsigned configuration and `--publish never`.
- Full UI fixture harness covers provider/account controls, model and effort selection, Auto/Dev channels, edit/retry/branch/undo, search, permissions, tasks, members, backups, voice settings and themes.
- Added real-renderer harness covers 10,000-message pagination, historical search navigation, edit controls, older-page scroll preservation, Daylight and chat switching.
- The follow-up native harness keeps three real orchestrator teammates active, exercises encrypted-vault redaction and IPC, displays malformed provider Markdown after 30 seconds, and repeatedly opens Settings and run details for 75 seconds before stopping. Provider responses are controlled fixtures.
- Existing settings/theme and Dev Mode harnesses pass, including elapsed time, provider waiting, response counts, incomplete runs, pinned stats, history and themed channels. Windows Electron smoke passes renderer crash recovery and background error handling.
- Six optional backend skips: real Blender Python; real Gemini CLI; four Luau-dependent kit/library/marketplace/Studio-model checks. Their runtimes were unavailable. Ordinary mocked integration tests pass.

To reproduce, install the lockfile with `npm ci`, then run `npm test`, `npm run check`, `npm run build:ui`, `npm run build:main`, and `npm run dist:portable -- --config.compression=normal`. For browser harnesses, provide Playwright through `MYAI_TEST_MODULES` and a browser executable through `MYAI_BROWSER_EXE`, then run `scripts/test-ui.mjs`, `scripts/test-audit-ui.mjs`, `scripts/test-settings-themes.mjs`, `scripts/test-run-ui.mjs` and `scripts/test-electron.mjs`. Benchmarks use `scripts/benchmark-audit.mjs`, `scripts/benchmark-core.mjs` and `scripts/benchmark-desktop.mjs`; `DEYLAN_BENCH_OUTPUT` selects a JSON result path. Run baseline and candidate separately under identical conditions.

## Remaining limitations and follow-up

1. Live authenticated inference, real Studio/Blender health cycles, microphone hardware, accessibility assistive technology and packaged-app first launch have not been verified. The portable executable was built, not installed or launched against user data.
2. The eight moderate build-chain advisories remain. Recheck upstream fixes before release; do not treat `npm audit` exit 1 as a clean dependency audit.
3. Full workspace snapshots and image hydration still scale with stored history. Bounded rendering does not bound IPC memory, image memory, backup compression or every Dev Mode feed. Measure realistic image-heavy workspaces before a incremental-state protocol or persistence redesign.
4. Snapshots replay events received during the request, but the protocol has no global monotonic revision. Cross-window/reconnect ordering and delayed main-process background-event replay deserve a separate fixture before introducing a schema change.
5. A permanently unwritable disk still prevents saving. Dirty state, an actionable toast and an exit retry help recovery; they cannot guarantee persistence after forced process termination. Failed-write temporary-file cleanup and recovery UX can be improved separately.
6. Two exploratory settings/theme runs failed an immediate background-color assertion during navigation; subsequent runs passed. The transient rendering/timing cause was not established. Retain this as an unconfirmed flake rather than remove the assertion or claim the issue solved.
7. No claim is made that every settings combination, mid-run project/model switch, large team history or external-process failure was exhaustively tested. The inventory provides the precise coverage boundary. Product behavior beyond the controlled fixtures still needs release acceptance testing.

No merge, release publication, automatic updater change, installed-app replacement or storage migration is included.
