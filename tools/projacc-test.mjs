// Tests for js/projacc.js - projection accuracy.
//
//   node tools/projacc-test.mjs
//
// Offline and deterministic. projacc-fixtures.mjs holds five real week-9
// projection rows and the same players' real stat rows; the rest is small
// hand-built pairs whose answer can be worked out on paper.
//
// The upstream anchor: under full-PPR rules a scored projection must agree
// with the `pts_ppr` Sleeper put on the same row. If it does not, the
// accuracy table is comparing Sleeper's results with a projection Sleeper
// never made.
import * as pa from '../js/projacc.js';
import * as scoring from '../js/scoring.js';
import { scoreWith } from '../js/season.js';
import { projectedPoints } from '../js/winprob.js';
import { SETTINGS } from './season-fixtures.mjs';
import { PROJ, STATS, PROJ_KEYS } from './projacc-fixtures.mjs';

let pass = 0;
const failures = [];

function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
function near(name, got, want, tol) {
  if (typeof got === 'number' && Math.abs(got - want) <= tol) { pass += 1; return; }
  failures.push(`${name}\n      got  ${got}\n      want ${want} +/- ${tol}`);
}
function throws(name, fn) {
  try { fn(); } catch { pass += 1; return; }
  failures.push(`${name}\n      did not throw`);
}

/* ------------------------------------------------ real rows, Sleeper's own */

// Full-PPR defaults against Sleeper's own pts_ppr on the same row. Kickers and
// defences are left out: Sleeper's pts_ppr preset scores a forced fumble for a
// defence and no missed field goal for a kicker, which the defaults here do
// not, so those two disagree by design (measured week 9: 0.74 and 0.22 on
// average over 30 rows each, every other position under 0.03).
{
  const ppr = scoring.rules();
  for (const r of PROJ.filter((x) => x.game_id && ['WR', 'RB'].includes(x.player.position))) {
    near(`${r.player.last_name} projection matches Sleeper's pts_ppr`,
      projectedPoints(r.stats, ppr), r.stats.pts_ppr, 0.06);
  }
}

const week9 = pa.scoreWeek(PROJ, SETTINGS);

check('the no-game filler row is dropped, not read as a projection of 0',
  week9.has('2801'), false);
check('four players had a game', week9.size, 4);
check('a defence is keyed by its team and placed at DEF',
  [week9.get('LAC')?.pos, week9.get('LAC')?.name], ['DEF', 'Chargers D/ST']);
check('a player keeps his name and team', [week9.get('5850').name, week9.get('5850').team],
  ['Josh Jacobs', 'GB']);

// The kicker's projection carries fgm_50p and fgmiss_<band> only. Without the
// aliases those score nothing in this league, and every kicker reads light.
{
  const k = PROJ.find((r) => r.player_id === '11533');
  check('the kicker fixture really has only the projection-only keys',
    [typeof k.stats.fgm_50p, typeof k.stats.fgm_50_59, typeof k.stats.fgmiss], ['number', 'undefined', 'undefined']);
  const plain = scoreWith(k.stats, SETTINGS);
  // Worked by hand from the row: fgm_50p 0.46 credited to fgm_50_59 at 5 is
  // +2.30, and fgmiss_30_39/40_49/50p (0.04 + 0.04 + 0.13) at -1 is -0.21.
  check('the aliases add exactly the 50-plus band and the misses',
    Math.round((week9.get('11533').proj - plain) * 100) / 100, 2.09);
}

throws('a non-list payload is refused', () => pa.scoreWeek({ error: 'x' }, SETTINGS));
throws('no scoring rules is refused, not scored as zero', () => pa.scoreWeek(PROJ, {}));

/* ------------------------------------------------------ unprojected keys */

// What this league scores that no week-9 projection row carries. Measured on
// the real 419-row vocabulary; the six named here are why a defence's bias
// reads positive before anything else is considered.
check('unprojected keys under the league rules, week 9',
  pa.unprojectedKeys(PROJ_KEYS, SETTINGS),
  ['def_st_ff', 'def_st_fum_rec', 'def_st_td', 'fum_rec_td', 'st_ff', 'st_fum_rec']);
