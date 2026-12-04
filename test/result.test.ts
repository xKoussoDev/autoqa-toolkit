import { describe, expect, it } from 'vitest';
import { runResultSchema } from '../src/core/result.js';

const validRun = {
  schemaVersion: 1,
  runId: '29b317c3-1f9c-4fe3-9234-bfdd3cc00f71',
  toolVersion: '0.1.0-dev.0',
  targetUrl: 'http://localhost:3000/',
  startedAt: '2026-12-03T12:00:00.000Z',
  finishedAt: '2026-12-03T12:00:01.000Z',
  status: 'failed',
  results: [
    {
      id: 'link-1',
      kind: 'link',
      status: 'failed',
      url: 'http://localhost:3000/missing',
      sourceUrl: 'http://localhost:3000/',
      observedAt: '2026-12-03T12:00:00.500Z',
      message: 'HTTP 404',
      httpStatus: 404,
    },
  ],
};

describe('versioned run result', () => {
  it('accepts a JSON round trip with a source and target for a finding', () => {
    expect(runResultSchema.parse(JSON.parse(JSON.stringify(validRun)))).toEqual(
      validRun,
    );
  });

  it('rejects unsupported versions, unknown fields and invalid lifecycle states', () => {
    expect(
      runResultSchema.safeParse({ ...validRun, schemaVersion: 2 }).success,
    ).toBe(false);
    expect(
      runResultSchema.safeParse({ ...validRun, privateToken: 'secret' })
        .success,
    ).toBe(false);
    expect(
      runResultSchema.safeParse({
        ...validRun,
        results: [{ ...validRun.results[0], status: 'warning' }],
      }).success,
    ).toBe(false);
  });

  it('rejects embedded URL credentials and invalid HTTP status codes', () => {
    expect(
      runResultSchema.safeParse({
        ...validRun,
        targetUrl: 'https://user:password@example.com/',
      }).success,
    ).toBe(false);
    expect(
      runResultSchema.safeParse({
        ...validRun,
        results: [{ ...validRun.results[0], httpStatus: 700 }],
      }).success,
    ).toBe(false);
  });
});
