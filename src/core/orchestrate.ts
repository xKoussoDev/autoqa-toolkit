import { configSchema } from '../config.js';
import type { Analyzer, Reporter, RunContext, Runner } from './contracts.js';
import { checkpoint, withRunDeadline } from './deadline.js';
import { runResultSchema, type CheckResult, type RunResult } from './result.js';

interface RunOptions {
  budgetMs: number;
  toolVersion: string;
  prepare(context: RunContext): Promise<{
    runner: Runner;
    analyzer: Analyzer;
    reporter: Reporter;
  }>;
}

const exitCodes = {
  passed: 0,
  failed: 1,
  error: 2,
  cancelled: 2,
  timeout: 2,
} as const satisfies Record<RunResult['status'], number>;

function outcome(status: RunResult['status']) {
  return { status, exitCode: exitCodes[status] };
}

const metadataSchema = runResultSchema.pick({
  runId: true,
  targetUrl: true,
  toolVersion: true,
});

function summarize(checks: readonly CheckResult[]): RunResult['status'] {
  const states = new Set(checks.map((check) => check.status));
  if (states.has('pending') || states.has('running')) {
    throw new Error('Unfinished checks cannot be reported.');
  }
  if (states.has('cancelled')) return 'cancelled';
  if (states.has('timeout')) return 'timeout';
  if (states.has('error') || states.has('blocked')) return 'error';
  if (states.has('failed')) return 'failed';
  return states.has('passed') ? 'passed' : 'error';
}

// Keep raw observations, results and adapter errors inside the run boundary.
export async function orchestrateRun(run: RunContext, options: RunOptions) {
  let signal = run.signal;
  try {
    return await withRunDeadline(run, options.budgetMs, async (scoped) => {
      signal = scoped.signal;
      const startedAt = new Date().toISOString();
      const metadata = metadataSchema.parse({
        runId: scoped.runId,
        targetUrl: scoped.targetUrl,
        toolVersion: options.toolVersion,
      });
      const context = { ...scoped, config: configSchema.parse(scoped.config) };
      const { runner, analyzer, reporter } = await options.prepare(context);
      checkpoint(context);
      const observations = await runner.observe(context);
      checkpoint(context);
      const results = analyzer.analyze(observations);
      checkpoint(context);
      const result = runResultSchema.parse({
        schemaVersion: 1,
        ...metadata,
        startedAt,
        finishedAt: new Date().toISOString(),
        results,
        status: summarize(results),
      });
      const completion = outcome(result.status);
      checkpoint(context);
      await reporter.write(result, context);
      return completion;
    });
  } catch {
    if (!signal.aborted) return outcome('error');
    return outcome(
      signal.reason instanceof DOMException &&
        signal.reason.name === 'TimeoutError'
        ? 'timeout'
        : 'cancelled',
    );
  }
}
