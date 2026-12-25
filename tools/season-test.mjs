// Table-driven tests for js/season.js.
//
//   node tools/season-test.mjs
//
// Offline and deterministic: the fixtures in season-fixtures.mjs are real
// Sleeper week-9 stat records paired with the points Sleeper's own matchups
// endpoint awarded for them, captured 2026-11-10. That pairing is the whole
// point of the file. The season table computes fantasy points itself, so the
// only question that matters is whether it gets the same answer as the league
// did - and a wrong answer here looks entirely plausible on screen.
//
// Loaded as a normal ES module: package.json sets "type": "module", and
// season.js has relative imports that a data: URL could not resolve.
import { state } from '../js/state.js';
import * as season from '../js/season.js';
import { SETTINGS, WEEK9 } from './season-fixtures.mjs';

let pass = 0;
const failures = [];

function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

/* ------------------------------------- real records against Sleeper's own */

// Every one of these is a real player-week. If this block fails, the table is
// showing numbers the league never awarded.
for (const row of WEEK9) {
  check(`${row.name} (${row.pos}) scores ${row.pts}`,
    season.scoreWith(row.stats, SETTINGS), row.pts);
}

// The fixtures each carry off_snp and gp, which the league does not score.
// Those must contribute nothing - a stray key must never become points.
{
  const row = WEEK9.find((r) => typeof r.stats.off_snp === 'number');
  check('a fixture really does carry an unscored key', !!row, true);
  const stripped = { ...row.stats };
  delete stripped.off_snp;
  delete stripped.gp;
  check('unscored keys contribute nothing',
    season.scoreWith(stripped, SETTINGS), season.scoreWith(row.stats, SETTINGS));
}

/* ----------------------------------------------------- scoreWith, guarded */

check('no stats scores zero', season.scoreWith(null, SETTINGS), 0);
check('no settings scores zero', season.scoreWith({ rec: 5 }, null), 0);
check('a settings key with no stat adds nothing',
  season.scoreWith({ rec: 2 }, { rec: 1, def_td: 6 }), 2);
check('a non-numeric stat is skipped, not coerced',
  season.scoreWith({ rec: '5', rec_yd: 30 }, { rec: 1, rec_yd: 0.1 }), 3);
check('negative weights subtract',
  season.scoreWith({ pass_int: 2, pass_td: 1 }, { pass_int: -1, pass_td: 4 }), 2);
check('rounds to cents rather than drifting',
  season.scoreWith({ pass_yd: 337 }, { pass_yd: 0.04 }), 13.48);

/* -------------------------------------------------------- team D/ST names */

check('a defence is named from the team list', season.teamDefName('PIT'), 'Steelers D/ST');
// Sleeper says WAS, teams.js is generated from ESPN and says WSH.
check('the WAS/WSH split is bridged', season.teamDefName('WAS'), 'Commanders D/ST');
check('an unknown abbreviation still renders', season.teamDefName('ZZZ'), 'ZZZ D/ST');
check('team ids are recognised', [season.isTeamId('PIT'), season.isTeamId('4034')], [true, false]);

/* --------------------------------------------------------------- buildRows */

// slim dictionary shape, exactly as sleeper.loadPlayers() stores it
const players = {
  1: ['Al Back', 'RB', 'CIN', null],
  2: ['Bo Wide', 'WR', 'BAL', null],
  3: ['Cy Quarter', 'QB', 'CIN', null],
  4: ['Di End', 'TE', 'GB', null],
  5: ['Ed Guard', 'OL', 'CIN', null],      // not a fantasy position
  6: ['No Team', 'WR', '', null],          // free agent with no NFL team
};

const weeks = new Map([
  [7, { 1: 10, 2: 4, 3: 20, 5: 99, PIT: 12 }],
  [8, { 1: 6, 3: 25, PIT: 3 }],
  [9, { 1: 2, 2: 8, 4: 0, 6: 50, PIT: -1 }],
]);

const rows = season.buildRows({ weeks, players, owners: new Map() });
const by = (id) => rows.find((r) => r.id === String(id));

check('non-fantasy positions are dropped', !!by(5), false);
check('a player with no NFL team is dropped', !!by(6), false);
check('team defences become rows', by('PIT')?.name, 'Steelers D/ST');
check('a defence carries its own position and team',
  [by('PIT')?.pos, by('PIT')?.team], ['DEF', 'PIT']);

check('points sum across weeks', by(1).pts, 18);
check('games are counted, not read from a stat field', by(1).games, 3);
check('per-game divides by counted games', by(1).ppg, 6);
check('best week is the single best score', by(1).best, 10);
check('byWeek keeps each week', [...by(1).byWeek.entries()].sort(), [[7, 10], [8, 6], [9, 2]]);

