// The pure half of the daily upstream-drift check: which weeks are settled,
// how each live harness's output is judged, and what to do with the issue.
// No fetch, no process, no GitHub - `tools/drift-test.mjs` covers all of it
// offline. `tools/drift-run.mjs` runs the harnesses; `tools/drift-issue.mjs`
// talks to GitHub.

export const TITLE = 'Upstream drift: live checks failing';
export const LABEL = 'upstream-drift';
const FP_MARK = /<!-- upstream-drift:fp=([0-9a-f]+) -->/;

/* ------------------------------------------------------------ settled weeks */

// Sleeper corrects a stat line for a while after a game ends - week 12 sack
// numbers moved between two runs minutes apart. A week is audited only once
// its last kickoff is this far behind us.
export const SETTLE_HOURS = 72;
// Kickoff to final, generously. A game is never longer.
const GAME_HOURS = 5;

// Regular-season weeks of `season` that are over and settled.
//   state       Sleeper's /v1/state/nfl
//   lastKickoff ms of the latest kickoff in the newest candidate week (ESPN
//               scoreboard), or null when unknown
//   allFinal    every game of that week reads final on ESPN
// The newest candidate is dropped unless both say it is safe: guessing a week
// is settled turns a Sleeper correction into a false alarm.
export function settledWeeks({ state, season, now, lastKickoff = null, allFinal = false, regularWeeks = 18 }) {
  if (!state || !state.season) throw new Error('settledWeeks: no Sleeper state');
  const s = Number(state.season);
  const range = (n) => Array.from({ length: Math.max(0, n) }, (_, i) => i + 1);
  if (s > season) return range(regularWeeks);                     // a later season: all of this one is done
  if (s < season) return [];
  if (state.season_type === 'pre') return [];
  let candidates;
  if (state.season_type === 'post' || state.season_type === 'off') {
    // Sleeper turns to `post` the moment week 18 ends; week 18 still needs
    // its settling time, so it goes through the same check below.
    candidates = range(regularWeeks);
  } else if (state.season_type === 'regular') {
    const week = Number(state.week);
    if (!Number.isInteger(week) || week < 1) throw new Error(`settledWeeks: bad week ${state.week}`);
    candidates = range(Math.min(week - 1, regularWeeks));
  } else {
    throw new Error(`settledWeeks: unknown season_type ${state.season_type}`);
  }
  if (!candidates.length) return [];
  const newestSafe = allFinal && lastKickoff != null
    && now - lastKickoff >= (GAME_HOURS + SETTLE_HOURS) * 36e5;
  return newestSafe ? candidates : candidates.slice(0, -1);
}

/* ------------------------------------------------------------ judging output */

// tools/upstream-check.mjs: any FAIL line, or no summary line at all.
export function judgeUpstream(out, code) {
  const fails = out.split(/\r?\n/).filter((l) => /^\s+FAIL /.test(l)).map((l) => l.trim().replace(/^FAIL /, ''));
  const summary = /(\d+) passed, (\d+) failed/.exec(out);
  if (!summary) return { ok: false, failing: [...fails, 'upstream-check printed no "N passed, M failed" line (crashed?)'] };
  if (code !== 0 && !fails.length) return { ok: false, failing: [`upstream-check exited ${code} with no FAIL line`] };
  return { ok: code === 0 && !fails.length, failing: fails, note: summary[0] };
}

// tools/worker-live.mjs: count varies with the slate; only `0 failed` is the
// expectation, bar the one documented slate-dependent assertion.
export const WORKER_TOLERATED = 'found a player with receiving yards to test against';
export function judgeWorker(out, code) {
  const lines = out.split(/\r?\n/);
  const summary = /(\d+) passed, (\d+) failed/.exec(out);
  if (!summary) return { ok: false, failing: ['worker-live printed no "N passed, M failed" line (crashed?)'] };
  const names = lines.filter((l) => /^\s+FAIL\s{2}/.test(l)).map((l) => l.replace(/^\s+FAIL\s+/, '').trim());
  if (names.length !== Number(summary[2])) {
    return { ok: false, failing: [`worker-live reported ${summary[2]} failed but listed ${names.length}`, ...names] };
  }
  const real = names.filter((n) => n !== WORKER_TOLERATED);
  const tolerated = names.length - real.length;
  if (!real.length && code !== 0 && !tolerated) return { ok: false, failing: [`worker-live exited ${code}`] };
  return {
    ok: !real.length,
    failing: real.map((n) => `worker-live: ${n}`),
    note: summary[0] + (tolerated ? ` (tolerated: "${WORKER_TOLERATED}" - no receiver over 25 yards in the game it read)` : ''),
  };
}

