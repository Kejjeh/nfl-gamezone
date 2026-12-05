// Offline tests for the daily upstream-drift check's pure logic
// (tools/drift-lib.mjs): settled weeks, how each live harness's output is
// judged, and what happens to the one GitHub issue.
//
//   node tools/drift-test.mjs        expect: N passed, 0 failed
//
// The harness outputs below are copied from real runs (2026-12-04), so a
// change to their format that the judges no longer read fails here first.
import {
  settledWeeks, judgeUpstream, judgeWorker, judgeDefence, fingerprint, fpMarker, fpOf,
  plan, render, TITLE, WORKER_TOLERATED, SETTLE_HOURS,
} from './drift-lib.mjs';

let pass = 0;
const failures = [];
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) pass += 1; else failures.push(`${name}\n      got  ${a}\n      want ${b}`);
};
const throws = (name, fn) => {
  try { fn(); failures.push(`${name}: did not throw`); } catch { pass += 1; }
};

/* ------------------------------------------------------------ settled weeks */
{
  const H = 36e5;
  const now = Date.parse('2026-12-04T12:00:00Z');
  const st = (week, season_type = 'regular', season = '2026') => ({ week, season, season_type });
  const r12 = Array.from({ length: 12 }, (_, i) => i + 1);
  // Friday of week 13: week 12 ended Monday night, under 72h + game ago -> dropped.
  eq('week 13, week 12 too fresh', settledWeeks({ state: st(13), season: 2026, now, lastKickoff: now - 60 * H, allFinal: true }), r12.slice(0, 11));
  eq('week 13, week 12 settled', settledWeeks({ state: st(13), season: 2026, now, lastKickoff: now - (SETTLE_HOURS + 6) * H, allFinal: true }), r12);
  eq('exactly on the line counts', settledWeeks({ state: st(13), season: 2026, now, lastKickoff: now - (SETTLE_HOURS + 5) * H, allFinal: true }), r12);
  eq('a game not final keeps the week out', settledWeeks({ state: st(13), season: 2026, now, lastKickoff: now - 200 * H, allFinal: false }), r12.slice(0, 11));
  eq('unknown kickoff keeps the week out', settledWeeks({ state: st(13), season: 2026, now, lastKickoff: null, allFinal: true }), r12.slice(0, 11));
  eq('week 1: nothing', settledWeeks({ state: st(1), season: 2026, now }), []);
  eq('week 2: week 1 only once settled', settledWeeks({ state: st(2), season: 2026, now, lastKickoff: now - 100 * H, allFinal: true }), [1]);
  eq('week 2: week 1 fresh -> nothing', settledWeeks({ state: st(2), season: 2026, now, lastKickoff: now - 10 * H, allFinal: true }), []);
  eq('postseason, week 18 settled: all 18', settledWeeks({ state: st(1, 'post'), season: 2026, now, lastKickoff: now - 100 * H, allFinal: true }).length, 18);
  eq('postseason days after week 18: week 18 waits', settledWeeks({ state: st(1, 'post'), season: 2026, now, lastKickoff: now - 50 * H, allFinal: true }).length, 17);
  eq('offseason: all 18', settledWeeks({ state: st(0, 'off'), season: 2026, now, lastKickoff: now - 900 * H, allFinal: true }).length, 18);
  eq('preseason of this season: nothing', settledWeeks({ state: st(0, 'pre'), season: 2026, now }), []);
  eq('a later season: all 18 of ours', settledWeeks({ state: st(3, 'regular', '2027'), season: 2026, now }).length, 18);
  eq('an earlier season: nothing', settledWeeks({ state: st(3, 'regular', '2025'), season: 2026, now }), []);
  eq('week past 18 is capped', settledWeeks({ state: st(25), season: 2026, now, lastKickoff: 0, allFinal: true }).length, 18);
  throws('no state throws', () => settledWeeks({ state: null, season: 2026, now }));
  throws('unknown season_type throws', () => settledWeeks({ state: st(5, 'weird'), season: 2026, now }));
  throws('bad week throws', () => settledWeeks({ state: st('x'), season: 2026, now }));
}

/* ------------------------------------------------------------ upstream-check */
{
  const green = 'season 2026...\n\nfetched...\n\n161 passed, 0 failed\n';
  eq('upstream green', judgeUpstream(green, 0).ok, true);
  const red = '159 passed, 2 failed\n  FAIL espn summary :: winprobability[].playId - 0 of 180 rows\n  FAIL sleeper /projections/nfl :: player.injury_status (key present) - 0 of 3303 rows\n';
  const v = judgeUpstream(red, 1);
  eq('upstream red names each line', v.failing, [
    'espn summary :: winprobability[].playId - 0 of 180 rows',
    'sleeper /projections/nfl :: player.injury_status (key present) - 0 of 3303 rows',
  ]);
  eq('upstream red is not ok', v.ok, false);
  eq('upstream crash is not ok', judgeUpstream('TypeError: x is undefined', 1).ok, false);
  eq('upstream crash says so', /crashed/.test(judgeUpstream('TypeError', 1).failing.join()), true);
  eq('upstream exit 1 without FAIL lines is not ok', judgeUpstream('5 passed, 0 failed', 1).ok, false);
}