// A zero week is still a game played: he turned out and produced nothing.
check('a zero week counts as a game', [by(4).games, by(4).pts, by(4).ppg], [1, 0, 0]);
check('a negative week still counts', [by('PIT').pts, by('PIT').games], [14, 3]);
check('a week of 0 is better than a week below it', season.buildRows({
  weeks: new Map([[8, { 1: 0 }], [9, { 1: -2 }]]), players, owners: new Map(),
}).find((r) => r.id === '1').best, 0);
check('best can be negative if every week was', season.buildRows({
  weeks: new Map([[9, { 1: -3 }]]), players, owners: new Map(),
}).find((r) => r.id === '1').best, -3);

check('a player absent every week has no row', !!by(99), false);
check('no weeks at all yields no rows',
  season.buildRows({ weeks: new Map(), players, owners: new Map() }).length, 0);
check('an unknown player id is dropped rather than guessed',
  season.buildRows({ weeks: new Map([[9, { 777: 12 }]]), players, owners: new Map() }).length, 0);

/* --------------------------------------------------------------- ownership */

state.sleeper.myRosterId = 2;
state.sleeper.usersById = new Map([
  ['u1', { display_name: 'Rival', metadata: {} }],
]);
state.sleeper.rosters = [
  { roster_id: 1, owner_id: 'u1', players: ['1', 'PIT'] },
  { roster_id: 2, owner_id: 'u2', players: ['3'], metadata: { team_name: 'My Squad' } },
];

const owners = season.ownerIndex();
check('another manager is named', owners.get('1'), { label: 'Rival', mine: false });
check('your own roster reads as yours', owners.get('3'), { label: 'You', mine: true });
check('a defence can be owned', owners.get('PIT')?.label, 'Rival');
check('anyone unrostered is absent', owners.has('2'), false);

/* --------------------------------------------------------------- filtering */

const owned = season.buildRows({ weeks, players, owners });
const ids = (list) => list.map((r) => r.id).sort();

check('position filter', ids(season.filterRows(owned, { pos: 'QB' })), ['3']);
check('FLEX is RB, WR and TE', ids(season.filterRows(owned, { pos: 'FLEX' })), ['1', '2', '4']);
check('DEF filter finds the defence', ids(season.filterRows(owned, { pos: 'DEF' })), ['PIT']);
check('my team only', ids(season.filterRows(owned, { own: 'mine' })), ['3']);
check('free agents only', ids(season.filterRows(owned, { own: 'free' })), ['2', '4']);
check('rostered by someone else', ids(season.filterRows(owned, { own: 'taken' })), ['1', 'PIT']);
check('everyone by default', season.filterRows(owned, {}).length, 5);

check('search matches a name, case-insensitively',
  ids(season.filterRows(owned, { q: 'bo wi' })), ['2']);
check('search matches a team', ids(season.filterRows(owned, { q: 'cin' })), ['1', '3']);
check('search is trimmed', ids(season.filterRows(owned, { q: '  quarter ' })), ['3']);
check('a search matching nothing yields nothing',
  season.filterRows(owned, { q: 'zzzz' }).length, 0);
check('filters combine', ids(season.filterRows(owned, { pos: 'FLEX', own: 'free' })), ['2', '4']);
check('an unknown ownership key falls back to everyone',
  season.filterRows(owned, { own: 'nonsense' }).length, 5);
// The pool a waiver decision is actually made from. The ten rosters you
// cannot sign from are the only thing left out, so your player and his
// replacement sit in one sorted list.
check('mine plus the free pool, without the other rosters',
  ids(season.filterRows(owned, { own: 'minefree' })), ['2', '3', '4']);

/* ----------------------------------------------------- compare: the slots */

// Which positions may fill a lineup slot. A wrong answer here offers a kicker
// as a flex upgrade, or hides every candidate for a slot.
const pos = (slot, playerPos) => [...season.positionsForSlot(slot, playerPos)].sort();

check('a named slot takes its own position', pos('QB'), ['QB']);
check('a kicker slot is not a flex', pos('K'), ['K']);
check('FLEX is RB, WR or TE', pos('FLEX'), ['RB', 'TE', 'WR']);
check('WRRB_FLEX excludes the tight end', pos('WRRB_FLEX'), ['RB', 'WR']);
check('REC_FLEX excludes the back', pos('REC_FLEX'), ['TE', 'WR']);
check('SUPER_FLEX admits the quarterback', pos('SUPER_FLEX'), ['QB', 'RB', 'TE', 'WR']);
// A bench slot has no position of its own, so the player standing in it
// supplies one. Without him there is nothing to compare against, and offering
// every position would read as an upgrade at a slot that does not exist.
check('a bench slot follows the player in it', pos('BN', 'TE'), ['TE']);
check('an empty bench slot compares against nothing', pos('BN', null), []);
check('an absent slot behaves like a bench slot', pos(undefined, 'WR'), ['WR']);

/* ------------------------------------------------ compare: the free pool */

