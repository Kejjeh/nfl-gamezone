// Table-driven tests for js/defvpos.js - points allowed by position and the
// playoff schedule built on it.
//
//   node tools/defvpos-test.mjs
//
// Offline and deterministic. The fixtures are a made-up five-team league small
// enough to add up by hand; every expected number below is worked out in the
// comment beside it. The row shape is the real one: Sleeper's non-v1 weekly
// stats rows, `{ player_id, team, opponent, player: { position }, stats }`,
// and the schedule rows are `/schedule/nfl/regular/<season>`'s own shape.
import * as dvp from '../js/defvpos.js';
import { scoreWith } from '../js/season.js';

let pass = 0;
const failures = [];

function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

const SET = { pass_td: 4, rec: 1 };

const row = (pos, team, opponent, stats = {}) => ({
  player_id: `${pos}-${team}`, team, opponent, game_id: 'x',
  player: { position: pos }, stats,
});

/* ------------------------------------------------------------ schedule */

const g = (week, away, home, status = 'complete') => ({ week, away, home, status, game_id: `${week}${away}${home}` });
const SCHEDULE = [
  g(1, 'AAA', 'BBB'), g(1, 'CCC', 'DDD'),
  g(2, 'AAA', 'CCC'), g(2, 'BBB', 'DDD', 'pre_game'),     // still to play
  g(3, 'AAA', 'DDD'), g(3, 'BBB', 'CCC'),                 // BBB-CCC: no rows
  g(15, 'AAA', 'BBB', 'pre_game'),                         // CCC, DDD, EEE bye
  g(16, 'CCC', 'AAA', 'pre_game'), g(16, 'DDD', 'BBB', 'pre_game'),
  g(17, 'BBB', 'CCC', 'pre_game'), g(17, 'EEE', 'DDD', 'pre_game'),  // AAA bye
];
const sched = dvp.scheduleIndex(SCHEDULE);

