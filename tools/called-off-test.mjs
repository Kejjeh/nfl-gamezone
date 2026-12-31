// A game ESPN calls off: canceled or postponed. ESPN files it under `post`
// with `completed` false, exactly where a finished game sits, so everything
// that read the state alone took it as played: its starters looked locked,
// its players could not be picked up, and a bet on it settled 0-0.
//
//   - Called off before kickoff: no game this week. The starter scores
//     nothing and can still be swapped.
//   - Called off after kickoff (Buffalo at Cincinnati, week 17 of 2022: first
//     quarter, 6:12 left): the lineups locked, but no bet settles on it.
//
// Offline: ESPN, Sleeper and the push service are stubbed.
//
//   node tools/called-off-test.mjs                  # worker/src/
//   GZ_WORKER=bundle node tools/called-off-test.mjs # worker/dist/ bundle
import { state } from '../js/state.js';
import * as B from '../js/bets-core.js';
import * as bets from '../js/bets.js';
import * as boxscore from '../js/boxscore.js';
import * as espn from '../js/espn.js';
import * as sleeper from '../js/sleeper.js';
import { forecast, lineupStates } from '../js/matchup.js';
import { render as renderStreamers } from '../js/streamers-ui.js';
import { tipFor } from '../js/injurywatch-ui.js';
import { lineupRows, checkLineup, lockMessage, irTraps, kickoffWindows } from '../worker/src/lineup.js';
import { bestFixes, projectionPool, leagueRosters, hasFixable } from '../worker/src/fix.js';
import { startersByGame } from '../worker/src/calendar.js';
import { buildForecast } from '../worker/src/swing.js';

const mod = await import(process.env.GZ_WORKER === 'bundle'
  ? '../worker/dist/gamezone-push.bundle.js' : '../worker/src/index.js');
const { tick, normalizeGames } = mod;
const worker = mod.default;

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

let passed = 0, failed = 0;
const check = (name, got, want = true) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

// Avoid a stack trace for the two intentionally incomplete summaries.
async function missingBox(fn) {
  const { log, warn } = console;
  console.log = (...args) => { if (!args.some((v) => String(v).includes('missing replay box score'))) log(...args); };
  console.warn = (...args) => { if (!args.some((v) => String(v).includes('missing replay box score'))) warn(...args); };
  try { await fn(); } finally { console.log = log; console.warn = warn; }
}

/* ---------------------------------------------------- ESPN's own payload */

// The first is ESPN's answer for Buffalo at Cincinnati, read live on
// 2026-12-25. The postponed one is assumed to look the same: ESPN has served
// none since. The rule goes by the name, so its `state` does not matter.
const CANCELED_LIVE = { clock: 372, displayClock: '6:12', period: 1, type: { id: '5', name: 'STATUS_CANCELED', state: 'post', completed: false, description: 'Canceled', detail: 'Canceled', shortDetail: 'Canceled' } };
const CANCELED = { clock: 0, displayClock: '0:00', period: 0, type: { ...CANCELED_LIVE.type } };
const POSTPONED = { clock: 0, displayClock: '0:00', period: 0, type: { id: '6', name: 'STATUS_POSTPONED', state: 'post', completed: false, detail: 'Postponed', shortDetail: 'Postponed' } };
const FINAL = { clock: 0, displayClock: '0:00', period: 4, type: { id: '3', name: 'STATUS_FINAL', state: 'post', completed: true, detail: 'Final', shortDetail: 'Final' } };
const LIVE = { clock: 600, displayClock: '10:00', period: 2, type: { id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false } };
const PRE = { clock: 0, displayClock: '0:00', period: 0, type: { id: '1', name: 'STATUS_SCHEDULED', state: 'pre', completed: false } };

const SOON = '2099-12-20T21:25:00Z', LATER = '2099-12-21T01:20:00Z', PAST = '2020-12-20T18:00:00Z';
const event = (id, away, home, status, date, [as, hs] = [0, 0]) => ({ id, date, status, competitions: [{ competitors: [
  { homeAway: 'home', team: { id: `${id}h`, abbreviation: home }, score: String(hs) },
  { homeAway: 'away', team: { id: `${id}a`, abbreviation: away }, score: String(as) }] }] });

