import { afterEach, expect, it, vi } from 'vitest';
import { checkpoint, withRunDeadline } from '../src/core/deadline.js';
import type { RunContext } from '../src/core/contracts.js';
import { WebDiagnosticsRunner } from '../src/core/web-diagnostics.js';

const run: RunContext = {
  runId: 'fixture',
  targetUrl: 'http://127.0.0.1/',
  artifactPath: '.autoqa/runs/fixture',
  config: { schemaVersion: 1, maxPages: 3, timeoutMs: 1000 },
  signal: new AbortController().signal,
};

afterEach(() => {
  vi.useRealTimers();
});

it('shares one deadline across visits and awaits cleanup without recording a target error', async () => {
  vi.useFakeTimers();
  const budgets: number[] = [];
  let closed = false;
  const runner = new WebDiagnosticsRunner({
    async open(context) {
      return {
        async visit(url) {
          budgets.push(checkpoint(context));
          await vi.advanceTimersByTimeAsync(600);
          return {
            url,
            status: 200,
            links: ['/next', '/last'],
            javascriptErrors: 0,
            resourceFailures: [],
          };
        },
        async close() {
          await Promise.resolve();
          closed = true;
        },
      };
    },
  });
  await expect(
    withRunDeadline(run, 1100, (context) => runner.observe(context)),
  ).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(budgets).toEqual([1000, 500]);
  expect(closed).toBe(true);
  expect(run.signal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('preserves caller cancellation even when an interrupted operation rejects with another error', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const reason = new Error('Caller cancelled');
  await expect(
    withRunDeadline({ ...run, signal: controller.signal }, 500, async () => {
      controller.abort(reason);
      throw new Error('Interrupted');
    }),
  ).rejects.toBe(reason);
  const work = vi.fn();
  await expect(
    withRunDeadline({ ...run, signal: controller.signal }, 500, work),
  ).rejects.toBe(reason);
  expect(work).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects invalid budgets and clears timers on success and failure', async () => {
  vi.useFakeTimers();
  const work = vi.fn(async () => 42);
  for (const invalid of [0, -1, 0.5, NaN, 2147483648]) {
    await expect(withRunDeadline(run, invalid, work)).rejects.toThrow(
      RangeError,
    );
  }
  expect(work).not.toHaveBeenCalled();
  await expect(withRunDeadline(run, 200, work)).resolves.toBe(42);
  await expect(
    withRunDeadline(run, 200, async () => {
      throw new Error('fixture');
    }),
  ).rejects.toThrow('fixture');
  expect(vi.getTimerCount()).toBe(0);
});

it('checks elapsed monotonic time even before the timer callback can run', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    await expect(
      withRunDeadline(run, 100, async () => {
        clock.mockReturnValue(101);
      }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
  } finally {
    clock.mockRestore();
  }
});
