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
check('reduce row shape', r1.rows[0], ['QB', 'AAA', 'BBB', 8]);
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

/* ----------------------------------------------------------- report */

const total = pass + failures.length;
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`${pass} passed, ${failures.length} failed (${total} checks)`);
process.exit(failures.length ? 1 : 0);
