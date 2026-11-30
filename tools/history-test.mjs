// Tests for js/history.js.
//
//   node tools/history-test.mjs
//
// Offline and deterministic. The fixtures are tiny invented leagues shaped
// exactly like Sleeper's payloads, each built to break one way of matching
// managers across seasons that a real league was measured doing (see the
// header of js/history.js): a renamed team, a manager whose roster_id
// changed, a roster_id handed to a different person, a roster with no owner,
// and a manager who left. The live counterpart is tools/history-audit.mjs.
import {
  managerKey, roundWeeks, regularWeeks, weeksToFetch, reduceSeason,
  loadHistory, aggregate, winPct,
} from '../js/history.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
async function throws(name, fn, re) {
  try { await fn(); failures.push(`${name}\n      did not throw`); }
  catch (e) {
    if (re.test(e.message)) pass += 1;
    else failures.push(`${name}\n      threw "${e.message}", want ${re}`);
  }
}

/* ------------------------------------------------------------- fixtures */

// Four-team leagues, two regular weeks, a two-round bracket in weeks 3-4.
// Users: ann, bob, cat, dan in 2024. In 2025 dan has left, eve joined, and
// one roster has no owner at all.
const settings = (extra = {}) => ({ playoff_week_start: 3, playoff_round_type: 0, last_scored_leg: 4, ...extra });
const roster = (rid, owner, w, l, pts, extra = {}) => ({
  roster_id: rid, owner_id: owner, co_owners: null,
  settings: { wins: w, losses: l, ties: 0, fpts: Math.floor(pts), fpts_decimal: Math.round((pts % 1) * 100) },
  metadata: extra.metadata || null,
});
const user = (id, name, team) => ({ user_id: id, display_name: name, metadata: team ? { team_name: team } : {} });
const mu = (rid, mid, points) => ({ roster_id: rid, matchup_id: mid, points });

// 2024: ann r1, bob r2, cat r3, dan r4. ann beat everyone; ann champion over bob.
const L2024 = {
  league: { league_id: 'L24', season: '2024', name: 'Old Name', status: 'complete', previous_league_id: null,
    settings: settings(), metadata: { latest_league_winner_roster_id: '1' } },
  rosters: [roster(1, 'ann', 2, 0, 220.5), roster(2, 'bob', 1, 1, 200.25), roster(3, 'cat', 1, 1, 190), roster(4, 'dan', 0, 2, 150)],
  users: [user('ann', 'Ann', 'Ann Arbor'), user('bob', 'Bob', 'Bobcats'), user('cat', 'Cat', null), user('dan', 'Dan', 'Dan Team')],
  bracket: [
    { r: 1, m: 1, t1: 1, t2: 4, w: 1, l: 4 },
    { r: 1, m: 2, t1: 2, t2: 3, w: 2, l: 3 },
    { r: 2, m: 3, t1: 1, t2: 2, w: 1, l: 2, p: 1, t1_from: { w: 1 }, t2_from: { w: 2 } },
    { r: 2, m: 4, t1: 4, t2: 3, w: 3, l: 4, p: 3, t1_from: { l: 1 }, t2_from: { l: 2 } },
  ],
  weeks: {
    1: [mu(1, 1, 110), mu(2, 1, 100), mu(3, 2, 95), mu(4, 2, 75)],
    2: [mu(1, 1, 110.5), mu(3, 1, 95), mu(2, 2, 100.25), mu(4, 2, 75)],
    3: [mu(1, 1, 120), mu(4, 1, 80), mu(2, 2, 105), mu(3, 2, 99)],
    4: [mu(1, 1, 130), mu(2, 1, 129), mu(4, 2, 90), mu(3, 2, 91)],
  },
};

