# Testing strategy
Use Vitest for unit tests and deterministic local HTTP fixtures for integration tests. Test valid/invalid YAML, CLI exit codes, timeout/cancellation, link cycles, redirects, 404/500, JS exceptions, resource failures, screenshot creation, secret redaction and escaped HTML. No external websites in mandatory CI. Verify report counts and schema. Run lint, typecheck, build, unit/integration tests and coverage. Target core coverage ≥80%; record actual results. CI runs the suite on Windows, Linux and macOS with file parallelism disabled because overlapping Chromium launches were unstable on Windows. The required `verify` check succeeds only when all three platform jobs succeed. AI adapters later require mocked providers and explicit sandbox tests.

For an installation check, use a fresh checkout and follow [installation verification](INSTALL_VERIFICATION.md). Record the commit and tool versions, and distinguish the validation-only CLI smoke check from internal diagnostics. Run Vitest files in series on Windows to avoid overlapping Chromium launches.

Playwright adapter integration tests use only ephemeral HTTP servers bound to `127.0.0.1` and Chromium headless shell. They cover same-origin redirects, blocked cross-origin redirects and POST requests, page limits, cancellation and timeout. CI installs the matching browser after `npm ci`.

HTTP/link diagnostics use a local fixture with 200, 404 and 500 responses plus a link cycle. Unit tests cover page budgets, unsupported and cross-origin links, session cleanup and generic navigation errors. No mandatory test contacts an external site.

JavaScript and resource diagnostics use only a local fixture with an uncaught script exception, a 404 stylesheet, a network-failed image and an intentionally blocked external image. Tests verify that failures are captured once, policy blocks are excluded, and raw exception text and resource query strings are omitted from observations.

Evidence tests create temporary project roots and use a loopback fixture. Two failures with equivalent geometry but different content and colors must produce identical layout PNGs. Tests check manifest and log correlation, sensitive fields, path traversal, linked directories, collisions and evidence error propagation. Verify exclusion with `git check-ignore .autoqa/runs/example/manifest.json` and confirm `git ls-files .autoqa` is empty.

Offline report tests open a temporary HTML file in an offline Chromium context and compare the DOM totals with parsed JSON and independent counts for every check status. They verify escaped markup, no external requests, empty runs and rejection of unsafe layout filenames. The local evidence fixture also checks both files against the manifest and tests redaction.

The committed synthetic example is checked against a fresh render of its source summary, allowing LF or CRLF line endings from Git checkout. Its JSON counts are checked independently and its HTML contains no network URL. Regenerate the example after reporter changes so the public files stay in sync.

## Integration and coverage

Run `npm run coverage:core` after installing the matching Chromium shell. This runs the complete suite and measures only `src/core` with V8. The console shows aggregate metrics and files below full coverage. The ignored `coverage/coverage-summary.json` contains per-file counts. The Windows Node 26 orchestration review measured 132/132 lines, 142/143 statements, 16/16 functions and 95/96 branches across the core. These figures exclude adapters and the CLI.

The mixed local fixture first verifies zero target requests from a valid CLI invocation. It then exercises the internal components directly with the same YAML file and a two-page budget. A script error, a failed stylesheet and a broken link produce four failed checks, including the linked page's HTTP check. The test compares the log, manifest and both reports, checks URL aliases, and loads both PNGs from an offline Chromium context. The internal orchestrator derives the run outcome from the checks. The CLI remains disconnected.

Additional tests cover inconsistent browser results, rejected evidence writes for mismatched runs or targets, pre-write cancellation and preservation of an existing report after a write collision. Incomplete runs may contain partial output. Require a valid completion manifest before consuming a run.

Browser limit tests use loopback responses at exactly 5 MiB, excessive declared lengths, chunked overflow and compressed expansion. They cover redirected stylesheets, cross-origin second hops, redirect loops, reuse after limit failures, the observed peak of concurrent transfers and cancellation during streaming. A separate pool test checks queue overflow, removal of cancelled waiters and recovery after errors.

Aggregate budget tests use loopback responses to check cumulative HTTP attempts and encoded and decoded bytes, including streaming overflow and compressed expansion. A Chromium fixture visits successive pages with local stylesheets in one session and verifies that the shared request limit stops the later visit.

Deadline tests use controlled clocks for budget reuse across visits, delayed timer delivery, cancellation precedence and timer cleanup. Loopback integration tests exercise a stalled HTTP body, cancellation during failure capture and successful completion under a shared deadline. The evidence test triggers cancellation just after exclusive manifest creation and checks that the interrupted file is removed while completed reports remain.

Orchestration tests cover status precedence, empty and incomplete checks, invalid metadata and configuration, failure at each stage, cancellation before analysis and expiry during reporting. Real loopback fixtures verify that a clean page returns 0, target findings return 1, and a disconnected or stalled target returns 2 through the internal adapter composition. Tests compare stored reports with the returned outcomes and check that a global timeout leaves no completion manifest.

The process-cancellation unit tests use a simulated signal emitter. They verify that `SIGINT` and `SIGTERM` abort the supplied signal, interrupted work cannot return a successful value, and both listeners are removed on success, failure and interruption. They do not exercise actual operating-system signals or the compiled CLI.

After compilation, `npm run test:cli` also starts an internal Node child on Linux and macOS, sends real `SIGINT` and `SIGTERM` signals, and checks that orchestration returns code 2 with no completion manifest or private output. The fixture creates only temporary local files and makes no network request. This test is skipped on Windows because `child.kill()` there terminates a process without reliably delivering those signals to JavaScript handlers. It does not activate the public `scan` command or establish Windows console interruption behavior.

The same compiled internal fixture is configured to check deadline expiry on all three CI platforms. It must exit with code 2, report `timeout`, and leave no completion manifest or private output. This does not test a public CLI deadline.

## Compiled CLI boundary

After `npm ci`, run `npm run build` followed by `npm run test:cli`. CI runs this check after compilation. The CLI boundary test starts a temporary listener on 127.0.0.1 and invokes the built executable in a temporary directory using separate processes. Cases cover default and valid YAML settings, credentials in the URL, an unknown YAML key, a file over 64 KiB and a missing file. Each invocation must exit with code 2, print only the expected diagnostic to stderr, leave the directory listing unchanged and make no connection to the fixture. The separate signal test exercises only the compiled internal components.

This check is separate from Vitest and core coverage. It observes only the fixture listener and temporary working directory. See the [pre-activation review](SCAN_READINESS.md) for the remaining scope.