const page = async (events) => {
  globalThis.fetch = async () => Response.json({ events, week: { number: 15 } });
  const { games } = await espn.fetchScoreboard({});
  return new Map(games.map((g) => [g.id, g]));
};
const flags = (g) => [g.calledOff, g.noResult];
const WANT = { CANCELED: [true, true], POSTPONED: [true, true], CANCELED_LIVE: [false, true], FINAL: [false, false], LIVE: [false, false], PRE: [false, false] };
for (const [name, status] of Object.entries({ CANCELED, POSTPONED, CANCELED_LIVE, FINAL, LIVE, PRE })) {
  const evs = [event('g', 'DEN', 'KC', status, SOON)];
  check(`page reads ${name}: [called off before kickoff, no result]`, flags((await page(evs)).get('g')), WANT[name]);
  check(`Worker reads ${name} the same`, flags(normalizeGames({ events: evs })[0]), WANT[name]);
}

/* ---------------------------- scoreboard polls with the Bets tab closed */
{
  // Boot the page on Leaders. Push is ready before the first scoreboard.
  const el = { dataset: {}, classList: { toggle() {}, contains: () => false }, style: { removeProperty() {} },
    addEventListener() {}, setAttribute() {}, focus() {}, replaceChildren() {}, append() {}, prepend() {} };
  globalThis.document = { ...el, documentElement: el, body: el, querySelector: () => el, querySelectorAll: () => [],
    getElementById: (id) => id === 'matchup' ? null : el, createElement: () => el, createDocumentFragment: () => el };
  globalThis.location = new URL('https://page.test/');
  globalThis.window = { ...el, navigator, isSecureContext: true, matchMedia: () => el };
  navigator.serviceWorker = { addEventListener() {}, register: async () => ({
    pushManager: { getSubscription: async () => ({ endpoint: 'https://fake.push.test/page' }) },
  }) };
  const board = Promise.withResolvers(), sent = [];
  let second = PRE;
  globalThis.fetch = async (url, init) => {
    if (url === './push-config.json') return Response.json({ api: 'https://w', vapidPublicKey: 'test' });
    if (url === 'https://w/bets') { sent.push(JSON.parse(init.body).bets); return Response.json({ ok: true }); }
    if (!url.includes('/scoreboard')) return new Promise(() => {}); // leave unrelated feeds waiting
    await board.promise;
    return Response.json({ week: { number: 15 }, events: [
      event('a', 'DEN', 'KC', POSTPONED, PAST), event('b', 'SEA', 'LAR', second, SOON)] });
  };
  for (const teamAbbr of ['KC', 'SEA']) bets.add({ legs: [{ market: 'moneyline', teamAbbr }] });
  await import('../js/main.js');
  await new Promise(setImmediate);
  board.resolve();
  await new Promise(setImmediate);
  second = CANCELED;
  const poller = window.gz.pollers.scoreboard;
  poller.kick();
  await new Promise(setImmediate);
  poller.stop();
  check('page: both scoreboard polls ran on Leaders', [poller.failures, state.panel.tab, state.games.get('b')?.noResult], [0, 'leaders', true]);

  state.games = await page([event('wk2', 'KC', 'SEA', FINAL, LATER, [31, 7])]);
  bets.load(); // as on a fresh visit, before the first look at Bets
  check('page: neither initial nor later cancellation freezes on next week',
    bets.allStatuses().map(({ bet, status }) => [status.state, !!bet.settled]), [['open', false], ['open', false]]);
  check('page: the first sync protects the postponed bet', sent[0] && bets.statusFor(sent[0][0]).state, 'open');
  check('page: a later cancellation reaches the sender too', sent.length && sent.at(-1).map((b) => bets.statusFor(b).state), ['open', 'open']);
  state.bets = [];
}

