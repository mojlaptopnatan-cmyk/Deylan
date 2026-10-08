# Sustained Dev Mode freeze — follow-up

The earlier audit benchmark emitted activity for only two seconds. It did not reproduce the reported complete loss of interaction after approximately 30 seconds of Dev Mode work. This follow-up fixes two independently reproduced blockers that the earlier fixtures missed. It does not claim a trace of the user's live provider session.

## Renderer hang

`parseBlocks` treated any line beginning with three backticks as a paragraph boundary. Its code-fence parser rejected lines containing a backtick in the fence's information text, such as a streamed partial line ` ```lua `partial ` or a one-line fenced fragment. The paragraph loop then consumed zero lines, and the outer loop ran forever at the same position. Because parsing runs synchronously in React rendering, the entire window stopped handling clicks.

Before the fix, isolated workers parsing three such fragments did not finish within one second and had to be terminated. Ordinary multiline code completed. The parser now consumes an unrecognized boundary as literal paragraph text, ensuring every iteration advances while preserving valid Markdown and unfinished multiline code blocks.

The regression uses a worker specifically because a timeout in the same Node thread cannot interrupt an infinite synchronous loop. It checks malformed fences, partial responses and a reachable heading after a malformed line.

## Main-process blockage as the feed grows

`Vault.publicValue` recursively called `redact` for every string in an event. Each `redact` independently reopened the encrypted credentials file and decrypted provider/MCP secrets. A `chat-updated` event containing a growing Dev Mode feed multiplied synchronous filesystem and cryptography operations, even when almost every string was unchanged. Orchestrator updates can arrive four times per second.

With three fixture provider keys and one encrypted MCP record:

| Feed entries | Before: decryptions / event | After: decryptions / event | Before sample | After sample |
| --- | --- | --- | --- | --- |
| 10 | 280 | 4 | 43.4 ms | 3.45 ms |
| 100 | 2,440 | 4 | 364.7 ms | 1.43 ms |
| 400 | 9,640 | 4 | 1,384.5 ms | 2.84 ms |

These are single local component measurements with the test AES adapter, not Windows DPAPI benchmark claims. The first sample includes warm-up effects. The structural regression asserts one credential-file read and four decryptions per event independent of feed length.

`publicValue` now creates one redactor for the entire event and walks its values with that function. Provider and MCP secrets are still removed, typed values remain typed, inputs remain unmodified, and no decrypted secrets are cached between operations. Key replacement/removal tests ensure subsequent operations observe current credentials.

## Sustained native verification

`scripts/test-dev-responsiveness.mjs` launches an isolated, sandboxed Electron window with the production renderer/preload and real `AppService`, agent loop, three parallel orchestrator teammates, Windows encrypted vault, persistence and IPC. It supplies controlled provider responses, reads only generated project files, and prepopulates 200 checkpoint entries to test a run that already contains history.

Two teammates continue working while the third reports malformed Markdown after approximately 36 seconds. The test repeatedly opens/closes Settings and run details, verifies the malformed text remains present, and stops the run through the actual UI. A renderer heartbeat detects long gaps; main-process event-loop delay is also sampled.

Recorded acceptance run:

- Duration: 75.36 seconds; 3 teammates at peak, 2 still working before Stop.
- 63 model calls, 265 feed entries and 4,048 events through native IPC.
- Settings open/close interaction: 234–367 ms, including automation and animation overhead.
- Maximum renderer heartbeat gap beyond its 50 ms interval: 72.6 ms.
- Main event-loop p99: 17.53 ms; maximum: 19.55 ms.
- Stop interaction: 255 ms; no renderer errors.

[Raw samples](dev-mode-responsiveness.json) preserve each interaction. This is a controlled native acceptance test, not live authenticated ChatGPT/Claude/Gemini inference or a claim that every possible external-provider defect is resolved.

Backend verification: 236 total tests, 230 passed, 6 optional runtime checks skipped, 0 failures. Source checks cover 165 JavaScript files. Existing full UI and Dev Mode UI harnesses are also rerun for the shared Markdown change. The Windows executable is built on GitHub Actions from the updated audit branch; main and releases are unchanged.

To repeat the native acceptance test, build the renderer, supply Playwright through `MYAI_TEST_MODULES`, and run `node scripts/test-dev-responsiveness.mjs`. The default lasts 75 seconds; `DEYLAN_DEV_STRESS_SECONDS` may increase it and must be at least 40 seconds. The temporary profile, credentials and project are deleted afterward. Test fixtures are excluded from application packaging.