check('schedule knows every team', [...sched.teams].sort(), ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']);
check('home side', dvp.gameFor(sched, 'BBB', 1), { opp: 'AAA', home: true, status: 'complete' });
check('away side', dvp.gameFor(sched, 'AAA', 1), { opp: 'BBB', home: false, status: 'complete' });
check('a known team missing from a week is on a bye', dvp.gameFor(sched, 'CCC', 15), 'bye');
check('a team on no week is unknown, not a bye', dvp.gameFor(sched, 'ZZZ', 15), 'unknown');
check('no team at all is unknown', dvp.gameFor(sched, '', 15), 'unknown');
check('a malformed schedule row is skipped', dvp.scheduleIndex([{ week: 1, home: 'AAA' }, null]).teams.size, 0);

/* ------------------------------------------------------------ one week */

const W1 = [
  row('QB', 'AAA', 'BBB', { pass_td: 2 }),         // 8 against BBB
  row('WR', 'AAA', 'BBB', { rec: 5, off_snp: 40 }), // 5 against BBB; off_snp unscored
  row('QB', 'BBB', 'AAA', { pass_td: 1 }),         // 4 against AAA
  row('QB', 'CCC', 'DDD', { pass_td: 3 }),         // 12 against DDD
  row('QB', 'DDD', 'CCC', {}),                     // 0 against CCC
  row('FB', 'AAA', 'BBB', { rec: 1 }),             // not a fantasy position: otherPos
  row('RB', 'AAA', null, { rec: 3 }),              // no opponent: noTeam
  row('WR', 'CCC', 'AAA', { rec: 9 }),             // CCC did not play AAA in week 1: unmatched
];
const W2 = [
  row('QB', 'AAA', 'CCC', { pass_td: 1 }),         // 4 against CCC
  row('QB', 'CCC', 'AAA', { pass_td: 2 }),         // 8 against AAA
  row('QB', 'BBB', 'DDD', { pass_td: 5 }),         // pending game: not counted
  row('QB', 'DDD', 'BBB', { pass_td: 1 }),         // pending game: not counted
];
const W3 = [
  row('QB', 'AAA', 'DDD', { pass_td: 4 }),         // 16 against DDD
  row('QB', 'DDD', 'AAA', {}),                     // 0 against AAA
  // BBB at CCC is `complete` but has no rows at all.
];

const r1 = dvp.reduceWeek(W1, SET);
// The unmatched WR is a fantasy position, so reduce keeps it; the schedule
// check in buildAllowed is what rejects it.
check('reduce keeps the five positions only', r1.rows.length, 6);
check('reduce counts the other positions', r1.otherPos, 1);
check('reduce counts rows with no opponent', r1.noTeam, 1);
check('reduce scores with season.scoreWith, not a second dot product',
  r1.rows.map((r) => r[3]), [...W1.slice(0, 5), W1[7]].map((r) => scoreWith(r.stats, SET)));
check('reduce row shape', r1.rows[0], ['QB', 'AAA', 'BBB', 8, 'QB-AAA', 1]);
check('a row with no snap and no points did not play', r1.rows[4].slice(4), ['QB-DDD', 0]);
check('a snap with no points played', dvp.reduceWeek([row('WR', 'AAA', 'BBB', { off_snp: 3 })], SET).rows[0][5], 1);
check('reduce tolerates a non-array payload', dvp.reduceWeek(null, SET), { rows: [], otherPos: 0, noTeam: 0 });

const weeks = new Map([[1, r1], [2, dvp.reduceWeek(W2, SET)], [3, dvp.reduceWeek(W3, SET)]]);
const { teams, counts } = dvp.buildAllowed({ weeks, schedule: sched, through: 4 });
const T = (t) => teams.get(t);

/* ------------------------------------------------- points allowed */

// Games counted: AAA w1, w2, w3 = 3. BBB w1 only (w2 pending, w3 rowless) = 1.
// CCC w1, w2 (w3 rowless) = 2. DDD w1, w3 (w2 pending) = 2. EEE none = 0.
check('games are counted per defence',
  ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map((t) => T(t).games), [3, 1, 2, 2, 0]);

// QB against: AAA 4 + 8 + 0 = 12 / 3 = 4. BBB 8 / 1 = 8. CCC 0 + 4 = 4 / 2 = 2.
// DDD 12 + 16 = 28 / 2 = 14.
check('QB points allowed, summed', ['AAA', 'BBB', 'CCC', 'DDD'].map((t) => T(t).pos.QB.pts), [12, 8, 4, 28]);
check('QB points allowed, per game', ['AAA', 'BBB', 'CCC', 'DDD'].map((t) => T(t).pos.QB.avg), [4, 8, 2, 14]);
check('WR: only BBB allowed any', ['AAA', 'BBB', 'CCC', 'DDD'].map((t) => T(t).pos.WR.avg), [0, 5, 0, 0]);

// Rank 1 = fewest allowed. QB: CCC 2, AAA 4, BBB 8, DDD 14.
check('QB ranks, 1 = stingiest', ['CCC', 'AAA', 'BBB', 'DDD'].map((t) => T(t).pos.QB.rank), [1, 2, 3, 4]);
// WR: three teams at 0 share rank 1, BBB is 4th, not 2nd.
check('ties share a rank and the next rank skips', ['AAA', 'CCC', 'DDD', 'BBB'].map((t) => T(t).pos.WR.rank), [1, 1, 1, 4]);
check('a defence with no counted game has no average', T('EEE').pos.QB.avg, null);
check('...and no rank, rather than ranking stingiest', T('EEE').pos.QB.rank, null);

check('pending games are listed', counts.pending, [{ week: 2, away: 'BBB', home: 'DDD' }]);
check('complete games with no rows are listed', counts.noRows, [{ week: 3, away: 'BBB', home: 'CCC' }]);
check('unmatched rows are counted', counts.unmatched, 1);
check('...and named', counts.unmatchedSample, [{ week: 1, team: 'CCC', opp: 'AAA' }]);
check('a week that never loaded is listed', counts.weeksMissing, [4]);
check('loaded weeks', counts.weeksLoaded, [1, 2, 3]);
check('other positions carried through', counts.otherPos, 1);
check('no-opponent rows carried through', counts.noTeam, 1);
// Week 1: 6 rows, one unmatched -> 5. Week 2: 2 of 4 (two pending). Week 3: 2.
check('rows that counted', counts.rows, 9);

// The pending game's rows must not leak in: DDD's QB allowed is 12 + 16, not + 20.
check('rows from a pending game never count', T('DDD').pos.QB.pts, 28);

/* ---------------------------------------------------- playoff weeks */

check('league start, 6 teams = 3 rounds', dvp.playoffWeeks({ settings: { playoff_week_start: 14, playoff_teams: 6 } }), { weeks: [14, 15, 16], fromLeague: true, twoWeekRounds: false });
check('4 teams = 2 rounds', dvp.playoffWeeks({ settings: { playoff_week_start: 15, playoff_teams: 4 } }).weeks, [15, 16]);
check('8 teams = 3 rounds', dvp.playoffWeeks({ settings: { playoff_week_start: 15, playoff_teams: 8 } }).weeks, [15, 16, 17]);
check('12 teams = 4 rounds', dvp.playoffWeeks({ settings: { playoff_week_start: 14, playoff_teams: 12 } }).weeks, [14, 15, 16, 17]);
check('never past week 18', dvp.playoffWeeks({ settings: { playoff_week_start: 17, playoff_teams: 6 } }).weeks, [17, 18]);
check('playoff_teams null = 3 rounds', dvp.playoffWeeks({ settings: { playoff_week_start: 15, playoff_teams: null } }).weeks, [15, 16, 17]);
check('two-week rounds are flagged, not modelled', dvp.playoffWeeks({ settings: { playoff_week_start: 15, playoff_round_type: 1 } }).twoWeekRounds, true);
check('start 0 falls back to 15, and says so', dvp.playoffWeeks({ settings: { playoff_week_start: 0 } }), { weeks: [15, 16, 17], fromLeague: false, twoWeekRounds: false });
check('no league falls back to 15', dvp.playoffWeeks(null), { weeks: [15, 16, 17], fromLeague: false, twoWeekRounds: false });

/* ---------------------------------------------------------- rating */

check('rate: thirds (owner, #34), hard', dvp.rate(10, 32), 'hard');
check('rate: just past a third is neutral', dvp.rate(10.67, 32), 'neutral');
check('rate: 11th of 32 is neutral', dvp.rate(11, 32), 'neutral');
check('rate: neutral top edge', dvp.rate(21, 32), 'neutral');
check('rate: easy', dvp.rate(22, 32), 'easy');
check('rate: no rank, no rating', dvp.rate(null, 32), null);
check('rate: nothing ranked, no rating', dvp.rate(3, 0), null);

/* ---------------------------------------------------- playoff slate */

const PLAYERS = {
  p1: ['Bee Passer', 'QB', 'BBB'],
  p4: ['Dee Passer', 'QB', 'DDD'],
  p5: ['Eee Passer', 'QB', 'EEE'],
  p6: ['Gone Guy', 'WR', ''],
  p7: ['Lost Guy', 'TE', 'ZZZ'],
};
const slate = dvp.playoffSlate({
  ids: ['p1', 'p4', 'p5', 'p6', 'p7', 'AAA', 'p9'],
  players: PLAYERS, schedule: sched, allowed: { teams }, weeks: [15, 16, 17],
});
const S = (id) => slate.find((e) => e.id === id);

// p1 (BBB): w15 vs AAA rank 2, w16 vs DDD rank 4, w17 at CCC rank 1.
// Average 7/3 = 2.33 of 4 ranked = 0.58: neutral.
check('p1 opponents and ranks', S('p1').weeks.map((w) => [w.week, w.opp, w.home, w.rank]),
  [[15, 'AAA', true, 2], [16, 'DDD', true, 4], [17, 'CCC', false, 1]]);
check('p1 average rank', S('p1').avgRank, 2.33);
check('p1 rating', S('p1').rating, 'neutral');
check('p1 per-game average carried', S('p1').weeks[1].avg, 14);
check('p1 adjusted value carried (none before adjustAllowed)', S('p1').weeks[1].value, null);

// p4 (DDD): w15 bye, w16 at BBB rank 3, w17 vs EEE (no rank). Rated on one
// ranked game: 3 of 4 = 0.75, easy.
check('a bye reads as a bye', S('p4').weeks[0], { week: 15, bye: true });
check('an unranked opponent has no rank', S('p4').weeks[2].rank, null);
check('p4 played', S('p4').played, 2);
check('p4 average over ranked weeks only', S('p4').avgRank, 3);
check('p4 rating', S('p4').rating, 'easy');

// p5 (EEE): bye, bye, at DDD rank 4.
check('two byes', S('p5').weeks.filter((w) => w.bye).length, 2);
check('p5 played once', S('p5').played, 1);
check('p5 rating', S('p5').rating, 'easy');

check('no NFL team is flagged', S('p6').noTeam, true);
check('...and has no rating', S('p6').rating, null);
check('...and his weeks are unknown, not byes', S('p6').weeks.every((w) => w.unknown), true);
check('a team the schedule lacks is flagged', S('p7').unknownTeam, true);
check('a team defence is unranked but keeps its opponents', [S('AAA').unranked, S('AAA').weeks[0].opp, S('AAA').weeks[2].bye], [true, 'BBB', true]);
check('a team defence has no rating', S('AAA').rating, null);
check('a player the dictionary lacks is unknown, not "no NFL team"', [S('p9').name, S('p9').unknownPlayer, S('p9').noTeam], [null, true, false]);
check('a listed player with no team is not unknown', [S('p6').unknownPlayer, S('p6').noTeam], [false, true]);

/* ------------------------------------------- adjusted for who it faced */

// Four teams, three weeks, a round robin. Every QB scores 10 every week,
// except T1's, who scores 20 against T2 (week 1) and 10 against T3 and T4.
//
// Each QB's yardstick is his average in his OTHER games. T1's QB: against T2,
// 20 - mean(10, 10) = +10; against T3, 10 - mean(20, 10) = -5; against T4 the
// same, -5. Everyone else's excess is 0. So per defence (3 games each):
//   T1 [0, 0, 0] mean 0       T2 [10, 0, 0] mean 3.333
//   T3 [-5, 0, 0] mean -1.667 T4 [-5, 0, 0] mean -1.667      grand 0
// Within-team squares: T2 44.44 + 11.11 + 11.11, T3 and T4 11.11 + 2.78 +
// 2.78 each = 100 over 8 degrees of freedom: sigma^2 = 12.5.
// Between: (0 + 11.11 + 2.78 + 2.78) / 3 = 5.556; noise 12.5 / 3 = 4.167;
// tau^2 = 1.389; kept = 1.389 / (1.389 + 4.167) = 0.25.
// Values: T1 0, T2 +0.83, T3 and T4 -0.42 -> ranks T3 1, T4 1, T1 3, T2 4.
{
  const SCH = dvp.scheduleIndex([
    g(1, 'T2', 'T1'), g(1, 'T4', 'T3'),
    g(2, 'T3', 'T1'), g(2, 'T4', 'T2'),
    g(3, 'T4', 'T1'), g(3, 'T3', 'T2'),
  ]);
  const qb = (team, opp, pts) => row('QB', team, opp, { pass_td: pts / 4 });
  const wk = (w, games, special = {}) => dvp.reduceWeek(games.flatMap(([a, b]) => [
    qb(a, b, special[a] ?? 10), qb(b, a, special[b] ?? 10)]), SET);
  const WEEKS = new Map([
    [1, wk(1, [['T1', 'T2'], ['T3', 'T4']], { T1: 20 })],
    [2, wk(2, [['T1', 'T3'], ['T2', 'T4']])],
    [3, wk(3, [['T1', 'T4'], ['T2', 'T3']])],
  ]);
  const built = dvp.buildAllowed({ weeks: WEEKS, schedule: SCH, through: 3 });
  check('raw ranks first: T2 allowed the most', ['T1', 'T2', 'T3', 'T4'].map((t) => built.teams.get(t).pos.QB.rank), [1, 4, 1, 1]);
  const adj = dvp.adjustAllowed({ teams: built.teams, weeks: WEEKS, counts: built.counts });
  const P = (t) => built.teams.get(t).pos.QB;
  check('excess: what a defence allowed above those players\' other games',
    ['T1', 'T2', 'T3', 'T4'].map((t) => P(t).excess), [0, 3.33, -1.67, -1.67]);
  check('shrinkage: tau, sigma, grand', [adj.QB.tau, adj.QB.sigma, adj.QB.grand, adj.QB.signal], [1.18, 3.54, 0, true]);
  check('the share kept is tau^2 / (tau^2 + sigma^2 / n)', P('T2').kept, 0.25);
  check('values are shrunk toward the league', ['T1', 'T2', 'T3', 'T4'].map((t) => P(t).value), [0, 0.83, -0.42, -0.42]);
  check('ranks are on the adjusted value', ['T1', 'T2', 'T3', 'T4'].map((t) => P(t).rank), [3, 4, 1, 1]);
  check('the raw rank is kept beside it', ['T1', 'T2', 'T3', 'T4'].map((t) => P(t).rawRank), [1, 4, 1, 1]);
  // Nobody but QBs played: every other position is all zero, no signal.
  check('a position with no spread is not ranked', [adj.WR.signal, P('T1') && built.teams.get('T1').pos.WR.rank], [false, null]);

  // Everyone scores 10 every week: no defence differs, nothing is ranked.
  const flat = new Map([[1, wk(1, [['T1', 'T2'], ['T3', 'T4']])], [2, wk(2, [['T1', 'T3'], ['T2', 'T4']])], [3, wk(3, [['T1', 'T4'], ['T2', 'T3']])]]);
  const fb = dvp.buildAllowed({ weeks: flat, schedule: SCH, through: 3 });
  const fa = dvp.adjustAllowed({ teams: fb.teams, weeks: flat, counts: fb.counts });
  check('no spread: no signal', fa.QB.signal, false);
  check('...no ranks, rather than four teams tied 1st (which rates "hard")', ['T1', 'T2', 'T3', 'T4'].map((t) => fb.teams.get(t).pos.QB.rank), [null, null, null, null]);
  check('...and every value is the league average', ['T1', 'T2', 'T3', 'T4'].map((t) => fb.teams.get(t).pos.QB.value), [0, 0, 0, 0]);

  // A player who did not play is no yardstick and no excess; one with no
  // other game has nothing to be compared with.
  const W = new Map([
    [1, dvp.reduceWeek([qb('T1', 'T2', 20), qb('T2', 'T1', 10), qb('T3', 'T4', 10), qb('T4', 'T3', 10),
      row('WR', 'T1', 'T2', {})], SET)],
  ]);
  const one = dvp.buildAllowed({ weeks: W, schedule: SCH, through: 1 });
  dvp.adjustAllowed({ teams: one.teams, weeks: W, counts: one.counts });
  check('one game each: no yardstick, so no excess', ['T1', 'T2'].map((t) => one.teams.get(t).pos.QB.excess), [0, 0]);
  const none = dvp.buildAllowed({ weeks: new Map(), schedule: SCH, through: 0 });
  dvp.adjustAllowed({ teams: none.teams, weeks: new Map(), counts: none.counts });
  check('a team with no counted game has no value, not 0', [none.teams.get('T1').pos.QB.value, none.teams.get('T1').pos.QB.rank], [null, null]);
}

/* ----------------------------------------------------------- report */

const total = pass + failures.length;
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`${pass} passed, ${failures.length} failed (${total} checks)`);
process.exit(failures.length ? 1 : 0);