/* --------------------------------------------------------- the bets */
{
  const player = { id: 'l1', market: 'rec_yds', line: 49.5, athleteId: '77', team: 'KC' };
  const legs = {
    'player over': player, 'player under': { ...player, side: 'under' },
    'game total under': { id: 'l1', market: 'game_total', line: 40.5, side: 'under', team: 'KC' },
    'team total over': { id: 'l1', market: 'team_total', line: 20.5, teamAbbr: 'KC' },
    moneyline: { id: 'l1', market: 'moneyline', teamAbbr: 'KC' },
    spread: { id: 'l1', market: 'spread', line: 3.5, teamAbbr: 'KC' },
  };
  const read = async (leg, status, score) => {
    const g = (await page([event('g', 'DEN', 'KC', status, PAST, score)])).get('g');
    const b = { id: 'b', stake: 10, odds: 100, legs: [leg] };
    const s = B.betStatus(b, { statsFor: () => null, boxFor: () => 'final', gameFor: () => g });
    return [s.state, s.legs[0].prog.state, s.legs[0].prog.detail, B.freezable(b, s)];
  };
  for (const [name, leg] of Object.entries(legs)) {
    check(`bet on a game called off, ${name}: not settled`, await read(leg, POSTPONED), ['open', 'pending', 'game called off', false]);
  }
  check('nor on one stopped in the first quarter', await read(legs.moneyline, CANCELED_LIVE, [3, 7]), ['open', 'pending', 'game called off', false]);
  // Moved to later in the week as a second event, listed after the first.
  const slip = { id: 'b', stake: 10, odds: 100, legs: [legs.moneyline] };
  const leg1 = () => bets.allStatuses()[0].status.legs[0].prog.state;
  const replay = async (status, score, first = POSTPONED) => {
    state.games = await page([event('g', 'DEN', 'KC', first, PAST), event('new', 'DEN', 'KC', status, LATER, score)]);
    state.bets = [structuredClone(slip)];
    return leg1();
  };
  check('page: a bet follows the game to its new day and settles there', [await replay(PRE), await replay(FINAL, [24, 10])], ['pending', 'lost']);
  check('page: also when it was stopped after kickoff', await replay(FINAL, [24, 10], CANCELED_LIVE), 'lost');
  // A player can have a line in both boxes. Read them in each order.
  const stopped = event('off', 'DEN', 'KC', CANCELED_LIVE, PAST);
  const moved = event('new', 'DEN', 'KC', FINAL, LATER);
  const readBoxes = async (...ids) => {
    globalThis.fetch = async (url) => Response.json({ drives: { current: { plays: [{ text: 'Pass complete' }] } },
      header: { competitions: [{ competitors: [{ team: { id: 'h', abbreviation: 'KC' } }] }] },
      boxscore: { players: [{ team: { id: 'h', abbreviation: 'KC' }, statistics: [
      { name: 'receiving', keys: ['receivingYards'], athletes: [{ athlete: { id: '77' }, stats: [url.endsWith('event=new') ? '60' : '5'] }] },
    ] }] } });
    for (const id of ids) await boxscore.refresh([id]);
  };
  const result = () => {
    const { bet, status } = bets.allStatuses()[0];
    return [status.state, status.legs[0].prog.current, !!bet.settled];
  };
  for (const events of [[moved, stopped], [stopped, moved]]) {
    state.bets = [{ ...slip, legs: [{ ...player }] }];
    state.games = await page(events);
    state.boxscores.clear();
    await readBoxes(...state.games.keys());
    check(`page: ${events[0].id} first, freeze on the replay's 60 yards`, result(), ['won', 60, true]);
  }
  state.bets = [{ ...slip, legs: [{ ...player }] }];
  state.games = await page([stopped]);
  state.boxscores.clear();
  await readBoxes('off');
  check('page: the stopped game alone has no result', result(), ['open', null, false]);
  state.games = await page([stopped, moved]);
  check('page: no replay box yet, no yards and no result', result(), ['open', null, false]);
  await readBoxes('new');
  check('page: the replay was listed after the stop', result(), ['won', 60, true]);

  state.bets = [{ ...slip, legs: [{ ...player }] }];
  state.boxscores.clear(); state.playerStats.clear();
  globalThis.fetch = async () => Response.json({});
  await missingBox(() => boxscore.refresh(['new']));
  check('page: a replay summary with no box cannot freeze a zero', result(), ['open', null, false]);

  // The replay is already scheduled on the first read, but the page closes
  // before it finishes. That does not make a later game its replacement.
  state.bets = [{ ...slip, legs: [{ ...player }] }];
  state.boxscores.clear(); state.playerStats.clear();
  state.games = await page([stopped, event('new', 'DEN', 'KC', PRE, SOON)]);
  check('page: a scheduled replay is pending', leg1(), 'pending');
  state.games = await page([event('wk2', 'KC', 'HOU', FINAL, LATER, [31, 7])]);
  await readBoxes('wk2');
  check('page: missing the replay does not settle on next week', result(), ['open', null, false]);

  // Next week the same team wins another game.
  for (const [name, status] of Object.entries({ POSTPONED, CANCELED_LIVE })) {
    for (const [what, leg] of Object.entries(legs)) {
      state.bets = [{ ...slip, legs: [structuredClone(leg)] }];
      state.playerStats = new Map(); state.boxscores = new Map();
      state.games = await page([event('g', 'DEN', 'KC', status, PAST)]);
      const then = leg1();
      state.games = await page([event('wk2', 'KC', 'HOU', FINAL, LATER, [31, 7])]);
      state.playerStats = new Map([['77', { eventId: 'wk2', cats: { receiving: { receivingYards: '80' } } }]]);
      state.boxscores = new Map([['wk2', { final: true }]]);
      check(`page: ${name}, ${what}: next week's game does not settle it`, [then, leg1(), !!state.bets[0].settled], ['pending', 'unknown', false]);
    }
  }
  state.playerStats = new Map(); state.boxscores = new Map(); state.bets = [];
  check('a finished game still settles', await read(legs.moneyline, FINAL, [3, 7]), ['won', 'won', 'won outright', true]);
}

