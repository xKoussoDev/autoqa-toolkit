import { orchestrateRun } from '../src/core/orchestrate.js';
import packageJson from '../package.json' with { type: 'json' };
import { withRunDeadline } from '../src/core/deadline.js';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { loadConfig } from '../src/adapters/config-file.js';
import { createProgram } from '../src/cli.js';
import type { RunResult } from '../src/core/result.js';
import { randomUUID } from 'node:crypto';
import {
  writeFile,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  mkdir,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { LocalEvidence } from '../src/adapters/local-evidence.js';
import { PlaywrightAdapter } from '../src/adapters/playwright.js';
import { EvidenceError, type RunContext } from '../src/core/contracts.js';
import {
  WebDiagnosticsRunner,
  WebDiagnosticsAnalyzer,
} from '../src/core/web-diagnostics.js';

let root: string;
let run: RunContext;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'autoqa-'));
  const runId = randomUUID();
  run = {
    runId,
    artifactPath: '.autoqa/runs/' + runId,
    signal: new AbortController().signal,
    config: { schemaVersion: 1, maxPages: 3, timeoutMs: 15000 },
    targetUrl: 'http://127.0.0.1/',
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('rejects traversal, alternate destinations and existing runs', async () => {
  await expect(
    LocalEvidence.create({ ...run, runId: '../escape' }, root),
  ).rejects.toThrow();
  await expect(
    LocalEvidence.create({ ...run, artifactPath: '../escape' }, root),
  ).rejects.toThrow();
  expect(await readdir(root)).toEqual([]);
  await LocalEvidence.create(run, root);
  await expect(LocalEvidence.create(run, root)).rejects.toMatchObject({
    code: 'EEXIST',
  });
});

it('refuses a linked runs directory', async () => {
  await mkdir(join(root, '.autoqa'));
  await mkdir(join(root, 'other'));
  await symlink(join(root, 'other'), join(root, '.autoqa', 'runs'), 'junction');
  await expect(LocalEvidence.create(run, root)).rejects.toThrow('Unsafe');
  expect(await readdir(join(root, 'other'))).toEqual([]);
});

it('keeps evidence errors distinct from navigation failures', async () => {
  const runner = new WebDiagnosticsRunner({
    async open() {
      return {
        async visit() {
          throw new EvidenceError('storage');
        },
        async close() {},
      };
    },
  });
  await expect(runner.observe(run)).rejects.toThrow(EvidenceError);
});

it('saves only failure layouts, a redacted log and a correlated manifest', async () => {
  const server = createServer((request, response) => {
    const home = request.url?.startsWith('/home');
    response.writeHead(home ? 200 : 404, { 'content-type': 'text/html' });
    response.end(
      home
        ? '<a href="/private-A">One</a><a href="/private-B">Two</a>'
        : '<div style="width:200px;height:100px;background:' +
            (request.url === '/private-A' ? 'red' : 'blue') +
            '">' +
            request.url +
            '<input value="private-value"></div>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    run.targetUrl =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/home?private-key#private-fragment';
    const evidence = await LocalEvidence.create(run, root);
    const startedAt = new Date().toISOString();
    const observations = await new WebDiagnosticsRunner(
      new PlaywrightAdapter(evidence.capture),
    ).observe(run);
    const results = new WebDiagnosticsAnalyzer()
      .analyze(observations)
      .map((item) => ({
        ...item,
        message: 'private-message',
        id: 'private-id',
      }));
    await evidence.write(
      {
        schemaVersion: 1,
        runId: run.runId,
        toolVersion: '0.1.0-dev.0',
        targetUrl: run.targetUrl,
        startedAt,
        finishedAt: new Date().toISOString(),
        status: 'failed',
        results,
      },
      run,
    );
    const dir = join(root, run.artifactPath);
    expect((await readdir(dir)).sort()).toEqual([
      'failures.jsonl',
      'manifest.json',
      'report.html',
      'report.json',
      'visit-2.png',
      'visit-3.png',
    ]);
    const png = await readFile(join(dir, 'visit-2.png'));
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.equals(await readFile(join(dir, 'visit-3.png')))).toBe(true);
    const manifest = await readFile(join(dir, 'manifest.json'), 'utf8');
    const log = await readFile(join(dir, 'failures.jsonl'), 'utf8');
    expect(manifest + log).not.toMatch(/private-|127\.0\.0\.1/);
    const data = JSON.parse(manifest);
    const html = await readFile(join(dir, 'report.html'), 'utf8');
    const json = await readFile(join(dir, 'report.json'), 'utf8');
    expect(html + json).not.toMatch(/private-|127\.0\.0\.1/);
    const report = JSON.parse(json);
    expect(report.checks).toEqual(data.checks);
    expect(report.screenshots).toEqual(data.screenshots);
    expect(report.counts).toMatchObject({ passed: 1, failed: 4 });
    expect(html).toContain('href="visit-2.png"');
    expect(data.runId).toBe(run.runId);
    expect(data.checks).toHaveLength(5);
    expect(data.screenshots[0].page).toBe(data.checks[1].target);
    expect(
      log
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual(data.checks.slice(1));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 45000);

function completedRun(): RunResult {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    runId: run.runId,
    toolVersion: '0.1.0-dev.0',
    targetUrl: run.targetUrl,
    startedAt: now,
    finishedAt: now,
    status: 'passed',
    results: [],
  };
}

it('rejects mismatched results and cancellation before persisting any output', async () => {
  const evidence = await LocalEvidence.create(run, root);
  const result = completedRun();
  await expect(
    evidence.write({ ...result, runId: randomUUID() }, run),
  ).rejects.toThrow('Invalid evidence result');
  await expect(
    evidence.write({ ...result, targetUrl: run.targetUrl + 'other' }, run),
  ).rejects.toThrow('Invalid evidence result');
  await expect(
    evidence.write(result, { ...run, signal: AbortSignal.abort() }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(await readdir(join(root, run.artifactPath))).toEqual([]);
});

it('preserves a pre-existing report and leaves interrupted output without a completion manifest', async () => {
  const evidence = await LocalEvidence.create(run, root);
  const dir = join(root, run.artifactPath);
  const path = join(dir, 'report.html');
  await writeFile(path, 'existing');
  await expect(evidence.write(completedRun(), run)).rejects.toMatchObject({
    code: 'EEXIST',
  });
  expect(await readFile(path, 'utf8')).toBe('existing');
  expect(await readdir(dir)).not.toContain('manifest.json');
});

it('keeps CLI validation offline and carries mixed diagnostics into private offline reports', async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const url = request.url ?? '';
    requests.push(url);
    if (url.startsWith('/private-style')) {
      response
        .writeHead(500, { 'content-type': 'text/css' })
        .end('/* private-response */');
    } else if (url.startsWith('/private-missing')) {
      response
        .writeHead(404, { 'content-type': 'text/html' })
        .end('<p>private-page</p>');
    } else {
      response.writeHead(200, { 'content-type': 'text/html' }).end(`
 <link rel="stylesheet" href="/private-style?private-query">
 <a href="/private-missing#private-anchor">Missing</a>
 <a href="/outside-budget">Beyond budget</a>
 <script>throw new Error("private-exception")</script>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    run.targetUrl =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/private-start?private-token';
    const configPath = join(root, 'autoqa.yaml');
    await writeFile(
      configPath,
      'schemaVersion: 1\nmaxPages: 2\ntimeoutMs: 15000\n',
    );
    const cli = createProgram();
    let stderr = '';
    cli.commands
      .find((c) => c.name() === 'scan')!
      .exitOverride()
      .configureOutput({
        writeErr: (text) => {
          stderr += text;
        },
      });
    await expect(
      cli.parseAsync([
        'node',
        'autoqa',
        'scan',
        run.targetUrl,
        '--config',
        configPath,
      ]),
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(stderr).toContain('not available yet');
    expect(stderr).not.toContain('private-');
    expect(requests).toEqual([]);
    run.config = await loadConfig(configPath);
    const outcome = await orchestrateRun(run, localOptions(45000));
    expect(outcome).toEqual({ status: 'failed', exitCode: 1 });
    expect(requests).not.toContain('/outside-budget');
    const dir = join(root, run.artifactPath);
    const read = (file: string) => readFile(join(dir, file), 'utf8');
    const [manifest, log, json, html] = await Promise.all([
      read('manifest.json'),
      read('failures.jsonl'),
      read('report.json'),
      read('report.html'),
    ]);
    expect([manifest, log, json, html].join('')).not.toMatch(
      /private-|127\.0\.0\.1/,
    );
    const report = JSON.parse(json);
    expect(report.status).toBe(outcome.status);
    expect(report.toolVersion).toBe(packageJson.version);
    expect(report.checks).toMatchObject([
      { kind: 'http', status: 'passed', httpStatus: 200 },
      { kind: 'javascript', status: 'failed' },
      { kind: 'resource', status: 'failed', httpStatus: 500 },
      { kind: 'http', status: 'failed', httpStatus: 404 },
      { kind: 'link', status: 'failed', httpStatus: 404 },
    ]);
    expect(report.checks).toEqual(JSON.parse(manifest).checks);
    expect(report.checks[4].source).toBe(report.target);
    expect(report.checks[4].target).toBe(report.checks[3].target);
    expect(
      log
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual(report.checks.slice(1));
    const browser = await chromium.launch({ timeout: 15000 });
    try {
      const page = await browser.newPage({ offline: true });
      const loaded: string[] = [];
      page.on('request', (request) => loaded.push(request.url()));
      const local = (name: string) => pathToFileURL(join(dir, name)).href;
      await page.goto(local('report.html'));
      expect(await page.locator('tbody tr').count()).toBe(report.total);
      expect(await page.locator('[data-count="failed"]').textContent()).toBe(
        String(report.counts.failed),
      );
      const links = await page
        .locator('a')
        .evaluateAll((nodes) =>
          nodes.map((node) => (node as HTMLAnchorElement).href),
        );
      expect(links).toEqual([local('visit-1.png'), local('visit-2.png')]);
      for (const link of links) {
        await page.goto(link);
        expect(
          await page
            .locator('img')
            .evaluate((img) => (img as HTMLImageElement).naturalWidth),
        ).toBeGreaterThan(0);
      }
      expect(loaded).toEqual([local('report.html'), ...links]);
    } finally {
      await browser.close();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 60000);

it('removes an interrupted manifest while retaining previously completed reports', async () => {
  const evidence = await LocalEvidence.create(run, root);
  const dir = join(root, run.artifactPath);
  const controller = new AbortController();
  const context = {
    ...run,
    signal: controller.signal,
    remainingMs() {
      if (existsSync(join(dir, 'manifest.json'))) controller.abort();
      return 1000;
    },
  };
  await expect(
    withRunDeadline(context, 5000, (scoped) =>
      evidence.write(completedRun(), scoped),
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect((await readdir(dir)).sort()).toEqual([
    'failures.jsonl',
    'report.html',
    'report.json',
  ]);
});

it('stops stalled navigation at the run deadline and closes the connection without a manifest', async () => {
  let contacted = false;
  let disconnected = false;
  const server = createServer((_request, response) => {
    contacted = true;
    response.on('close', () => {
      disconnected = true;
    });
    response.writeHead(200, { 'content-type': 'text/html' }).write('pending');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    run.targetUrl =
      'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/';
    await expect(orchestrateRun(run, localOptions(8000))).resolves.toEqual({
      status: 'timeout',
      exitCode: 2,
    });
    expect(contacted).toBe(true);
    await expect.poll(() => disconnected).toBe(true);
    expect(await readdir(join(root, run.artifactPath))).toEqual([]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 30000);

function localOptions(budgetMs: number) {
  return {
    budgetMs,
    toolVersion: packageJson.version,
    async prepare(context: RunContext) {
      const reporter = await LocalEvidence.create(context, root);
      return {
        reporter,
        runner: new WebDiagnosticsRunner(
          new PlaywrightAdapter(reporter.capture),
        ),
        analyzer: new WebDiagnosticsAnalyzer(),
      };
    },
  };
}

it.each([
  ['clean', 'passed', 0],
  ['disconnected', 'error', 2],
] as const)(
  'reports a %s loopback target through the orchestrator',
  async (mode, status, exitCode) => {
    const server = createServer((_request, response) => {
      if (mode === 'disconnected') response.destroy();
      else
        response
          .writeHead(200, { 'content-type': 'text/html' })
          .end('<p>Ready</p>');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    try {
      run.targetUrl =
        'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/';
      const outcome = await orchestrateRun(run, localOptions(25000));
      expect(outcome).toEqual({ status, exitCode });
      const report = JSON.parse(
        await readFile(join(root, run.artifactPath, 'report.json'), 'utf8'),
      );
      expect(report.status).toBe(status);
      expect(report.total).toBe(1);
      expect(report.counts[status]).toBe(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
  35000,
);
