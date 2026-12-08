// Rest-of-season value (js/ros.js). Offline, deterministic, hand-checkable.
import { horizon, rosValues, sortRos, playoffCells } from '../js/ros.js';
import { scheduleIndex } from '../js/defvpos.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* --------------------------------------------------------------- horizon */
{
  const lg = (s) => ({ settings: s });
  const h = horizon(lg({ playoff_week_start: 15, playoff_teams: 6 }), 14);
  check('6 teams from week 15: weeks 14-17, champ 17', h.ok && eq(h.weeks, [14, 15, 16, 17]) && h.champ === 17, JSON.stringify(h));
  check('playoff weeks 15-17', eq(h.playoff, [15, 16, 17]));
  const h4 = horizon(lg({ playoff_week_start: 15, playoff_teams: 4 }), 14);
  check('4 teams: champ week 16', h4.ok && h4.champ === 16 && eq(h4.weeks, [14, 15, 16]));
  const h1 = horizon(lg({ playoff_week_start: 15, playoff_teams: 4, playoff_round_type: 1 }), 14);
  check('round type 1: the final spans two weeks', h1.ok && h1.champ === 17 && eq(h1.playoff, [15, 16, 17]), JSON.stringify(h1));
  check('round type 2 is refused, never guessed', horizon(lg({ playoff_week_start: 15, playoff_teams: 6, playoff_round_type: 2 }), 14).ok === false);
  check('no playoff start week is refused', horizon(lg({ playoff_teams: 6 }), 14).ok === false);
  check('no settings is refused', horizon(null, 14).ok === false);
  check('past the championship: refused', horizon(lg({ playoff_week_start: 15, playoff_teams: 6 }), 18).ok === false);
  const mid = horizon(lg({ playoff_week_start: 15, playoff_teams: 6 }), 16);
  check('from inside the playoffs: only what is left', mid.ok && eq(mid.weeks, [16, 17]) && eq(mid.playoff, [16, 17]));
  check('no current week is refused', horizon(lg({ playoff_week_start: 15, playoff_teams: 6 }), null).ok === false);
}

/* ------------------------------------------------------------- rosValues */
const scoring = { rec: 1, rec_yd: 0.1, fgm_50_59: 5, fgm_60p: 5 };
const row = (team, opp, stats, extra = {}) => ({
  stats, injury: null, pos: 'WR', name: `P ${team}`, team, opp, gameId: opp ? `g-${team}` : 'g', ...extra,
});
const bye = (team, extra = {}) => ({ stats: {}, injury: null, pos: 'WR', name: `P ${team}`, team, opp: null, gameId: null, ...extra });

// Weeks 14-17. DAL is off in 15 per the schedule, PHI never.
const sched = scheduleIndex([
  { week: 14, home: 'DAL', away: 'PHI' }, { week: 14, home: 'KC', away: 'BUF' },
  { week: 15, home: 'PHI', away: 'KC' },
  { week: 16, home: 'DAL', away: 'KC' }, { week: 16, home: 'PHI', away: 'BUF' },
  { week: 17, home: 'PHI', away: 'DAL' }, { week: 17, home: 'KC', away: 'BUF' },
]);

const weeks = [
  { week: 14, rows: new Map([
    ['a', row('DAL', 'PHI', { rec: 5, rec_yd: 60 })],           // 11
    ['b', row('PHI', 'DAL', { rec: 4, rec_yd: 50 })],           // 9
    ['k', row('KC', 'BUF', { fgm_50p: 1 }, { pos: 'K' })],       // fgm_50p -> 5 under the alias
  ]) },
  { week: 15, rows: new Map([
    ['a', bye('DAL')],                                          // proven bye
    ['b', row('PHI', 'KC', { rec: 6, rec_yd: 70 })],            // 13 (playoffs)
    ['k', row('KC', null, {}, { pos: 'K', gameId: 'g15' })],     // zero-projection filler
  ]) },
  { week: 16, rows: new Map([
    ['a', row('DAL', 'KC', { rec: 3, rec_yd: 40 })],            // 7 (playoffs)
    ['b', bye('PHI')],                                          // schedule says PHI plays: conflict
  ]) },                                                         // k: no row at all - missing
  { week: 17, rows: new Map([
    ['a', row('DAL', 'PHI', { rec: 2, rec_yd: 20 })],           // 4 (playoffs)
    ['b', row('PHI', 'DAL', { rec: 5, rec_yd: 50 })],           // 10 (playoffs)
    ['k', row('KC', 'BUF', { fgm_50p: 2 }, { pos: 'K' })],       // 10
  ]) },
];
const v = rosValues({ weeks, scoring, playoff: [15, 16, 17], schedule: sched });
const a = v.get('a'), b = v.get('b'), k = v.get('k');
check('a: sums the three games', a.pts === 22 && a.games === 3, JSON.stringify(a));
check('a: playoff weeks summed on their own', a.playoffPts === 11);
check('a: the proven bye is a bye, and not a floor', a.byes === 1 && a.floor === false);
check('a: per game over games, not weeks', a.perGame === 7.33);
check('b: Sleeper bye filler the schedule contradicts is a conflict', b.conflict === 1 && b.byes === 0);
check('b: total is a floor', b.floor === true && b.pts === 32 && b.games === 3, JSON.stringify(b));
check('k: projections score under the kicker alias', v.get('k').weeks[0].pts === 5);
check('k: zero-projection filler is unprojected, not a game', k.unprojected === 1);
check('k: a week with no row is missing', k.missing === 1 && k.floor === true);
check('k: totals', k.pts === 15 && k.games === 2 && k.playoffPts === 10, JSON.stringify(k));
check('per-week trail is kept in order', eq(a.weeks.map((w) => w.kind), ['game', 'bye', 'game', 'game']));

