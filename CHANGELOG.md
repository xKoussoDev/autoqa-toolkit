# Changelog
Use Keep a Changelog and SemVer. Record user-visible changes under Added, Changed, Fixed, Security, Removed as applicable.

## [Unreleased]
### Added
- Project specification and contributor documentation.
- Private TypeScript workspace with a minimal `autoqa` help/version CLI.
- Local lint, formatting, typecheck, build and Vitest commands, plus a GitHub Actions workflow.
- `scan` command input validation and a strict, versioned YAML configuration schema. Scan execution remains unavailable.
- Core runner, analyzer and reporter contracts, plus a strict, versioned run result schema.
- A Playwright browser adapter for bounded, same-origin page visits; scan execution is not wired to the CLI yet.
- Internal HTTP/link diagnostics for bounded same-origin pages, including source links and 4xx/5xx classification.
- Internal capture of uncaught JavaScript exceptions and same-origin resource network or HTTP failures, with generic messages and resource query strings removed.
- Internal local evidence storage with per-run URL aliases, a failure log, layout-only screenshots and a versioned manifest.
- Offline HTML and JSON reports with matching check totals and local failure layout links for internal runs.
- A shared deadline and caller cancellation for internal diagnostics, browser capture and evidence writes.
- Internal orchestration with validated results and distinct exit codes for clean runs, findings and execution problems. CLI scans remain disabled.
- A synthetic offline HTML/JSON report demo generated with the internal reporter.
- Reproducible clean-checkout installation and validation-only CLI verification instructions.
- CI verification on Linux, Windows and macOS, with browser test files run in series.
- An internal process-signal adapter for cooperative cancellation and listener cleanup; CLI scans remain disabled.

### Security
- Bound intercepted browser response bodies, active transfers, pending requests and redirect chains during internal diagnostics.
- Bound cumulative HTTP request attempts and encoded and decoded response bytes across visits in each internal browser session.

No published releases yet.
