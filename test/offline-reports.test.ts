import { chromium } from 'playwright';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { renderReports } from '../src/adapters/offline-reports.js';
import { checkStatusSchema } from '../src/core/result.js';

const time = '2026-12-27T00:00:00Z';
const empty = {
  runId: '041ca592-6c19-40bd-b26c-eae249279231',
  toolVersion: '0.1.0-dev.0',
  startedAt: time,
  finishedAt: time,
  status: 'cancelled' as const,
  target: 'url-1',
  checks: [],
  screenshots: [],
};

it('keeps the checked-in synthetic HTML and JSON in sync with the reporter', async () => {
  const example = new URL('../examples/offline-report/', import.meta.url);
  const summary = JSON.parse(
    await readFile(new URL('summary.json', example), 'utf8'),
  ) as Parameters<typeof renderReports>[0];
  const { html, json } = renderReports(summary);
  const committedJson = await readFile(new URL('report.json', example), 'utf8');
  const committedHtml = await readFile(new URL('report.html', example), 'utf8');
  const report = JSON.parse(committedJson);

  expect(committedJson).toBe(json);
  expect(committedHtml.replaceAll('\r\n', '\n')).toBe(
    html.replaceAll('\r\n', '\n'),
  );
  expect(report.total).toBe(summary.checks.length);
  for (const status of checkStatusSchema.options) {
    expect(report.counts[status]).toBe(
      summary.checks.filter((check) => check.status === status).length,
    );
  }
  expect(
    summary.checks.every((check) => /^url-[1-9]\d*$/.test(check.target)),
  ).toBe(true);
  expect(committedHtml).not.toMatch(/https?:\/\//);
});

it('shows empty runs with zero totals and no evidence links', () => {
  const { html, json } = renderReports(empty);
  expect(html).toContain('No checks recorded.');
  expect(html).not.toContain('<a ');
  expect(JSON.parse(json).total).toBe(0);
  expect(Object.values(JSON.parse(json).counts)).toEqual(
    checkStatusSchema.options.map(() => 0),
  );
});

it('rejects external and traversal layout links', () => {
  for (const file of [
    '../visit-1.png',
    'https://example.invalid/visit-1.png',
    'visit-1.png" onclick="alert(1)',
  ]) {
    expect(() =>
      renderReports({
        ...empty,
        screenshots: [{ visit: 1, page: 'url-1', file }],
      }),
    ).toThrow('Invalid layout');
  }
});

it('opens offline in Chromium with matching per-status totals and escaped cells', async () => {
  const hostile =
    '<img src="https://example.invalid/"> & <script>alert(1)</script>';
  const checks = [...checkStatusSchema.options, 'failed' as const].map(
    (status, index) => ({
      check: index + 1,
      kind: 'http' as const,
      status,
      target: hostile,
      source: undefined,
      httpStatus: status === 'failed' ? 404 : undefined,
      observedAt: time,
    }),
  );
  const { json, html } = renderReports({ ...empty, checks });
  const report = JSON.parse(json);
  const dir = await mkdtemp(join(tmpdir(), 'autoqa-reports-'));
  try {
    const path = join(dir, 'report.html');
    await writeFile(path, html);
    const browser = await chromium.launch({ timeout: 15000 });
    try {
      const page = await browser.newPage({ offline: true });
      const requests: string[] = [];
      page.on('request', (req) => requests.push(req.url()));
      await page.goto(pathToFileURL(path).href);
      expect(requests).toEqual([pathToFileURL(path).href]);
      expect(await page.locator('script,img,iframe,link').count()).toBe(0);
      expect(await page.locator('tbody tr').count()).toBe(checks.length);
      expect(await page.locator('tbody td').nth(3).textContent()).toBe(hostile);
      expect(report.total).toBe(checks.length);
      expect(await page.locator('[data-count="total"]').textContent()).toBe(
        String(report.total),
      );
      for (const key of checkStatusSchema.options) {
        expect(report.counts[key]).toBe(
          checks.filter((item) => item.status === key).length,
        );
        expect(
          await page.locator('[data-count="' + key + '"]').textContent(),
        ).toBe(String(report.counts[key]));
      }
    } finally {
      await browser.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
