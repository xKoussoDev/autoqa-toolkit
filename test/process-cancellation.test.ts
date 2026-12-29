import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { withProcessCancellation } from '../src/adapters/process-cancellation.js';

describe('process cancellation boundary', () => {
  it.each(['SIGINT', 'SIGTERM'])(
    'aborts on %s and removes listeners',
    async (event) => {
      const source = new EventEmitter();
      await expect(
        withProcessCancellation(async (signal) => {
          expect(source.listenerCount('SIGINT')).toBe(1);
          expect(source.listenerCount('SIGTERM')).toBe(1);
          source.emit(event);
          expect(signal.aborted).toBe(true);
          expect(signal.reason).toMatchObject({ name: 'AbortError' });
          return 'ignored';
        }, source),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(source.listenerCount('SIGINT')).toBe(0);
      expect(source.listenerCount('SIGTERM')).toBe(0);
    },
  );

  it('removes listeners after success or failure', async () => {
    const source = new EventEmitter();
    await expect(withProcessCancellation(async () => 42, source)).resolves.toBe(
      42,
    );
    await expect(
      withProcessCancellation(async () => {
        throw new Error('work failed');
      }, source),
    ).rejects.toThrow('work failed');
    expect(source.listenerCount('SIGINT')).toBe(0);
    expect(source.listenerCount('SIGTERM')).toBe(0);
  });
});
