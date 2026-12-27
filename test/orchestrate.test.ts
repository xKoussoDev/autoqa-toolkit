import { expect, it, vi } from 'vitest';
import { defaultConfig } from '../src/config.js';
import type { RunContext } from '../src/core/contracts.js';
import { orchestrateRun } from '../src/core/orchestrate.js';
import {
  runResultSchema,
  type CheckResult,
  type RunResult,
} from '../src/core/result.js';

const runId = 'c4d6e4a9-75a5-4c39-a91b-8cb8af080c17';
const run: RunContext = {
  runId,
  config: defaultConfig(),
  targetUrl: 'http://127.0.0.1/private',
  signal: new AbortController().signal,
  artifactPath: '.autoqa/runs/' + runId,
};

function fixture(states: readonly CheckResult['status'][]) {
  const checks: CheckResult[] = states.map((status, i) => ({
    id: String(i),
    status,
    kind: 'http',
    message: 'private',
    url: run.targetUrl,
    observedAt: new Date().toISOString(),
  }));
  const observe = vi.fn(async (context: RunContext) => {
    expect(context.signal).not.toBe(run.signal);
    return [];
  });
  const analyze = vi.fn(() => checks);
  const write = vi
    .fn<(result: RunResult, context: RunContext) => Promise<void>>()
    .mockResolvedValue(undefined);
  const prepare = vi.fn(async (context: RunContext) => {
    expect(context.remainingMs).toBeDefined();
    return { runner: { observe }, analyzer: { analyze }, reporter: { write } };
  });
  return {
    checks,
    prepare,
    observe,
    analyze,
    write,
    options: { prepare, budgetMs: 30000, toolVersion: '0.1.0-dev.0' },
  };
}

it.each([
  [['passed'], 'passed', 0],
  [['skipped', 'passed'], 'passed', 0],
  [['failed', 'passed'], 'failed', 1],
  [['failed', 'error'], 'error', 2],
  [['failed', 'blocked'], 'error', 2],
  [['failed', 'timeout'], 'timeout', 2],
  [['failed', 'cancelled'], 'cancelled', 2],
  [['skipped'], 'error', 2],
  [[], 'error', 2],
] as const)(
  'reports %j with a consistent outcome and exit code',
  async (states, status, exitCode) => {
    const { options, write, prepare, observe, checks } = fixture(states);
    expect(await orchestrateRun(run, options)).toEqual({ status, exitCode });
    expect(write).toHaveBeenCalledTimes(1);
    const [result, context] = write.mock.calls[0]!;
    expect(runResultSchema.parse(result)).toMatchObject({
      runId,
      targetUrl: run.targetUrl,
      status,
      results: checks,
      toolVersion: options.toolVersion,
    });
    expect(Date.parse(result.finishedAt)).toBeGreaterThanOrEqual(
      Date.parse(result.startedAt),
    );
    expect(context).toBe(prepare.mock.calls[0]![0]);
    expect(context).toBe(observe.mock.calls[0]![0]);
  },
);

it('rejects invalid input before setting up adapters', async () => {
  const { options, prepare } = fixture(['passed']);
  for (const input of [
    { ...run, config: { ...run.config, maxPages: 0 } },
    { ...run, targetUrl: 'file:///private' },
    { ...run, runId: '../private' },
  ]) {
    expect(await orchestrateRun(input, options)).toEqual({
      status: 'error',
      exitCode: 2,
    });
  }
  expect(prepare).not.toHaveBeenCalled();
});

it.each(['pending', 'running', 'malformed'] as const)(
  'does not report %s output',
  async (state) => {
    const { options, write, checks } = fixture([
      state === 'malformed' ? 'passed' : state,
    ]);
    if (state === 'malformed') checks[0]!.url = 'file:///private';
    expect(await orchestrateRun(run, options)).toEqual({
      status: 'error',
      exitCode: 2,
    });
    expect(write).not.toHaveBeenCalled();
  },
);

it.each(['prepare', 'observe', 'analyze', 'write'] as const)(
  'contains %s errors without exposing raw data or retrying',
  async (stage) => {
    const ports = fixture(['failed']);
    ports[stage].mockImplementationOnce(() => {
      throw new Error('private');
    });
    expect(await orchestrateRun(run, ports.options)).toEqual({
      status: 'error',
      exitCode: 2,
    });
    expect(ports.write).toHaveBeenCalledTimes(stage === 'write' ? 1 : 0);
  },
);

it('stops before analysis when the caller cancels during observation', async () => {
  const { options, observe, analyze, write } = fixture(['passed']);
  const controller = new AbortController();
  observe.mockImplementationOnce(async () => {
    controller.abort(new Error('private'));
    return [];
  });
  expect(
    await orchestrateRun({ ...run, signal: controller.signal }, options),
  ).toEqual({ status: 'cancelled', exitCode: 2 });
  expect(analyze).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('does not return success when the deadline expires during reporting', async () => {
  vi.useFakeTimers();
  try {
    const { options, write } = fixture(['passed']);
    write.mockImplementationOnce(async () => {
      await vi.advanceTimersByTimeAsync(options.budgetMs);
    });
    expect(await orchestrateRun(run, options)).toEqual({
      status: 'timeout',
      exitCode: 2,
    });
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
