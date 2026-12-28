# Installation verification

This procedure verifies a development checkout. The package has not been published, and `scan` still validates input only. Use a fresh checkout of `main` and Node.js 24 or 26 LTS. On Windows, Linux or macOS:

```sh
npm ci
npx playwright install --only-shell chromium
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test -- --no-file-parallelism
npm run test:cli
node dist/bin.js --help
node dist/bin.js --version
```

On Linux machines missing Chromium system libraries, install those dependencies with `npx playwright install --with-deps --only-shell chromium`. The CI workflow uses this form on Ubuntu. Run tests only in an isolated environment and only against authorized fixtures. The mandatory suite uses loopback HTTP servers; it does not require external target sites.

## Validation-only CLI example

After the build, `node dist/bin.js scan http://127.0.0.1:9` demonstrates the current CLI boundary. It validates the URL, prints `Scan execution is not available yet.` and exits with code 2. Check `$LASTEXITCODE` in PowerShell or `$?` in a POSIX shell. The command does not produce a diagnostic report.

## Verified checkout

On 2026-12-27, a disposable clean checkout of `main` at `f5bc1ae` passed the then-current procedure on Windows with Node.js 26.15.1 and npm 11.21.3. `npm ci` installed 164 packages and reported zero vulnerabilities. The browser installation command returned successfully. Formatting, lint, typecheck and build passed. Vitest passed 69 of 69 tests across nine files with file parallelism disabled. The compiled help and version commands succeeded; the validation-only `scan` example printed the message above and exited with code 2. The `test:cli` command was added later and was not part of that checkout.

This record verifies the checkout at that commit on that machine. The host already had a Chromium browser cache, so the successful browser command does not establish first-download behavior. It does not verify npm publication, a functional scan command or a release. Repeat the commands on the revision intended for release, including after pending pull requests are integrated.
