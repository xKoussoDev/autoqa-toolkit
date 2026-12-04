# AutoQA

Open-source, local-first software testing toolkit. The current code provides the development foundation; scanning is not available yet.

## Development setup

Use Node.js 24 or 26 LTS and npm. From the repository root:

```sh
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
node dist/bin.js --help
node dist/bin.js --version
```

The development package is private and named `autoqa-toolkit`; its CLI command is `autoqa`. No npm package has been published. The package name returned 404 from npm on 2026-12-03, which does not reserve it.

## Project status

The planned v0.1.0 release will provide validated configuration, web diagnostics, evidence and reports. AI is optional and deferred. See the [community roadmap](ROADMAP.md), [master specification](docs/MASTER_PRODUCT_SPECIFICATION.md), [architecture](docs/ARCHITECTURE.md) and [contributing guide](CONTRIBUTING.md).

Apache-2.0 is proposed in the existing LICENSE file and awaits owner confirmation before a release.
