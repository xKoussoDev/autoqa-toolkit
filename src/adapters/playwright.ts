import { checkpoint } from '../core/deadline.js';
import { chromium, type Page } from 'playwright';
import {
  readResponse,
  RequestBudget,
  RequestPool,
} from './browser-requests.js';
import { BrowserLimitError, EvidenceError } from '../core/contracts.js';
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

const maxRedirects = 10;
type Navigation = { page: Page; url: string; next?: string };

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

    const browser = await chromium
      .launch({ timeout: checkpoint(run) })
      .catch((error) => {
        checkpoint(run);
        throw error;
      });
    let closing: Promise<void> | undefined;
    const closeBrowser = () => {
      run.signal.removeEventListener('abort', onAbort);
      return (closing ??= browser.close());
    };
    const onAbort = () => {
      void closeBrowser().catch(() => undefined);
    };
    run.signal.addEventListener('abort', onAbort, { once: true });
    try {
      checkpoint(run);
      const context = await browser.newContext({
        acceptDownloads: false,
        serviceWorkers: 'block',
      });
      const pool = new RequestPool();
      const budget = new RequestBudget();
      let current: AbortController | undefined;
      let navigation: Navigation | undefined;
      const redirected = new WeakMap<object, string>();
      const policyBlocked = new WeakSet<object>();

      await context.route('**/*', async (route) => {
        const request = route.request();
        let url: URL;
        const visit = current;
        const abort = () => route.abort().catch(() => undefined);
        try {
          url = parseTargetUrl(request.url());
        } catch {
          policyBlocked.add(request);
          return abort();
        }
        const method = request.method();
        if (
          !visit ||
          url.origin !== allowedOrigin ||
          (method !== 'GET' && method !== 'HEAD')
        ) {
          policyBlocked.add(request);
          return abort();
        }

        const signal = AbortSignal.any([
          run.signal,
          visit.signal,
          AbortSignal.timeout(run.config.timeoutMs),
        ]);
        try {
          await pool.run(signal, async () => {
            const headers = await request.allHeaders();
            let target = url;
            for (let hop = 0; ; hop++) {
              const response = await readResponse(
                target,
                method,
                headers,
                signal,
                budget,
              );
              signal.throwIfAborted();
              const location = response.headers['location'];
              if (
                !location ||
                ![301, 302, 303, 307, 308].includes(response.status)
              ) {
                if (hop > 0) redirected.set(request, target.href);
                await route.fulfill(response);
                return;
              }
              if (hop >= maxRedirects)
                throw new BrowserLimitError('Browser redirect limit exceeded.');
              const next = parseTargetUrl(new URL(location, target).href);
              if (next.origin !== allowedOrigin) {
                policyBlocked.add(request);
                return abort();
              }
              // Chromium may skip route interception after a native redirect.
              // Restart top-level navigation to preserve the final document base URL.
              if (
                navigation &&
                request.isNavigationRequest() &&
                request.frame() === navigation.page.mainFrame() &&
                request.url() === navigation.url
              ) {
                navigation.next = next.href;
                const cookie = response.headers['set-cookie'];
                return route.fulfill({
                  status: 200,
                  contentType: 'text/html',
                  body: '<!doctype html>',
                  headers: cookie ? { 'set-cookie': cookie } : {},
                });
              }
              delete headers['cookie'];
              target = next;
            }
          });
        } catch (error) {
          if (error instanceof BrowserLimitError) visit.abort(error);
          await abort();
        }
      });
      await context.routeWebSocket('**/*', (socket) => socket.close());

      checkpoint(run);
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
          checkpoint(run);

          visits += 1;
          visiting = true;
          const visit = new AbortController();
          current = visit;
          const signal = AbortSignal.any([run.signal, visit.signal]);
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
                  addResourceFailure(
                    redirected.get(resource.request()) ?? resource.url(),
                    resource.status(),
                  );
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
              const deadline = performance.now() + checkpoint(run);
              let destination = url;
              let response;
              for (let hop = 0; ; hop++) {
                const timeout = Math.ceil(deadline - performance.now());
                if (timeout <= 0) throw new Error('Timeout during navigation.');
                destination.hash = '';
                const attempt: Navigation = {
                  page,
                  url: destination.href,
                };
                navigation = attempt;
                try {
                  response = await page.goto(destination.href, {
                    signal,
                    timeout,
                    waitUntil: 'load',
                  });
                  if (!attempt.next) break;
                  if (hop >= maxRedirects)
                    throw new BrowserLimitError(
                      'Browser redirect limit exceeded.',
                    );
                  destination = parseTargetUrl(attempt.next);
                } finally {
                  navigation = undefined;
                }
              }
              signal.throwIfAborted();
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
                  signal.throwIfAborted();
                  await capture(page, { ...run, signal }, visits, result.url);
                } catch {
                  checkpoint(run);
                  throw new EvidenceError(
                    'Failure screenshot could not be saved.',
                  );
                }
              }
              signal.throwIfAborted();
              return result;
            } finally {
              await page.close();
            }
          } catch (error) {
            checkpoint(run);
            signal.throwIfAborted();
            throw error;
          } finally {
            current = undefined;
            visit.abort();
            visiting = false;
          }
        },
        async close() {
          if (closed) return;
          closed = true;
          current?.abort();
          await closeBrowser();
        },
      };
    } catch (error) {
      await closeBrowser();
      checkpoint(run);
      throw error;
    }
  }
}
