// Tests for js/recap.js, the weekly league recap.
//
//   node tools/recap-test.mjs
//
// Offline and deterministic. Two kinds of league:
//  - small hand-built weeks, each written to hit one edge (a tie, a median
//    league, a missing score, a bye), whose answers are worked out on paper;
//  - tools/recap-fixtures.mjs, one real, anonymised week of a public 12-team
//    league with eight finished seasons behind it. Its answers are read off
//    the fixture by hand-written scans below, never by calling recap.js.
import * as rc from '../js/recap.js';
import * as season from '../js/season.js';
import * as pa from '../js/projacc.js';
import * as po from '../js/playoffs.js';
import * as F from './recap-fixtures.mjs';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
function ok(name, cond, detail = '') {
  if (cond) { pass += 1; return; }
  failures.push(`${name}${detail ? `\n      ${detail}` : ''}`);
}
function throws(name, fn, match) {
  try { fn(); } catch (e) {
    if (match.test(e.message)) { pass += 1; return; }
    failures.push(`${name}\n      threw ${e.message}\n      want  ${match}`);
    return;
  }
  failures.push(`${name}\n      did not throw`);
}

const nameOf = (rid) => `T${rid}`;
// pairs: [[ridA, ptsA, ridB, ptsB], ...]; byes: [[rid, pts], ...]
function week(pairs, byes = []) {
  const rows = [];
  pairs.forEach(([a, pa_, b, pb], i) => {
    rows.push({ roster_id: a, matchup_id: i + 1, points: pa_, starters: [], players: [] });
    rows.push({ roster_id: b, matchup_id: i + 1, points: pb, starters: [], players: [] });
  });
  for (const [r, p] of byes) rows.push({ roster_id: r, matchup_id: null, points: p, starters: [], players: [] });
  return rows;
}
const base = (entries, extra = {}) => rc.buildRecap({ week: 5, season: '2026', entries, nameOf, ...extra });

/* ------------------------------------------------ top and low score */
{
  const r = base(week([[1, 120.5, 2, 99.1], [3, 140.2, 4, 80.0]]));
  check('top score', r.top, { rids: [3], pts: 140.2 });
  check('low score', r.low, { rids: [4], pts: 80 });
  check('nothing skipped', r.skipped, null);
}
{
  // Two teams on the same score, compared in whole cents: float noise must
  // not split them, and both are named.
  const r = base(week([[1, 0.1 + 0.2, 2, 0.3], [3, 0.1, 4, 0.05]]));
  check('top score tie names both', r.top, { rids: [1, 2], pts: 0.3 });
}
{
  // A missing score: the week is skipped whole, and the recap says which.
  const rows = week([[1, 120, 2, null], [3, 100, 4, 90]]);
  const r = base(rows);
  check('missing score skips the week', [r.top, r.low, r.games.length], [null, null, 0]);
  ok('missing score is said', /T2/.test(r.skipped || '') && /no score/.test(r.skipped || ''), r.skipped);
}

/* ------------------------------------------------ games, blowout, closest */
{
  const r = base(week([[1, 150, 2, 100], [3, 101, 4, 100], [5, 90, 6, 140]]));
  check('games paired, winner first', r.games.map((g) => [g.winner, g.loser, g.margin]),
    [[1, 2, 50], [3, 4, 1], [6, 5, 50]]);
  check('blowout tie names both games', r.blowout, { games: [0, 2], margin: 50 });
  check('closest game', r.closest, { games: [1], margin: 1 });
}
{
  // A tied game has no winner; it is the closest game, margin 0.
  const r = base(week([[1, 100.004, 2, 100.001], [3, 120, 4, 80]]));
  check('tied game: no winner', [r.games[0].winner, r.games[0].tie], [null, true]);
  check('tied game is the closest', r.closest, { games: [0], margin: 0 });
}
{
  // Byes (no matchup_id: Sleeper's playoff weeks, or an odd league) are not
  // games: a bye's score is not a top score, and the bye is named.
  const r = base(week([[1, 100, 2, 90]], [[3, 200], [4, 10]]));
  check('byes listed', r.byes, [3, 4]);
  check('a bye is not the top score', r.top, { rids: [1], pts: 100 });
  check('a bye is not the low score', r.low, { rids: [2], pts: 90 });
}
{
  // A matchup id with one row is not a game. Counted and said, never guessed.
  const rows = week([[1, 100, 2, 90]]);
  rows.push({ roster_id: 3, matchup_id: 9, points: 70, starters: [], players: [] });
  const r = base(rows);
  check('half a matchup is not a game', r.games.length, 1);
  ok('half a matchup is said', r.notes.some((n) => /T3/.test(n) && /opponent/.test(n)), r.notes.join(' | '));
}

