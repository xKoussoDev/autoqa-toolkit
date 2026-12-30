import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath, platform } from 'node:process';
import { test } from 'node:test';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';

const fixture = fileURLToPath(
  new URL('./fixtures/process-signal-child.mjs', import.meta.url),
);

async function waitForReady(path, child) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error('Signal fixture exited before it was ready.');
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Signal fixture did not become ready.');
}

async function waitForExit(child) {
  return await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Signal fixture did not exit.')),
      20000,
    );
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal });
    });
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(
    `a real ${signal} cancels the compiled internal run without a manifest`,
    {
      skip:
        platform === 'win32' &&
        'Windows child.kill terminates without delivering process signals.',
    },
    async (t) => {
      const root = await mkdtemp(join(tmpdir(), 'autoqa-signal-'));
      const child = spawn(execPath, [fixture, root], {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const exited = waitForExit(child);
      exited.catch(() => {});
      t.after(() => child.kill('SIGKILL'));
      t.after(() => rm(root, { recursive: true, force: true }));
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
      const runId = await waitForReady(join(root, 'ready'), child);
      assert.equal(child.kill(signal), true);
      assert.deepEqual(await exited, { code: 2, signal: null });
      assert.deepEqual(
        JSON.parse(await readFile(join(root, 'outcome.json'), 'utf8')),
        {
          status: 'cancelled',
          exitCode: 2,
        },
      );
      assert.deepEqual(await readdir(join(root, '.autoqa', 'runs', runId)), []);
      assert.equal(stdout, '');
      assert.equal(stderr, '');
    },
  );
}

test('a real deadline expires the compiled internal run without a manifest', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'autoqa-deadline-'));
  const child = spawn(execPath, [fixture, root, 'deadline'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exited = waitForExit(child);
  exited.catch(() => {});
  t.after(() => child.kill('SIGKILL'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  const runId = await waitForReady(join(root, 'ready'), child);
  assert.deepEqual(await exited, { code: 2, signal: null });
  assert.deepEqual(
    JSON.parse(await readFile(join(root, 'outcome.json'), 'utf8')),
    { status: 'timeout', exitCode: 2 },
  );
  assert.deepEqual(await readdir(join(root, '.autoqa', 'runs', runId)), []);
  assert.equal(stdout, '');
  assert.equal(stderr, '');
});