// Fixture state: '2' Bo Wide (WR, 2 games, 6.0 ppg) and '4' Di End (TE, 1
// game, 0.0 ppg) are the only free agents. '1' Al Back is the RB, and he is
// on a rival roster - so no RB is available at any threshold.
const fa = (positions, opts) =>
  season.freeAgentsFor(owned, new Set(positions), opts).map((r) => r.id);

check('the free pool is ranked by points per game',
  fa(['WR', 'TE'], { minGames: 1 }), ['2', '4']);
check('a rostered player is never offered', fa(['RB'], { minGames: 1 }), []);
check('the games threshold bites', fa(['WR', 'TE'], { minGames: 2 }), ['2']);
check('and can exclude everyone', fa(['WR', 'TE'], { minGames: 3 }), []);
check('the limit caps the list', fa(['WR', 'TE'], { minGames: 1, limit: 1 }), ['2']);
check('a position with no free agent yields nothing', fa(['QB'], { minGames: 1 }), []);
check('an empty position set yields nothing', fa([], { minGames: 1 }), []);

/* -------------------------------------------------- compare: the upgrade */

const byId = new Map(owned.map((r) => [r.id, r]));
const best = season.freeAgentsFor(owned, new Set(['WR']), { minGames: 1 });

// Cy Quarter scores 22.5 a game and the best free WR scores 6.0, so the gap
// is negative: you already have the better player. That is the useful answer,
// not a missing one.
check('a gap can be negative', season.upgradeGap(byId.get('3'), best), -16.5);
check('a gap is positive when the pool is better',
  season.upgradeGap(byId.get('4'), best), 6);
check('the gap is measured on the basis asked for, on both sides',
  season.upgradeGap({ ppg: 4, proj: 11 }, [{ ppg: 20, proj: 13.5 }], 'proj'), 2.5);
check('no candidate means no gap', season.upgradeGap(byId.get('3'), []), null);
// An empty slot is worth zero, not "unknown": the whole free agent is the gain.
check('an empty slot compares against zero', season.upgradeGap(null, best), 6);

/* -------------------------------------------------- compare: the lineup */

{
  const roster = { starters: ['3', '0', '1'], players: ['3', '1', 'PIT'] };
  const slots = ['QB', 'RB', 'WR'];
  const { starters, bench } = season.lineupFor({ roster, slots, byId });

  check('a starter lands in its own slot',
    starters.map((e) => [e.slot, e.id]), [['QB', '3'], ['RB', null], ['WR', '1']]);
  // Sleeper writes "0" for an unfilled slot. Treating it as a player id would
  // look up a player that does not exist and read as a roster hole either way,
  // but it must not print "0" as a name.
  check('an unfilled slot is empty rather than player zero', starters[1].row, null);
  check('a starter carries its row', starters[0].row?.name, 'Cy Quarter');
  check('whoever is not starting is on the bench',
    bench.map((e) => [e.slot, e.id]), [['BN', 'PIT']]);
  check('no roster means no lineup',
    season.lineupFor({ roster: null, slots, byId }),
    { starters: [], bench: [] });

  // A rostered player with no stats row (injured all season, say) keeps his
  // slot. Dropping him would silently renumber every slot below him.
  const thin = season.lineupFor({
    roster: { starters: ['999'], players: ['999'] }, slots: ['QB'], byId,
  });
  check('a player with no stats keeps his slot',
    [thin.starters.length, thin.starters[0].id, thin.starters[0].row], [1, '999', null]);
  check('and is not duplicated onto the bench', thin.bench.length, 0);
}

/* ----------------------------------------------------------------- sorting */

const names = (list) => list.map((r) => r.name);

for (const r of owned) r.shown = r.pts;
check('points, highest first',
  names(season.sortRows(owned, 'pts', 'desc')).slice(0, 2), ['Cy Quarter', 'Al Back']);
check('points, lowest first',
  names(season.sortRows(owned, 'pts', 'asc'))[0], 'Di End');
check('per-game ranks differently from the total',
  names(season.sortRows(owned, 'ppg', 'desc'))[0], 'Cy Quarter');
check('names sort A to Z by default',
  names(season.sortRows(owned, 'name', 'asc'))[0], 'Al Back');
check('names reverse', names(season.sortRows(owned, 'name', 'desc'))[0], 'Steelers D/ST');
check('sorting never mutates the input', owned.map((r) => r.id).join(','),
  owned.map((r) => r.id).join(','));
check('an unknown sort key falls back to points',
  names(season.sortRows(owned, 'nonsense', 'desc'))[0], 'Cy Quarter');

// `shown` is what the points column is displaying. Selecting a week has to
// re-rank the table, not just relabel it.
{
  const wk = owned.filter((r) => r.byWeek.has(9));
  for (const r of wk) r.shown = r.byWeek.get(9);
  check('a week scope ranks by that week, not the season',
    names(season.sortRows(wk, 'pts', 'desc')), ['Bo Wide', 'Al Back', 'Di End', 'Steelers D/ST']);
  for (const r of owned) r.shown = r.pts;
}