/* ------------------------------------------------ luck against the median */
{
  // Scores 60 90 95 100 100 101 140 150: median (100 + 100) / 2 = 100.
  // Team 7 won on 95, below it. No loser beat the median: team 2 and team 4
  // lost on 100, which is ON the median, not above it.
  const r = base(week([[1, 150, 2, 100], [3, 101, 4, 100], [5, 90, 6, 140], [7, 95, 8, 60]]));
  check('median value', r.median.value, 100);
  check('luckiest win', r.luckiest, { games: [3], pts: 95 });
  check('no unlucky loss when no loser beat the median', r.unluckiest, null);
}
{
  // Scores 80 85 110 110 130 140: median 110. Both 110 winners are ON the
  // median, not below it, so nobody had a lucky win.
  const r = base(week([[1, 140, 2, 130], [3, 110, 4, 85], [5, 110, 6, 80]]));
  check('median 6 teams', r.median.value, 110);
  check('luck needs strictly below the median', r.luckiest, null);
  // Scores 80 85 100 100 120 125 130 140: median (100 + 120) / 2 = 110.
  // Teams 3 and 5 won on 100, below it, tied: both games are named. Teams 2
  // (130) and 7 (120) lost above it; 130 is the unluckiest.
  const r2_ = base(week([[1, 140, 2, 130], [3, 100, 4, 85], [5, 100, 6, 80], [8, 125, 7, 120]]));
  check('median 8 teams', r2_.median.value, 110);
  check('luckiest tie names both games', r2_.luckiest, { games: [1, 2], pts: 100 });
  check('unluckiest loss', r2_.unluckiest, { games: [0], pts: 130 });
}
{
  // Two middle scores a cent apart (100.00, 100.01): the median is 100.005,
  // and 100.01 is ABOVE it, as Sleeper books the median game. Rounding the
  // midpoint to a whole cent would put that team ON the median.
  const r = base(week([[1, 130, 3, 100.01], [2, 120, 4, 100], [5, 90, 6, 80]]), { median: true });
  check('half-cent median: the 100.01 loser is unlucky', r.unluckiest, { games: [0], pts: 100.01 });
  check('half-cent median: 100.01 is not 0-2 or on the line', r.median.ohTwo, [4, 6]);
  check('half-cent median value', r.median.value, 100.005);
  const ht = rc.recapText(r, { nameOf });
  ok('half-cent median printed as such, not rounded onto 100.01', ht.includes('T3 lost on 100.01, above the 100.005 median'), ht);
}
{
  // A tied game is neither a win nor a loss.
  // 50 50 190 200, median 120: the tie is below it, and is not a lucky win.
  const r = base(week([[1, 50, 2, 50], [3, 200, 4, 190]]));
  check('a tie below the median is not a lucky win', r.luckiest, null);
  check('...while the real loser above it is unlucky', r.unluckiest, { games: [1], pts: 190 });
  // 50 60 150 150, median 105: the tie is above it, and is not an unlucky loss.
  const t = base(week([[1, 150, 2, 150], [3, 60, 4, 50]]));
  check('a tie above the median is not an unlucky loss', t.unluckiest, null);
  check('...while the real winner below it is lucky', t.luckiest, { games: [1], pts: 60 });
}
{
  // A median league (league_average_match): Sleeper books a second result
  // against the median, so the recap names who went 2-0 and 0-2.
  const r = base(week([[1, 150, 2, 100], [3, 101, 4, 100], [5, 90, 6, 140], [7, 95, 8, 60]]), { median: true });
  check('median league flagged', r.median.league, true);
  check('median league 2-0', r.median.twoOh, [1, 3, 6]);
  check('median league 0-2', r.median.ohTwo, [5, 8]);
  const plain = base(week([[1, 150, 2, 100]]));
  check('not a median league: no 2-0 list', [plain.median.league, plain.median.twoOh], [false, null]);
}

