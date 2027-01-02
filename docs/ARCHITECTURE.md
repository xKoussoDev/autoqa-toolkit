# Architecture
Modular monolith with ports/adapters. CLI → core orchestration → analyzer/runner → Playwright adapter → evidence/reporters. Core must not import CLI or concrete adapters; inject implementations via interfaces. Proposed workspace packages: core, cli, analyzer, runner, reporter, adapters/playwright; add ai-engine and other adapters only when needed.

Run context carries ID, validated configuration, cancellation signal and artifact path. Adapter returns typed observations; core maps to results. Reporters consume a versioned result schema. Keep filesystem and browser access behind adapters. Store artifacts under .autoqa/runs/<run-id>/; ignore them in Git. Use bounded concurrency, timeouts, same-origin navigation, safe URL validation, HTML escaping and secret redaction. Do not automatically follow cross-origin redirects or submit forms. Future SQLite history and AI providers must preserve local-first operation.

Configuration validation is independent of filesystem access; a CLI-side adapter reads the optional YAML file before execution.

The core contracts live in `src/core/contracts.ts`. `RunContext` carries the run ID, target URL, validated configuration, cancellation signal and artifact path. A `Runner` returns read-only typed `Observation` values; an `Analyzer` maps them to check results; a `Reporter` writes a completed run result. An internal web diagnostics runner uses the browser adapter, but the CLI has no scan orchestrator or report writer yet.

`src/core/result.ts` defines the JSON result schema (`schemaVersion: 1`). Each check records its kind, lifecycle status, checked URL, optional source URL and HTTP status, observation time and message. A completed run records its ID, tool version, target URL, timestamps, outcome and checks. Both levels reject unknown fields; URLs must be HTTP(S) without embedded credentials. The result schema validates shape and values. The internal orchestrator derives the outcome from terminal checks and the evidence reporter redacts persisted output. Schema changes need an explicit version and migration guidance.