// A player with no games has a null per-game average, and must not outrank
// someone who actually scored.
{
  const withNull = [
    { name: 'Played', pts: 10, ppg: 5, best: 7, games: 2, shown: 10, pos: 'RB', owner: null },
    { name: 'Never played', pts: 0, ppg: null, best: null, games: 0, shown: 0, pos: 'RB', owner: null },
  ];
  check('a null per-game sinks to the bottom',
    names(season.sortRows(withNull, 'ppg', 'desc')), ['Played', 'Never played']);
  check('a null best sinks too',
    names(season.sortRows(withNull, 'best', 'desc')), ['Played', 'Never played']);
}

/* ------------------------------------------------------------------ rules */

state.sleeper.league = null;
check('with no league, the full-PPR defaults stand in', season.usingLeagueRules(), false);
check('and those defaults still score a reception', season.scoreWith({ rec: 1 }, season.settings()), 1);

state.sleeper.league = { scoring_settings: SETTINGS };
check('with a league, its own settings are used', season.usingLeagueRules(), true);
// The defaults must not be layered underneath: a key this league omits has to
// stay omitted, or the table pays points Sleeper never awarded.
check('the defaults are not merged in', season.settings().yds_allow_0_100, undefined);
check('and the league rules reproduce a real week',
  season.scoreWith(WEEK9[0].stats, season.settings()), WEEK9[0].pts);

/* ------------------------------------------------------------- rules tag */

// The weekly files are cached already scored, so a cache entry written under
// one set of rules is wrong under another. The tag goes in the cache key, and
// these are the properties that has to have.
{
  state.sleeper.league = { scoring_settings: SETTINGS };
  const league = season.rulesTag();
  check('the tag is a short string', typeof league === 'string' && league.length <= 8, true);
  check('the same rules tag the same', season.rulesTag(), league);

  state.sleeper.league = null;
  const defaults = season.rulesTag();
  check('different rules tag differently', defaults === league, false);

  // Key order must not matter: Sleeper does not promise one.
  const shuffled = {};
  for (const k of Object.keys(SETTINGS).sort().reverse()) shuffled[k] = SETTINGS[k];
  state.sleeper.league = { scoring_settings: shuffled };
  check('key order does not change the tag', season.rulesTag(), league);

  // A single changed weight has to produce a different tag, or the cache
  // silently serves points from the old rules.
  state.sleeper.league = { scoring_settings: { ...SETTINGS, rec: 0.5 } };
  check('one changed weight changes the tag', season.rulesTag() === league, false);

  // ...and so does a key being added, even at weight zero, because a key the
  // league does not score at all is a different rule set.
  state.sleeper.league = { scoring_settings: { ...SETTINGS, made_up_stat: 0 } };
  check('an added key changes the tag', season.rulesTag() === league, false);

  state.sleeper.league = { scoring_settings: SETTINGS };
  check('and the original rules tag the same again', season.rulesTag(), league);
}

/* ------------------------------------------------- bench: optimal lineup */

// Worked by hand. A wrong optimum is the whole failure mode of the bench
// tool: it reads as a plausible number of points left on the bench.
{
  const P = (id, pos, pts) => ({ id, pos, pts });
  const opt = (slots, pool) => season.optimalLineup(slots, pool);

  const pool = [
    P('q1', 'QB', 20), P('q2', 'QB', 25),
    P('r1', 'RB', 15), P('r2', 'RB', 9), P('r3', 'RB', 12),
    P('w1', 'WR', 7), P('w2', 'WR', 30), P('w3', 'WR', 11),
    P('t1', 'TE', 14), P('k1', 'K', 8), P('d1', 'DEF', 4),
  ];
  const std = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF'];
  const best = opt(std, pool);
  // QB 25, RB 15+12, WR 30+11, TE 14, FLEX r2 9 (beats w1 7), K 8, DEF 4
  check('the optimum takes the best at every slot', best.total, 128);
  check('FLEX takes the best leftover RB/WR/TE',
    best.lineup.find((e) => e.slot === 'FLEX')?.id, 'r2');
  check('every slot is filled', best.lineup.filter((e) => e.id).length, 9);
  check('the lineup keeps the league slot order', best.lineup.map((e) => e.slot), std);

  // FLEX goes to a tight end when he is the best leftover.
  const teFlex = opt(['RB', 'WR', 'TE', 'FLEX'],
    [P('r', 'RB', 5), P('w', 'WR', 5), P('t1', 'TE', 10), P('t2', 'TE', 9), P('w2', 'WR', 3)]);
  check('a second tight end can win the FLEX', [teFlex.total, teFlex.lineup[3].id], [29, 't2']);

  // A kicker can never fill a FLEX, however many points he scored.
  const noK = opt(['FLEX'], [P('k', 'K', 40), P('w', 'WR', 2)]);
  check('a kicker is never a flex', [noK.total, noK.lineup[0].id], [2, 'w']);

  // A slot with no eligible player stays empty rather than borrowing one.
  const empty = opt(['QB', 'K'], [P('q', 'QB', 10)]);
  check('a slot nobody can fill stays empty',
    empty.lineup.map((e) => e.id), ['q', null]);
  check('and adds nothing', empty.total, 10);

  // Slots are filled even by a negative scorer: an empty slot is legal in
  // Sleeper, but "best lineup" here means the best full lineup, the one a
  // manager could actually have set.
  const neg = opt(['DEF'], [P('d', 'DEF', -3)]);
  check('a fillable slot is filled even at a loss', [neg.total, neg.lineup[0].id], [-3, 'd']);

  // Greedy slot-by-slot fails here: filling W/R first with the 10-point WR
  // leaves the W/T slot only the 1-point TE. The optimum puts the RB in W/R.
  const cross = opt(['WRRB_FLEX', 'REC_FLEX'],
    [P('w', 'WR', 10), P('r', 'RB', 9), P('t', 'TE', 1)]);
  check('overlapping flex kinds find the true optimum', cross.total, 19);

  // SUPER_FLEX takes a second quarterback.
  const sf = opt(['QB', 'SUPER_FLEX'], [P('q1', 'QB', 20), P('q2', 'QB', 18), P('w', 'WR', 12)]);
  check('a superflex takes a second QB', sf.total, 38);

  // A player with no known position can be placed nowhere and is reported,
  // not silently dropped: he may be the reason the optimum reads low.
  const unk = opt(['WR'], [P('w', 'WR', 5), P('x', '', 30)]);
  check('an unplaceable player is reported', [unk.total, unk.unplaced], [5, ['x']]);

  check('no slots, no lineup', opt([], pool).total, 0);
  check('no players, every slot empty', opt(['QB', 'RB'], []).lineup.map((e) => e.id), [null, null]);
}

