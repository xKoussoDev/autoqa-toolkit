import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/adapters/config-file.js';
import { parseConfig } from '../src/config.js';

describe('YAML configuration', () => {
  it('loads a valid file', async () => {
    const path = fileURLToPath(
      new URL('./fixtures/valid.yaml', import.meta.url),
    );
    await expect(loadConfig(path)).resolves.toEqual({
      schemaVersion: 1,
      maxPages: 5,
      timeoutMs: 5000,
    });
  });

  it('uses bounded defaults without a file', async () => {
    await expect(loadConfig()).resolves.toEqual({
      schemaVersion: 1,
      maxPages: 10,
      timeoutMs: 30_000,
    });
  });

  it('rejects unknown keys and unsupported schema versions', () => {
    expect(() => parseConfig('schemaVersion: 1\nextra: true')).toThrow(
      'Unknown configuration key.',
    );
    expect(() => parseConfig('schemaVersion: 2')).toThrow('schemaVersion');
  });

  it('rejects invalid YAML and aliases', () => {
    expect(() => parseConfig('schemaVersion: [')).toThrow(
      'Invalid YAML configuration.',
    );
    expect(() =>
      parseConfig('schemaVersion: 1\nmaxPages: &pages 5\ntimeoutMs: *pages'),
    ).toThrow('Invalid YAML configuration.');
  });

  it('rejects limits outside the allowed range', () => {
    expect(() => parseConfig('schemaVersion: 1\nmaxPages: 0')).toThrow(
      'maxPages',
    );
    expect(() => parseConfig('schemaVersion: 1\ntimeoutMs: 120001')).toThrow(
      'timeoutMs',
    );
  });
});
