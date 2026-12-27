import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import { renderReports } from '../dist/adapters/offline-reports.js';

const directory = new URL('./offline-report/', import.meta.url);
const summary = JSON.parse(
  await readFile(new URL('summary.json', directory), 'utf8'),
);
const { html, json } = renderReports(summary);

await writeFile(fileURLToPath(new URL('report.html', directory)), html);
await writeFile(fileURLToPath(new URL('report.json', directory)), json);
