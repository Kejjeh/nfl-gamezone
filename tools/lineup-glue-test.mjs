// The start/sit advice and the Streamers list, from Sleeper's answers to what
// the page shows: js/sleeper.js refreshMatchups(), js/matchup.js forecast()
// and js/streamers-ui.js render().
//
//   node tools/lineup-glue-test.mjs        expect: 18 passed, 0 failed
//
// The rules underneath have tests of their own (winprob, lineup, streamers).
// This one covers the wiring: whose points, which players are on the bench,
// who counts as rostered or kicked off. Offline: a made-up league, and Sleeper
// stubbed. Every expectation is worked out from the lines below.
import { state } from '../js/state.js';
import * as sleeper from '../js/sleeper.js';
import { forecast } from '../js/matchup.js';
import { render as renderStreamers } from '../js/streamers-ui.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};

// PHI-DAL is over, BUF-NYJ is live, KC-DEN and SEA-LAR are still to come.
const SOON = '2099-12-20T21:25:00Z', LATER = '2099-12-21T01:20:00Z';
const game = (id, away, home, st, date) => [id, { id, state: st, date, period: st === 'pre' ? 0 : 2, clock: '10:00',
  home: { abbr: home, score: 14 }, away: { abbr: away, score: 10 } }];
const slate = () => new Map([
  game('g1', 'DAL', 'PHI', 'post', '2020-12-20T18:00:00Z'),
  game('g2', 'NYJ', 'BUF', 'in', '2020-12-20T20:00:00Z'),
  game('g3', 'DEN', 'KC', 'pre', LATER),
  game('g4', 'LAR', 'SEA', 'pre', SOON),
]);

// id: [name, position, team, projected points, injury tag]
const PEOPLE = {
  1: ['Played Quarterback', 'QB', 'PHI', 20],
  2: ['Weak Back', 'RB', 'KC', 6],
  3: ['Out Receiver', 'WR', 'SEA', 11, 'Out'],
  4: ['My Kicker', 'K', 'DEN', 8],
  5: ['Bench Back', 'RB', 'SEA', 12],
  6: ['Bench Receiver', 'WR', 'KC', 9],
  7: ['Live Bench Back', 'RB', 'BUF', 30],
  8: ['Healed Reserve', 'RB', 'KC', 25],
  9: ['Taxi Back', 'RB', 'SEA', 24],
  11: ['Their Quarterback', 'QB', 'BUF', 18],
  12: ['Their Back', 'RB', 'DAL', 10],
  13: ['Their Bench Back', 'RB', 'KC', 22],
  14: ['Their Reserve', 'WR', 'SEA', 21, 'IR'],
  15: ['Third Team Bench', 'TE', 'DEN', 19],
  21: ['Free Back', 'RB', 'DEN', 14],
  22: ['Free Live Back', 'RB', 'NYJ', 28],
  23: ['Free Out Back', 'RB', 'KC', 27, 'Out'],
  24: ['Free Kicker', 'K', 'LAR', 7],
};
const SLOTS = ['QB', 'RB', 'FLEX', 'K'];

// A point is a rushing yard here, so a projection is the number in the list.
const rows = new Map(Object.entries(PEOPLE).map(([id, [name, pos, team, pts, injury]]) => [id, {
  stats: { rush_yd: pts }, injury: injury ?? null, pos, name, team, opp: 'X', gameId: `s-${team}` }]));

const MATCHUPS = [
  { roster_id: 3, matchup_id: 2, points: 99, starters: ['0', '0', '0', '0'], players: ['15'], players_points: {} },
  { roster_id: 2, matchup_id: 1, points: 33.3, starters: ['11', '12', '0', '0'], players: ['11', '12', '13', '14'], players_points: { 11: 23.3, 12: 10 } },
  { roster_id: 1, matchup_id: 1, points: 21.5, starters: ['1', '2', '3', '4'], players: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], players_points: { 1: 21.5 } },
];
globalThis.fetch = async () => new Response(JSON.stringify(MATCHUPS));