// 2025: ann renamed her team and moved from roster 1 to roster 3. Roster 1 is
// now bob's - so a roster_id join would hand ann's 2024 to bob. Roster 2 has
// no owner. dan has left; eve is on roster 4. bob wins the title.
const L2025 = {
  league: { league_id: 'L25', season: '2025', name: 'New Name', status: 'complete', previous_league_id: 'L24',
    settings: settings(), metadata: { latest_league_winner_roster_id: '1' } },
  rosters: [roster(1, 'bob', 2, 0, 230), roster(2, null, 0, 2, 140.1), roster(3, 'ann', 1, 1, 200), roster(4, 'eve', 1, 1, 180)],
  users: [user('ann', 'Ann', 'Ann Again'), user('bob', 'Bob', 'Bobcats'), user('eve', 'Eve', null)],
  bracket: [
    { r: 1, m: 1, t1: 1, t2: 2, w: 1, l: 2 },
    { r: 1, m: 2, t1: 3, t2: 4, w: 3, l: 4 },
    { r: 2, m: 3, t1: 1, t2: 3, w: 1, l: 3, p: 1 },
    { r: 2, m: 4, t1: 2, t2: 4, w: 4, l: 2, p: 3 },
  ],
  weeks: {
    1: [mu(1, 1, 115), mu(3, 1, 100), mu(2, 2, 70), mu(4, 2, 90)],
    2: [mu(1, 1, 115), mu(2, 1, 70.1), mu(3, 2, 100), mu(4, 2, 90)],
    3: [mu(1, 1, 110), mu(2, 1, 60), mu(3, 2, 101), mu(4, 2, 100)],
    4: [mu(1, 1, 120), mu(3, 1, 119), mu(2, 2, 50), mu(4, 2, 55)],
  },
};

/* ------------------------------------------------------- small helpers */

check('managerKey is the owner user_id', managerKey({ owner_id: 'ann', roster_id: 7 }, 'L'), 'ann');
check('managerKey for an unowned roster names league and roster', managerKey({ owner_id: null, roster_id: 2 }, 'L25'), 'orphan:L25:2');
check('owner_id "0" is unowned too', managerKey({ owner_id: '0', roster_id: 2 }, 'L25'), 'orphan:L25:2');
check('round type 0: round r in week pws+r-1', roundWeeks({ settings: settings() }, 2, 3), [4]);
check('round type 1: the final spans two weeks', roundWeeks({ settings: settings({ playoff_round_type: 1 }) }, 3, 3), [5, 6]);
check('round type 1: earlier rounds are one week', roundWeeks({ settings: settings({ playoff_round_type: 1 }) }, 2, 3), [4]);
check('round type 2 is not measured, so not guessed', roundWeeks({ settings: settings({ playoff_round_type: 2 }) }, 1, 3), null);
check('regular weeks stop before the playoffs', regularWeeks(L2024.league), [1, 2]);
check('no playoffs: every scored week is regular', regularWeeks({ settings: { playoff_week_start: 0, last_scored_leg: 3 } }), [1, 2, 3]);
await throws('a league with no season length fails loud', () => regularWeeks({ league_id: 'X', settings: {} }), /no regular-season length/);
check('weeksToFetch covers regular and bracket weeks', weeksToFetch(L2024.league, L2024.bracket), [1, 2, 3, 4]);
check('weeksToFetch adds the second week of a two-week final',
  weeksToFetch({ settings: settings({ playoff_round_type: 1 }) }, L2024.bracket), [1, 2, 3, 4, 5]);

/* ------------------------------------------------------- reduceSeason */

const s24 = reduceSeason(L2024);
const s25 = reduceSeason(L2025);

check('2024: four teams keyed by user', s24.teams.map((t) => t.key), ['ann', 'bob', 'cat', 'dan']);
check('team name falls back to display name', s24.teams.find((t) => t.key === 'cat').team, 'Cat');
check('points for joins fpts and fpts_decimal', s24.teams.find((t) => t.key === 'bob').pf, 200.25);
check('2024 champion and runner-up', [s24.champion, s24.runnerUp], ['ann', 'bob']);
check('2024 games: 4 regular + 4 bracket', [s24.games.filter((g) => g.kind === 'reg').length, s24.games.filter((g) => g.kind === 'playoff').length], [4, 4]);
check('a bracket game carries its place and winner', s24.games.find((g) => g.kind === 'playoff' && g.place === 1), { week: 4, kind: 'playoff', place: 1, a: 'ann', b: 'bob', pa: 130, pb: 129, winner: 'ann' });
check('2024 has no notes', s24.notes, []);

