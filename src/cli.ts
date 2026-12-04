import { Command } from 'commander';
import packageJson from '../package.json' with { type: 'json' };

export function createProgram(): Command {
  return new Command()
    .name('autoqa')
    .description('Local-first software testing toolkit')
    .version(packageJson.version);
}