`BrowserAdapter` opens a reusable `PageSession`; `src/adapters/playwright.ts` provides its first implementation. Each visit returns the final same-origin URL, main response status, up to `maxPages` same-origin links, an uncaught JavaScript exception count, and up to `maxPages` distinct resource failures. Navigation waits for the page load event so synchronous scripts and page resources can be observed; later asynchronous requests may not be captured. A session is limited to `maxPages` sequential visits; navigation and browser launch use `timeoutMs`, and navigation observes the cancellation signal. Browser requests are limited to same-origin GET/HEAD; service workers and WebSockets are blocked. Close the session after use. This request filter is a guardrail for authorized targets, not a security sandbox. See [browser request limits](#browser-request-limits) for the scope of the internal limits.

`src/core/web-diagnostics.ts` provides the internal web diagnostics runner and analyzer. The runner visits up to `maxPages` unique same-origin URLs in discovery order, ignores fragments, unsupported schemes and cross-origin links, and keeps the first source for each target. It records the final HTTP status of each visited page and the status of each followed link; 4xx/5xx are findings, while navigation failures are errors with generic messages. It also reports uncaught JavaScript exceptions and same-origin subresource network failures or HTTP 4xx/5xx responses. Requests intentionally blocked by the navigation policy are excluded. Resource URLs have query strings and fragments removed; raw exception text and network errors are not retained. The analyzer maps observations to versioned check results. Links outside the page budget are not checked. The CLI does not invoke this runner yet; evidence, reporting and public scan execution remain separate work.

## Local evidence (internal)

Create one `LocalEvidence` reporter per run with a trusted project root, a fresh UUID and matching `.autoqa/runs/<uuid>` artifact path. Pass its bound `capture` callback to `PlaywrightAdapter` and call `write(result, run)` after analysis. The adapter captures once per loaded page with HTTP, JavaScript or resource findings. Navigation errors have log entries only. Evidence errors propagate to the caller. The CLI remains disconnected. Internal callers can apply a [run deadline](#run-deadline-and-cancellation).

The reporter rejects linked parent directories and existing run directories, uses exclusive file creation and writes the manifest last. Use a private workspace without concurrent untrusted local writers. Interrupted runs may leave incomplete files. Treat unreadable or missing manifests as incomplete.

Manifest v1 records run metadata, numeric scan limits, indexed check summaries, a JSON Lines failure log filename and screenshot references. URL aliases are scoped to one run. Free-form messages, check IDs and raw URLs never enter these files. In-memory diagnostics still contain sensitive URLs. PNGs show the approximate layout of up to 256 body descendants on an eight-pixel grid in a clean browser context. Original page pixels are never captured. Text-only pages can produce blank layouts. Geometry and timing can still reveal information. Keep all artifacts private.

## Offline reports (internal)

Before writing the completion manifest, `LocalEvidence.write` creates `report.json` and `report.html` exclusively in the same run directory. Both use one in-memory projection of the redacted checks. The JSON report has its own schema version (1), run ID, tool version, start and finish timestamps, run status, target alias, total, counts, checks and screenshot references. Each check contributes once to its lifecycle status, including zero counts for unused statuses. HTTP and link checks for the same destination count separately. The run status comes from the validated result.

The HTML embeds CSS, escapes dynamic text and restricts layout links to local visit PNG filenames. It needs no server, JavaScript or network. Keep the directory together for image links. Raw results remain in memory. The CLI still only validates inputs.

## Browser request limits

The Playwright adapter uses Node HTTP(S) streams for intercepted same-origin GET/HEAD transfers. Each session admits four active transfers and 32 FIFO waiters. Queue time counts against the request timeout. The adapter holds a slot through response delivery and releases it on completion or failure. Aborting a visit cancels outstanding transfers and queued work. These fixed internal limits add no YAML fields.

Each response body may contain up to 5 MiB (5,242,880 bytes) both before and after decompression. An excessive declared length is rejected before collecting body data. Streaming counters enforce the cap without relying on that header. HEAD, 204 and 304 responses have no body. The adapter supports identity, gzip, deflate and Brotli. Unsupported encodings, oversized bodies, full queues and redirect overflow stop the visit with a `BrowserLimitError` that propagates through the runner.

A browser session admits at most 128 intercepted HTTP request attempts and 32 MiB (33,554,432 bytes) of response bodies before decompression plus a separate 32 MiB after decompression. Redirect hops and failed attempts count toward the request limit. Bytes count as they arrive, including data from failed or redirected transfers. A declared length that cannot fit the remaining encoded budget is rejected early. These counters are shared by sequential visits in one session and reset only when a new session opens. Exceeding either aggregate budget stops the visit with `BrowserLimitError`. This bounds intercepted transfers, not browser script execution, renderer memory or traffic outside the request filter.

Node does not follow redirects automatically. Each hop is checked against the origin and the ten-redirect limit. For top-level redirects the adapter completes an empty intermediate document and navigates to the validated URL within the original deadline. Subresources follow redirects inside the same request slot. The browser sees their initial URL, so relative references in redirected assets can resolve differently. The transport forwards selected headers, drops cookies on subresource redirects and does not reproduce all browser networking behavior. Use unauthenticated fixtures. Public scans remain disabled.

## Run deadline and cancellation

Use `withRunDeadline(run, budgetMs, work)` from `src/core/deadline.ts` once around the full internal workflow. Pass the supplied context to evidence creation, the runner, browser capture and the final reporter. The caller supplies a positive integer budget of at most 2,147,483,647 ms. The integration fixture demonstrates this composition. Direct calls without the wrapper retain their existing operation limits. No CLI option or YAML field has been added.

A monotonic deadline spans all visits, redirects, analysis and output. The YAML `timeoutMs` remains a per-operation limit. Checkpoints enforce the remaining budget even if synchronous processing delays timer delivery. The combined signal preserves the first abort reason. Global expiry raises `TimeoutError`, while ordinary caller cancellation raises `AbortError` or the reason supplied by the caller. These interruptions propagate through the runner without producing target findings.

Cancellation is cooperative. The browser owner initiates shutdown on abort, and the runner awaits cleanup. Playwright launch is capped by the remaining budget and can finish before cancellation takes effect. Synchronous work and cleanup can delay the return past the deadline. Callers must await all work inside the scope and avoid retaining its context. Interrupted artifact writes close the handle and attempt to remove only the file exclusively created by that write. Completed files can remain in an incomplete directory. The completion manifest is written last.

## Internal orchestration and exit codes

`orchestrateRun` in `src/core/orchestrate.ts` accepts a run context, an explicit time budget, the tool version and a factory for the runner, analyzer and reporter. It validates the configuration and run metadata before calling the factory. Preparation, observation, analysis, result validation and reporting share one deadline. The result timestamps span preparation through analysis. The caller receives only the status and exit code after the reporter finishes. Neither raw exceptions nor observations are returned. The core never changes the process exit code.

| Internal code | Status | Meaning |
|---|---|---|
| 0 | passed | At least one check passed and every other check passed or was skipped. |
| 1 | failed | A check found a target issue and no execution problem took precedence. |
| 2 | error, timeout, cancelled | Execution was incomplete, invalid, interrupted or unsuccessful. |

For completed checks, cancellation takes precedence over timeout, then error or blocked, then findings. Empty or entirely skipped results count as errors. Pending, running or invalid checks prevent reporting. A completed navigation error can produce a diagnostic report with status `error`. A thrown adapter error stops the workflow. A reporting failure takes precedence over findings. The orchestrator never retries a partially completed write.

`internalScanOptions` in `src/adapters/internal-scan.ts` composes the concrete Playwright, diagnostics and evidence adapters for internal callers with an explicit trusted root, deadline budget and tool version. Loopback tests cover clean, finding and disconnected outcomes through this composition. It does not select an authorized execution environment or connect public `scan`, which remains validation-only and exits with code 2.

## Process cancellation boundary

`src/adapters/process-cancellation.ts` can provide an abort signal from `SIGINT` or `SIGTERM` to an internal caller. It removes both process listeners after the caller settles and rejects a result completed after interruption. Work must observe the signal and await cleanup; the adapter does not forcibly terminate a browser process. This helper is not connected to the CLI, so `scan` remains validation-only. A compiled internal subprocess test exercises real signals on Linux and macOS and verifies that interruption leaves no completion manifest. Windows console interruption and compiled CLI behavior still require tests before activation.
