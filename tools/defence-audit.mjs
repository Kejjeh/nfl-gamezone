// Audit every team defence in a week against Sleeper's own counts.
//
//   node tools/defence-audit.mjs 1 2 3 4 5 6 7 8 9 10 11 12
//                                   expect: exactly 4 failed, named below.
//                                   3218/3222 on 2026-12-03; the ratio grows
//                                   as more games settle, the 4 does not.
//
// AUDIT THE WHOLE SEASON, not a handful of weeks. Rules that read 576/576 on
// weeks 12, 11 and 8 alone failed 17 checks the moment weeks 1-11 were added,
// and every trap they had missed was in weeks 1, 3, 5, 6 and 10.
//
// Calls LIVE ESPN and Sleeper (both free, unauthenticated), so it is NOT in
// CI - `tools/defence-test.mjs` is the frozen, offline version of the same
// checks and that one is. Run this one after touching `teamDefence()` or
// `scoring.defensePoints()`, and whenever a defence on screen disagrees with
// Sleeper: it is the harness that found the Week 12 Pittsburgh bug, the five
// mislabelled-play faults after it, and both counting gaps after those.
//
// It runs the real production path - `espn.fetchSummary` into
// `scoring.defensePoints` - for every finished game, and compares each count,
// plus the final total, against Sleeper's weekly stats file scored under the
// same rules as a dot product. Only completed weeks mean anything: a live game
// disagrees by whatever has not been tallied yet.
//
// Exactly four failures are expected over weeks 1-12, and they are two
// team-sides - each one fails its count and then its total. BOTH are upstream
// disagreements, not faults here, and both are written up in README.md:
//
//   week 1  CHI  fum_rec 0!=1   Sleeper booked Chicago's only recovery, a
//                               muffed punt, under BOTH fum_rec and
//                               def_st_fum_rec. Every other team-side in the
//                               season keeps special-teams recoveries out of
//                               fum_rec, so counting it would break those.
//   week 2  CAR  sack 3!=2      ESPN's Atlanta team line read "3-16" while its
//                               own Atlanta player rows summed to 2, and
//                               Sleeper credited Carolina with 2. Nothing
//                               separates this from the T.J. Watt case where
//                               the team line was right, so the team line
//                               stays on the 347-of-348 evidence.
//
// Anything else that fails here is a regression or an upstream change, and the
// run names the count and the team. One caveat that is not a failure: Sleeper
// corrects a stat line for a while after a game ends, so a week audited
// minutes after its last whistle can move.
import { fetchSummary } from '../js/espn.js';
import { defensePoints, rules as defaultRules } from '../js/scoring.js';
import { TEAM_ALIASES } from '../js/config.js';

const SEASON = '2026';
const weeks = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n > 0);
if (!weeks.length) {
  console.error('usage: node tools/defence-audit.mjs <week> [week...]');
  process.exit(2);
}

// The defaults score none of these, so they are in no TOTAL, and they cannot
// all be exact: ESPN's text sometimes names no forcer. They are a rate, held to
// 95%, rather than named failures; forced-fumbles-test.mjs pins each miss.
// Measured on weeks 1-15: ff 439/448, def_st_ff 446, def_st_fum_rec 447, def_st_td 448.
const RATES = { ff: 'ff', def_st_ff: 'stFf', def_st_fum_rec: 'stFumRec', def_st_td: 'stTd' };
const RATE_MIN = 0.95, RATE_SIDES = 100;
const agreed = Object.fromEntries(Object.keys(RATES).map((k) => [k, 0]));
let allSides = 0;

const rules = defaultRules();              // no league connected: full-PPR defaults
let checks = 0, failed = 0;

const get = (url) => fetch(url).then((r) => {
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
});

for (const week of weeks) {
  const [sb, sleeper] = await Promise.all([
    get(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${SEASON}&seasontype=2&week=${week}`),
    get(`https://api.sleeper.app/v1/stats/nfl/regular/${SEASON}/${week}`),
  ]);

  let sides = 0;
  console.log(`\n===== week ${week} =====`);

  for (const e of sb.events || []) {
    if (e.competitions?.[0]?.status?.type?.state !== 'post') continue;   // finished only
    const box = await fetchSummary(e.id);

    for (const t of box.teams || []) {
      // ESPN and Sleeper disagree on a few abbreviations (WSH / WAS).
      const s = sleeper[t.abbr] || sleeper[TEAM_ALIASES[t.abbr]];
      if (!s) { console.log(`  !! no Sleeper row for ${t.abbr}`); continue; }
      sides++;
      allSides++;

      const got = defensePoints(t.defense, rules);
      for (const [k, ours] of Object.entries(RATES)) if (got[ours] === (s[k] ?? 0)) agreed[k]++;
      // Sleeper's own row under the same rules: Σ stats[key] × rules[key].
      const want = Object.entries(rules)
        .reduce((a, [k, w]) => a + (typeof s[k] === 'number' ? s[k] * w : 0), 0);

      const pairs = [
        ['sack', got.sacks, s.sack ?? 0],
        ['int', got.ints, s.int ?? 0],
        ['fum_rec', got.fumRec, s.fum_rec ?? 0],
        ['blk_kick', got.blkKick, s.blk_kick ?? 0],
        ['def_td', got.defTd, s.def_td ?? 0],
        ['safe', got.safeties, s.safe ?? 0],
        ['pts_allow', got.ptsAllowed, s.pts_allow ?? 0],
        ['yds_allow', got.ydsAllowed, s.yds_allow ?? 0],
      ];
      // `null` is the value every degradation path produces, and Number(null)
      // is 0 - which would compare equal to a real shutout and pass silently.
      // Treat a missing number as a failure, never as zero.
      const bad = pairs.filter(([, a, b]) => (a == null ? true : Number(a) !== Number(b)));
      const ptsOff = Math.abs(got.pts - want) > 0.005;
      checks += pairs.length + 1;

      if (bad.length || ptsOff) {
        failed += bad.length + (ptsOff ? 1 : 0);
        const why = '';
        console.log(`  FAIL ${t.abbr.padEnd(4)}`
          + ` ${bad.map(([k, a, b]) => `${k} ${a}!=${b}`).join(' ')}`
          + (ptsOff ? `  TOTAL ${got.pts.toFixed(2)} != ${want.toFixed(2)}` : '')
          + why);
      }
    }
  }
  console.log(`  ${sides} team-defences checked`);
}

console.log('');
for (const [k, n] of Object.entries(agreed)) {
  const low = allSides >= RATE_SIDES && n / allSides < RATE_MIN;
  if (low) failed++;
  console.log(`  ${low ? '!!' : 'rate'} ${k} agrees with Sleeper on ${n}/${allSides} team-sides${low ? ` (under ${RATE_MIN * 100}%)` : ''}`);
}

console.log(`\n${checks - failed}/${checks} exact, ${failed} failed`);
process.exit(failed ? 1 : 0);