/* ---------------------------------------------------- bench: one week */

{
  const posOf = (id) => ({ q: 'QB', r1: 'RB', r2: 'RB', w: 'WR', gone: '' })[id] ?? '';
  const slots = ['QB', 'RB', 'FLEX'];
  // Sleeper said 30. The manager started q (12) and r1 (6) and left FLEX
  // empty ("0"); r2 scored 15 on the bench, w was on a bye (no stats row).
  const entry = { roster_id: 2, points: 18, starters: ['q', 'r1', '0'], players: ['q', 'r1', 'r2', 'w'] };
  const weekPts = { q: 12, r1: 6, r2: 15 };
  const wk = season.benchWeek({ entry, slots, weekPts, posOf });

  check('the actual total is Sleeper\'s, not a sum', wk.actual, 18);
  check('the optimum starts the benched back', wk.optimal, 33);
  check('points left on the bench', wk.lost, 15);
  check('a bye player scores zero rather than vanishing', wk.lineup.map((e) => e.id), ['q', 'r2', 'r1']);
  check('who actually started is known', [...wk.started].sort(), ['q', 'r1']);
  check('a week that agrees with Sleeper carries no drift', wk.drift, 0);

  // Our dot product of the starters disagrees with what Sleeper awarded -
  // a stat correction, say. The bench number is then on two bases and the
  // week must say so rather than print a confident figure.
  const off = season.benchWeek({ entry: { ...entry, points: 20 }, slots, weekPts, posOf });
  check('a week our scoring disagrees on is flagged', off.drift, -2);

  // A starter we cannot place puts the optimum below what was started.
  const lost = season.benchWeek({
    entry: { points: 30, starters: ['q', 'gone', '0'], players: ['q', 'gone'] },
    slots, weekPts: { q: 12, gone: 18 }, posOf,
  });
  check('an unplaceable player is named', lost.unplaced, ['gone']);
  check('and the impossible negative is not shown as a bench figure', lost.lost, null);

  // The quiet case: an unplaceable player who scored on the BENCH leaves the
  // optimum understated but still above the actual, so neither the drift nor
  // the negative-gap check would notice. It has to flag on its own.
  const quiet = season.benchWeek({
    entry: { points: 12, starters: ['q', '0', '0'], players: ['q', 'gone'] },
    slots, weekPts: { q: 12, gone: 18 }, posOf,
  });
  check('a scoring player we cannot place flags the week', [quiet.lost, quiet.flagged], [0, true]);
  const idle = season.benchWeek({
    entry: { points: 12, starters: ['q', '0', '0'], players: ['q', 'gone'] },
    slots, weekPts: { q: 12 }, posOf,
  });
  check('one who scored nothing does not', idle.flagged, false);

  // A starter whose position no slot takes (an IDP in a league with no IDP
  // slot the code knows, say) means our position data disagrees with what
  // Sleeper let him start at. The optimum can no longer be trusted.
  const idp = season.benchWeek({
    entry: { points: 12, starters: ['q', 'lb', '0'], players: ['q', 'lb'] },
    slots, weekPts: { q: 12 }, posOf: (id) => ({ q: 'QB', lb: 'LB' })[id],
  });
  check('a started player no slot accepts is named and flags the week',
    [idp.ineligible, idp.flagged], [['lb'], true]);
  const benchK = season.benchWeek({
    entry: { points: 12, starters: ['q', '0', '0'], players: ['q', 'k'] },
    slots, weekPts: { q: 12, k: 9 }, posOf: (id) => ({ q: 'QB', k: 'K' })[id],
  });
  check('a benched player no slot accepts is simply not startable', benchK.flagged, false);

  check('a matchup with no points is no week at all',
    season.benchWeek({ entry: { starters: [], players: [] }, slots, weekPts, posOf }), null);

  const totals = season.benchTotals([wk, off, lost, null]);
  check('season totals sum only the clean weeks',
    [totals.weeks, totals.actual, totals.optimal, totals.lost, totals.flagged], [1, 18, 33, 15, 2]);
}

