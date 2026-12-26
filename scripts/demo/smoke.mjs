import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const base = 'http://127.0.0.1:5188';
let step = 'frontend';
async function request(path, options) {
  const response = await fetch(base + path, { ...options, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new Error();
  return response;
}

try {
  const html = await (await request('/verify')).text();
  if (!html.includes('id="root"')) throw new Error();
  step = 'worker-health';
  if ((await (await request('/api/health')).json()).ok !== true) throw new Error();
  for (const [name, coverage, compared, count] of [
    ['conflict', 'complete', 3, 1], ['no-match', 'complete', 3, 0], ['incomplete', 'missing', 0, 0],
  ]) {
    step = name;
    const body = readFileSync('demo-files/' + name + '.pdf');
    const response = await request('/api/investigate', {
      method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Filename': name + '.pdf' }, body,
    });
    const result = await response.json();
    if (result.executionMode !== 'fixture' || result.source !== 'uploaded-contract' ||
        result.sha256 !== createHash('sha256').update(body).digest('hex') ||
        result.coverage.status !== coverage || result.coverage.compared !== compared ||
        result.coverage.total !== 8 || result.findings.length !== count ||
        (count && result.findings[0].findingType !== 'collateral_conflict')) throw new Error();
  }
  console.log(JSON.stringify({ demo: 'passed', scenarios: 3 }));
} catch {
  // Only emit fixed stage labels. Never echo a response, document, path or underlying error.
  console.error(JSON.stringify({ demo: 'failed', step }));
  process.exitCode = 1;
}