check('renamed team: same key, new name', [s25.teams.find((t) => t.key === 'ann').team, s24.teams.find((t) => t.key === 'ann').team], ['Ann Again', 'Ann Arbor']);
check('changed roster_id: ann is on roster 3 in 2025 and 1 in 2024',
  [s25.teams.find((t) => t.key === 'ann').rosterId, s24.teams.find((t) => t.key === 'ann').rosterId], [3, 1]);
check('reused roster_id: roster 1 is bob in 2025', s25.teams.find((t) => t.rosterId === 1).key, 'bob');
const orphan = s25.teams.find((t) => t.rosterId === 2);
check('orphan roster gets its own key and label', [orphan.key, orphan.orphan, orphan.team], ['orphan:L25:2', true, 'Unowned roster 2']);
check('the orphan plays real games under its own key', s25.games.filter((g) => g.a === orphan.key || g.b === orphan.key).length, 4);
check('2025 champion is bob by user, not roster 1 by id', s25.champion, 'bob');

// Fail-loud cases.
{
  const twoWeekFinal = structuredClone(L2024);
  twoWeekFinal.league.settings.playoff_round_type = 1;
  twoWeekFinal.weeks[5] = [mu(1, 1, 10), mu(2, 1, 20), mu(4, 2, 1), mu(3, 2, 1)];
  const s = reduceSeason(twoWeekFinal);
  check('two-week final sums both weeks', s.games.find((g) => g.place === 1), { week: 4, kind: 'playoff', place: 1, a: 'ann', b: 'bob', pa: 140, pb: 149, winner: 'ann' });
  check('...and the bracket, not the summed score, names the champion', s.champion, 'ann');
}
{
  const t2 = structuredClone(L2024);
  t2.league.settings.playoff_round_type = 2;
  const s = reduceSeason(t2);
  check('round type 2: playoff games left out', s.games.filter((g) => g.kind === 'playoff').length, 0);
  check('round type 2: and said so', s.notes.some((n) => /round type 2 is not measured/.test(n)), true);
  check('round type 2: champion still read from the bracket', s.champion, 'ann');
}
{
  const odd = structuredClone(L2024);
  odd.weeks[1].push(mu(4, 1, 60));            // three rosters on matchup 1
  odd.weeks[2][0].points = null;              // a score that is not a number
  const s = reduceSeason(odd);
  check('unpairable matchups are skipped', s.games.filter((g) => g.kind === 'reg').length, 2);
  check('...and counted in a note', s.notes, ['2 matchups could not be paired and are left out']);
}
{
  const gone = structuredClone(L2024);
  delete gone.weeks[2];
  check('a missing week is named', reduceSeason(gone).notes.includes('week 2 matchups missing'), true);
}
{
  const nochamp = structuredClone(L2024);
  nochamp.bracket[2].w = null; nochamp.bracket[2].l = null;
  const s = reduceSeason(nochamp);
  check('no bracket winner: champion null, not someone', s.champion, null);
  check('...and a note', s.notes.includes('the bracket names no champion'), true);
}
{
  const disagree = structuredClone(L2024);
  disagree.league.metadata.latest_league_winner_roster_id = '2';
  check('bracket vs league record disagreement is reported',
    reduceSeason(disagree).notes.some((n) => /differs from the league record/.test(n)), true);
}
{
  const ghost = structuredClone(L2024);
  ghost.users = ghost.users.filter((u) => u.user_id !== 'dan');
  const s = reduceSeason(ghost);
  check('owner missing from the user list keeps their user_id', s.teams.find((t) => t.rosterId === 4).key, 'dan');
  check('...and is noted', s.notes.includes("roster 4's owner is not in the league's user list"), true);
}
{
  const dup = structuredClone(L2024);
  dup.rosters[1].owner_id = 'ann';
  await throws('one user owning two rosters fails loud', () => reduceSeason(dup), /owns two rosters/);
}
{
  const nowl = structuredClone(L2024);
  delete nowl.rosters[0].settings.wins;
  await throws('a roster without wins fails loud', () => reduceSeason(nowl), /no wins\/losses/);
}

