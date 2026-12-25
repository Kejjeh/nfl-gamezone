// Forced fumbles and the special-teams side of a team defence, against
// Sleeper's own counts for every team-game of weeks 1-15 of 2026.
//
//   node tools/forced-fumbles-test.mjs        expect: 0 failed
//
// Offline and deterministic: tools/forced-fumbles-fixtures.mjs is generated.
// Unlike the counts in defence-test.mjs, these cannot all be exact: ESPN's
// text sometimes names no forcer for a fumble Sleeper credits. So every miss
// is pinned here by name, and each one must read LOW. A rule change that adds
// a miss, or fixes one, fails and says which.
import { teamDefence } from '../js/espn.js';
import { defensePoints, defenseGaps, rules } from '../js/scoring.js';
import { FORCED_FIXTURES, TRUTH_KEYS, toSummary } from './forced-fumbles-fixtures.mjs';

let passed = 0, failed = 0;
function eq(got, want, what) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) { passed++; return; }
  failed++;
  console.log(`FAIL ${what}: got ${a}, want ${b}`);
}

const OURS = { fum_rec: 'fumRec', ff: 'ff', def_st_ff: 'stFf', def_st_fum_rec: 'stFumRec', def_st_td: 'stTd' };

/* ------------------------------------------- the season, against Sleeper */

// [week, team, key, ours, Sleeper's]. CHI week 1 fum_rec is Sleeper booking a
// muffed punt twice (defence-test.mjs). WSH week 12 is a kickoff ESPN gives
// only as "24 Yd Fumble Return". The rest have no forcer in the text.
const KNOWN = [
  [1, 'CHI', 'ff', 0, 1],
  [1, 'CHI', 'fum_rec', 0, 1],
  [1, 'LV', 'ff', 1, 2],
  [2, 'PHI', 'ff', 0, 1],
  [3, 'WSH', 'ff', 1, 2],
  [5, 'WSH', 'def_st_ff', 0, 1],
  [7, 'SF', 'ff', 0, 1],
  [8, 'ARI', 'ff', 0, 1],
  [10, 'LV', 'ff', 1, 2],
  [12, 'DET', 'ff', 1, 2],
  [12, 'WSH', 'def_st_ff', 0, 1],
  [12, 'WSH', 'def_st_fum_rec', 0, 1],
  [14, 'KC', 'ff', 0, 1],
];

const misses = [];
const totals = Object.fromEntries(TRUTH_KEYS.map((k) => [k, 0]));
let sides = 0;
for (const g of FORCED_FIXTURES) {
  const out = teamDefence(toSummary(g));
  for (const t of g.teams) {
    sides++;
    TRUTH_KEYS.forEach((key, i) => {
      const want = g.truth[t.abbr][i];
      const got = out.get(t.id)[OURS[key]];
      totals[key] += want;
      if (got === want) passed++;
      else misses.push([g.week, t.abbr, key, got, want]);
    });
  }
}
const order = (a, b) => a[0] - b[0] || `${a[1]} ${a[2]}`.localeCompare(`${b[1]} ${b[2]}`);
eq(sides, 448, 'every team-game of weeks 1-15');
eq(misses.sort(order), KNOWN, 'exactly the known misses against Sleeper');
// A fixture full of zeroes would agree with anything.
eq(totals.ff > 250 && totals.def_st_ff > 30 && totals.def_st_fum_rec > 25 && totals.def_st_td === 9, true,
  `the fixtures hold real counts (${JSON.stringify(totals)})`);

/* ------------------------------------------------ each rule, on its own */

const synth = (type, text, from = '1') => teamDefence({
  header: { competitions: [{ competitors: [['1', 'AAA'], ['2', 'BBB']].map(([id, abbreviation]) => ({ team: { id, abbreviation }, score: 0 })) }] },
  boxscore: { teams: [], players: ['1', '2'].map((id) => ({ team: { id }, statistics: [] })) },
  drives: { previous: [{ plays: [{ type: { text: type }, start: { team: { id: from } }, text }] }] },
});
const counts = (out, key) => [out.get('1')[key], out.get('2')[key]];

