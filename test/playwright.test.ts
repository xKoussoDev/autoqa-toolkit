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