{
  const zero = structuredClone(L2025);
  zero.rosters[1].owner_id = '0';
  const s = reduceSeason(zero);
  check('owner_id "0" reads as unowned everywhere', [s.teams[1].key, s.teams[1].team, s.notes], ['orphan:L25:2', 'Unowned roster 2', []]);
}

/* ---------------------------------------------------------- aggregate */

const current = {
  owners: new Set(['ann', 'bob', 'eve']),
  users: new Map([['ann', { display_name: 'Ann Now' }]]),
};
const agg = aggregate([s24, s25], current);
const by = (k) => agg.managers.find((m) => m.key === k);

check('five managers plus the orphan, none merged', agg.managers.map((m) => m.key).sort(), ['ann', 'bob', 'cat', 'dan', 'eve', 'orphan:L25:2'].sort());
check('ann: two seasons summed across roster 1 and roster 3', [by('ann').seasons, by('ann').wins, by('ann').losses, by('ann').pf], [2, 3, 1, 420.5]);
check('bob: not given ann\'s 2024 through roster 1', [by('bob').wins, by('bob').losses, by('bob').pf], [3, 1, 430.25]);
check('titles by user', [by('ann').titles, by('bob').titles], [1, 1]);
check('finals by user', [by('ann').finals, by('bob').finals], [2, 2]);
check('ann keeps both team names, newest first', by('ann').teams, ['Ann Again', 'Ann Arbor']);
check('current display name wins over the old one', by('ann').name, 'Ann Now');
check('a manager who left is marked, not dropped', [by('dan').left, by('dan').seasons, by('dan').name], [true, 1, 'Dan']);
check('a current manager is not marked as left', by('eve').left, false);
check('the orphan is labelled as such', [by('orphan:L25:2').name, by('orphan:L25:2').left], ['Unowned roster 2 (2025)', false]);
check('managers sort by titles, then win%', agg.managers.slice(0, 2).map((m) => m.key), ['bob', 'ann']);

check('head-to-head: ann vs bob, both directions agree',
  [agg.h2h.get('ann').get('bob'), agg.h2h.get('bob').get('ann')].map((c) => [c.w, c.l, c.t, c.playoff]),
  [[2, 2, 0, 2], [2, 2, 0, 2]]);
check('head-to-head points each way', [agg.h2h.get('ann').get('bob').pf, agg.h2h.get('ann').get('bob').pa], [110 + 130 + 100 + 119, 100 + 129 + 115 + 120]);
check('the orphan has its own head-to-head row', [...agg.h2h.get('orphan:L25:2').keys()].sort(), ['bob', 'eve']);
check('dan and eve never met', agg.h2h.get('dan').has('eve'), false);
check('games counted', agg.gamesCounted, 16);
check('champions, newest first', agg.champions.map((c) => [c.season, c.champion, c.runnerUp]), [['2025', 'Bob', 'Ann Now'], ['2024', 'Ann Now', 'Bob']]);
check('champion team as named that season', agg.champions.map((c) => c.championTeam), ['Bobcats', 'Ann Arbor']);
{
  // A playoff game level on points is still decided: Sleeper's bracket names
  // a winner (the higher seed), and head-to-head must agree with the title.
  const tied = structuredClone(L2024);
  tied.weeks[4][0].points = 129;
  const t = aggregate([reduceSeason(tied)]);
  check('a tied playoff game goes to the bracket winner', [t.h2h.get('ann').get('bob').w, t.h2h.get('ann').get('bob').t], [2, 0]);
  const reg = structuredClone(L2024);
  reg.weeks[1][1].points = 110;
  const r = aggregate([reduceSeason(reg)]);
  check('a tied regular-season game is a tie', r.h2h.get('ann').get('bob').t, 1);
}
{
  const co = aggregate([s24], { owners: new Set(['bob']), coOwners: new Set(['dan']) });
  check('a current co-owner has not left', co.managers.find((m) => m.key === 'dan').left, false);
}
check('winPct counts a tie as half', winPct({ wins: 1, losses: 1, ties: 2 }), 0.5);
check('winPct of nothing is 0, not NaN', winPct({ wins: 0, losses: 0, ties: 0 }), 0);
check('aggregate of no seasons is empty, not an error', [aggregate([]).managers.length, aggregate([]).champions.length], [0, 0]);

