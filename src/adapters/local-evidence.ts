import { checkpoint } from '../core/deadline.js';
import { renderReports } from './offline-reports.js';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { z } from 'zod';
import type { Reporter, RunContext } from '../core/contracts.js';
import { runResultSchema, type RunResult } from '../core/result.js';

async function ensureDirectory(path: string) {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (!(await lstat(path)).isDirectory())
    throw new Error('Unsafe evidence directory.');
}

// Never take a screenshot of untrusted pixels. Draw only coarse viewport
// geometry in a fresh context with no target scripts, styles or storage.
async function layoutScreenshot(page: Page, run: RunContext) {
  const browser = page.context().browser();
  if (!browser) throw new Error('Browser unavailable.');
  const boxes = await page.locator('body *').evaluateAll((elements) =>
    elements.slice(0, 256).map((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return [left, top, right, bottom];
    }),
  );
  checkpoint(run);
  const preview = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  try {
    checkpoint(run);
    await preview.evaluate((rectangles) => {
      document.body.style.margin = '0';
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      document.body.append(canvas);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#dae6ef';
      ctx.strokeStyle = '#31536a';
      for (const rect of rectangles) {
        if (
          !Array.isArray(rect) ||
          rect.length !== 4 ||
          !rect.every(Number.isFinite)
        )
          continue;
        const [x, y, r, b] = rect.map(
          (v, i) =>
            Math.round(Math.max(0, Math.min(i % 2 ? 720 : 1280, v)) / 8) * 8,
        ) as [number, number, number, number];
        if (r <= x || b <= y) continue;
        ctx.fillRect(x, y, r - x, b - y);
        ctx.strokeRect(x, y, r - x, b - y);
      }
    }, boxes);
    return await preview.screenshot({ timeout: checkpoint(run) });
  } finally {
    await preview.close();
  }
}

async function writeArtifact(
  run: RunContext,
  path: string,
  data: string | Buffer,
) {
  checkpoint(run);
  // Only clean up files this call successfully created.
  const file = await open(path, 'wx', 0o600);
  try {
    try {
      checkpoint(run);
      await file.writeFile(data, { signal: run.signal });
    } finally {
      await file.close();
    }
    checkpoint(run);
  } catch (error) {
    await unlink(path);
    run.signal.throwIfAborted();
    throw error;
  }
}

export class LocalEvidence implements Reporter {
  private readonly urls = new Map<string, string>();
  private readonly screenshots: {
    visit: number;
    page: string;
    file: string;
  }[] = [];
  private constructor(
    private readonly directory: string,
    private readonly runId: string,
  ) {}

  static async create(run: RunContext, projectRoot = process.cwd()) {
    checkpoint(run);
    const id = z.uuid().parse(run.runId);
    const base = resolve(projectRoot, '.autoqa');
    const runs = join(base, 'runs');
    const directory = join(runs, id);
    if (resolve(projectRoot, run.artifactPath) !== directory)
      throw new Error('Invalid artifact path.');
    await ensureDirectory(base);
    checkpoint(run);
    await ensureDirectory(runs);
    checkpoint(run);
    await mkdir(directory, { mode: 0o700 });
    checkpoint(run);
    return new LocalEvidence(directory, id);
  }

  private reference(url: string) {
    const key = new URL(url);
    key.hash = '';
    if (!this.urls.has(key.href))
      this.urls.set(key.href, 'url-' + (this.urls.size + 1));
    return this.urls.get(key.href)!;
  }

  readonly capture = async (
    page: Page,
    run: RunContext,
    visit: number,
    url: string,
  ) => {
    if (run.runId !== this.runId || !Number.isSafeInteger(visit) || visit < 1)
      throw new Error('Invalid evidence visit.');
    checkpoint(run);
    const file = 'visit-' + visit + '.png';
    const png = await layoutScreenshot(page, run);
    checkpoint(run);
    await writeArtifact(run, join(this.directory, file), png);
    this.screenshots.push({ visit, page: this.reference(url), file });
  };

  async write(result: RunResult, run: RunContext) {
    checkpoint(run);
    const parsed = runResultSchema.safeParse(result);
    if (
      !parsed.success ||
      result.runId !== this.runId ||
      run.runId !== this.runId ||
      result.targetUrl !== run.targetUrl
    )
      throw new Error('Invalid evidence result.');
    const { toolVersion, startedAt, finishedAt, status, results } = parsed.data;
    const { maxPages, timeoutMs } = run.config;
    if (!Number.isSafeInteger(maxPages) || !Number.isSafeInteger(timeoutMs))
      throw new Error('Invalid evidence configuration.');
    const checks = results.map(
      ({ kind, status, url, sourceUrl, observedAt, httpStatus }, index) => ({
        check: index + 1,
        kind,
        status,
        target: this.reference(url),
        source: sourceUrl ? this.reference(sourceUrl) : undefined,
        observedAt,
        httpStatus,
      }),
    );
    const failures = checks.filter((check) =>
      ['failed', 'error', 'timeout'].includes(check.status),
    );
    const log = 'failures.jsonl';
    await writeArtifact(
      run,
      join(this.directory, log),
      failures.map((item) => JSON.stringify(item) + '\n').join(''),
    );
    const manifest = {
      schemaVersion: 1,
      runId: this.runId,
      toolVersion: /^\d+\.\d+\.\d+(?:-dev\.\d+)?$/.test(toolVersion)
        ? toolVersion
        : 'redacted',
      startedAt,
      finishedAt,
      status,
      target: this.reference(run.targetUrl),
      config: { schemaVersion: 1, maxPages, timeoutMs },
      checks,
      log,
      screenshots: this.screenshots,
    };
    checkpoint(run);
    const { html, json } = renderReports(manifest);
    await writeArtifact(run, join(this.directory, 'report.json'), json);
    await writeArtifact(run, join(this.directory, 'report.html'), html);
    await writeArtifact(
      run,
      join(this.directory, 'manifest.json'),
      JSON.stringify(manifest, null, 2) + '\n',
    );
    this.urls.clear();
  }
}
