import { parseDocument } from 'yaml';
import { z } from 'zod';

export const configSchema = z.strictObject({
  schemaVersion: z.literal(1),
  maxPages: z.int().min(1).max(100).default(10),
  timeoutMs: z.int().min(1_000).max(120_000).default(30_000),
});

export type ScanConfig = z.infer<typeof configSchema>;

export function defaultConfig(): ScanConfig {
  return configSchema.parse({ schemaVersion: 1 });
}

export function parseConfig(source: string): ScanConfig {
  let value: unknown;

  try {
    const document = parseDocument(source, {
      prettyErrors: false,
      uniqueKeys: true,
    });
    if (document.errors.length > 0) {
      throw new Error('Invalid YAML configuration.');
    }
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    throw new Error('Invalid YAML configuration.');
  }

  const result = configSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    if (issue?.code === 'unrecognized_keys') {
      throw new Error('Unknown configuration key.');
    }
    const field = issue?.path.join('.') || 'Configuration';
    throw new Error(`${field}: ${issue?.message ?? 'invalid value'}`);
  }

  return result.data;
}
