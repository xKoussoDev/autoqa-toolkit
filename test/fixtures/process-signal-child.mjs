import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import process from 'node:process';
import { defaultConfig } from '../../dist/config.js';
import { LocalEvidence } from '../../dist/adapters/local-evidence.js';
import { withProcessCancellation } from '../../dist/adapters/process-cancellation.js';
import { orchestrateRun } from '../../dist/core/orchestrate.js';

const root = process.argv[2];
const deadlineMode = process.argv[3] === 'deadline';
const runId = randomUUID();
const targetUrl = 'http://127.0.0.1/fixture?token=private';

try {
  const completion = await withProcessCancellation(async (signal) => {
    const run = {
      runId,
      targetUrl,
      config: defaultConfig(),
      signal,
      artifactPath: join('.autoqa', 'runs', runId),
    };
    const outcome = await orchestrateRun(run, {
      budgetMs: deadlineMode ? 1000 : 30000,
      toolVersion: '0.1.0-dev.0',
      prepare: async (context) => {
        const reporter = await LocalEvidence.create(context, root);
        await writeFile(join(root, 'ready'), runId);
        return {
          reporter,
          analyzer: { analyze: () => [] },
          runner: {
            observe: async ({ signal: activeSignal }) =>
              new Promise((_, reject) => {
                if (activeSignal.aborted) return reject(activeSignal.reason);
                activeSignal.addEventListener(
                  'abort',
                  () => reject(activeSignal.reason),
                  { once: true },
                );
              }),
          },
        };
      },
    });
    await writeFile(join(root, 'outcome.json'), JSON.stringify(outcome));
    return outcome;
  });
  process.exitCode = completion.exitCode;
} catch (error) {
  process.exitCode = error?.name === 'AbortError' ? 2 : 3;
}
