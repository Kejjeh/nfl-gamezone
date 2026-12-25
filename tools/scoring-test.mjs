// Fantasy points from a box-score line (js/scoring.js): every category, every
// tier edge, worked out by hand.
//
//   node tools/scoring-test.mjs        expect: 38 passed, 0 failed
//
// Offline and deterministic. The Leaders board and Diagnostics read these.
import * as sc from '../js/scoring.js';

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const ok = typeof want === 'number' ? Math.abs(got - want) < 1e-9 : JSON.stringify(got) === JSON.stringify(want);
  if (ok) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// Every weight different, so that one read under the wrong key shows.
const R = {
  pass_yd: 0.04, pass_td: 4, pass_int: -1.5, pass_2pt: 2.1,
  rush_yd: 0.1, rush_td: 6, rush_2pt: 2.2,
  rec: 0.5, rec_yd: 0.11, rec_td: 6.5, rec_2pt: 2.3, fum_lost: -2,
  fgm_0_19: 3.1, fgm_20_29: 3.2, fgm_30_39: 3.3, fgm_40_49: 4.4, fgm_50_59: 5.5, fgm_60p: 6.6,
  fgmiss: -1.1, xpm: 1, xpmiss: -0.7,
  pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1,
  pts_allow_21_27: -0.5, pts_allow_28_34: -1, pts_allow_35p: -4,
};

/* ---------------------------------------------------- the skill positions */

eq('passing: 251 yd, 2 TD, 1 INT', sc.passingPoints({
  'completions/passingAttempts': '22/31', passingYards: '251', passingTouchdowns: '2', interceptions: '1' }, R).pts, 16.54);
eq('rushing: 96 yd, 1 TD', sc.rushingPoints({ rushingAttempts: '18', rushingYards: '96', rushingTouchdowns: '1' }, R).pts, 15.6);
eq('a loss counts against him', sc.rushingPoints({ rushingAttempts: '2', rushingYards: '-7', rushingTouchdowns: '0' }, R).pts, -0.7);
eq('receiving: 8 for 117 and a TD, 10 targets',
  sc.receivingPoints({ receptions: '8', receivingYards: '117', receivingTouchdowns: '1', receivingTargets: '10' }, R).pts, 23.37);
eq('only a LOST fumble costs points', sc.fumblePoints({ fumbles: '3', fumblesLost: '1' }, R).pts, -2);
eq('a fumble he got back costs nothing', sc.fumblePoints({ fumbles: '1', fumblesLost: '0' }, R).pts, 0);
eq('a two-point play pays each man under his own key',
  [{ pass: 1 }, { rec: 1 }, { rush: 1 }].map((t) => sc.twoPointPoints(t, R).pts), [2.1, 2.3, 2.2]);

/* ------------------------------------------------------------- the kicker */

const kick = (fg, xp, distances, long = 0) => sc.kickingPoints({
  'fieldGoalsMade/fieldGoalAttempts': fg, 'extraPointsMade/extraPointAttempts': xp, longFieldGoalMade: String(long),
}, distances.map((distance) => ({ distance })), R).pts;
for (const [yards, want] of [[19, 3.1], [20, 3.2], [29, 3.2], [30, 3.3], [39, 3.3], [40, 4.4], [49, 4.4],
  [50, 5.5], [59, 5.5], [60, 6.6], [66, 6.6]]) {
  eq(`a ${yards}-yard field goal`, kick('1/1', '0/0', [yards]), want);
}
eq('two missed field goals', kick('0/2', '0/0', []), -2.2);
eq('3 of 4 extra points: the miss counts', kick('0/0', '3/4', []), 2.3);
eq('a whole afternoon: 22, 48 and 52, one miss, 2 of 3 extra points', kick('3/4', '2/3', [22, 48, 52]), 13.3);
eq('one make with no distance yet: his long is the distance', kick('1/1', '0/0', [], 51), 5.5);
eq('two makes, one distance known: the other at 30-39', kick('2/2', '0/0', [55], 55), 8.8);

/* ------------------------------------------ points allowed, at every edge */

const allowed = (pa) => sc.defensePoints({ ptsAllowed: pa }, R).pts;
for (const [pa, want] of [[0, 10], [1, 7], [6, 7], [7, 4], [13, 4], [14, 1], [20, 1], [21, -0.5], [27, -0.5],
  [28, -1], [34, -1], [35, -4], [50, -4]]) {
  eq(`${pa} points allowed`, allowed(pa), want);
}
eq('points allowed unknown is not a shutout', allowed(null), 0);

// Yards allowed, for a league that scores them. 0 is "not read", never a band.
const Y = { yds_allow_0_100: 9, yds_allow_100_199: 8, yds_allow_200_299: 7, yds_allow_300_349: 6, yds_allow_350_399: 5,
  yds_allow_400_449: 4, yds_allow_450_499: 3, yds_allow_500_549: 2, yds_allow_550p: 1 };
eq('yards allowed, both sides of every edge',
  [99, 100, 199, 200, 299, 300, 349, 350, 399, 400, 449, 450, 499, 500, 549, 550, 0].map((y) => sc.defensePoints({ ydsAllowed: y }, Y).pts),
  [9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4, 3, 3, 2, 2, 1, 0]);

// A count the play-by-play could not give stays unknown on the board.
const unread = sc.defensePoints({ ptsAllowed: 10, sacks: 1 }, R);
eq('an unread count is null, never 0',
  ['fumRec', 'blkKick', 'ff', 'stFf', 'stFumRec'].map((k) => unread[k]), [null, null, null, null, null]);

// Two kickers on one team: each has his own field goals. One has them all.
const kicks = [{ name: 'A. Boot', yards: 52 }, { name: 'B. Toe', yards: 31 }];
eq('two kickers split their field goals by name', sc.fgForRow({ name: 'B Toe' }, kicks, 2), [kicks[1]]);
eq('a lone kicker has them all, however ESPN spells him', sc.fgForRow({ name: 'Bob Boot' }, kicks.slice(0, 1), 1), [kicks[0]]);

// 3.3 + 4.4 + 1.9 + 5.0 + 6.1 + 2.1 + 0.3 + 1.8 + 5.9 + 4.8
eq('every defence count under its own key', sc.defensePoints({
  ptsAllowed: null, sacks: 3, ints: 2, fumRec: 1, blkKick: 2, defTd: 1, ff: 3, stFf: 1, stFumRec: 2, stTd: 1, safeties: 2,
}, { sack: 1.1, int: 2.2, fum_rec: 1.9, blk_kick: 2.5, def_td: 6.1, ff: 0.7, def_st_ff: 0.3, def_st_fum_rec: 0.9, def_st_td: 5.9, safe: 2.4 }).pts, 35.6);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