/* ------------------------------------------------ worst bench decision */
{
  // Slots QB, RB, FLEX. Each roster is [rid, points Sleeper awarded,
  // starters, bench]; players are named by position + score.
  const slots = ['QB', 'RB', 'FLEX'];
  const pts = { q10: 10, r5: 5, w3: 3, r12: 12, q20: 20, r8: 8, w7: 7, r1: 1, q9: 9, r6: 6, w2: 2, r4: 4 };
  const posOf = (id) => ({ q: 'QB', r: 'RB', w: 'WR' }[id[0]]);
  const row = (rid, mid, points, starters, bench) =>
    ({ roster_id: rid, matchup_id: mid, points, starters, players: [...starters, ...bench] });
  const bench = { slots, weekPts: pts, posOf };
  // T1 started q10 r5 w3 = 18 with r12 on the bench: best is q10 r12 r5 = 27, 9 lost
  // (r12 in for w3). T2 started its best (q20 r8 w7 = 35). T3 started q9 r6 w2
  // = 17 with r4 benched: best q9 r6 r4 = 19, 2 lost.
  const rows = [row(1, 1, 18, ['q10', 'r5', 'w3'], ['r12']), row(2, 1, 35, ['q20', 'r8', 'w7'], ['r1']),
    row(3, 2, 17, ['q9', 'r6', 'w2'], ['r4']), row(4, 2, 0, [], [])];
  const r = base(rows, { bench });
  check('worst bench', r.bench.worst.map((b) => [b.rid, b.lost, b.in, b.out]),
    [[1, 9, [{ id: 'r12', pts: 12 }], [{ id: 'w3', pts: 3 }]]]);
  check('bench: no weeks flagged', r.bench.flagged, []);

  // T3's 2 becomes a tie with T1 when T1 benched only a 5: both named.
  const tie = base([row(1, 1, 18, ['q10', 'r5', 'w3'], []), row(2, 1, 35, ['q20', 'r8', 'w7'], []),
    row(3, 2, 17, ['q9', 'r6', 'w2'], ['r4']), row(5, 2, 15, ['q10', 'w3', 'w2'], ['r4'])], { bench });
  check('bench tie names both', tie.bench.worst.map((b) => [b.rid, b.lost]), [[3, 2], [5, 2]]);

  // Sleeper awarded T1 20 but its starters sum to 18 under the stat file: a
  // stat correction, so benchWeek flags it and the recap leaves it out (and
  // says so) rather than rank a gap built on two bases.
  const drift = base([row(1, 1, 20, ['q10', 'r5', 'w3'], ['r12']), row(2, 1, 35, ['q20', 'r8', 'w7'], []),
    row(3, 2, 17, ['q9', 'r6', 'w2'], ['r4']), row(4, 2, 0, [], [])], { bench });
  check('flagged week left out', drift.bench.worst.map((b) => b.rid), [3]);
  check('flagged week named', drift.bench.flagged, [1]);

  // Everyone set their best lineup: no worst, and not a "0 points" winner.
  const perfect = base([row(2, 1, 35, ['q20', 'r8', 'w7'], ['r1']), row(4, 1, 0, [], [])], { bench });
  check('perfect week: no worst bench', perfect.bench.worst, []);

  check('no bench input: no bench item', base(rows).bench, null);
}

