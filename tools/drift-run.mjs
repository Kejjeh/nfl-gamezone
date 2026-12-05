// Run every live check once and write one verdict.
//
//   node tools/drift-run.mjs [--out drift-report]   writes drift-report.json and .md
//                                                   exit 0 green, 1 drift
//
// Steps, in order (each judged in tools/drift-lib.mjs):
//   1. syntax check of js/*.js
//   2. tools/upstream-check.mjs      every field the code reads, on the live endpoints
//   3. tools/worker-live.mjs         0 failed, bar the one slate-dependent assertion
//   4. tools/defence-audit.mjs       every settled week; exactly the 4 named failures
//   5. tools/history-audit.mjs       only when GZ_HISTORY_LEAGUE_IDS is set (a secret)
//
// A live step that fails is run once more after a pause, and only the second
// result counts: a single 503 from ESPN is not drift, and an issue that opens
// and closes on a blip teaches everyone to ignore it.
//
// Used by .github/workflows/upstream-drift.yml. Calls live ESPN and Sleeper
// (free, unauthenticated). Never calls GitHub - that is drift-issue.mjs.
import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import {
  settledWeeks, judgeUpstream, judgeWorker, judgeDefence, fingerprint,
} from './drift-lib.mjs';
import { SEASON, ESPN_SITE, SLEEPER } from '../js/config.js';

const argv = process.argv.slice(2);
const outBase = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'drift-report';
const RETRY_MS = Number(process.env.GZ_DRIFT_RETRY_MS ?? 60000);

const failing = [];
const notes = [];
const logs = [];

// League ids come only from secrets and must never reach a log, the job
// summary or the issue. GitHub masks a secret only as its whole value, and
// GZ_HISTORY_LEAGUE_IDS holds several, so each id is masked on its own for
// the log and replaced in every line this script keeps (history.js puts the
// id in its own error text).
const SECRET_IDS = [process.env.GZ_LEAGUE_ID, ...(process.env.GZ_HISTORY_LEAGUE_IDS || '').split(/[\s,]+/)]
  .map((x) => String(x || '').trim()).filter(Boolean);
if (process.env.GITHUB_ACTIONS) for (const id of SECRET_IDS) console.log(`::add-mask::${id}`);
const redact = (text) => SECRET_IDS.reduce((t, id) => t.split(id).join('<league>'), String(text));

function run(label, args, env = {}) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, {
    encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000,
  });
  // Judged raw; only what is shown or kept is redacted, so redaction can
  // never change a verdict.
  const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`;
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  logs.push(redact(`### ${label} (exit ${r.status}, ${secs}s)\n${out}`));
  console.log(`\n### ${label}: exit ${r.status}, ${secs}s`);
  console.log(redact(out.trimEnd()));
  return { out, code: r.status ?? 1 };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A JSON GET that checks the status and, like the live steps, gets one more
// try: the week list must not turn one 503 into an issue.
async function getJson(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 1 || RETRY_MS < 0) throw e;
      await sleep(RETRY_MS);
    }
  }
}

// A live step: run, judge, and on failure run and judge once more.
async function live(label, args, judge, env) {
  let v = judge(run(label, args, env));
  if (!v.ok && RETRY_MS >= 0) {
    console.log(`  ${label} failed; retrying once in ${RETRY_MS / 1000}s`);
    await sleep(RETRY_MS);
    v = judge(run(`${label} (retry)`, args, env));
  }
  failing.push(...v.failing);
  notes.push(`${v.ok ? 'ok' : 'FAILED'} - ${label}${v.note ? `: ${v.note}` : ''}`);
  return v;
}

// 1. Syntax. Deterministic, never retried.
{
  const bad = [];
  for (const f of readdirSync('js').filter((n) => n.endsWith('.js')).sort()) {
    const r = spawnSync(process.execPath, ['--check', `js/${f}`], { encoding: 'utf8' });
    if (r.status !== 0) bad.push(`syntax: js/${f}: ${(r.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'failed'}`);
  }
  failing.push(...bad);
  notes.push(`${bad.length ? 'FAILED' : 'ok'} - syntax check of js/*.js`);
  console.log(`### syntax check: ${bad.length ? bad.join('; ') : 'clean'}`);
}