/* ------------------------------------------------- luck: all-play record */

{
  const E = (roster_id, matchup_id, points) => ({ roster_id, matchup_id, points });
  const weeks = new Map([
    // A beats B, C beats D. All-play: A 3-0, C 2-1, B 1-2, D 0-3.
    [1, [E(1, 1, 120), E(2, 1, 100), E(3, 2, 110), E(4, 2, 90)]],
    // B and C tie on the nose, and B loses its real game to A's 140.
    // The second number carries float noise that must not break the tie.
    [2, [E(1, 1, 140), E(2, 1, 105.3), E(3, 2, 105.30000000001), E(4, 2, 60)]],
  ]);
  const { teams, weeks: n, skipped } = season.allPlay(weeks);
  const t = (id) => teams.get(id);
  const rec = (r) => [r.w, r.l, r.t];
  const ap = (r) => [r.apW, r.apL, r.apT];

  check('two weeks counted', [n, skipped], [2, []]);
  check('the actual record pairs by matchup_id', [rec(t(1)), rec(t(2)), rec(t(3)), rec(t(4))],
    [[2, 0, 0], [0, 2, 0], [2, 0, 0], [0, 2, 0]]);
  check('all-play ranks against every other team', ap(t(1)), [6, 0, 0]);
  check('an all-play tie is a tie, float noise and all', [ap(t(2)), ap(t(3))], [[2, 3, 1], [3, 2, 1]]);
  check('all-play win % counts a tie as half', t(2).apPct, 0.4167);
  check('actual win %', t(3).pct, 1);
  // C went 2-0 scoring like a .583 team: lucky by +0.417.
  check('luck is actual minus all-play', t(3).luck, 0.4167);
  check('the luckless team reads negative', t(2).luck, -0.4167);

  // A real head-to-head tie.
  const tie = season.allPlay(new Map([[1, [E(1, 1, 99.5), E(2, 1, 99.5)]]]));
  check('a head-to-head tie is recorded as one', rec(tie.teams.get(1)), [0, 0, 1]);

  // A team with no opponent that week (no matchup_id) still ranks against
  // the field but has no real game.
  const bye = season.allPlay(new Map([[1, [E(1, 1, 100), E(2, 1, 80), E(3, null, 120)]]]));
  check('no matchup_id: all-play only', [rec(bye.teams.get(3)), ap(bye.teams.get(3))], [[0, 0, 0], [2, 0, 0]]);
  check('and no actual win % rather than zero', bye.teams.get(3).pct, null);

  // A week where any score is missing is skipped whole and named, not
  // ranked with a hole that hands everyone a free win.
  const holey = season.allPlay(new Map([[1, [E(1, 1, 100), E(2, 1, null)]], [2, [E(1, 1, 90), E(2, 1, 95)]]]));
  check('a week with a missing score is skipped and named', [holey.weeks, holey.skipped], [1, [1]]);
  check('and the rest still count', rec(holey.teams.get(2)), [1, 0, 0]);
}

/* ------------------------------------------------- which weeks are over */

{
  const all = new Map([1, 2, 3, 4].map((w) => [w, {}]));
  // Tuesday: the transaction week has moved on to 4, display_week still 3.
  check('Tuesday: last week is complete', season.completedWeeks({ through: 3, nflWeek: 4, weeks: all }), [1, 2, 3]);
  // Sunday of week 4: both say 4, and week 4 is still being played.
  check('mid-week: the week in play is left out', season.completedWeeks({ through: 4, nflWeek: 4, weeks: all }), [1, 2, 3]);
  // Thursday: display_week lags behind the game being played.
  check('display_week lagging caps it', season.completedWeeks({ through: 2, nflWeek: 4, weeks: all }), [1, 2]);
  check('a week whose stats failed to load is left out',
    season.completedWeeks({ through: 3, nflWeek: 4, weeks: new Map([[1, {}], [3, {}]]) }), [1, 3]);
  check('week 1 in play: nothing is over', season.completedWeeks({ through: 1, nflWeek: 1, weeks: all }), []);
}

