import type { RunContext } from '../core/contracts.js';
import {
  WebDiagnosticsAnalyzer,
  WebDiagnosticsRunner,
} from '../core/web-diagnostics.js';
import { LocalEvidence } from './local-evidence.js';
import { PlaywrightAdapter } from './playwright.js';

// Internal composition only. The public CLI remains validation-only.
export function internalScanOptions(
  root: string,
  budgetMs: number,
  toolVersion: string,
) {
  return {
    budgetMs,
    toolVersion,
    async prepare(context: RunContext) {
      const reporter = await LocalEvidence.create(context, root);
      return {
        reporter,
        runner: new WebDiagnosticsRunner(
          new PlaywrightAdapter(reporter.capture),
        ),
        analyzer: new WebDiagnosticsAnalyzer(),
      };
    },
  };
}