/* ------------------------------------------------ the page's lineup advice */

// id: [name, position, team, projected points, injury tag]
const PEOPLE = {
  1: ['My Quarterback', 'QB', 'PHI', 20],
  2: ['Stranded Back', 'RB', 'KC', 15],             // his game is called off
  3: ['Bench Back', 'RB', 'SEA', 8],
  4: ['Stranded Bench Back', 'RB', 'DEN', 30],      // so is his
  5: ['Healed Reserve', 'RB', 'KC', 12],            // IR slot, no tag
  6: ['Their Quarterback', 'QB', 'BUF', 18],
  7: ['Free Stranded Back', 'RB', 'KC', 25],
  8: ['Free Back', 'RB', 'LAR', 9],
};
const rows = new Map(Object.entries(PEOPLE).map(([id, [name, pos, team, pts, injury]]) => [id, {
  stats: { rush_yd: pts }, injury: injury ?? null, pos, name, team, opp: 'X', gameId: `s-${team}` }]));
const SLOTS = ['QB', 'RB'];
const MATCHUPS = [
  { roster_id: 1, matchup_id: 1, points: 0, starters: ['1', '2'], players: ['1', '2', '3', '4', '5'], players_points: {} },
  { roster_id: 2, matchup_id: 1, points: 5, starters: ['6', '0'], players: ['6'], players_points: { 6: 5 } },
];
async function world(status, extra = []) {
  const games = await page([
    event('off', 'DEN', 'KC', status, PAST),
    event('g2', 'NYJ', 'BUF', LIVE, PAST),
    event('g3', 'DAL', 'PHI', PRE, LATER),
    event('g4', 'LAR', 'SEA', PRE, SOON), ...extra]);
  globalThis.fetch = async () => Response.json(MATCHUPS);
  state.games = games; state.week = 15; state.seasonType = 2;
  Object.assign(state.projections, { rows, error: null, week: 15, key: 'regular:15', at: Date.now() });
  Object.assign(state.sleeper, {
    leagueId: 'L1', myRosterId: 1, error: null, usersById: new Map(),
    players: Object.fromEntries(Object.entries(PEOPLE).map(([id, [name, pos, team]]) => [id, [name, pos, team]])),
    league: { name: 'Made up', scoring_settings: { rush_yd: 1 }, roster_positions: [...SLOTS, 'BN', 'BN', 'IR'], settings: { reserve_allow_out: 1 } },
    rosters: [
      { roster_id: 1, players: ['1', '2', '3', '4', '5'], starters: ['1', '2'], reserve: ['5'], taxi: null },
      { roster_id: 2, players: ['6'], starters: ['6'], reserve: null, taxi: null },
    ],
  });
  await sleeper.refreshMatchups(15);
}
const advice = () => {
  const f = forecast();
  return { hole: f.holes.map((h) => [h.pid, h.why]), best: f.best.changes.map((c) => c.pid), trap: f.traps.map((t) => t.locked) };
};
const meta = { textContent: '' };
globalThis.document = { querySelector: (s) => (s === '#pl-meta' ? meta : null) };
state.players = { ...state.players, mode: 'stream', pos: 'all', q: '' };
const streamed = () => {
  const host = { innerHTML: '' };
  renderStreamers(host);
  return Object.values(PEOPLE).map((p) => p[0]).filter((n) => host.innerHTML.includes(`pl-c-name">${n}`));
};
const ruledOut = { pid: '2', side: 'mine', starter: true, from: 'Questionable', to: 'Out' };