check('fgmiss and fgm_50_59 / fgm_60p are covered by the aliases',
  ['fgmiss', 'fgm_50_59', 'fgm_60p'].some((k) => pa.unprojectedKeys(PROJ_KEYS, SETTINGS).includes(k)), false);
check('one projected points-allowed band covers the family',
  pa.unprojectedKeys(['pts_allow_21_27'], { pts_allow_0: 10, pts_allow_7_13: 4 }), []);
check('a zero-weight key is not reported', pa.unprojectedKeys([], { st_ff: 0, rec: 1 }), ['rec']);
check('vocabulary ignores no-game filler rows',
  [...pa.vocabulary([{ game_id: null, stats: { zzz: 1 } }, { game_id: 'g', stats: { rec: 1 } }])], ['rec']);

/* -------------------------------------------------------------- the pairs */

const actual9 = {};
for (const [pid, st] of Object.entries(STATS)) if (st) actual9[pid] = scoreWith(st, SETTINGS);

{
  const { list, skipped } = pa.pairs([{ week: 9, proj: week9, actual: actual9 }]);
  const by = Object.fromEntries(list.map((x) => [x.pid, x]));
  check('nothing skipped', skipped, []);
  check('McConkey: projected and scored nothing - a full miss',
    [by['11635'].actual, by['11635'].err], [0, -13.02]);
  check('Jacobs left after ten snaps: actual 0.5', by['5850'].actual, 0.5);
  check('a defence can score below zero', by.LAC.actual, -1);
  check('bias sign: actual minus projected', by.LAC.err, -6.33);
}

// A projected player with a game and no stats row at all scored nothing.
{
  const proj = new Map([['A', { proj: 8, pos: 'WR', name: 'A', team: 'X' }]]);
  const { list } = pa.pairs([{ week: 3, proj, actual: {} }]);
  check('no stats row reads as a 0 the league paid', [list[0].actual, list[0].err], [0, -8]);
}

// A week whose stats failed to load is skipped and named, never zeroed.
{
  const proj = new Map([['A', { proj: 8, pos: 'WR', name: 'A', team: 'X' }]]);
  const r = pa.pairs([{ week: 4, proj, actual: null }]);
  check('missing stats week is skipped', [r.list.length, r.skipped], [0, [4]]);
}

// The "everyone" population drops the sub-point tail; starters keep it.
{
  const proj = new Map([
    ['A', { proj: 0.6, pos: 'TE', name: 'A', team: 'X' }],
    ['B', { proj: 12, pos: 'RB', name: 'B', team: 'X' }],
  ]);
  const wk = [{ week: 5, proj, actual: { A: 3, B: 10 } }];
  check('everyone: under MIN_PROJ is left out', pa.pairs(wk).list.map((x) => x.pid), ['B']);
  const starters = new Map([[5, new Set(['A', 'C'])]]);
  const r = pa.pairs(wk, { starters });
  check('starters: a 0.6 projection is still in', r.list.map((x) => x.pid), ['A']);
  check('a starter with no projection row is counted, not paired', r.unprojected, 1);
  check('a week with no starters list is skipped',
    pa.pairs([{ ...wk[0], week: 6 }], { starters }).skipped, [6]);
}

throws('a NaN projection is refused', () => pa.pairs([{
  week: 1, proj: new Map([['A', { proj: NaN, pos: 'WR', name: 'A', team: 'X' }]]), actual: { A: 1 },
}]));

/* ----------------------------------------------------------- summaries */

const mk = (pid, pos, proj, actual, week = 1) =>
  ({ pid, week, pos, name: pid, team: 'X', proj, actual, err: Math.round((actual - proj) * 100) / 100 });

check('empty summary is nulls, never 0.00', pa.summarize([]),
  { n: 0, bias: null, mae: null, beat: 0, beatShare: null, proj: null, actual: null });

