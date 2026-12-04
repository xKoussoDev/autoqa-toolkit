# Architecture
Modular monolith with ports/adapters. CLI → core orchestration → analyzer/runner → Playwright adapter → evidence/reporters. Core must not import CLI or concrete adapters; inject implementations via interfaces. Proposed workspace packages: core, cli, analyzer, runner, reporter, adapters/playwright; add ai-engine and other adapters only when needed.

Run context carries ID, validated configuration, cancellation signal and artifact path. Adapter returns typed observations; core maps to results. Reporters consume a versioned result schema. Keep filesystem and browser access behind adapters. Store artifacts under .autoqa/runs/<run-id>/; ignore them in Git. Use bounded concurrency, timeouts, same-origin navigation, safe URL validation, HTML escaping and secret redaction. Do not automatically follow cross-origin redirects or submit forms. Future SQLite history and AI providers must preserve local-first operation.

Configuration validation is independent of filesystem access; a CLI-side adapter reads the optional YAML file before execution.