// tools/defence-audit.mjs: exactly the two named team-sides fail, each on
// exactly its named count plus its total, and nothing else. CHI week 1
// fum_rec (Sleeper double-booked a muffed punt) and CAR week 2 sack (ESPN's
// Atlanta team line contradicts its player rows). Either one disappearing is
// drift too: it means upstream corrected itself and the docs are stale.
export const DEFENCE_EXPECTED = [
  { week: 1, team: 'CHI', keys: ['fum_rec'] },
  { week: 2, team: 'CAR', keys: ['sack'] },
];
export function judgeDefence(out, code, weeks) {
  let week = null;
  const seen = [];
  const failing = [];
  const cosmetic = [];
  for (const line of out.split(/\r?\n/)) {
    const w = /^===== week (\d+) =====/.exec(line);
    if (w) { week = Number(w[1]); continue; }
    if (/^\s+!!/.test(line)) { failing.push(`defence-audit week ${week}: ${line.trim()}`); continue; }
    const f = /^\s+FAIL (\S+)\s+(.*)$/.exec(line);
    if (!f) continue;
    const diffs = [...f[2].matchAll(/(\w+) (\S+)!=(\S+)/g)].map((m) => ({ key: m[1], a: Number(m[2]), b: Number(m[3]) }));
    const keys = diffs.map((d) => d.key);
    const hasTotal = /TOTAL/.test(f[2]);
    // Known and cosmetic (CLAUDE.md): ESPN's yards allowed can differ from
    // Sleeper's by a single yard, and it scores nothing under the defaults
    // (no TOTAL on the line). Counted as a note, never as drift.
    if (!hasTotal && diffs.length === 1 && diffs[0].key === 'yds_allow' && Math.abs(diffs[0].a - diffs[0].b) === 1) {
      cosmetic.push(`week ${week} ${f[1]} yds_allow ${diffs[0].a}!=${diffs[0].b}`);
      continue;
    }
    seen.push({ week, team: f[1], keys, hasTotal, line: line.trim() });
  }
  const summary = /(\d+)\/(\d+) exact, (\d+) failed/.exec(out);
  if (!summary) return { ok: false, failing: ['defence-audit printed no "x/y exact, N failed" line (crashed?)', ...failing] };

  const expected = DEFENCE_EXPECTED.filter((e) => weeks.includes(e.week));
  const same = (a, b) => a.length === b.length && a.every((k) => b.includes(k));
  for (const s of seen) {
    const e = expected.find((x) => x.week === s.week && x.team === s.team);
    if (!e || !same(e.keys, s.keys) || !s.hasTotal) failing.push(`defence-audit week ${s.week}: ${s.line}`);
  }
  for (const e of expected) {
    if (!seen.some((s) => s.week === e.week && s.team === e.team)) {
      failing.push(`defence-audit week ${e.week}: expected ${e.team} to fail ${e.keys.join(',')} (named upstream disagreement) and it passed - upstream changed; update CLAUDE.md and defence-test.mjs`);
    }
  }
  // Each expected team-side fails its count and its total; a cosmetic
  // yds_allow line fails its one count.
  const want = expected.reduce((a, e) => a + e.keys.length + 1, 0) + cosmetic.length;
  if (Number(summary[3]) !== want && !failing.length) {
    failing.push(`defence-audit: ${summary[3]} failed, expected exactly ${want}`);
  }
  if (code !== 0 && !want && !failing.length) failing.push(`defence-audit exited ${code}`);
  return {
    ok: !failing.length,
    failing,
    note: `${summary[0]} over weeks ${weeks.join(',')} (expected ${want})`
      + (cosmetic.length ? `; tolerated as cosmetic: ${cosmetic.join(', ')}` : ''),
  };
}

/* ------------------------------------------------------------ the issue */

// A short stable hash of the failing lines, so the same failure seen two days
// running is one comment, not two. FNV-1a; not security, just identity.
// Only what broke counts, not the detail after " - ": "212 of 3303 rows"
// moves with the week, and one ongoing breakage must stay one fingerprint.
export const fpKey = (line) => String(line).split(' - ')[0].trim();
export function fingerprint(lines) {
  let h = 0x811c9dc5;
  for (const ch of [...new Set(lines.map(fpKey))].sort().join('\n')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const fpMarker = (fp) => `<!-- upstream-drift:fp=${fp} -->`;
export const fpOf = (text) => FP_MARK.exec(String(text || ''))?.[1] || null;

// What to do, given today's result and the open issues carrying the label.
//   report   { ok, failing: [...], fingerprint }
//   issues   open issues from the API (pull requests already excluded or not)
//   lastFp   fingerprint of the newest body/comment on the matching issue
export function plan({ report, issues, lastFp = null }) {
  if (!report || typeof report.ok !== 'boolean') throw new Error('plan: no report');
  if (!report.ok && !(report.failing || []).length) throw new Error('plan: a failing report must name what failed');
  const mine = (issues || [])
    .filter((i) => !i.pull_request && i.state !== 'closed' && i.title === TITLE)
    .sort((a, b) => a.number - b.number);
  const issue = mine[0] || null;
  if (report.ok) return issue ? { action: 'close', issue: issue.number } : { action: 'none', why: 'green, no open issue' };
  if (!issue) return { action: 'create' };
  if (lastFp && lastFp === report.fingerprint) {
    return { action: 'none', issue: issue.number, why: 'same failing lines as the last report on the issue' };
  }
  return { action: 'comment', issue: issue.number };
}

// The issue body or comment. GitHub caps a body at 65,536 characters.
export function render(report, runUrl) {
  const head = report.ok
    ? 'All live checks are green again.'
    : `${report.failing.length} live check line(s) stopped matching what the code relies on.`;
  const lines = report.failing.map((l) => `- \`${l.replace(/`/g, "'")}\``);
  const notes = (report.notes || []).map((n) => `- ${n}`);
  let body = [
    head,
    runUrl ? `\nRun: ${runUrl}` : '',
    lines.length ? `\n**Failing**\n${lines.join('\n')}` : '',
    notes.length ? `\n**Steps**\n${notes.join('\n')}` : '',
    report.ok ? '' : '\nSee README "Upstream drift check" for what each step measures. The issue closes itself on the next green run.',
    `\n${fpMarker(report.fingerprint)}`,
  ].join('\n');
  if (body.length > 60000) body = `${body.slice(0, 59000)}\n\n... truncated; see the run log.\n${fpMarker(report.fingerprint)}`;
  return body;
}
