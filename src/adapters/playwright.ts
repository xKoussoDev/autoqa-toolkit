import { chromium, type Page } from 'playwright';
import { EvidenceError } from '../core/contracts.js';
import type {
  BrowserAdapter,
  PageSession,
  ResourceFailure,
  RunContext,
} from '../core/contracts.js';
import { parseTargetUrl } from '../core/url.js';

function safeResourceUrl(value: string, origin: string): string | undefined {
  try {
    const url = parseTargetUrl(value);
    if (url.origin !== origin) return undefined;
    url.search = '';
    url.hash = '';
    return url.href;
  } catch {
    return undefined;
  }
}

export class PlaywrightAdapter implements BrowserAdapter {
  constructor(
    private readonly captureFailure?: (
      page: Page,
      run: RunContext,
      visit: number,
      url: string,
    ) => Promise<void>,
  ) {}

  async open(run: RunContext): Promise<PageSession> {
    const capture = this.captureFailure;
    const allowedOrigin = parseTargetUrl(run.targetUrl).origin;
    run.signal.throwIfAborted();

    const browser = await chromium.launch({ timeout: run.config.timeoutMs });
    try {
      run.signal.throwIfAborted();
      const context = await browser.newContext({
        acceptDownloads: false,
        serviceWorkers: 'block',
      });
      const policyBlocked = new WeakSet<object>();

      await context.route('**/*', async (route) => {
        const request = route.request();
        let url: URL;
        try {
          url = parseTargetUrl(request.url());
        } catch {
          policyBlocked.add(request);
          await route.abort();
          return;
        }
        if (
          url.origin !== allowedOrigin ||
          (request.method() !== 'GET' && request.method() !== 'HEAD')
        ) {
          policyBlocked.add(request);
          await route.abort();
          return;
        }

        try {
          const response = await route.fetch({
            maxRedirects: 0,
            signal: run.signal,
            timeout: run.config.timeoutMs,
          });
          const location = response.headers()['location'];
          if (
            location &&
            [301, 302, 303, 307, 308].includes(response.status()) &&
            parseTargetUrl(new URL(location, url).href).origin !== allowedOrigin
          ) {
            policyBlocked.add(request);
            await route.abort();
            return;
          }
          await route.fulfill({ response });
        } catch {
          await route.abort();
        }
      });
      await context.routeWebSocket('**/*', (socket) => socket.close());

      let visits = 0;
      let visiting = false;
      let closed = false;

      return {
        async visit(value: string) {
          if (closed) throw new Error('Browser session is closed.');
          if (visiting)
            throw new Error('Concurrent page visits are not allowed.');

          const url = parseTargetUrl(value);
          if (url.origin !== allowedOrigin) {
            throw new Error('Cross-origin navigation is not allowed.');
          }
          if (visits >= run.config.maxPages) {
            throw new Error('Page limit exceeded.');
          }
          run.signal.throwIfAborted();

          visits += 1;
          visiting = true;
          try {
            const page = await context.newPage();
            try {
              let javascriptErrors = 0;
              const resourceFailures = new Map<string, ResourceFailure>();
              const addResourceFailure = (
                value: string,
                httpStatus?: number,
              ) => {
                const safeUrl = safeResourceUrl(value, allowedOrigin);
                if (!safeUrl) return;
                const previous = resourceFailures.get(safeUrl);
                if (previous?.httpStatus || (previous && !httpStatus)) return;
                if (!previous && resourceFailures.size >= run.config.maxPages)
                  return;
                resourceFailures.set(safeUrl, {
                  url: safeUrl,
                  ...(httpStatus ? { httpStatus } : {}),
                });
              };
              page.on('pageerror', () => {
                javascriptErrors = Math.min(
                  javascriptErrors + 1,
                  run.config.maxPages,
                );
              });
              page.on('response', (resource) => {
                if (
                  resource.request().resourceType() !== 'document' &&
                  resource.status() >= 400
                ) {
                  addResourceFailure(resource.url(), resource.status());
                }
              });
              page.on('requestfailed', (request) => {
                if (
                  !policyBlocked.has(request) &&
                  request.resourceType() !== 'document' &&
                  (request.method() === 'GET' || request.method() === 'HEAD')
                ) {
                  addResourceFailure(request.url());
                }
              });
              const response = await page.goto(url.href, {
                signal: run.signal,
                timeout: run.config.timeoutMs,
                waitUntil: 'load',
              });
              if (!response) {
                throw new Error('Navigation did not return a response.');
              }

              const finalUrl = parseTargetUrl(response.url());
              if (finalUrl.origin !== allowedOrigin) {
                throw new Error('Cross-origin redirect is not allowed.');
              }
              const links = await page.locator('a[href]').evaluateAll(
                (anchors, { origin, limit }) => {
                  const links: string[] = [];
                  for (const anchor of anchors) {
                    try {
                      const url = new URL((anchor as HTMLAnchorElement).href);
                      if (url.origin !== origin || url.username || url.password)
                        continue;
                      links.push(url.href);
                      if (links.length >= limit) break;
                    } catch {
                      continue;
                    }
                  }
                  return links;
                },
                { origin: allowedOrigin, limit: run.config.maxPages },
              );
              const result = {
                url: finalUrl.href,
                status: response.status(),
                links,
                javascriptErrors,
                resourceFailures: [...resourceFailures.values()],
              };
              if (
                capture &&
                (result.status >= 400 ||
                  result.javascriptErrors ||
                  result.resourceFailures.length)
              ) {
                try {
                  await capture(page, run, visits, result.url);
                } catch {
                  run.signal.throwIfAborted();
                  throw new EvidenceError(
                    'Failure screenshot could not be saved.',
                  );
                }
              }
              return result;
            } finally {
              await page.close();
            }
          } finally {
            visiting = false;
          }
        },
        async close() {
          if (closed) return;
          closed = true;
          await browser.close();
        },
      };
    } catch (error) {
      await browser.close();
      throw error;
    }
  }
}
