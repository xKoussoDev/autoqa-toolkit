import { withRunDeadline } from '../src/core/deadline.js';
import { gzipSync } from 'node:zlib';
import {
  maxSessionRequests,
  maxResponseBytes,
  maxActiveRequests,
  RequestPool,
} from '../src/adapters/browser-requests.js';
import { BrowserLimitError } from '../src/core/contracts.js';
import { WebDiagnosticsRunner } from '../src/core/web-diagnostics.js';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { PlaywrightAdapter } from '../src/adapters/playwright.js';
import type { PageSession, RunContext } from '../src/core/contracts.js';

const servers: Server[] = [];
const sessions: PageSession[] = [];

async function startServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function runContext(
  targetUrl: string,
  options: { maxPages?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): RunContext {
  return {
    runId: 'local-fixture',
    targetUrl,
    config: {
      schemaVersion: 1,
      maxPages: options.maxPages ?? 2,
      timeoutMs: options.timeoutMs ?? 5_000,
    },
    signal: options.signal ?? new AbortController().signal,
    artifactPath: '.autoqa/runs/local-fixture',
  };
}

async function openSession(run: RunContext): Promise<PageSession> {
  const session = await new PlaywrightAdapter().open(run);
  sessions.push(session);
  return session;
}

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.closeAllConnections();
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

describe('Playwright browser adapter', () => {
  it('captures page errors and same-origin resource failures without raw secrets', async () => {
    let outsideRequests = 0;
    const outside = await startServer((_request, response) => {
      outsideRequests += 1;
      response.end('outside');
    });
    const baseUrl = await startServer((request, response) => {
      if (request.url?.startsWith('/missing.css')) {
        response.writeHead(404, { 'content-type': 'text/css' });
        response.end('missing');
        return;
      }
      if (request.url?.startsWith('/broken.png')) {
        response.destroy();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(`
        <link rel="stylesheet" href="/missing.css?token=private-value">
        <img src="/broken.png?token=private-value">
        <img src="${outside}/external.png">
        <script>throw new Error('private-value');</script>
      `);
    });
    const session = await openSession(runContext(baseUrl, { maxPages: 3 }));

    const visit = await session.visit(`${baseUrl}/`);
    expect(visit.javascriptErrors).toBe(1);
    expect(visit.resourceFailures).toEqual(
      expect.arrayContaining([
        { url: `${baseUrl}/missing.css`, httpStatus: 404 },
        { url: `${baseUrl}/broken.png` },
      ]),
    );
    expect(visit.resourceFailures).toHaveLength(2);
    expect(JSON.stringify(visit)).not.toContain('private-value');
    expect(JSON.stringify(visit)).not.toContain(outside);
    expect(outsideRequests).toBe(0);
  }, 20_000);

  it('returns only same-origin HTTP links from the loaded page', async () => {
    const baseUrl = await startServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(`
        <a href="/inside#section">Inside</a>
        <a href="mailto:team@example.com">Mail</a>
        <a href="https://example.com/outside">Outside</a>
      `);
    });
    const session = await openSession(runContext(baseUrl));

    await expect(session.visit(`${baseUrl}/`)).resolves.toEqual({
      url: `${baseUrl}/`,
      status: 200,
      links: [`${baseUrl}/inside#section`],
      javascriptErrors: 0,
      resourceFailures: [],
    });
  }, 20_000);

  it('visits local pages, follows same-origin redirects and enforces maxPages', async () => {
    const baseUrl = await startServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/next' }).end();
        return;
      }
      response.writeHead(request.url === '/next' ? 201 : 200, {
        'content-type': 'text/html',
      });
      response.end('<title>Local fixture</title>');
    });
    const session = await openSession(runContext(baseUrl));

    await expect(session.visit(`${baseUrl}/`)).resolves.toEqual({
      url: `${baseUrl}/`,
      status: 200,
      links: [],
      javascriptErrors: 0,
      resourceFailures: [],
    });
    await expect(session.visit(`${baseUrl}/redirect`)).resolves.toEqual({
      url: `${baseUrl}/next`,
      status: 201,
      links: [],
      javascriptErrors: 0,
      resourceFailures: [],
    });
    await expect(session.visit(`${baseUrl}/third`)).rejects.toThrow(
      'Page limit exceeded.',
    );
    await session.close();
    await expect(session.visit(`${baseUrl}/`)).rejects.toThrow(
      'Browser session is closed.',
    );
  }, 20_000);

  it('blocks a redirect to another origin before contacting it', async () => {
    let outsideRequests = 0;
    const outside = await startServer((_request, response) => {
      outsideRequests += 1;
      response.end('outside');
    });
    const inside = await startServer((_request, response) => {
      response.writeHead(302, { location: `${outside}/outside` }).end();
    });
    const session = await openSession(runContext(inside));

    await expect(session.visit(`${inside}/`)).rejects.toThrow();
    expect(outsideRequests).toBe(0);
    await expect(session.visit(`${outside}/`)).rejects.toThrow(
      'Cross-origin navigation is not allowed.',
    );
  }, 20_000);

  it('blocks a cross-origin stylesheet redirect while loading a local page', async () => {
    let outsideRequests = 0;
    const outside = await startServer((_request, response) => {
      outsideRequests += 1;
      response.end('body { color: red; }');
    });
    const inside = await startServer((request, response) => {
      if (request.url === '/style.css') {
        response.writeHead(302, { location: '/second-hop' }).end();
        return;
      }
      if (request.url === '/second-hop') {
        response.writeHead(302, { location: `${outside}/style.css` }).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<link rel="stylesheet" href="/style.css">Local page');
    });
    const session = await openSession(runContext(inside));

    await expect(session.visit(`${inside}/`)).resolves.toEqual({
      url: `${inside}/`,
      status: 200,
      links: [],
      javascriptErrors: 0,
      resourceFailures: [],
    });
    expect(outsideRequests).toBe(0);
  }, 20_000);

  it('blocks POST requests initiated by a local page', async () => {
    let postRequests = 0;
    const baseUrl = await startServer((request, response) => {
      if (request.method === 'POST') {
        postRequests += 1;
        response.end('sent');
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(`
        <script>
          const request = new XMLHttpRequest();
          request.open('POST', '/submit', false);
          try { request.send('payload'); } catch {}
        </script>
      `);
    });
    const session = await openSession(runContext(baseUrl));

    await expect(session.visit(`${baseUrl}/`)).resolves.toMatchObject({
      status: 200,
    });
    expect(postRequests).toBe(0);
  }, 20_000);

  it('cancels an in-flight navigation', async () => {
    let requestStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const baseUrl = await startServer(() => requestStarted());
    const controller = new AbortController();
    const session = await openSession(
      runContext(baseUrl, { signal: controller.signal }),
    );

    const navigation = session.visit(`${baseUrl}/slow`);
    await started;
    controller.abort();
    await expect(navigation).rejects.toThrow();
  }, 20_000);

  it('times out when a local page never responds', async () => {
    const baseUrl = await startServer(() => undefined);
    const session = await openSession(
      runContext(baseUrl, { timeoutMs: 2_000 }),
    );

    await expect(session.visit(`${baseUrl}/slow`)).rejects.toThrow(/Timeout/);
  }, 20_000);
});