/* ------------------------------------------------ projection beat and miss */
{
  const row = (rid, mid, points, starters) => ({ roster_id: rid, matchup_id: mid, points, starters, players: starters });
  const P = (proj, name) => ({ proj, pos: 'WR', name, team: 'KC' });
  const proj = new Map([['a', P(10, 'Al')], ['b', P(20, 'Bo')], ['c', P(8, 'Cy')], ['d', P(12, 'Di')], ['x', P(30, 'Xu')]]);
  // a +15, b -15, c 0, d +15; x is on nobody's lineup; e has no projection row.
  const actual = { a: 25, b: 5, c: 8, d: 27, x: 0 };
  const rows = [row(1, 1, 30, ['a', 'b']), row(2, 1, 35, ['c', 'd', 'e', '0'])];
  const r = base(rows, { projections: { proj, actual } });
  check('projection beat: tie names both, with whose starter',
    r.proj.beat.map((p) => [p.pid, p.rid, p.proj, p.actual, p.err]), [['a', 1, 10, 25, 15], ['d', 2, 12, 27, 15]]);
  check('projection miss', r.proj.miss.map((p) => [p.pid, p.rid, p.err]), [['b', 1, -15]]);
  check('a starter with no projection is counted, not a zero', r.proj.unprojected, 1);
  check('a player on no lineup is not judged (a b c d, not x)', r.proj.counted, 4);

  // Nobody beat (or missed) the projection: an empty list, not a 0.0 winner.
  const flat = base([row(1, 1, 8, ['c']), row(2, 1, 0, [])], { projections: { proj, actual } });
  check('no beat when nobody beat it', [flat.proj.beat, flat.proj.miss], [[], []]);
  check('no projections: no projection item', base(rows).proj, null);
}

/* ------------------------------------------------ history notes */
{
  // Managers are user keys; roster 9 has no owner key. Games: [season, week, a, b, pa, pb].
  const keyOf = (rid) => (rid === 9 ? null : `u${rid}`);
  const G = (season, wk, a, b, pa_, pb, extra = {}) => ({ season, week: wk, kind: 'reg', a: `u${a}`, b: `u${b}`, pa: pa_, pb, ...extra });
  const games = [
    // 1 over 2: three straight before this week, so this is the 4th.
    G('2025', 1, 1, 2, 100, 90), G('2025', 9, 2, 1, 80, 95), G('2026', 2, 1, 2, 110, 70),
    // This week's own game and a later one are in the list too; neither counts.
    G('2026', 5, 1, 2, 120, 100), G('2026', 8, 2, 1, 150, 10),
    // 3 over 4: 3 last won in 2024; 4 then won three straight.
    G('2024', 3, 3, 4, 100, 99), G('2025', 2, 4, 3, 100, 90), G('2025', 10, 3, 4, 80, 81), G('2026', 1, 4, 3, 99, 98),
    // 6 over 7: 7 won both earlier meetings, one of them a playoff game tied on
    // points that the bracket gave to 7.
    G('2025', 4, 7, 6, 100, 90), G('2025', 15, 6, 7, 100, 100, { kind: 'playoff', winner: 'u7' }),
    // 10 over 11: 10 won two, then a tie: the streak is broken, so no note.
    G('2025', 1, 10, 11, 100, 90), G('2025', 7, 10, 11, 100, 90), G('2026', 3, 10, 11, 90, 90),
    // 12 over 13: 12 won the only earlier meeting - nothing worth saying.
    G('2025', 1, 12, 13, 100, 90),
  ];
  const rows = week([[1, 120, 2, 100], [3, 110, 4, 100], [6, 90, 7, 80], [9, 90, 5, 80],
    [10, 100, 11, 50], [12, 100, 13, 50], [14, 70, 15, 70]]);
  const r = base(rows, { history: { games, keyOf } });
  const h = r.games.map((g) => g.history);
  check('4th straight win', h[0], { kind: 'streak', n: 4, snapped: null });
  check('first win since an earlier season, snapping a 3-game streak', h[1], { kind: 'since', season: '2024', snapped: 3 });
  check('first ever win, the bracket deciding a tie on points', h[2], { kind: 'first', n: 3, snapped: null });
  check('no owner key: no note', h[3], null);
  check('a tie breaks a streak', h[4], null);
  check('nothing notable: no note', h[5], null);
  check('a tied game gets no note', h[6], null);
  check('no history: no notes at all', base(rows).games.map((g) => g.history ?? null).filter(Boolean), []);
  // An unowned roster is never somebody's rival.
  const orphan = base(week([[1, 120, 2, 100]]), { history: { games, keyOf: (rid) => (rid === 2 ? 'orphan:L-2026:2' : `u${rid}`) } });
  check('orphan key: no note', orphan.games[0].history, null);
}