{
  const s = pa.summarize([mk('a', 'WR', 10, 14), mk('b', 'WR', 10, 4), mk('c', 'WR', 10, 10)]);
  check('bias, MAE, means', [s.bias, s.mae, s.proj, s.actual], [-0.67, 3.33, 10, 9.33]);
  check('landing exactly on the projection does not beat it', [s.beat, s.beatShare], [1, 1 / 3]);
}

{
  const pos = pa.byPosition([mk('a', 'K', 8, 9), mk('b', 'QB', 20, 10), mk('c', 'XX', 1, 1)]);
  check('positions in fantasy order, empty ones dropped, unknown ignored',
    pos.map((p) => [p.pos, p.n, p.bias]), [['QB', 1, -10], ['K', 1, 1]]);
}

{
  const list = [mk('a', 'RB', 10, 12, 1), mk('a', 'RB', 10, 16, 2), mk('a', 'RB', 10, 8, 3), mk('b', 'RB', 5, 9, 1)];
  const r3 = pa.byPlayer(list, 3);
  check('minGames: only the three-game player', r3.rows.map((r) => [r.pid, r.games, r.bias, r.mae]),
    [['a', 3, 2, 3.33]]);
  check('and the one left out is counted', r3.tooFew, 1);
  check('minGames 1 keeps both', pa.byPlayer(list, 1).rows.length, 2);
}

/* ------------------------------------------------------ revision guard */

{
  const close = Array.from({ length: 60 }, (_, i) => mk(`p${i}`, 'WR', 10, 10.5));
  const real = Array.from({ length: 60 }, (_, i) => mk(`p${i}`, 'WR', 10, i % 2 ? 15 : 5));
  check('projections within half a point of every result look revised', pa.looksRevised(close), true);
  check('a five-point MAE (what weeks 9-11 measured) does not', pa.looksRevised(real), false);
  check('too few pairs to judge is not called revised', pa.looksRevised(close.slice(0, 10)), false);
}

/* ------------------------------------------- withholding and sorting */

{
  const proj = new Map(Array.from({ length: 60 }, (_, i) => [`p${i}`, { proj: 10, pos: 'WR', name: `p${i}`, team: 'X' }]));
  const revised = Object.fromEntries([...proj.keys()].map((id) => [id, 10.2]));
  const honest = Object.fromEntries([...proj.keys()].map((id, i) => [id, i % 2 ? 16 : 4]));
  const r = pa.withholdRevised([
    { week: 1, proj, actual: honest },
    { week: 2, proj, actual: revised },
    { week: 3, proj, actual: null },
  ]);
  check('a revised week is withheld, an honest one kept',
    [r.kept.map((w) => w.week), r.withheld], [[1, 3], [2]]);
}

{
  const rows = [
    { name: 'B', bias: 1, mae: 2, beatShare: 0.5, games: 3, proj: 5, actual: 6 },
    { name: 'A', bias: -3, mae: 4, beatShare: 0.2, games: 5, proj: 9, actual: 6 },
    { name: 'C', bias: 2, mae: 1, beatShare: 0.9, games: 4, proj: 4, actual: 6 },
  ];
  const names = (key, dir) => pa.sortPlayers(rows, key, dir).map((r) => r.name).join('');
  check('bias desc puts the most under-projected first', names('bias', 'desc'), 'CBA');
  check('bias asc puts the most over-projected first', names('bias', 'asc'), 'ABC');
  check('name asc is A-Z', names('name', 'asc'), 'ABC');
  check('name desc is Z-A', names('name', 'desc'), 'CBA');
  check('an unknown key falls back to bias', names('zzz', 'desc'), 'CBA');
  check('sorting does not reorder the input', rows.map((r) => r.name).join(''), 'BAC');
}

/* ------------------------------------------------------------- report */

const total = pass + failures.length;
for (const f of failures) console.log(`  FAIL ${f}`);
console.log(`projacc: ${pass} passed, ${failures.length} failed (${total} checks)`);
process.exit(failures.length ? 1 : 0);