/* ---------------------------------------------------------- loadHistory */

// A fake Sleeper that serves the fixtures by path and counts calls.
function fakeSleeper(leagues, { fail = null } = {}) {
  const byId = new Map(leagues.map((l) => [l.league.league_id, l]));
  const log = [];
  const get = async (path) => {
    log.push(path);
    if (fail && path.includes(fail)) throw new Error(`HTTP 503 for ${path}`);
    const m = path.match(/^\/league\/([^/]+)(?:\/(rosters|users|winners_bracket|matchups\/(\d+)))?$/);
    const l = m && byId.get(m[1]);
    if (!l) throw new Error(`HTTP 404 for ${path}`);
    if (!m[2]) return l.league;
    if (m[2] === 'rosters') return l.rosters;
    if (m[2] === 'users') return l.users;
    if (m[2] === 'winners_bracket') return l.bracket;
    return l.weeks[m[3]] || [];
  };
  return { get, log };
}
const memCache = () => {
  const m = new Map();
  return { m, get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
};

{
  const api = fakeSleeper([L2024, L2025]);
  const cache = memCache();
  const r = await loadHistory('L25', { get: api.get, cache });
  check('walks the chain newest first', r.seasons.map((s) => s.season), ['2025', '2024']);
  check('no problems', r.problems, []);
  check('fetches league, rosters, users, bracket and 4 weeks per season', api.log.length, 16);
  check('caches both finished seasons', [...cache.m.keys()], ['hist:v1:L25', 'hist:v1:L24']);
  const again = await loadHistory('L25', { get: api.get, cache });
  check('a second load is served from the cache: no new calls', api.log.length, 16);
  check('...with the same result', again.seasons.map((s) => s.champion), ['bob', 'ann']);
}
{
  const live = structuredClone(L2025);
  live.league.status = 'in_season';
  const api = fakeSleeper([L2024, live]);
  const cache = memCache();
  const r = await loadHistory('L25', { get: api.get, cache });
  check('an unfinished season is skipped, the walk continues', r.seasons.map((s) => s.season), ['2024']);
  check('...and is never cached', cache.m.has('hist:v1:L25'), false);
  check('...and is said', r.problems, ['2025 season is "in_season", not finished, so it is left out']);
}
{
  const api = fakeSleeper([L2024, L2025], { fail: '/league/L24/matchups/3' });
  const cache = memCache();
  const r = await loadHistory('L25', { get: api.get, cache });
  check('a transient failure stops the walk and is reported', [r.seasons.length, /L24 failed to load: HTTP 503/.test(r.problems[0])], [1, true]);
  check('...and the failed season is not cached', cache.m.has('hist:v1:L24'), false);
}
{
  const holey = structuredClone(L2024);
  delete holey.weeks[2];
  const api = fakeSleeper([holey]);
  const cache = memCache();
  const r = await loadHistory('L24', { get: api.get, cache });
  check('a season with missing data is shown', [r.seasons.length, r.seasons[0].notes.includes('week 2 matchups missing')], [1, true]);
  check('...but never cached, so the next open refetches it', cache.m.has('hist:v1:L24'), false);
}
{
  const loop = structuredClone(L2024);
  loop.league.previous_league_id = 'L25';
  const api = fakeSleeper([loop, L2025]);
  const r = await loadHistory('L25', { get: api.get });
  check('a chain that loops is stopped', r.problems, ['league chain loops back to L25']);
}
{
  const stale = memCache();
  stale.set('hist:v1:L25', { v: 0 });
  const api = fakeSleeper([L2024, L2025]);
  await loadHistory('L25', { get: api.get, cache: stale });
  check('a cache entry from another version is refetched', stale.m.get('hist:v1:L25').v, 1);
}
{
  const r = await loadHistory(null, { get: async () => { throw new Error('no call expected'); } });
  check('a league with no previous season loads nothing', [r.seasons.length, r.problems.length], [0, 0]);
}

/* ------------------------------------------------------------- report */

for (const f of failures) console.log(`FAIL ${f}`);
console.log(`history: ${pass} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
