# Security review before CLI scan activation

**Decision for the current development state — keep `scan` validation-only.** The internal components have regression coverage, but the executable has no approved execution path. Passing the current suite establishes the behavior below. It does not authorize testing third-party targets or publishing a release.

## Controls reviewed

| Boundary | Evidence | Scope |
|---|---|---|
| CLI and configuration | `src/cli.ts`, `src/config.ts`, `src/adapters/config-file.ts`, `test/cli-boundary.mjs` | The command validates HTTP(S) input and optional YAML. Six compiled-command cases require code 2, empty stdout, fixed diagnostics, no new working-directory entries and zero connections to the loopback fixture. |
| Browser traffic | `src/adapters/playwright.ts`, `src/adapters/browser-requests.ts`, `test/playwright.test.ts`, `test/browser-budget.test.ts` | Same-origin GET/HEAD routing, ten redirects, 5 MiB per encoded and decoded body, 128 request attempts and 32 MiB each for encoded and decoded bodies per session, four active transfers and 32 waiters. Service workers, WebSockets and downloads are restricted. |
| Cancellation and outcomes | `src/core/deadline.ts`, `src/core/orchestrate.ts`, `test/deadline.test.ts`, `test/orchestrate.test.ts` | A shared cooperative deadline covers internal work. Execution failures take precedence over findings. The caller receives status and code without raw adapter errors. |
| Private evidence | `src/adapters/local-evidence.ts`, `test/local-evidence.test.ts` | Per-run aliases, layout-only captures, exclusive creation, linked-directory checks and a completion manifest written last. Requires a private workspace with stable, trusted parents. |
| Offline display | `src/adapters/offline-reports.ts`, `test/offline-reports.test.ts` | Escaped text, restricted local layout filenames, embedded styling, a restrictive content security policy and offline rendering checks. Layout and timing still reveal information. |

## Recommendations for the activation decision

1. **Define the authorized execution environment.** Document which targets and network destinations are permitted, how the operator confirms scope and how browser processes are isolated. Restrict testing to explicitly authorized, unauthenticated fixtures until that decision is made. Same-origin request filtering alone cannot establish authorization or host isolation.
2. **Bound the whole run.** Keep the tested aggregate request and byte budgets alongside per-response limits. Document CPU, memory and process containment for the intended environment. Verify that exhaustion closes outstanding work and yields an execution error without a completion claim.
3. **Specify process behavior before wiring the CLI.** An internal process-signal adapter supplies cancellation for `SIGINT` and `SIGTERM` and removes its listeners after work settles. The compiled internal boundary checks real signals on Linux and macOS; the deadline case is configured for all three CI platforms. Both leave an incomplete artifact directory. Windows console interruption remains unverified because `child.kill()` does not reliably deliver those signals to JavaScript handlers there. Select a finite production budget and connect the adapter to the execution path. Test the compiled CLI with loopback fixtures for clean runs, findings, failures, interruption and deadline expiry on supported platforms. Check status codes, closed connections and artifact state. A cooperative deadline can allow additional cleanup time.
4. **Keep output private.** Choose a trusted private artifact root and define retention and cleanup. Verify file access on supported operating systems. Keep raw URLs, configuration values, exceptions and evidence out of diagnostics and CI logs. Avoid credentials in command arguments, which can persist in shell history.
5. **Review the activation diff separately.** Retain the negative CLI tests. Change the validation-only expectations for valid input only in an explicitly approved activation change. Recheck the executable, runtime dependencies and release gates on that revision.

## Verification and limits

See [the test procedure](TESTING_STRATEGY.md#compiled-cli-boundary) for reproduction. This review covers tracked source, CI configuration, local dependency audit and regression tests on synthetic loopback fixtures. It provides no assurance about external sites, complete network isolation, native browser security, or production deployment. Keep sensitive findings private as described in [SECURITY.md](../SECURITY.md).