for (const [name, status] of Object.entries({ POSTPONED, CANCELED })) {
  await world(status);
  check(`${name}: he is a hole, the bench back who plays fills it, the IR slot can still be fixed`,
    advice(), { hole: [['2', 'no-game']], best: ['3'], trap: [false] });
  check(`${name}: counted as no game, not as done`, lineupStates(['1', '2']), { pre: 1, live: 0, done: 0, unknown: 1 });
  check(`${name}: Streamers offers the back who plays, not one from the same game`, streamed(), ['Free Back']);
  check(`${name}: and does not call that one kicked off`, /already kicked off/.test(meta.textContent), false);
  check(`${name}: an injury tip does not take his game as started`, tipFor(ruledOut), 'swap him out before his kickoff');
}
await world(POSTPONED, [event('new', 'DEN', 'KC', PRE, LATER)]);
check('moved to later in the week, both on the scoreboard: the new game counts',
  [advice().hole, lineupStates(['2'])], [[], { pre: 1, live: 0, done: 0, unknown: 0 }]);
await world(CANCELED_LIVE);
check('stopped after kickoff: he is locked, as he was', [advice().hole, advice().trap], [[], [true]]);

/* ------------------------------------------------------ the Worker's rules */
{
  const wire = (pid, last, pos, team, yd, tag = null) => ({ player_id: pid, team, opponent: 'X', game_id: `gm-${team}`, stats: { rush_yd: yd },
    player: { first_name: 'A', last_name: last, position: pos, team, injury_status: tag } });
  const PROJ = [wire('qb', 'Quarter', 'QB', 'PHI', 20), wire('rb', 'Stranded', 'RB', 'KC', 15), wire('b1', 'Bench', 'RB', 'SEA', 8),
    wire('b2', 'Stuck', 'RB', 'DEN', 30), wire('ir', 'Healed', 'RB', 'KC', 12), wire('fa', 'Free', 'RB', 'LAR', 5)];
  const starters = ['qb', 'rb'];
  const read = (status, extra = []) => normalizeGames({ events: [event('off', 'DEN', 'KC', status, SOON),
    event('g3', 'DAL', 'PHI', PRE, LATER), event('g4', 'LAR', 'SEA', PRE, SOON), ...extra] });
  const pool = projectionPool(PROJ);
  const wireRows = lineupRows(PROJ, new Set([...starters, 'ir']));
  const rosters = leagueRosters([{ roster_id: 1, players: ['qb', 'rb', 'b1', 'b2', 'ir'], starters, reserve: ['ir'], taxi: null }], 1);

  const games = read(POSTPONED);
  const { issues, checked } = checkLineup({ starters, rows: wireRows, games, window: null });
  check('reminder: he is named', [issues.map((i) => [i.pid, i.kind]), checked], [[['rb', 'called off']], 1]);
  check('reminder: in words', lockMessage(issues, 45)?.body, 'A Stranded (game called off). Kickoff in 45 min.');
  check('reminder: a swap can be offered', hasFixable(issues));
  const fix = bestFixes({ issues, starters, slots: SLOTS, scoring: { rush_yd: 1 }, pool, rosters, games });
  check('reminder: from a game that is on', [fix.reason, JSON.stringify(fix.fixes).includes('Bench'), JSON.stringify(fix.fixes).includes('Stuck')], [null, true, false]);
  check('IR slot: he can still be moved', irTraps({ reserve: ['ir'], rows: wireRows, allowed: ['IR'], games }).map((t) => t.locked), [false]);
  check('no reminder window for a game that will not start', kickoffWindows(games.filter((g) => g.id !== 'g4')).map((w) => w.games), [['g3']]);
  const cal = startersByGame({ starters, pool, games });
  check('calendar: no event for it, and he is listed', [cal.events.map((e) => e.game.id), cal.noGame], [['g3'], ['A Stranded']]);
  const chance = (mine, on = games) => buildForecast({ mine: { starters: mine, points: 0 }, theirs: { starters: ['fa', '0'], points: 0 }, scoring: { rush_yd: 1 },
    rows: Object.fromEntries(['qb', 'rb', 'fa'].map((id) => [id, pool.get(id)])), games: on }).result;
  check('win chance: he counts as an empty slot', [chance(starters).p, Number.isFinite(chance(starters).p)], [chance(['qb', '0']).p, true]);

  const moved = read(POSTPONED, [event('new', 'DEN', 'KC', PRE, LATER)]);
  check('moved to later in the week: no reminder', checkLineup({ starters, rows: wireRows, games: moved, window: null }), { issues: [], checked: 2 });
  check('and he counts in the win chance again', chance(starters, moved).p > chance(['qb', '0'], moved).p);
  check('and the calendar shows the new kickoff', startersByGame({ starters, pool, games: moved }).noGame, []);
  const stopped = read(CANCELED_LIVE);
  check('stopped after kickoff: locked, so nothing to say', checkLineup({ starters, rows: wireRows, games: stopped, window: null }), { issues: [], checked: 1 });
}

