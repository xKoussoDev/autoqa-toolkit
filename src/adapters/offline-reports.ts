import {
  checkStatusSchema,
  type CheckResult,
  type RunResult,
} from '../core/result.js';

type Summary = Pick<
  RunResult,
  'runId' | 'toolVersion' | 'startedAt' | 'finishedAt' | 'status'
> & {
  target: string;
  checks: (Pick<CheckResult, 'kind' | 'status' | 'observedAt'> & {
    check: number;
    target: string;
    source: string | undefined;
    httpStatus: number | undefined;
  })[];
  screenshots: { visit: number; page: string; file: string }[];
};

function escapeHtml(value: string | number) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Only pass the reporter’s redacted projection, never a raw RunResult.
export function renderReports(summary: Summary) {
  const {
    runId,
    toolVersion,
    startedAt,
    finishedAt,
    status,
    target,
    checks,
    screenshots,
  } = summary;
  const counts = Object.fromEntries(
    checkStatusSchema.options.map((key) => [key, 0]),
  );
  for (const check of checks)
    counts[check.status] = (counts[check.status] ?? 0) + 1;
  const total = checks.length;
  const json =
    JSON.stringify(
      {
        schemaVersion: 1,
        runId,
        toolVersion,
        startedAt,
        finishedAt,
        status,
        target,
        total,
        counts,
        checks,
        screenshots,
      },
      null,
      2,
    ) + '\n';
  const cards = Object.entries({ total, ...counts })
    .map(
      ([key, value]) =>
        `<div><dt>${escapeHtml(key)}</dt><dd data-count="${escapeHtml(key)}">${value}</dd></div>`,
    )
    .join('');
  const rows = checks
    .map(
      (item) =>
        `<tr>${[item.check, item.kind, item.status, item.target, item.source ?? '—', item.httpStatus ?? '—', item.observedAt].map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`,
    )
    .join('');
  const layouts = screenshots
    .map(({ visit, page, file }) => {
      if (!/^visit-[1-9]\d*\.png$/.test(file))
        throw new Error('Invalid layout filename.');
      return `<li><a href="${escapeHtml(file)}">Visit ${escapeHtml(visit)} · ${escapeHtml(page)}</a></li>`;
    })
    .join('');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AutoQA · ${escapeHtml(runId)}</title>
<style>
body{margin:0;background:#f4f7fa;color:#162f45;font:16px/1.5 system-ui}
main{max-width:1120px;margin:auto;padding:clamp(16px,4vw,56px);overflow-wrap:anywhere}
h1,h2{line-height:1.2}h2{margin-top:2rem;font-size:1.2rem}
header{border-top:5px solid #007665}header p{color:#425e71}
strong,a{color:#00695c}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(98px,1fr));gap:8px}
dl div,section{background:white;border:1px solid #d7e1ea;border-radius:8px}
dl div{padding:12px}dt{text-transform:capitalize;font-size:.86rem}dd{margin:0;font-size:1.6rem;font-weight:650}
dl div:first-child,th{background:#163750;color:white}
section{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap;font-size:.92rem}
td,th{padding:10px 14px;text-align:left}tbody tr:nth-child(even){background:#edf3f7}
</style></head>
<body><main>
<header><p>AutoQA ${escapeHtml(toolVersion)} · ${escapeHtml(runId)}</p>
<h1>Run report · <strong>${escapeHtml(status)}</strong></h1>
<p>Target ${escapeHtml(target)} · ${escapeHtml(startedAt)} to ${escapeHtml(finishedAt)}</p></header>
<h2>Check totals</h2><dl>${cards}</dl>
<h2 id="checks">Checks</h2>
<p>URL aliases are private to this run. Each row represents one check.</p>
${total ? `<section tabindex="0" aria-labelledby="checks"><table><thead><tr><th>#</th><th>Kind</th><th>Status</th><th>Target</th><th>Source</th><th>HTTP</th><th>Observed (UTC)</th></tr></thead><tbody>${rows}</tbody></table></section>` : '<p>No checks recorded.</p>'}
${layouts ? `<h2>Failure layouts</h2><ul>${layouts}</ul>` : ''}
</main></body></html>\n`;
  return { json, html };
}