/* ------------------------------------------------------------ worker-test */
{
  eq('worker green', judgeWorker('target: worker/src/index.js\n42 passed, 0 failed\n', 0).ok, true);
  const tol = `41 passed, 1 failed\n\n  FAIL  ${WORKER_TOLERATED}\n      week 13\n`;
  const t = judgeWorker(tol, 1);
  eq('worker: the documented slate assertion alone is tolerated', t.ok, true);
  eq('worker: and the note says so', /tolerated/.test(t.note), true);
  const both = `40 passed, 2 failed\n\n  FAIL  ${WORKER_TOLERATED}\n  FAIL  lock tick: projections down sends nothing\n      [1,"pushed"]\n`;
  const b = judgeWorker(both, 1);
  eq('worker: a real failure beside it is not', b.ok, false);
  eq('worker: names only the real one', b.failing, ['worker-test: lock tick: projections down sends nothing']);
  eq('worker: crash', judgeWorker('Error: boom', 1).ok, false);
  eq('worker: count and list disagree', judgeWorker('40 passed, 2 failed\n  FAIL  one\n', 1).ok, false);
  eq('worker: detail lines are not failures', judgeWorker('41 passed, 1 failed\n  FAIL  x\n      FAIL-looking detail\n', 1).failing, ['worker-test: x']);
}

/* ------------------------------------------------------------ defence-audit */
{
  const W = Array.from({ length: 12 }, (_, i) => i + 1);
  const week = (n, body = '') => `\n===== week ${n} =====\n${body}  16 team-defences checked\n`;
  const real = week(1, '  FAIL CHI  fum_rec 0!=1  TOTAL 2.00 != 4.00\n')
    + week(2, '  FAIL CAR  sack 3!=2  TOTAL 26.00 != 25.00\n')
    + W.slice(2).map((n) => week(n)).join('') + '\n3218/3222 exact, 4 failed\n';
  const ok = judgeDefence(real, 1, W);
  eq('defence: the real 2026-12-04 output is green', ok.failing, []);
  eq('defence: note carries the ratio', /3218\/3222/.test(ok.note), true);

  const extra = real.replace('===== week 7 =====\n', '===== week 7 =====\n  FAIL NYJ  int 1!=2  TOTAL 5.00 != 7.00\n')
    .replace('4 failed', '6 failed');
  const e = judgeDefence(extra, 1, W);
  eq('defence: a new failure is drift', e.ok, false);
  eq('defence: and is named with its week', e.failing, ['defence-audit week 7: FAIL NYJ  int 1!=2  TOTAL 5.00 != 7.00']);

  const fixed = real.replace('  FAIL CHI  fum_rec 0!=1  TOTAL 2.00 != 4.00\n', '').replace('4 failed', '2 failed');
  const f = judgeDefence(fixed, 1, W);
  eq('defence: Sleeper correcting CHI is drift too', f.ok, false);
  eq('defence: and says what to update', /CHI.*passed - upstream changed/.test(f.failing.join()), true);

  const moreKeys = real.replace('fum_rec 0!=1  TOTAL', 'fum_rec 0!=1 sack 2!=3  TOTAL').replace('4 failed', '5 failed');
  eq('defence: an expected team-side failing an extra count is drift', judgeDefence(moreKeys, 1, W).ok, false);

  const otherTeam = real.replace('FAIL CAR', 'FAIL ATL');
  eq('defence: the right count on the wrong team is drift', judgeDefence(otherTeam, 1, W).ok, false);

  const noRow = real.replace('===== week 5 =====\n', '===== week 5 =====\n  !! no Sleeper row for WSH\n');
  eq('defence: a missing Sleeper row is drift', judgeDefence(noRow, 1, W).failing, ['defence-audit week 5: !! no Sleeper row for WSH']);

  // The known one-yard yds_allow difference is cosmetic; anything bigger is not.
  const yard = real.replace('===== week 12 =====\n', '===== week 12 =====\n  FAIL NYG  yds_allow 301!=302\n').replace('4 failed', '5 failed');
  const y = judgeDefence(yard, 1, W);
  eq('defence: yds_allow off by one yard is tolerated', y.ok, true);
  eq('defence: and named in the note', /cosmetic: week 12 NYG yds_allow 301!=302/.test(y.note), true);
  const yards = real.replace('===== week 12 =====\n', '===== week 12 =====\n  FAIL NYG  yds_allow 290!=302\n').replace('4 failed', '5 failed');
  eq('defence: yds_allow off by 12 is drift', judgeDefence(yards, 1, W).ok, false);
  const scored = real.replace('===== week 12 =====\n', '===== week 12 =====\n  FAIL NYG  yds_allow 301!=302  TOTAL 3.00 != 2.00\n').replace('4 failed', '6 failed');
  eq('defence: a yard that moves the total is drift', judgeDefence(scored, 1, W).ok, false);

  eq('defence: crash', judgeDefence('Error: 503 https://...', 1, W).ok, false);

  // Weeks that do not reach the named disagreements expect none.
  const late = W.slice(2).map((n) => week(n)).join('') + '\n2900/2900 exact, 0 failed\n';
  eq('defence: weeks 3-12 alone expect 0 failures', judgeDefence(late, 0, W.slice(2)).ok, true);
}

