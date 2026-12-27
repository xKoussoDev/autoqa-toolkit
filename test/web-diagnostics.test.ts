import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { PlaywrightAdapter } from '../src/adapters/playwright.js';
import type {
  BrowserAdapter,
  PageSession,
  RunContext,
} from '../src/core/contracts.js';
import {
  WebDiagnosticsAnalyzer,
  WebDiagnosticsRunner,
} from '../src/core/web-diagnostics.js';
import { checkResultSchema } from '../src/core/result.js';

function runContext(targetUrl: string, maxPages = 4): RunContext {
  return {
    runId: 'local-fixture',
    targetUrl,
    config: { schemaVersion: 1, maxPages, timeoutMs: 5_000 },
    signal: new AbortController().signal,
    artifactPath: '.autoqa/runs/local-fixture',
  };
}

describe('HTTP and link diagnostics', () => {
  it('reports 404/500 pages and their source links from a local fixture', async () => {
    const server = createServer((request, response) => {
      if (request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(
          '<a href="/ok">OK</a><a href="/missing">Missing</a><a href="/error">Error</a>',
        );
      } else if (request.url === '/ok') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('<a href="/">Back</a>');
      } else {
        response.writeHead(request.url === '/missing' ? 404 : 500, {
          'content-type': 'text/html',
        });
        response.end('Fixture error');
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const observations = await new WebDiagnosticsRunner(
        new PlaywrightAdapter(),
      ).observe(runContext(`${baseUrl}/`));
      const results = new WebDiagnosticsAnalyzer().analyze(observations);
      expect(results).toHaveLength(7);
      expect(results.filter((result) => result.kind === 'http')).toHaveLength(
        4,
      );
      expect(
        results.filter((result) => result.status === 'failed'),
      ).toHaveLength(4);
      expect(results).toContainEqual(
        expect.objectContaining({
          kind: 'link',
          status: 'failed',
          sourceUrl: `${baseUrl}/`,
          url: `${baseUrl}/missing`,
          httpStatus: 404,
        }),
      );
      expect(results).toContainEqual(
        expect.objectContaining({
          kind: 'link',
          status: 'failed',
          sourceUrl: `${baseUrl}/`,
          url: `${baseUrl}/error`,
          httpStatus: 500,
        }),
      );
      for (const result of results)
        expect(checkResultSchema.safeParse(result).success).toBe(true);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }, 25_000);

  it('respects the page budget, ignores unsupported links and closes the session', async () => {
    const targetUrl = 'http://127.0.0.1:3000/';
    const visited: string[] = [];
    let closed = false;
    const browser: BrowserAdapter = {
      async open(): Promise<PageSession> {
        return {
          async visit(url) {
            visited.push(url);
            return {
              url,
              status: 200,
              javascriptErrors: 0,
              resourceFailures: [],
              links:
                url === targetUrl
                  ? [
                      'mailto:team@example.com',
                      'https://example.com/',
                      '/second',
                      '/third',
                    ]
                  : [targetUrl],
            };
          },
          async close() {
            closed = true;
          },
        };
      },
    };

    const results = new WebDiagnosticsAnalyzer().analyze(
      await new WebDiagnosticsRunner(browser).observe(runContext(targetUrl, 2)),
    );
    expect(visited).toEqual([targetUrl, `${targetUrl}second`]);
    expect(results.filter((result) => result.kind === 'link')).toHaveLength(1);
    expect(closed).toBe(true);
  });

  it('records navigation errors without leaking adapter messages', async () => {
    const targetUrl = 'http://127.0.0.1:3000/';
    const browser: BrowserAdapter = {
      async open(): Promise<PageSession> {
        return {
          async visit(url) {
            if (url.endsWith('/broken')) throw new Error('secret-in-error');
            return {
              url,
              status: 200,
              links: ['/broken'],
              javascriptErrors: 0,
              resourceFailures: [],
            };
          },
          async close() {},
        };
      },
    };

    const results = new WebDiagnosticsAnalyzer().analyze(
      await new WebDiagnosticsRunner(browser).observe(runContext(targetUrl, 2)),
    );
    expect(results.filter((result) => result.status === 'error')).toHaveLength(
      2,
    );
    expect(JSON.stringify(results)).not.toContain('secret-in-error');
  });

  it('maps JavaScript and resource failures to valid checks', async () => {
    const targetUrl = 'http://127.0.0.1:3000/';
    const browser: BrowserAdapter = {
      async open(): Promise<PageSession> {
        return {
          async visit(url) {
            return {
              url,
              status: 200,
              links: [],
              javascriptErrors: 1,
              resourceFailures: [
                {
                  url: `${targetUrl}missing.js?token=private`,
                  httpStatus: 404,
                },
                { url: `${targetUrl}offline.png?token=private` },
                { url: 'https://example.com/blocked', httpStatus: 500 },
                { url: 'invalid URL' },
                { url: targetUrl + 'bad-status', httpStatus: 600 },
              ],
            };
          },
          async close() {},
        };
      },
    };

    const results = new WebDiagnosticsAnalyzer().analyze(
      await new WebDiagnosticsRunner(browser).observe(runContext(targetUrl, 5)),
    );
    expect(results).toHaveLength(4);
    expect(results).toContainEqual(
      expect.objectContaining({
        kind: 'javascript',
        status: 'failed',
        url: targetUrl,
      }),
    );
    expect(results).toContainEqual(
      expect.objectContaining({
        kind: 'resource',
        status: 'failed',
        url: `${targetUrl}missing.js`,
        sourceUrl: targetUrl,
        httpStatus: 404,
      }),
    );
    for (const result of results)
      expect(checkResultSchema.safeParse(result).success).toBe(true);
    expect(JSON.stringify(results)).not.toContain('token=private');
    expect(JSON.stringify(results)).not.toContain('example.com');
  });
});

describe('diagnostic boundaries', () => {
  it.each([
    ['http://localhost:3000/', 200, 'Cross-origin page result'],
    ['http://127.0.0.1:3000/', 600, 'Invalid HTTP status'],
  ] as const)(
    'rejects an inconsistent browser response from %s with status %i and closes the session',
    async (url, status, message) => {
      let closed = false;
      const runner = new WebDiagnosticsRunner({
        async open() {
          return {
            async visit() {
              return {
                url,
                status,
                links: [],
                javascriptErrors: 0,
                resourceFailures: [],
              };
            },
            async close() {
              closed = true;
            },
          };
        },
      });
      await expect(
        runner.observe(runContext('http://127.0.0.1:3000/')),
      ).rejects.toThrow(message);
      expect(closed).toBe(true);
    },
  );
});
