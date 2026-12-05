// Open, update or close the ONE upstream-drift issue from a drift-run report.
//
//   node tools/drift-issue.mjs --report drift-report.json --repo owner/name [--dry-run]
//
// Red, no open issue        -> create it (labelled upstream-drift, label made if missing)
// Red, issue open           -> comment, unless the failing lines are the same as
//                              the last report on it (fingerprint), so a week of
//                              the same breakage is one issue and one comment
// Green, issue open         -> comment "green again" and close it
// Green, no issue           -> nothing
//
// The issue is found by its exact title among open issues with the label, so
// it is deduplicated by title; if two ever exist, the oldest is used.
//
// --dry-run makes the GET requests only (they work without a token on a
// public repo) and prints every POST/PATCH it would have sent, body included.
// Without --dry-run it needs GITHUB_TOKEN with `issues: write`.
import { readFileSync } from 'node:fs';
import { TITLE, LABEL, plan, render, fpOf } from './drift-lib.mjs';

const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
const DRY = argv.includes('--dry-run');
const repo = opt('--repo') || process.env.GITHUB_REPOSITORY;
const reportPath = opt('--report') || 'drift-report.json';
const token = process.env.GITHUB_TOKEN || '';
if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) { console.error('usage: --repo owner/name'); process.exit(2); }
if (!DRY && !token) { console.error('GITHUB_TOKEN is required unless --dry-run'); process.exit(2); }

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const runUrl = process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : null;
const API = `https://api.github.com/repos/${repo}`;

async function gh(method, path, body) {
  const write = method !== 'GET';
  if (write && DRY) {
    console.log(`DRY RUN would ${method} ${API}${path}`);
    if (body) console.log(JSON.stringify(body, null, 2).split('\n').map((l) => `    ${l}`).join('\n'));
    return null;
  }
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'upstream-drift-check',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

const issues = await gh('GET', `/issues?state=open&labels=${encodeURIComponent(LABEL)}&per_page=100`) || [];
const candidates = issues.filter((i) => !i.pull_request && i.title === TITLE).sort((a, b) => a.number - b.number);
let lastFp = null;
if (candidates.length) {
  const iss = candidates[0];
  // Comments come oldest first, 100 to a page: read the LAST page, where the
  // newest report is, or an old fingerprint would be compared.
  const lastPage = Math.max(1, Math.ceil((Number(iss.comments) || 0) / 100));
  const comments = await gh('GET', `/issues/${iss.number}/comments?per_page=100&page=${lastPage}`) || [];
  const bodies = [iss.body, ...comments.map((c) => c.body)];
  for (let i = bodies.length - 1; i >= 0 && !lastFp; i--) lastFp = fpOf(bodies[i]);
}

const p = plan({ report, issues, lastFp });
console.log(`${DRY ? 'DRY RUN ' : ''}report: ${report.ok ? 'green' : `${report.failing.length} failing line(s)`}, fingerprint ${report.fingerprint}`);
console.log(`open issues titled "${TITLE}": ${candidates.map((i) => `#${i.number}`).join(', ') || 'none'}; last fingerprint on it: ${lastFp || 'none'}`);
console.log(`action: ${p.action}${p.issue ? ` #${p.issue}` : ''}${p.why ? ` (${p.why})` : ''}`);

const body = render(report, runUrl);
if (p.action === 'create') {
  if (!(await gh('GET', `/labels/${encodeURIComponent(LABEL)}`))) {
    await gh('POST', '/labels', { name: LABEL, color: 'd93f0b', description: 'A live ESPN/Sleeper check stopped matching (daily workflow)' });
  }
  const made = await gh('POST', '/issues', { title: TITLE, body, labels: [LABEL] });
  if (made) console.log(`opened #${made.number}`);
} else if (p.action === 'comment') {
  await gh('POST', `/issues/${p.issue}/comments`, { body });
  if (!DRY) console.log(`commented on #${p.issue}`);
} else if (p.action === 'close') {
  await gh('POST', `/issues/${p.issue}/comments`, { body });
  await gh('PATCH', `/issues/${p.issue}`, { state: 'closed', state_reason: 'completed' });
  if (!DRY) console.log(`closed #${p.issue}`);
}
