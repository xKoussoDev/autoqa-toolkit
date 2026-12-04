# Requirements
| ID | Acceptance criterion | Version |
|---|---|---|
| RF-001 | CLI help/version and scan command; invalid args fail clearly | 0.1.0 |
| RF-002 | YAML validated against schema; unknown keys rejected | 0.1.0 |
| RF-003 | Authorized local fixture crawled within page/time limits | 0.1.0 |
| RF-004 | Known broken fixture link reported with source and target | 0.1.0 |
| RF-005 | Fixture 4xx/5xx classified with status and URL | 0.1.0 |
| RF-006 | Fixture JS exception and failed resource captured | 0.1.0 |
| RF-007 | Failure screenshot/log and run manifest stored locally | 0.1.0 |
| RF-008 | Offline HTML and valid JSON agree on counts | 0.1.0 |
| RF-009–012 | Forms, navigation, custom scenarios, auth with explicit approval | 0.2.0 |
| RF-013–016 | Requirements-to-tests, Ollama and external AI opt-in | 0.3.0 |
| RF-017–020 | Repo analysis, REST, Python and JS adapters | 0.4.0 |
| RF-021–023 | CI integration, Docker and JUnit XML | 0.5.0 |
| RF-024–026 | Regression, failure analysis and flaky tests | 0.6.0 |
| RF-027–028 | Local dashboard and history | 0.7.0 |
| RF-029–030 | SDK and third-party plugins | 0.8.0 |

Nonfunctional gates: core coverage ≥80%; critical tests pass; Windows/Linux/macOS CI before stable release; no mandatory telemetry; bounded execution; redacted secrets; offline reports; versioned schemas; reproducible fixtures; documented public commands; no known unmitigated critical vulnerabilities. Future requirements need detailed acceptance criteria before implementation.
