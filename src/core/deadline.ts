import type { RunContext } from './contracts.js';

export function checkpoint(run: RunContext) {
  run.signal.throwIfAborted();
  const remaining = run.remainingMs?.();
  return remaining === undefined
    ? run.config.timeoutMs
    : Math.min(run.config.timeoutMs, remaining);
}

// The caller supplies one budget for all stages. Await cleanup even after abort.
export async function withRunDeadline<T>(
  run: RunContext,
  budgetMs: number,
  work: (context: RunContext) => Promise<T>,
): Promise<T> {
  checkpoint(run);
  if (
    !Number.isSafeInteger(budgetMs) ||
    budgetMs < 1 ||
    budgetMs > 2_147_483_647
  )
    throw new RangeError('Invalid run deadline.');
  const controller = new AbortController();
  const signal = AbortSignal.any([run.signal, controller.signal]);
  const end = performance.now() + budgetMs;
  const expire = () =>
    controller.abort(
      new DOMException('Run deadline exceeded.', 'TimeoutError'),
    );
  const timer = setTimeout(expire, budgetMs);
  const context: RunContext = {
    ...run,
    signal,
    remainingMs() {
      const left = Math.ceil(end - performance.now());
      if (left <= 0) expire();
      const remaining = Math.min(left, run.remainingMs?.() ?? left);
      signal.throwIfAborted();
      return remaining;
    },
  };
  try {
    const result = await work(context);
    checkpoint(context);
    return result;
  } catch (error) {
    checkpoint(context);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