describe('browser request limits', () => {
  it('shares the request budget across sequential pages in one session', async () => {
    let requests = 0;
    const resourcesPerPage = 16;
    const base = await startServer((req, res) => {
      requests++;
      if (req.url?.endsWith('.css')) {
        res.writeHead(200, { 'content-type': 'text/css' }).end('body{}');
        return;
      }
      res
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          Array.from(
            { length: resourcesPerPage },
            (_, index) =>
              `<link rel="stylesheet" href="/style-${req.url?.slice(1)}-${index}.css">`,
          ).join(''),
        );
    });
    const session = await openSession(
      runContext(base, { maxPages: 8, timeoutMs: 15_000 }),
    );
    for (let page = 0; page < 7; page++) {
      await expect(
        session.visit(`${base}/page-${page}`),
      ).resolves.toMatchObject({
        status: 200,
      });
    }
    await expect(session.visit(`${base}/page-7`)).rejects.toThrow(
      'Browser session request limit exceeded.',
    );
    expect(requests).toBeLessThanOrEqual(maxSessionRequests);
  }, 40_000);

  it('allows the exact byte boundary and stops declared, chunked and compressed overflow', async () => {
    const body = Buffer.alloc(maxResponseBytes, 32);
    const base = await startServer((req, res) => {
      res.setHeader('content-type', 'text/html');
      switch (req.url) {
        case '/loop':
          res.writeHead(302, { location: '/loop' }).end();
          break;
        case '/exact':
          res.end(body);
          break;
        case '/declared':
          res.writeHead(200, { 'content-length': maxResponseBytes + 1 });
          res.flushHeaders();
          break;
        case '/chunked':
          res.write(body);
          res.write('x');
          break;
        case '/gzip':
          res.setHeader('content-encoding', 'gzip');
          res.end(gzipSync(Buffer.alloc(maxResponseBytes + 1)));
          break;
        default:
          res.end('ok');
      }
    });
    const session = await openSession(
      runContext(base, { maxPages: 6, timeoutMs: 15000 }),
    );
    await expect(session.visit(base + '/exact')).resolves.toMatchObject({
      status: 200,
    });
    for (const path of ['/declared', '/chunked', '/gzip']) {
      await expect(session.visit(base + path)).rejects.toThrow(
        BrowserLimitError,
      );
    }
    await expect(session.visit(base + '/loop')).rejects.toThrow(
      'Browser redirect limit',
    );
    await expect(session.visit(base + '/ok')).resolves.toMatchObject({
      status: 200,
    });
  }, 45000);

  it('keeps redirected subresources inside the byte limit and propagates runner errors', async () => {
    const base = await startServer((req, res) => {
      if (req.url === '/')
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end('<link rel="stylesheet" href="/redirect">');
      else if (req.url === '/redirect')
        res.writeHead(302, { location: '/large' }).end();
      else
        res
          .writeHead(200, {
            'content-type': 'text/css',
            'content-length': maxResponseBytes + 1,
          })
          .end(Buffer.alloc(maxResponseBytes + 1, 32));
    });
    await expect(
      new WebDiagnosticsRunner(new PlaywrightAdapter()).observe(
        runContext(base, { timeoutMs: 15000 }),
      ),
    ).rejects.toThrow(BrowserLimitError);
  }, 30000);

  it('limits parallel transfers while completing queued resources', async () => {
    let active = 0,
      peak = 0,
      completed = 0;
    const count = maxActiveRequests * 3;
    const base = await startServer((req, res) => {
      if (req.url === '/') {
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end(
            Array.from(
              { length: count },
              (_, i) => '<link rel="stylesheet" href="/' + i + '.css">',
            ).join(''),
          );
        return;
      }
      peak = Math.max(peak, ++active);
      setTimeout(() => {
        active--;
        completed++;
        res
          .writeHead(200, {
            'content-type': 'text/css',
            'content-encoding': 'gzip',
          })
          .end(gzipSync('body{}'));
      }, 100);
    });
    const session = await openSession(runContext(base, { timeoutMs: 15000 }));
    await expect(session.visit(base + '/')).resolves.toMatchObject({
      resourceFailures: [],
    });
    expect(completed).toBe(count);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(maxActiveRequests);
  }, 30000);

  it('cancels active and waiting transfers when the run stops', async () => {
    const controller = new AbortController();
    let started = 0;
    let closed = 0;
    const base = await startServer((req, res) => {
      if (req.url === '/') {
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end(
            Array.from(
              { length: 12 },
              (_, i) => '<img src="/' + i + '.png">',
            ).join(''),
          );
        return;
      }
      res.on('close', () => {
        closed++;
      });
      res.writeHead(200, { 'content-type': 'image/png' });
      res.write('partial');
      if (++started === maxActiveRequests) controller.abort();
    });
    const session = await openSession(
      runContext(base, { signal: controller.signal, timeoutMs: 15000 }),
    );
    await expect(session.visit(base + '/')).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect.poll(() => closed).toBe(maxActiveRequests);
    expect(started).toBe(maxActiveRequests);
  }, 30000);

  it('bounds the queue, removes cancelled waiters and releases capacity after failures', async () => {
    const pool = new RequestPool();
    const controller = new AbortController();
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    const busy = Array.from({ length: maxActiveRequests }, () =>
      pool.run(controller.signal, () => promise),
    );
    const queued = new AbortController();
    let started = false;
    const pending = Array.from({ length: 32 }, () =>
      pool.run(AbortSignal.any([queued.signal]), async () => {
        started = true;
      }),
    );
    await expect(pool.run(controller.signal, async () => {})).rejects.toThrow(
      BrowserLimitError,
    );
    queued.abort();
    const outcomes = await Promise.allSettled(pending);
    expect(outcomes.every((r) => r.status === 'rejected')).toBe(true);
    resolve();
    await Promise.all(busy);
    expect(started).toBe(false);
    await expect(
      pool.run(controller.signal, async () => {
        throw new Error('fixture');
      }),
    ).rejects.toThrow('fixture');
    await pool.run(controller.signal, async () => {
      started = true;
    });
    expect(started).toBe(true);
  });
});

it('closes Chromium during capture and preserves the caller cancellation reason', async () => {
  const base = await startServer((_req, res) =>
    res.writeHead(404, { 'content-type': 'text/html' }).end('<p>Missing</p>'),
  );
  const controller = new AbortController();
  const reason = new Error('Cancelled by caller');
  const run = runContext(base, { signal: controller.signal, timeoutMs: 15000 });
  let closed = false;
  const adapter = new PlaywrightAdapter(async (page, context) => {
    const closing = page.waitForEvent('close', { timeout: 5000 });
    controller.abort(reason);
    await closing;
    closed = page.isClosed();
    context.signal.throwIfAborted();
  });
  const runner = new WebDiagnosticsRunner(adapter);
  await expect(
    withRunDeadline(run, 20000, (context) => runner.observe(context)),
  ).rejects.toBe(reason);
  expect(closed).toBe(true);
}, 30000);
