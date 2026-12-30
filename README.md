# AutoQA

Open-source, local-first software testing toolkit. The current code provides the development foundation; scanning is not available yet.

## Development setup

Use Node.js 24 or 26 LTS and npm. From the repository root:

```sh
npm ci
npx playwright install --only-shell chromium
npm run format:check
npm run lint
npm run typecheck
npm test -- --no-file-parallelism
npm run build
npm run test:cli
node dist/bin.js --help
node dist/bin.js --version
```

The development package is private and named `autoqa-toolkit`; its CLI command is `autoqa`. No npm package has been published. The package name returned 404 from npm on 2026-12-03, which does not reserve it.

Run `npm run coverage:core` to measure the core with the full integration suite. See the [testing strategy](docs/TESTING_STRATEGY.md#integration-and-coverage) and [pre-activation security review](docs/SCAN_READINESS.md).

The local browser tests use Playwright's Chromium headless shell. Install it once after `npm ci`; CI installs it automatically on Linux, Windows and macOS. CI runs test files in series to avoid overlapping Chromium launches. See the [clean checkout verification](docs/INSTALL_VERIFICATION.md). Internal diagnostics classify visited pages, broken same-origin links, uncaught JavaScript exceptions and failed same-origin resources within the configured page budget. The internal adapter limits intercepted responses to 5 MiB before and after decoding, with four simultaneous transfers and up to 32 waiting per session. Each session also permits up to 128 HTTP attempts and 32 MiB each of encoded and decoded response bodies across all visits. See [browser request limits](docs/ARCHITECTURE.md#browser-request-limits). Internal callers can set a [shared run deadline](docs/ARCHITECTURE.md#run-deadline-and-cancellation) independently of the YAML operation timeout. The `scan` command does not invoke diagnostics yet.

Internal evidence storage writes a manifest, a redacted failure log, layout-only PNGs and offline HTML/JSON reports under Git-ignored `.autoqa/runs/<uuid>/`. Open `report.html` locally or read `report.json` for matching check totals by status. Keep these files private and together for relative image links. See [evidence limitations](docs/ARCHITECTURE.md#local-evidence-internal). The CLI does not create artifacts yet.

See the [synthetic offline report demo](examples/offline-report/README.md) for a local HTML/JSON pair generated with the internal reporter. It contains no scan data.

## Configuration

The `scan` command accepts an authorized HTTP(S) URL and an optional YAML file:

```sh
node dist/bin.js scan http://localhost:3000 --config autoqa.yaml
```

Example `autoqa.yaml`:

```yaml
schemaVersion: 1
maxPages: 10
timeoutMs: 30000
```

The schema version is required in a file. Unknown keys, YAML aliases, invalid limits and URLs with embedded credentials are rejected. Without a file, the shown limits are used by default. The command currently validates input and exits with code 2 because scan execution is not implemented yet; it does not contact the target.

The [internal orchestrator](docs/ARCHITECTURE.md#internal-orchestration-and-exit-codes) returns 0 for a clean run, 1 for target findings and 2 for execution problems. These outcomes are tested with local fixtures. The CLI does not invoke the orchestrator.

The compiled internal process boundary is tested with real `SIGINT` and `SIGTERM` signals on Linux and macOS. Windows signal handling and public CLI interruption remain activation prerequisites; see the [testing strategy](docs/TESTING_STRATEGY.md#compiled-cli-boundary).

## Project status

The planned v0.1.0 release will provide validated configuration, web diagnostics, evidence and reports. AI is optional and deferred. See the [community roadmap](ROADMAP.md), [master specification](docs/MASTER_PRODUCT_SPECIFICATION.md), [architecture](docs/ARCHITECTURE.md) and [contributing guide](CONTRIBUTING.md).

Apache-2.0 is proposed in the existing LICENSE file and awaits owner confirmation before a release.
