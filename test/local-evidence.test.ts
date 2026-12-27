import { randomUUID } from 'node:crypto';
import {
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