/* ------------------------------------------------ playoff picture */
{
  const rows = week([[1, 120, 2, 100], [3, 110, 4, 100]]);
  const odds = [{ id: 1, make: 1 }, { id: 2, make: 0.6 }, { id: 3, make: 0.4 }, { id: 4, make: 0 }];
  const fmt = { lastScored: 5, regEnd: 7, playoffTeams: 2 };
  const r = base(rows, { playoffs: { fmt, odds, sims: 10000 } });
  check('playoff picture', r.playoffs, {
    final: false, sims: 10000, locks: [1], out: [4],
    cut: [{ rid: 2, rank: 2, make: 0.6 }, { rid: 3, rank: 3, make: 0.4 }],
  });
  // Only the newest booked week: older weeks' odds are not what Sleeper's
  // record was then, and the week in progress is not booked.
  const old = rc.buildRecap({ week: 4, season: '2026', entries: rows, nameOf, playoffs: { fmt, odds, sims: 10000 } });
  check('an older week has no playoff line', old.playoffs, null);
  ok('...and says why', old.notes.some((n) => /newest booked week \(5\)/.test(n)), old.notes.join(' | '));
  // The last regular-season week: the field is set, not a forecast.
  const last = base(rows, { playoffs: { fmt: { ...fmt, lastScored: 5, regEnd: 5 }, odds, sims: 10000 } });
  check('final week: who is in', last.playoffs, { final: true, in: [1, 2] });
  // Into the playoffs: no line.
  const po_ = rc.buildRecap({ week: 8, season: '2026', entries: rows, nameOf, playoffs: { fmt: { ...fmt, lastScored: 8 }, odds, sims: 10000 } });
  check('playoff weeks have no odds line', po_.playoffs, null);
}

