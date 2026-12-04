import { z } from 'zod';

const httpUrlSchema = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password;
}, 'URL credentials are not allowed.');

export const checkKindSchema = z.enum([
  'link',
  'http',
  'javascript',
  'resource',
]);

export const checkStatusSchema = z.enum([
  'pending',
  'running',
  'passed',
  'failed',
  'skipped',
  'blocked',
  'error',
  'timeout',
  'cancelled',
]);

export const checkResultSchema = z.strictObject({
  id: z.string().min(1),
  kind: checkKindSchema,
  status: checkStatusSchema,
  url: httpUrlSchema,
  sourceUrl: httpUrlSchema.optional(),
  observedAt: z.iso.datetime(),
  message: z.string().min(1),
  httpStatus: z.int().min(100).max(599).optional(),
});

export const runResultSchema = z.strictObject({
  schemaVersion: z.literal(1),
  runId: z.uuid(),
  toolVersion: z.string().min(1),
  targetUrl: httpUrlSchema,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  status: z.enum(['passed', 'failed', 'error', 'timeout', 'cancelled']),
  results: z.array(checkResultSchema),
});

export type CheckKind = z.infer<typeof checkKindSchema>;
export type CheckResult = z.infer<typeof checkResultSchema>;
export type RunResult = z.infer<typeof runResultSchema>;