// 2. Field shapes on the live endpoints.
await live('upstream-check', ['tools/upstream-check.mjs'], ({ out, code }) => judgeUpstream(out, code));

// 3. The push Worker's harness.
await live('worker-live', ['tools/worker-live.mjs'], ({ out, code }) => judgeWorker(out, code));

// 4. Team defences over every settled week.
{
  let weeks = null;
  try {
    const state = await getJson(`${SLEEPER}/state/nfl`);
    // Only the newest candidate needs ESPN's word that it is over and settled.
    let lastKickoff = null, allFinal = false;
    const pre = settledWeeks({ state, season: SEASON, now: Date.now(), lastKickoff: 0, allFinal: true });
    const newest = pre[pre.length - 1];
    // In the regular season and the postseason alike: week 18 needs the same
    // settling time as any other week.
    if (newest && Number(state.season) === SEASON) {
      const sb = await getJson(`${ESPN_SITE}/scoreboard?dates=${SEASON}&seasontype=2&week=${newest}`);
      const ev = Array.isArray(sb?.events) ? sb.events : [];
      allFinal = ev.length > 0 && ev.every((e) => e?.status?.type?.completed);
      const ks = ev.map((e) => Date.parse(e?.date)).filter(Number.isFinite);
      lastKickoff = ks.length ? Math.max(...ks) : null;
    }
    weeks = settledWeeks({ state, season: SEASON, now: Date.now(), lastKickoff, allFinal });
  } catch (e) {
    failing.push(`defence-audit: could not work out the settled weeks: ${e.message}`);
    notes.push('FAILED - defence-audit (no week list)');
  }
  if (weeks && !weeks.length) {
    notes.push('skipped - defence-audit: no settled week of the season yet');
  } else if (weeks) {
    await live('defence-audit', ['tools/defence-audit.mjs', ...weeks.map(String)],
      ({ out, code }) => judgeDefence(out, code, weeks));
  }
}

// 5. League history, only with ids from a secret. Prints counts only.
{
  const ids = (process.env.GZ_HISTORY_LEAGUE_IDS || '').split(/[\s,]+/).filter(Boolean);
  if (!ids.length) {
    notes.push('skipped - history-audit: GZ_HISTORY_LEAGUE_IDS not set');
  } else {
    await live('history-audit', ['tools/history-audit.mjs', ...ids], ({ out, code }) => {
      const tail = out.split(/\r?\n/).filter((l) => /exact|no champion|note:/.test(l)).map((l) => l.trim());
      return code === 0
        ? { ok: true, failing: [], note: tail.join('; ') }
        : { ok: false, failing: tail.length ? tail.map((l) => `history-audit: ${l}`) : [`history-audit exited ${code}`] };
    });
  }
}

for (let i = 0; i < failing.length; i++) failing[i] = redact(failing[i]);
for (let i = 0; i < notes.length; i++) notes[i] = redact(notes[i]);
const report = { ok: failing.length === 0, failing, notes, fingerprint: fingerprint(failing), at: new Date().toISOString() };
writeFileSync(`${outBase}.json`, `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(`${outBase}.md`, [
  `# Upstream drift check - ${report.ok ? 'green' : 'DRIFT'}`, '',
  ...notes.map((n) => `- ${n}`), '',
  ...(failing.length ? ['## Failing', '', ...failing.map((f) => `- \`${f}\``), ''] : []),
  '<details><summary>Full output</summary>', '', '```', logs.join('\n\n').slice(0, 200000), '```', '</details>', '',
].join('\n'));

console.log(`\n===== ${report.ok ? 'GREEN' : 'DRIFT'} =====`);
for (const n of notes) console.log(`  ${n}`);
for (const f of failing) console.log(`  FAIL ${f}`);
process.exit(report.ok ? 0 : 1);