/* --------------------------------------------------- the Worker's minute */
{
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const m = new Map();
  const env = {
    VAPID_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
    VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
    VAPID_SUBJECT: 'mailto:test@example.com', SIGNUP_CODE: 'a-test-sign-up-code',
    GZ: { get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => m.delete(k),
      list: async ({ prefix = '' } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) },
  };
  let reads = 0, pushes = 0;
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) return Response.json({ events: [event('off', 'DEN', 'KC', POSTPONED, '2026-12-20T18:00:00Z'), event('on', 'NYG', 'DAL', LIVE, '2026-12-20T18:00:00Z')] });
    if (u.endsWith('event=off')) { reads += 1; return Response.json({ boxscore: { players: [] } }); }
    if (u.includes('/summary')) return Response.json({ boxscore: { players: [] } });
    if (u.startsWith('https://fake.push.test/')) { pushes += 1; return new Response('', { status: 201 }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  const bet = { id: 'b1', stake: 10, odds: 100, legs: [{ id: 'l1', market: 'rec_yds', line: 49.5, side: 'under', athleteId: '77', team: 'KC', playerName: 'Test Receiver' }] };
  await worker.fetch(new Request('https://w/subscribe', { method: 'POST',
    body: JSON.stringify({ code: 'a-test-sign-up-code', subscription: { endpoint: 'https://fake.push.test/1' }, bets: [bet] }) }), env);
  const at = Date.parse('2026-12-20T21:07:00Z');
  const first = await tick(env, at);
  await tick(env, at + 60000);
  check('the Worker looks at the slate, asks for no box score of a game called off, and sends nothing',
    [first.skipped ?? null, reads, pushes], [null, 0, 0]);
  // Next week the same player goes past his line in another game.
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) return Response.json({ events: [event('wk2', 'KC', 'HOU', week2, '2026-12-27T18:00:00Z')] });
    if (u.includes('/summary')) return Response.json({ boxscore: { players: [{ team: { abbreviation: 'KC' }, statistics: [{ name: 'receiving', keys: ['receivingYards'], athletes: [{ athlete: { id: '77' }, stats: [String(yds)] }] }] }] } });
    if (u.startsWith('https://fake.push.test/')) { pushes += 1; return new Response('', { status: 201 }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  let week2 = LIVE, yds = 10;
  const later = Date.parse('2026-12-27T21:07:00Z');
  await tick(env, later);
  yds = 60;
  await tick(env, later + 60000);
  check('and next week the Worker sends nothing about it from the player\'s next game', pushes, 0);

  // The page missed the postponement. Its first sync is a week late.
  const saved = new Map(m);
  const sync = (bets) => worker.fetch(new Request('https://w/bets', { method: 'POST',
    body: JSON.stringify({ endpoint: 'https://fake.push.test/1', bets }) }), env);
  check('Worker accepts the returning page bets', (await sync([bet])).status, 200);
  yds = 10;
  await tick(env, later + 120000);
  yds = 60;
  await tick(env, later + 180000);
  check('Worker: an untied copy cannot trigger a push from next week', pushes, 0);
  // Registering the same endpoint again also sends the page's copy.
  for (const [key, value] of saved) m.set(key, value);
  await worker.fetch(new Request('https://w/subscribe', { method: 'POST',
    body: JSON.stringify({ subscription: { endpoint: 'https://fake.push.test/1' }, bets: [bet] }) }), env);
  yds = 10;
  await tick(env, later + 240000);
  yds = 60;
  const again = await tick(env, later + 300000);
  check('Worker: renewing the subscription keeps the tie', !!again.results[0].push, false);

  // A different bet can use the same leg id and must still alert.
  await sync([{ ...bet, id: 'next' }]);
  yds = 10;
  await tick(env, later + 360000);
  yds = 60;
  const normal = await tick(env, later + 420000);
  check('Worker: the new bet alone alerts', normal.results[0].body, 'Test Receiver busted · 60 / 49.5 yds');
}

/* ------------------------------------ the Worker, a moved game's last read */
{
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const m = new Map();
  const env = {
    VAPID_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
    VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
    VAPID_SUBJECT: 'mailto:test@example.com', SIGNUP_CODE: 'a-test-sign-up-code',
    GZ: { get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => m.delete(k),
      list: async ({ prefix = '' } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) },
  };
  let now = LIVE, yds = 40, finalReads = 0;
  const pushes = [];
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) return Response.json({ events: [event('off', 'DEN', 'KC', POSTPONED, PAST), event('new', 'DEN', 'KC', now, PAST), event('on', 'NYG', 'DAL', LIVE, PAST)] });
    if (u.endsWith('event=new')) {
      if (now === FINAL) finalReads += 1;
      return Response.json({ boxscore: { players: [{ team: { abbreviation: 'KC' }, statistics: [{ name: 'receiving', keys: ['receivingYards'], athletes: [{ athlete: { id: '77' }, stats: [String(yds)] }] }] }] } });
    }
    if (u.includes('/summary')) return Response.json({ boxscore: { players: [] } });
    if (u.startsWith('https://fake.push.test/')) { pushes.push(u); return new Response('', { status: 201 }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  const bet = { id: 'b1', stake: 10, odds: 100, legs: [{ id: 'l1', market: 'rec_yds', line: 49.5, athleteId: '77', team: 'KC', playerName: 'Test Receiver' }] };
  await worker.fetch(new Request('https://w/subscribe', { method: 'POST',
    body: JSON.stringify({ code: 'a-test-sign-up-code', subscription: { endpoint: 'https://fake.push.test/1' }, bets: [bet] }) }), env);
  const at = Date.parse('2026-12-20T21:07:00Z');
  await tick(env, at);
  now = FINAL; yds = 55;
  await tick(env, at + 60000);
  await tick(env, at + 120000);
  check('the Worker reads the moved game once after it ends and sends the result', [finalReads, pushes.length], [1, 1]);

  // The page may already have seen the stop before the replay was announced.
  const tied = { ...bet, legs: [{ ...bet.legs[0], eventId: 'off' }] };
  await worker.fetch(new Request('https://w/subscribe', { method: 'POST',
    body: JSON.stringify({ code: 'a-test-sign-up-code', subscription: { endpoint: 'https://fake.push.test/2' }, bets: [tied] }) }), env);
  await worker.fetch(new Request('https://w/subscribe', { method: 'POST',
    body: JSON.stringify({ code: 'a-test-sign-up-code', subscription: { endpoint: 'https://fake.push.test/3' }, bets: [bet] }) }), env);
  now = LIVE; yds = 40;
  await tick(env, at + 180000);
  now = FINAL; yds = 55;
  const answered = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).endsWith('event=new') ? Response.json({}) : answered(url);
  await missingBox(() => tick(env, at + 240000));
  check('Worker: an empty replay summary never busts a leg', pushes.length, 1);
  globalThis.fetch = answered;
  const retried = await tick(env, at + 300000);
  check('Worker: a prior tie still allows the co-listed replay to alert',
    retried.results.some((r) => r.body === 'Test Receiver hit · 55 / 49.5 yds') && pushes.includes('https://fake.push.test/2'));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
