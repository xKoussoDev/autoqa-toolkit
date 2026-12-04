# Master product specification
AutoQA is a standalone, open-source QA toolkit for personal use and external developers. It may integrate with AEGORA later but must never depend on it. Goals: reproducible testing, actionable evidence, easy installation and sustained community adoption.

## MVP
Accept an authorized URL and YAML configuration; run bounded web checks for broken links, HTTP errors, JS exceptions and failed resources; produce offline HTML and JSON reports with screenshots/logs. No AI, server, login automation or destructive actions required. CLI exit codes: 0 clean, 1 findings, 2 configuration/execution error (proposed). Distinguish target failures from runner failures. See requirements for acceptance.

## Architecture
TypeScript/Node LTS, Commander, Zod, Playwright, Vitest; modular core and adapters. Python adapters, SQLite, optional Ollama/external LLMs, React dashboard and Docker later. Local artifacts by default; no mandatory telemetry or cloud. The development package is named `autoqa-toolkit`. Apache-2.0 proposed.

## Lifecycle
Discover → plan → generate (where applicable) → execute → validate → report. States: pending, running, passed, failed, skipped, blocked, error, timeout, cancelled. Results derive from assertions and observations, never AI opinion. Evidence includes run ID, versions, config (redacted), timestamps, results and optional SHA-256 integrity manifest. Hashes do not prove authenticity.

## Governance
Releases require accepted milestones and owner approval. See AGENTS.md, requirements, architecture and release policy. No paid infrastructure is required for the MVP.
