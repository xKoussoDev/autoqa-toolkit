import { checkpoint } from './deadline.js';
import { BrowserLimitError, EvidenceError } from './contracts.js';
import type {
  Analyzer,
  BrowserAdapter,
  Observation,
  RunContext,
  Runner,
} from './contracts.js';
import type { CheckResult } from './result.js';
import { parseTargetUrl } from './url.js';

interface QueuedPage {
  url: string;
  sourceUrl?: string;
}

function canonicalUrl(value: string, base?: string): URL {
  const url = parseTargetUrl(base ? new URL(value, base).href : value);
  url.hash = '';
  return url;
}

export class WebDiagnosticsRunner implements Runner {
  constructor(private readonly browser: BrowserAdapter) {}

  async observe(run: RunContext): Promise<readonly Observation[]> {
    checkpoint(run);
    const target = canonicalUrl(run.targetUrl);
    const queue: QueuedPage[] = [{ url: target.href }];
    const scheduled = new Set([target.href]);
    const observations: Observation[] = [];
    let visits = 0;
    const session = await this.browser.open(run);

    try {
      while (queue.length > 0 && visits < run.config.maxPages) {
        checkpoint(run);
        const page = queue.shift();
        if (!page) break;
        visits += 1;

        let visit;
        try {
          visit = await session.visit(page.url);
        } catch (error) {
          checkpoint(run);
          if (
            error instanceof EvidenceError ||
            error instanceof BrowserLimitError
          )
            throw error;
          const observedAt = new Date().toISOString();
          observations.push({
            kind: 'http',
            url: page.url,
            observedAt,
            outcome: 'error',
            message: 'Navigation failed.',
          });
          if (page.sourceUrl) {
            observations.push({
              kind: 'link',
              url: page.url,
              sourceUrl: page.sourceUrl,
              observedAt,
              outcome: 'error',
              message: 'Linked page could not be reached.',
            });
          }
          continue;
        }

        checkpoint(run);
        const finalUrl = canonicalUrl(visit.url);
        if (finalUrl.origin !== target.origin) {
          throw new Error('Cross-origin page result is not allowed.');
        }
        if (
          !Number.isInteger(visit.status) ||
          visit.status < 100 ||
          visit.status > 599
        ) {
          throw new Error('Invalid HTTP status from browser adapter.');
        }

        const observedAt = new Date().toISOString();
        const finding = visit.status >= 400;
        observations.push({
          kind: 'http',
          url: finalUrl.href,
          observedAt,
          outcome: finding ? 'finding' : 'ok',
          message: `HTTP ${visit.status}`,
          httpStatus: visit.status,
        });
        if (page.sourceUrl) {
          observations.push({
            kind: 'link',
            url: page.url,
            sourceUrl: page.sourceUrl,
            observedAt,
            outcome: finding ? 'finding' : 'ok',
            message: `HTTP ${visit.status}`,
            httpStatus: visit.status,
          });
        }

        if (
          Number.isInteger(visit.javascriptErrors) &&
          visit.javascriptErrors > 0
        ) {
          observations.push({
            kind: 'javascript',
            url: finalUrl.href,
            observedAt,
            outcome: 'finding',
            message: 'Uncaught JavaScript exception observed.',
          });
        }
        for (const failure of visit.resourceFailures.slice(
          0,
          run.config.maxPages,
        )) {
          let resource: URL;
          try {
            resource = canonicalUrl(failure.url);
          } catch {
            continue;
          }
          if (resource.origin !== target.origin) continue;
          resource.search = '';
          const status = failure.httpStatus;
          if (
            status !== undefined &&
            (!Number.isInteger(status) || status < 400 || status > 599)
          ) {
            continue;
          }
          observations.push({
            kind: 'resource',
            url: resource.href,
            sourceUrl: finalUrl.href,
            observedAt,
            outcome: 'finding',
            message: status
              ? `Resource HTTP ${status}`
              : 'Resource request failed.',
            ...(status ? { httpStatus: status } : {}),
          });
        }

        for (const value of visit.links) {
          let link: URL;
          try {
            link = canonicalUrl(value, finalUrl.href);
          } catch {
            continue;
          }
          if (link.origin !== target.origin || scheduled.has(link.href))
            continue;
          if (scheduled.size >= run.config.maxPages) break;
          scheduled.add(link.href);
          queue.push({ url: link.href, sourceUrl: finalUrl.href });
        }
      }
    } finally {
      await session.close();
    }

    checkpoint(run);
    return observations;
  }
}

export class WebDiagnosticsAnalyzer implements Analyzer {
  analyze(observations: readonly Observation[]): readonly CheckResult[] {
    return observations.map((item, index) => ({
      id: `${item.kind}-${index + 1}`,
      kind: item.kind,
      status:
        item.outcome === 'ok'
          ? 'passed'
          : item.outcome === 'finding'
            ? 'failed'
            : 'error',
      url: item.url,
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      observedAt: item.observedAt,
      message: item.message,
      ...(item.httpStatus ? { httpStatus: item.httpStatus } : {}),
    }));
  }
}
