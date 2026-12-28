import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath } from 'node:process';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

const binary = fileURLToPath(new URL('../dist/bin.js', import.meta.url));

function invoke(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      execPath,
      [binary, 'scan', ...args],
      { cwd, timeout: 10000, windowsHide: true },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') return reject(error);
        resolve({ code: error?.code ?? 0, stdout, stderr });
      },
    );
  });
}

test('the built scan command stays validation-only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'autoqa-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let connections = 0;
  const server = createServer((_req, res) => res.end('local fixture'));
  server.on('connection', () => connections++);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const host = '127.0.0.1:' + server.address().port;
  const target =
    'http://' + host + '/private-fixture?token=private-query#private-fragment';
  const config = join(root, 'private-config.yaml');
  const cases = [
    [
      'default configuration',
      [target],
      undefined,
      'Scan execution is not available yet.',
    ],
    [
      'validated YAML',
      [target, '--config', config],
      'schemaVersion: 1\nmaxPages: 1\n',
      'Scan execution is not available yet.',
    ],
    [
      'embedded credentials',
      ['http://private-user:private-pass@' + host + '/'],
      undefined,
      'Target must be an HTTP(S) URL without credentials.',
    ],
    [
      'unknown configuration key',
      [target, '--config', config],
      'schemaVersion: 1\nprivate-key: private-value\n',
      'Unknown configuration key.',
    ],
    [
      'oversized configuration',
      [target, '--config', config],
      '#'.repeat(65537),
      'Configuration file must be at most 64 KiB.',
    ],
    [
      'missing configuration',
      [target, '--config', join(root, 'private-missing.yaml')],
      undefined,
      'Cannot read configuration file.',
    ],
  ];
  for (const [name, args, contents, message] of cases) {
    await t.test(name, async () => {
      if (contents !== undefined) await writeFile(config, contents);
      const before = await readdir(root);
      const { code, stdout, stderr } = await invoke(root, args);
      assert.equal(code, 2);
      assert.equal(stdout, '');
      assert.equal(stderr.trim(), message);
      assert.equal(connections, 0);
      assert.deepEqual(await readdir(root), before);
    });
  }
});