/* ----------------------------------------------------- trade: one side */

{
  // From the buildRows fixture: Cy Quarter '3' 22.5 ppg over 2 games, Al Back
  // '1' 6.0 over 3, Di End '4' 0.0 over 1.
  const side = season.tradeSide(['3', '1', '4', 'nobody'], byId, 2);
  check('per-game sums only the players with enough games', side.ppg, 28.5);
  check('season points sum everyone named', side.pts, 63);
  check('the short sample is named, not silently dropped', side.short, ['4']);
  check('an id with no stats row is named too', side.missing, ['nobody']);
  check('the side keeps its players in the order picked', side.rows.map((r) => r.id), ['3', '1', '4']);
  check('a lower minimum counts him', season.tradeSide(['3', '4'], byId, 1).ppg, 22.5);
  const projected = new Map([...byId].map(([id, r]) => [id, { ...r, proj: id === '1' ? 11 : id === '3' ? null : 4 }]));
  const ps = season.tradeSide(['3', '1', '4'], projected, 1, 'proj');
  check('on projections: per-game sums the projected players, the unprojected one named short', [ps.ppg, ps.counted, ps.short], [15, 2, ['3']]);
  check('an empty side is zero, with nothing to flag',
    season.tradeSide([], byId, 3), { rows: [], pts: 0, ppg: 0, counted: 0, short: [], missing: [] });
}

/* --------------------------------------------------- waiver alerts */

// A free agent is flagged when his season points per game beat the weakest
// starter whose slot could take him - Compare mode's basis and Compare mode's
// minGames, nothing new. Rows here are hand-built in buildRows' shape.
{
  const R = (id, pos, ppg, games, owner = null) => ({ id, name: `P${id}`, pos, team: 'X', ppg, games, owner });
  const mine = { label: 'You', mine: true };
  const rival = { label: 'Rival', mine: false };
  const pool = [
    R('qb1', 'QB', 18, 9, mine),
    R('rb1', 'RB', 14, 9, mine),
    R('wr1', 'WR', 12, 9, mine),
    R('wr2', 'WR', 7, 9, mine),       // weakest WR-eligible starter (sits at FLEX)
    R('te1', 'TE', 9, 9, mine),
    R('k1', 'K', 8, 9, mine),
    R('faWR', 'WR', 9.5, 5),          // beats wr2 by 2.5
    R('faTE', 'TE', 10, 4),           // beats te1 by 1, and wr2 at FLEX by 3
    R('faRB', 'RB', 20, 1),           // one big week: under minGames 3
    R('faQB', 'QB', 17, 9),           // does not beat qb1
    R('faK', 'K', 8, 9),              // ties k1: a tie is not an upgrade
    R('taken', 'WR', 30, 9, rival),   // rostered elsewhere, never offered
    R('faNull', 'WR', null, 0),       // no per-game at all
  ];
  const byIdW = new Map(pool.map((r) => [r.id, r]));
  const slotsW = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'K'];
  const rosterW = { starters: ['qb1', 'rb1', 'wr1', 'te1', 'wr2', 'k1'], players: ['qb1', 'rb1', 'wr1', 'te1', 'wr2', 'k1'] };
  const { starters: st } = season.lineupFor({ roster: rosterW, slots: slotsW, byId: byIdW });
  const alerts = season.waiverAlerts({ rows: pool, starters: st, minGames: 3 });
  const brief = (list) => list.map((a) => [a.fa.id, a.beats.id, a.gap]);

  check('free agents who beat the weakest eligible starter, biggest gap first',
    brief(alerts), [['faTE', 'wr2', 3], ['faWR', 'wr2', 2.5]]);
  check('the beaten starter carries his slot and lineup index, which Compare selects by',
    [alerts[0].beats.slot, alerts[0].beats.index], ['FLEX', 4]);
  check('a lower minimum lets the one-week wonder in, against the weakest RB-eligible starter',
    brief(season.waiverAlerts({ rows: pool, starters: st, minGames: 1 }))[0], ['faRB', 'wr2', 13]);
  check('nobody beats a strong lineup',
    season.waiverAlerts({ rows: pool.filter((r) => r.owner || r.id === 'faQB'), starters: st, minGames: 1 }), []);

  // An empty slot is worth zero, as in Compare: anyone who can fill it gains
  // his whole score.
  const holey = season.lineupFor({ roster: { ...rosterW, starters: ['qb1', 'rb1', 'wr1', 'te1', 'wr2', '0'] }, slots: slotsW, byId: byIdW }).starters;
  const k = season.waiverAlerts({ rows: pool, starters: holey, minGames: 3 }).find((a) => a.fa.id === 'faK');
  check('an empty slot is beaten by anyone eligible', [k?.beats.id, k?.beats.value, k?.gap], [null, 0, 8]);

  // A starter with no stats row (out all season) is also worth zero.
  const ghost = season.lineupFor({ roster: { ...rosterW, starters: ['qb1', 'rb1', 'wr1', 'te1', 'wr2', 'gone'] }, slots: slotsW, byId: byIdW }).starters;
  const g = season.waiverAlerts({ rows: pool, starters: ghost, minGames: 3 }).find((a) => a.fa.id === 'faK');
  check('a starter with no stats reads as zero, and is named', [g?.beats.id, g?.gap], ['gone', 8]);

  check('no starters means no alerts', season.waiverAlerts({ rows: pool, starters: [], minGames: 1 }), []);

  // The projected basis: the same rule on another field. Projections reverse
  // the season order here - faWR is projected above wr2, faTE below everyone -
  // and a free agent Sleeper does not project (null) is skipped, never 0.
  const proj = { qb1: 19, rb1: 13, wr1: 11, wr2: 8, te1: 9, k1: 8, faWR: 10, faTE: 7, faRB: null, faQB: 18, faK: 8, taken: 30, faNull: 12 };
  const pooled = pool.map((r) => ({ ...r, proj: proj[r.id] }));
  const { starters: stP } = season.lineupFor({ roster: rosterW, slots: slotsW, byId: new Map(pooled.map((r) => [r.id, r])) });
  const pa = season.waiverAlerts({ rows: pooled, starters: stP, minGames: 0, by: 'proj' });
  check('on projections: ranked by projected gap, the unprojected free agent skipped',
    brief(pa), [['faNull', 'wr2', 4], ['faWR', 'wr2', 2]]);
  check('the alert carries the value it was ranked on', [pa[1].value, pa[1].beats.value], [10, 8]);
  check('minGames still applies on projections', brief(season.waiverAlerts({ rows: pooled, starters: stP, minGames: 3, by: 'proj' })), [['faWR', 'wr2', 2]]);
  check('Compare\'s pool on projections drops the unprojected and orders by projection',
    season.freeAgentsFor(pooled, new Set(['RB', 'WR', 'TE']), { minGames: 0, by: 'proj' }).map((r) => r.id), ['faNull', 'faWR', 'faTE']);
  check('a free agent no starting slot takes is never flagged',
    season.waiverAlerts({ rows: [R('d', 'DEF', 40, 9)], starters: st, minGames: 1 }), []);
}