/* ------------------------------------------------------------ fingerprint + issue plan */
{
  eq('fingerprint ignores order', fingerprint(['a', 'b']), fingerprint(['b', 'a']));
  eq('fingerprint tells lines apart', fingerprint(['a']) === fingerprint(['b']), false);
  eq('fingerprint ignores the moving detail after " - "',
    fingerprint(['sleeper /projections/nfl :: team - 911 of 3303 rows']),
    fingerprint(['sleeper /projections/nfl :: team - 840 of 3290 rows']));
  eq('fingerprint still tells fields apart',
    fingerprint(['sleeper /projections/nfl :: team - 1 of 2 rows']) === fingerprint(['sleeper /projections/nfl :: opponent - 1 of 2 rows']), false);
  eq('fingerprint round-trips through the marker', fpOf(`text\n${fpMarker('0badf00d')}\n`), '0badf00d');
  eq('no marker reads null', fpOf('plain'), null);

  const red = { ok: false, failing: ['x'], fingerprint: 'aaaa1111' };
  const green = { ok: true, failing: [], fingerprint: fingerprint([]) };
  const iss = (number, extra = {}) => ({ number, title: TITLE, state: 'open', ...extra });

  eq('red, no issue -> create', plan({ report: red, issues: [] }), { action: 'create' });
  eq('red, issue open -> comment', plan({ report: red, issues: [iss(7)], lastFp: 'bbbb2222' }), { action: 'comment', issue: 7 });
  eq('red, same lines as last time -> nothing', plan({ report: red, issues: [iss(7)], lastFp: 'aaaa1111' }).action, 'none');
  eq('red, issue has no fingerprint yet -> comment', plan({ report: red, issues: [iss(7)], lastFp: null }).action, 'comment');
  eq('green, issue open -> close', plan({ report: green, issues: [iss(7)] }), { action: 'close', issue: 7 });
  eq('green, no issue -> nothing', plan({ report: green, issues: [] }).action, 'none');
  eq('dedupe by title: oldest of two wins', plan({ report: red, issues: [iss(9), iss(4)] }).issue, 4);
  eq('another title with the label is not ours', plan({ report: red, issues: [iss(3, { title: 'Upstream drift: something else' })] }).action, 'create');
  eq('a pull request is never the issue', plan({ report: red, issues: [iss(3, { pull_request: {} })] }).action, 'create');
  eq('a closed issue is not reopened', plan({ report: red, issues: [iss(3, { state: 'closed' })] }).action, 'create');
  throws('a red report naming nothing throws', () => plan({ report: { ok: false, failing: [], fingerprint: 'x' }, issues: [] }));
  throws('no report throws', () => plan({ report: null, issues: [] }));

  const body = render({ ...red, failing: ['espn summary :: `scoringPlays`'], notes: ['FAILED - upstream-check'] }, 'https://example/run/1');
  eq('body carries the failing line', body.includes('espn summary'), true);
  eq('body neutralises backticks inside a code span', body.includes('`espn summary :: \'scoringPlays\'`'), true);
  eq('body carries its fingerprint', fpOf(body), 'aaaa1111');
  eq('body carries the run link', body.includes('https://example/run/1'), true);
  const huge = render({ ...red, failing: Array.from({ length: 5000 }, (_, i) => `line ${i} ${'x'.repeat(40)}`) }, null);
  eq('a huge body is cut under GitHub\'s cap, fingerprint kept', [huge.length < 65536, fpOf(huge)], [true, 'aaaa1111']);
  eq('green body says green', render(green, null).startsWith('All live checks are green again.'), true);
}

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