async function world() {
  state.games = slate();
  state.week = 15; state.seasonType = 2;
  Object.assign(state.projections, { rows, error: null, week: 15, key: 'regular:15', at: Date.now() });
  Object.assign(state.sleeper, {
    leagueId: 'L1', myRosterId: 1, error: null, usersById: new Map(),
    players: Object.fromEntries(Object.entries(PEOPLE).map(([id, [name, pos, team]]) => [id, [name, pos, team]])),
    league: { name: 'Made up', scoring_settings: { rush_yd: 1 }, roster_positions: [...SLOTS, 'BN', 'BN', 'BN', 'IR', 'TAXI'], settings: { reserve_allow_out: 1 } },
    rosters: [
      { roster_id: 1, players: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], starters: ['1', '2', '3', '4'], reserve: ['8'], taxi: ['9'] },
      { roster_id: 2, players: ['11', '12', '13', '14'], starters: ['11', '12'], reserve: ['14'], taxi: null },
      { roster_id: 3, players: ['15'], starters: [], reserve: null, taxi: null },
    ],
  });
  await sleeper.refreshMatchups(15);
}

/* ------------------------------------------------------------- the matchup */

await world();
let fc = forecast();
eq('my total and theirs, each on its own side', [fc.mine.now, fc.theirs.now], [21.5, 33.3]);
eq('my lineup and theirs', [fc.mine.starters.map((s) => s.pid), fc.theirs.starters.map((s) => s.pid)],
  [['1', '2', '3', '4'], ['11', '12', '0', '0']]);
eq('projections under the league\'s own rules', fc.mine.starters.map((s) => s.proj), [20, 6, 11, 8]);
eq('who has kicked off', fc.mine.starters.map((s) => s.started), [true, false, false, false]);

/* ------------------------------------------------------------- the advice */

eq('the starter tagged Out is a hole, and nobody else', fc.holes.map((h) => [h.pid, h.slot, h.why]), [['3', 'FLEX', 'out']]);
// Free to start: 5 (12 pts) and 6 (9). Not 7 (his game is on), 8 (IR) or 9 (taxi).
eq('the best lineup starts both bench players who can still play', fc.best.changes.map((c) => c.pid).sort(), ['5', '6']);
eq('and gains 12 + 9 - 6', fc.best.gain, 15);
eq('no swap offers a locked, IR or taxi player', [...new Set(fc.ss.swaps.map((s) => s.in?.pid ?? s.inPid ?? s.pid))].sort(), ['5', '6']);
eq('the healed player in the IR slot is a trap, due by the first kickoff left',
  fc.traps.map((t) => [t.pid, t.tag, t.locked, t.deadline]), [['8', null, false, Date.parse(SOON)]]);

// The last game is on: still live, but every lineup is locked.
for (const g of state.games.values()) g.state = g.id === 'g2' ? 'in' : 'post';
fc = forecast();
eq('nothing left to kick off gives no advice', [fc.phase, fc.canChange, fc.holes, fc.ss, fc.best, fc.traps],
  ['live', false, [], null, null, []]);
for (const g of state.games.values()) g.state = 'post';
fc = forecast();
eq('a finished week gives no advice', [fc.canChange, fc.holes, fc.ss, fc.best, fc.traps], [false, [], null, null, []]);

/* ----------------------------------------------- no forecast, never a guess */

for (const [what, breakIt] of [
  ['no projections yet', () => { state.projections.rows = null; }],
  ['projections failed', () => { state.projections.rows = null; state.projections.error = 'HTTP 503'; }],
  ['no player list', () => { state.sleeper.players = null; }],
  ['no scoreboard', () => { state.games = new Map(); }],
]) {
  await world();
  breakIt();
  const r = forecast();
  eq(`${what}: a reason and no number`, [!!r.reason, r.result], [true, undefined]);
}

/* ------------------------------------------------------------- Streamers */

await world();
const meta = { textContent: '' };
globalThis.document = { querySelector: (s) => (s === '#pl-meta' ? meta : null) };
state.players = { ...state.players, mode: 'stream', pos: 'all', q: '' };
const host = { innerHTML: '' };
renderStreamers(host);
const listed = () => Object.values(PEOPLE).map((p) => p[0]).filter((n) => host.innerHTML.includes(`pl-c-name">${n}`));
// 21 and 24 are the only free agents who can still play. 13, 14 and 15 sit on
// other teams' benches and IR; 22 has kicked off; 23 is Out.
eq('only free agents who can still play', listed(), ['Free Back', 'Free Kicker']);
eq('and it says who was left out', /left out: 1 tagged out, 1 already kicked off/.test(meta.textContent), true);
eq('the back replaces the Out flex, for his whole projection', /Free Back[\s\S]*?\+14\.0[\s\S]*?FLEX: Out Receiver \(out\)/.test(host.innerHTML), true);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
