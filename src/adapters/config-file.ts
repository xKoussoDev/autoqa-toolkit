import { readFile, stat } from 'node:fs/promises';
import { defaultConfig, parseConfig, type ScanConfig } from '../config.js';

const maxConfigBytes = 64 * 1024;

export async function loadConfig(path?: string): Promise<ScanConfig> {
  if (!path) {
    return defaultConfig();
  }

  let file: string;
  try {
    const info = await stat(path);
    if (!info.isFile()) {
      throw new Error('Configuration path must be a file.');
    }
    if (info.size > maxConfigBytes) {
      throw new Error('Configuration file must be at most 64 KiB.');
    }
    file = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Configuration ')) {
      throw error;
    }
    throw new Error('Cannot read configuration file.', { cause: error });
  }

  return parseConfig(file);
}
