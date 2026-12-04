import { describe, expect, it } from 'vitest';
import { createProgram } from '../src/cli.js';
import packageJson from '../package.json' with { type: 'json' };

describe('CLI foundation', () => {
  it('shows the project name and version in help', () => {
    const program = createProgram();

    expect(program.helpInformation()).toContain('autoqa');
    expect(program.version()).toBe(packageJson.version);
  });
});
