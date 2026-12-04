import { Command } from 'commander';
import packageJson from '../package.json' with { type: 'json' };
import { loadConfig } from './adapters/config-file.js';

function validateTargetUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Target must be an absolute HTTP(S) URL.');
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password
  ) {
    throw new Error('Target must be an HTTP(S) URL without credentials.');
  }
}

export function createProgram(): Command {
  const program = new Command()
    .name('autoqa')
    .description('Local-first software testing toolkit')
    .version(packageJson.version);

  const scan = program
    .command('scan')
    .description('Validate scan input (execution is not available yet)')
    .argument('<url>', 'authorized HTTP(S) target')
    .option('-c, --config <file>', 'YAML configuration file');

  scan.action(async (url: string, options: { config?: string }) => {
    try {
      validateTargetUrl(url);
      await loadConfig(options.config);
    } catch (error) {
      scan.error(
        error instanceof Error ? error.message : 'Invalid scan input.',
        {
          exitCode: 2,
        },
      );
    }

    scan.error('Scan execution is not available yet.', { exitCode: 2 });
  });

  return program;
}
