import type { EventEmitter } from 'node:events';

type SignalSource = Pick<EventEmitter, 'on' | 'off'>;

// Keep process signal handling at the CLI boundary, outside the core workflow.
export async function withProcessCancellation<T>(
  work: (signal: AbortSignal) => Promise<T>,
  source: SignalSource = process,
): Promise<T> {
  const controller = new AbortController();
  const interrupt = () =>
    controller.abort(new DOMException('Run interrupted.', 'AbortError'));
  source.on('SIGINT', interrupt);
  source.on('SIGTERM', interrupt);
  try {
    const result = await work(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    source.off('SIGINT', interrupt);
    source.off('SIGTERM', interrupt);
  }
}