/* --------------------------------------------------- trending adds */

// Sleeper's /players/nfl/trending/add, in the shape measured 2026-11-30:
// [{ player_id, count }], most-added first, defences as team abbreviations.
{
  const real = [{ count: 469404, player_id: '2505' }, { count: 385884, player_id: '9482' }, { count: 7974, player_id: 'WAS' }];
  const t = season.parseTrending(real);
  check('trending keeps each player\'s rank and count', t.get('9482'), { rank: 2, count: 385884 });
  check('a defence trends under its abbreviation', t.get('WAS')?.rank, 3);
  check('an untrending player is absent', t.has('1'), false);
  check('an empty list is an empty index, not an error', season.parseTrending([]).size, 0);
  // A changed payload must not read as "nobody is trending".
  const throws = (v) => { try { season.parseTrending(v); return false; } catch { return true; } };
  check('a non-list payload fails loud', throws({ error: 'x' }), true);
  check('a row without a player id fails loud', throws([{ count: 3 }]), true);
  check('a row with a non-numeric count fails loud', throws([{ player_id: '1', count: '3' }]), true);

  const R = (id, pos, ppg) => ({ id, name: id, pos, team: 'X', ppg, games: 9, owner: null });
  const st = [{ slot: 'WR', id: 'w', row: { ppg: 5 } }];
  const a = season.waiverAlerts({ rows: [R('9482', 'WR', 8), R('x', 'WR', 7)], starters: st, minGames: 1, trending: t });
  check('an alert carries the trending rank, or null',
    a.map((x) => [x.fa.id, x.trending]), [['9482', 2], ['x', null]]);
  // Context only: trending never changes who is flagged or the order.
  check('trending does not reorder alerts',
    season.waiverAlerts({ rows: [R('x', 'WR', 9), R('9482', 'WR', 8)], starters: st, minGames: 1, trending: t }).map((x) => x.fa.id),
    ['x', '9482']);
}

/* --------------------------------------- waiver alerts: notify once a week */

{
  const A = (id) => ({ fa: { id } });
  check('every alert is new to an empty record', season.unnotified([A('1'), A('2')], []).map((a) => a.fa.id), ['1', '2']);
  check('a player already notified is not again', season.unnotified([A('1'), A('2')], ['1']).map((a) => a.fa.id), ['2']);
  check('nothing new, nothing to send', season.unnotified([A('1')], ['1', '9']), []);
  check('the record key is per league and week',
    season.waiverSeenKey('L1', 12), `waiverSeen:${2026}:L1:12`);
}

/* ----------------------------------------------------------------- report */

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
