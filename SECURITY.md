# Security
Only scan systems you own or are authorized to test. Default to same-origin, bounded read-only checks; no automatic form submission. Redact secrets and avoid storing sensitive payloads. Generated code requires approval and isolation. Report vulnerabilities privately through GitHub private vulnerability reporting once enabled; do not publish exploit details or secrets in public issues. Supported versions and contact channel will be confirmed before first release.

## Internal integration review

The current CLI validates input only. The integration suite uses synthetic loopback targets and temporary run directories. It checks the boundary between CLI validation and browser execution, browser result validation, redacted local output, offline rendering and exclusive file creation. See the [testing strategy](docs/TESTING_STRATEGY.md#integration-and-coverage) for the scope.

### Before enabling scans

The [pre-activation review](docs/SCAN_READINESS.md) recommends keeping the command validation-only and lists the remaining decisions and verification work.

- Keep the [browser request limits](docs/ARCHITECTURE.md#browser-request-limits) in place. They bound individual and aggregate intercepted HTTP response bodies, request attempts and simultaneous transfers per session. Script execution, renderer memory, traffic outside the request filter and process isolation require separate safeguards.
- Use one [run deadline](docs/ARCHITECTURE.md#run-deadline-and-cancellation) across the full workflow. Future CLI orchestration must supply the budget and pass through user cancellation. Preserve the [internal exit codes](docs/ARCHITECTURE.md#internal-orchestration-and-exit-codes) and keep raw observations and adapter errors out of CLI output.
- Use only authorized targets in an isolated environment. Browser routing is a request filter with limited scope. It does not isolate untrusted scripts from the host.

### Handling artifacts

Use a private workspace with trusted parent directories and no concurrent untrusted writers. Directory checks and exclusive writes assume the directory tree remains stable. Access permissions on Windows depend on inherited ACLs. Keep raw observations out of logs and shared files. Even redacted reports and layout PNGs can disclose timing, structure and relationships between checks. Git ignore rules prevent ordinary staging but provide no access control. Keep local evidence and coverage files out of commits.
