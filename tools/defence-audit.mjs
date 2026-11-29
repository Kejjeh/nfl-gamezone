// Audit every team defence in a week against Sleeper's own counts.
//
//   node tools/defence-audit.mjs 12 11 8        expect: 0 failed
//
// Calls LIVE ESPN and Sleeper (both free, unauthenticated), so it is NOT in
// CI - `tools/defence-test.mjs` is the frozen, offline version of the same
// checks and that one is. Run this one after touching `teamDefence()` or
// `scoring.defensePoints()`, and whenever a defence on screen disagrees with
// Sleeper: it is the harness that found the Week 12 Pittsburgh bug and the two
// gaps still open.
//
// It runs the real production path - `espn.fetchSummary` into
// `scoring.defensePoints` - for every finished game, and compares each count,
// plus the final total, against Sleeper's weekly stats file scored under the
// same rules as a dot product. Only completed weeks mean anything: a live game
// disagrees by whatever has not been tallied yet.
//
// Two known failures are expected until they are fixed, and the run says which
// is which. See the open gaps in CLAUDE.md:
//   fum_rec  overcounted - the opponent's `fumblesLost` includes special-teams
//            recoveries, which Sleeper books as the unscored `def_st_fum_rec`
//   blk_kick uncounted   - shows up as a total 2 short with every count exact
import { fetchSummary } from '../js/espn.js';
import { defensePoints, rules as defaultRules } from '../js/scoring.js';
import { TEAM_ALIASES } from '../js/config.js';

const SEASON = '2026';
const weeks = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n > 0);
if (!weeks.length) {
  console.error('usage: node tools/defence-audit.mjs <week> [week...]');
  process.exit(2);
}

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

      const got = defensePoints(t.defense, rules);
      // Sleeper's own row under the same rules: Σ stats[key] × rules[key].
      const want = Object.entries(rules)
        .reduce((a, [k, w]) => a + (typeof s[k] === 'number' ? s[k] * w : 0), 0);

      const pairs = [
        ['sack', got.sacks, s.sack ?? 0],
        ['int', got.ints, s.int ?? 0],
        ['fum_rec', got.fumRec, s.fum_rec ?? 0],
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
        const why = !bad.length && ptsOff && (s.blk_kick || 0) > 0
          ? '  (blocked kick, uncounted - known gap)'
          : '';
        console.log(`  FAIL ${t.abbr.padEnd(4)}`
          + ` ${bad.map(([k, a, b]) => `${k} ${a}!=${b}`).join(' ')}`
          + (ptsOff ? `  TOTAL ${got.pts.toFixed(2)} != ${want.toFixed(2)}` : '')
          + why);
      }
    }
  }
  console.log(`  ${sides} team-defences checked`);
}

console.log(`\n${checks - failed}/${checks} exact, ${failed} failed`);
process.exit(failed ? 1 : 0);
