import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createProgram } from '../src/cli.js';
import packageJson from '../package.json' with { type: 'json' };

describe('CLI foundation', () => {
  it('shows the project name and version in help', () => {
    const program = createProgram();

    expect(program.helpInformation()).toContain('autoqa');
    expect(program.version()).toBe(packageJson.version);
    expect(program.helpInformation()).toContain('scan');
  });

  it('rejects an unsafe target without running a scan', async () => {
    let errorOutput = '';
    const program = createProgram();
    program.commands
      .find((command) => command.name() === 'scan')
      ?.exitOverride()
      .configureOutput({ writeErr: (text) => (errorOutput += text) });

    await expect(
      program.parseAsync(['node', 'autoqa', 'scan', 'file:///tmp/test']),
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(errorOutput).toContain('HTTP(S) URL');
  });

  it('reports that execution is not available after valid input', async () => {
    let errorOutput = '';
    const program = createProgram();
    program.commands
      .find((command) => command.name() === 'scan')
      ?.exitOverride()
      .configureOutput({ writeErr: (text) => (errorOutput += text) });

    const config = fileURLToPath(
      new URL('./fixtures/valid.yaml', import.meta.url),
    );
    await expect(
      program.parseAsync([
        'node',
        'autoqa',
        'scan',
        'http://localhost:3000',
        '--config',
        config,
      ]),
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(errorOutput).toContain('not available yet');
  });

  it('reports invalid configuration without running a scan', async () => {
    let errorOutput = '';
    const program = createProgram();
    program.commands
      .find((command) => command.name() === 'scan')
      ?.exitOverride()
      .configureOutput({ writeErr: (text) => (errorOutput += text) });

    const config = fileURLToPath(
      new URL('./fixtures/unknown.yaml', import.meta.url),
    );
    await expect(
      program.parseAsync([
        'node',
        'autoqa',
        'scan',
        'http://localhost:3000',
        '--config',
        config,
      ]),
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(errorOutput).toContain('Unknown configuration key.');
  });
});
