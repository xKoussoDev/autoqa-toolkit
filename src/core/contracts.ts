import type { ScanConfig } from '../config.js';
import type { CheckKind, CheckResult, RunResult } from './result.js';

export interface RunContext {
  runId: string;
  targetUrl: string;
  config: ScanConfig;
  signal: AbortSignal;
  remainingMs?: () => number;
  artifactPath: string;
}

export interface Observation {
  kind: CheckKind;
  url: string;
  sourceUrl?: string;
  observedAt: string;
  outcome: 'ok' | 'finding' | 'error';
  message: string;
  httpStatus?: number;
}

export interface Runner {
  observe(context: RunContext): Promise<readonly Observation[]>;
}

export interface Analyzer {
  analyze(observations: readonly Observation[]): readonly CheckResult[];
}

export interface Reporter {
  write(result: RunResult, context: RunContext): Promise<void>;
}

export class BrowserLimitError extends Error {}

export class EvidenceError extends Error {}

export interface PageVisit {
  url: string;
  status: number;
  links: readonly string[];
  javascriptErrors: number;
  resourceFailures: readonly ResourceFailure[];
}

export interface ResourceFailure {
  url: string;
  httpStatus?: number;
}

export interface PageSession {
  visit(url: string): Promise<PageVisit>;
  close(): Promise<void>;
}

export interface BrowserAdapter {
  open(context: RunContext): Promise<PageSession>;
}