{
  // No schedule: a bye filler row cannot be proven, so it is unconfirmed.
  const u = rosValues({ weeks: [{ week: 15, rows: new Map([['a', bye('DAL')]]) }], scoring });
  check('no schedule: a bye is unconfirmed and a floor', u.get('a').unconfirmed === 1 && u.get('a').byes === 0 && u.get('a').floor);
  // A team the schedule does not know at all.
  const w = rosValues({ weeks: [{ week: 15, rows: new Map([['x', bye('ZZZ')]]) }], scoring, schedule: sched });
  check('unknown team: unconfirmed, never a bye', w.get('x').unconfirmed === 1);
  // A projected game in a week the schedule calls a bye is not summed.
  const c = rosValues({ weeks: [{ week: 15, rows: new Map([['a', row('DAL', 'KC', { rec: 9 })]]) }], scoring, schedule: sched });
  check('projected game in a scheduled bye week: conflict, not summed', c.get('a').conflict === 1 && c.get('a').pts === 0);
  // No games at all: perGame is null, never 0.
  check('no games: perGame is null', u.get('a').perGame === null);
}
{
  // No minimum-games filter: a player with one projected game is listed.
  const one = rosValues({ weeks: [{ week: 17, rows: new Map([['z', row('KC', 'BUF', { rec: 1 })]]) }], scoring, schedule: sched });
  check('no minimum-games filter', one.has('z') && one.get('z').games === 1 && one.get('z').pts === 1);
}
{
  const list = sortRos([...v.values()], 'pts');
  check('sort by ROS points', eq(list.map((x) => x.pid), ['b', 'a', 'k']));
  const pl = sortRos([...v.values()], 'playoffPts');
  check('sort by playoff points', pl[0].pid === 'b' && pl[0].playoffPts === 23, JSON.stringify(pl.map((x) => [x.pid, x.playoffPts])));
  check('unknown sort key falls back to points', sortRos([...v.values()], 'nope')[0].pid === 'b');
}

/* ----------------------------------------------------------- playoffCells */
{
  const r = { weeks: [
    { week: 14, kind: 'game', pts: 9, opp: 'NYG' },
    { week: 15, kind: 'game', pts: 7.5, opp: 'KC' },
    { week: 16, kind: 'bye', pts: 0 },
    { week: 17, kind: 'missing', pts: 0 },
  ] };
  const c = playoffCells(r, [15, 16, 17]);
  check('a game week carries points and opponent', eq(c[0], { week: 15, kind: 'game', pts: 7.5, opp: 'KC' }), JSON.stringify(c[0]));
  check('a bye is a bye, with no points (not 0)', eq(c[1], { week: 16, kind: 'bye', pts: null, opp: null }), JSON.stringify(c[1]));
  check('a week with no row says so, with no points', c[2].kind === 'missing' && c[2].pts === null);
  check('a playoff week outside the horizon is blank', playoffCells({ weeks: [{ week: 17, kind: 'game', pts: 3, opp: 'A' }] }, [15, 16, 17])[0] === null);
  check('the grid follows the playoff weeks in order', eq(playoffCells(r, [17, 15]).map((x) => x.week), [17, 15]));
  check('no row at all: every cell blank', eq(playoffCells(undefined, [15, 16]), [null, null]));
  const real = playoffCells(v.get('b'), [15, 16, 17]);
  check('on rosValues output: three cells, summed playoff points agree',
    real.length === 3 && Math.abs(real.reduce((a, x) => a + (x?.pts || 0), 0) - v.get('b').playoffPts) < 0.011, JSON.stringify(real));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