/* ------------------------------------------------ the group-chat text */
{
  // A small league with every item present. Each expected line is typed out
  // by hand from the numbers above it.
  const slots = ['QB', 'RB', 'FLEX'];
  const pts = { q10: 10, r5: 5, w3: 3, r12: 12, q20: 20, r8: 8, w7: 7, q9: 9, r6: 6, w2: 2, r4: 4, q1: 1, r2: 2, w1: 1 };
  const posOf = (id) => ({ q: 'QB', r: 'RB', w: 'WR' }[id[0]]);
  const playerName = (id) => id.toUpperCase();
  const row = (rid, mid, points, starters, bench = []) =>
    ({ roster_id: rid, matchup_id: mid, points, starters, players: [...starters, ...bench] });
  // 1: 18 (r12 benched, 9 lost) v 2: 35. 3: 17 v 4: 4. Median of 4 17 18 35 = 17.5.
  // Team 3 won on 17, below it: lucky. Team 1 lost on 18, above it: unlucky.
  const rows = [row(1, 1, 18, ['q10', 'r5', 'w3'], ['r12']), row(2, 1, 35, ['q20', 'r8', 'w7']),
    row(3, 2, 17, ['q9', 'r6', 'w2']), row(4, 2, 4, ['q1', 'r2', 'w1'])];
  const proj = new Map([['q20', { proj: 12, pos: 'QB', name: 'Q Twenty', team: 'KC' }],
    ['r5', { proj: 11, pos: 'RB', name: 'R Five', team: 'NE' }]]);
  const keyOf = (rid) => `u${rid}`;
  const games = [3, 2, 1].map((wk) => ({ season: '2025', week: wk, kind: 'reg', a: 'u2', b: 'u1', pa: 100, pb: 90 }));
  const odds = [{ id: 2, make: 1 }, { id: 3, make: 0.614 }, { id: 1, make: 0.386 }, { id: 4, make: 0 }];
  const r = rc.buildRecap({
    week: 7, season: '2026', entries: rows, nameOf: (rid) => `Team ${rid}`,
    bench: { slots, weekPts: pts, posOf }, projections: { proj, actual: pts },
    history: { games, keyOf }, playoffs: { fmt: { lastScored: 7, regEnd: 9, playoffTeams: 2 }, odds, sims: 10000 },
  });
  const text = rc.recapText(r, { nameOf: (rid) => `Team ${rid}`, playerName, league: 'Test League' });
  const want = [
    'Week 7 recap: Test League',
    'Top score: Team 2, 35.00',
    'Low score: Team 4, 4.00',
    'Biggest blowout: Team 2 35.00 beat Team 1 18.00, by 17.00',
    'Closest game: Team 3 17.00 beat Team 4 4.00, by 13.00',
    'Luckiest win: Team 3 won on 17.00, below the 17.50 median',
    'Unluckiest loss: Team 1 lost on 18.00, above the 17.50 median',
    'Worst bench call: Team 1 left 9.00 on the bench (R12 12.00 sat for W3 3.00)',
    'Beat his projection: Q Twenty (QB, Team 2) scored 20.00, projected 12.00, +8.00',
    'Missed his projection: R Five (RB, Team 1) scored 5.00, projected 11.00, -6.00',
    'Team 2 35.00 - 18.00 Team 1: Team 2\'s 4th straight win over Team 1',
    'Team 3 17.00 - 4.00 Team 4',
    'Playoff picture (10,000 simulations): Team 2 is in every one and Team 4 in none. On the cut line: #2 Team 3 61%, #3 Team 1 39%.',
  ];
  for (const line of want) ok(`text has: ${line}`, text.split('\n').includes(line), `\n${text}`);
  ok('text is plain: no markup', !/[<>*_#`]/.test(text.replace(/#\d/g, '')), text);

  // A skipped week says why and nothing else.
  const skipped = rc.recapText(base(week([[1, 120, 2, null]])), { nameOf });
  ok('skipped text', /no score yet for T2/.test(skipped) && !/Top score/.test(skipped), skipped);

  // A median league says who went 2-0 and 0-2, and the lucky winner's 1-1.
  const med = rc.buildRecap({ week: 7, season: '2026', entries: rows, nameOf: (rid) => `Team ${rid}`, median: true });
  const mt = rc.recapText(med, { nameOf: (rid) => `Team ${rid}` });
  ok('median league: lucky win went 1-1', mt.includes('Luckiest win: Team 3 won on 17.00, below the 17.50 median (1-1 with the median game)'), mt);
  ok('median league: 2-0 and 0-2', mt.includes('Median game (17.50): 2-0 Team 2; 0-2 Team 4'), mt);
}

/* ------------------------------------------------ a real week (anonymised) */
{
  const W = F.WEEK, yr = F.LEAGUE.season;
  const team = new Map(F.ROSTERS.map((r) => [r.roster_id, r]));
  const name = (rid) => team.get(rid)?.team ?? `Roster ${rid}`;
  const keyOf = (rid) => team.get(rid)?.owner_id ?? null;
  const slots = F.LEAGUE.roster_positions.filter((p) => !['BN', 'IR', 'TAXI'].includes(p));
  const rows = F.MATCHUPS[W];

  // This season's earlier games, as history.js records them, plus every
  // finished season's.
  const games = F.HISTORY.flatMap((s) => s.games.map((g) => ({ ...g, season: s.season })));
  for (let w = 1; w < W; w += 1) {
    const by = new Map();
    for (const m of F.MATCHUPS[w]) {
      if (m.matchup_id == null) continue;
      if (!by.has(m.matchup_id)) by.set(m.matchup_id, []);
      by.get(m.matchup_id).push(m);
    }
    for (const [x, y] of by.values()) games.push({ season: yr, week: w, kind: 'reg', a: keyOf(x.roster_id), b: keyOf(y.roster_id), pa: x.points, pb: y.points });
  }
  const proj = pa.scoreWeek(F.PROJECTIONS, F.LEAGUE.scoring_settings);
  const fmt = po.readFormat(F.LEAGUE);
  const regWeeks = [];
  for (let w = fmt.firstWeek; w <= fmt.regEnd; w += 1) regWeeks.push(w);
  // buildSeason throws unless the record rebuilt from these matchups is the
  // one Sleeper carries on each roster: the fixture's own consistency check.
  const ss = po.buildSeason(fmt, new Map(regWeeks.map((w) => [w, F.MATCHUPS[w]])), F.ROSTERS);
  const odds = po.simulate(fmt, ss);
  const r = rc.buildRecap({
    week: W, season: yr, entries: rows, nameOf: name, median: F.LEAGUE.settings.league_average_match === 1,
    bench: { slots, weekPts: F.WEEK_PTS, posOf: (id) => F.POS[id] },
    projections: { proj, actual: F.WEEK_PTS }, history: { games, keyOf },
    playoffs: { fmt, odds, sims: po.DEFAULTS.sims },
  });

  // Score items, against plain scans of Sleeper's rows.
  const pts = rows.map((m) => m.points);
  check('real: top score is the highest Sleeper score', r.top.pts, Math.max(...pts));
  check('real: low score is the lowest Sleeper score', r.low.pts, Math.min(...pts));
  const margins = [];
  for (const m of rows) {
    const o = rows.find((x) => x !== m && x.matchup_id === m.matchup_id);
    if (m.points > o.points) margins.push(Math.round((m.points - o.points) * 100) / 100);
  }
  check('real: six games', r.games.length, 6);
  check('real: blowout margin', r.blowout.margin, Math.max(...margins));
  check('real: closest margin', r.closest.margin, Math.min(...margins));
  const sorted = [...pts].sort((a, b) => a - b);
  check('real: median of twelve', r.median.value, Math.round(((sorted[5] + sorted[6]) / 2) * 100) / 100);
  check('real: not a median league', r.median.twoOh, null);
  ok('real: luckiest winner scored under the median', r.luckiest && r.luckiest.pts < r.median.value);
  ok('real: unluckiest loser scored over it', r.unluckiest && r.unluckiest.pts > r.median.value);

  // Bench: every roster's started total equals Sleeper's points under this
  // week's stats (the generator checked players_points), so nothing is
  // flagged, and the worst is the biggest benchWeek gap.
  check('real: no bench week flagged', r.bench.flagged, []);
  check('real: every roster counted', r.bench.counted, 12);
  const gaps = rows.map((e) => season.benchWeek({ entry: e, slots, weekPts: F.WEEK_PTS, posOf: (id) => F.POS[id] }).lost);
  check('real: worst bench is the biggest gap', r.bench.worst.map((b) => b.lost), [Math.max(...gaps)]);
  const wb = r.bench.worst[0];
  check('real: bench swap adds up', Math.round((wb.in.reduce((t, p) => t + p.pts, 0) - wb.out.reduce((t, p) => t + p.pts, 0)) * 100) / 100, wb.lost);

  // Projections: the extremes of the starters' pairs.
  const starters = new Set(rows.flatMap((m) => m.starters).filter((x) => x !== '0'));
  const errs = [...starters].filter((id) => proj.has(id))
    .map((id) => Math.round(((F.WEEK_PTS[id] ?? 0) - proj.get(id).proj) * 100) / 100);
  check('real: biggest beat', r.proj.beat.map((p) => p.err), [Math.max(...errs)]);
  check('real: biggest miss', r.proj.miss.map((p) => p.err), [Math.min(...errs)]);
  check('real: unprojected starters counted', r.proj.unprojected, starters.size - errs.length);

  // History: checked by hand against the meetings listed in the fixture.
  // Team C last beat Team I in 2024 week 9 and lost 2025 week 8 and 2026
  // week 1. Team L lost in 2023 week 13 and 2024 week 2, then won four
  // straight before this week.
  const note = (a, b) => r.games.find((g) => g.winner === a && g.loser === b)?.history;
  check('real: first win since 2024', note(3, 9), { kind: 'since', season: '2024', snapped: null });
  check('real: 5th straight win', note(12, 5), { kind: 'streak', n: 5, snapped: null });

  // Playoffs: week 12 is the newest booked week, two regular weeks remain.
  check('real: playoff line drawn for the newest booked week', [fmt.lastScored, r.playoffs?.final], [12, false]);
  check('real: cut line is ranks 6 and 7', r.playoffs.cut.map((c) => c.rank), [6, 7]);
  const text = rc.recapText(r, { nameOf: name, league: F.LEAGUE.name });
  ok('real: text names the top score', text.includes(`Top score: ${name(r.top.rids[0])}, ${r.top.pts.toFixed(2)}`), text);
}

/* --------------------------------------------------------------------- */
console.log(`${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