{
  const o = synth('Rush', 'J.Doe to BBB 24 for 4 yards (B.Jones). FUMBLES (B.Jones), ball out of bounds at BBB 25.');
  eq(counts(o, 'ff'), [0, 1], 'a forced fumble nobody recovers still counts');
  eq(counts(o, 'fumRec'), [0, 0], 'and is no recovery');
}
eq(counts(synth('Rush', 'J.Doe FUMBLES (Aborted) at AAA 24, RECOVERED by BBB-B.Jones at AAA 22.'), 'ff'), [0, 0],
  'an aborted snap was forced by nobody');
eq(counts(synth('Sack', 'J.Doe sacked at AAA 24 for -4 yards. FUMBLES, and recovers at AAA 22.'), 'ff'), [0, 0],
  'a fumble with no name was forced by nobody we know');
eq(counts(synth('Pass', 'J.Doe pass INTERCEPTED by B.Jones at BBB 20. B.Jones to BBB 30 for 10 yards (A.Smith). FUMBLES (A.Smith), RECOVERED by AAA-C.Hill at BBB 31.'), 'ff'),
  [0, 0], 'the offence stripping the interceptor is ff_misc, not the defence\'s ff');
{
  const o = synth('Kickoff', 'J.Doe kicks 60 yards from AAA 35 to BBB 5. B.Jones to BBB 30 for 25 yards (A.Smith). FUMBLES (A.Smith), RECOVERED by AAA-C.Hill at BBB 31.');
  eq(counts(o, 'stFf'), [1, 0], 'a fumble forced on a kickoff is special teams');
  eq(counts(o, 'stFumRec'), [1, 0], 'and so is its recovery');
  eq([counts(o, 'ff'), counts(o, 'fumRec')], [[0, 0], [0, 0]], 'and neither is a defensive count');
}
eq(counts(synth('Rush', 'J.Doe to BBB 24 for 4 yards (B.Jones). FUMBLES (B.Jones), RECOVERED by BBB-C.Hill at BBB 25.PENALTY on BBB, Holding - No Play.'), 'ff'),
  [0, 0], 'a penalty enforced as No Play wipes it out');

/* ---------------------------------------- scored, unknown, and the note */

{
  const base = { sacks: 0, ints: 0, fumRec: 0, blkKick: 0, defTd: 0, safeties: 0, ff: 0, stFf: 0, stFumRec: 0, stTd: 0, ptsAllowed: 21, ydsAllowed: 300 };
  const r = { ...rules(), ff: 1, def_st_ff: 1.5, def_st_fum_rec: 2.5, def_st_td: 6 };
  const worth = (over, rr = r) => defensePoints({ ...base, ...over }, rr).pts - defensePoints(base, rr).pts;
  eq(worth({ ff: 2 }), 2, 'ff is scored');
  eq(worth({ stFf: 1 }), 1.5, 'def_st_ff is scored');
  eq(worth({ stFumRec: 1 }), 2.5, 'def_st_fum_rec is scored');
  eq(worth({ stTd: 1 }), 6, 'def_st_td is scored');
  eq(worth({ ff: 2, stFf: 1, stFumRec: 1, stTd: 1 }, rules()), 0, 'a league that sets none of them pays nothing');

  const g = toSummary(FORCED_FIXTURES[0]);
  const bare = teamDefence({ ...g, drives: undefined }).get(FORCED_FIXTURES[0].teams[0].id);
  const scored = defensePoints(bare, r);
  eq([scored.ff, scored.stFf, scored.stFumRec], [null, null, null], 'no play-by-play: unknown, never 0');

  eq(defenseGaps(rules()), [], 'the defaults score none of it, so no note');
  eq(defenseGaps(r).length, 2, 'a league that scores forced fumbles is told they can read low');
  eq(defenseGaps({ ...rules(), def_st_td: 6, def_st_fum_rec: 1 }), [], 'and one that scores only what matches is told nothing');
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
