// How old the lineup advice's data is, and what the page does about it:
// js/freshness.js, and the outage paths of js/sleeper.js, js/projections.js,
// js/matchup.js and js/streamers-ui.js.
//
//   node tools/freshness-test.mjs        expect: 35 passed, 0 failed
//
// Offline and deterministic: a made-up league, Sleeper stubbed, the clock set.
import * as fr from '../js/freshness.js';
import { state } from '../js/state.js';
import * as sleeper from '../js/sleeper.js';
import * as projections from '../js/projections.js';
import * as matchup from '../js/matchup.js';
import { render as renderStreamers } from '../js/streamers-ui.js';

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
const has = (name, text, re) => eq(`${name}${re.test(text) ? '' : `: ${text}`}`, re.test(text), true);

const MIN = 60000;
const NOON = Date.parse('2026-12-27T17:00:00Z');      // 12:00 PM Eastern
const ONE = NOON + 60 * MIN;                          // the early kickoffs
const utc = (t) => new Date(t).toISOString().slice(11, 16);

/* ------------------------------------------------------------ the rules */

eq('tags are asked for every 10 min on a quiet day', fr.tagsMaxAge([NOON + 300 * MIN], NOON), 10 * MIN);
eq('every 2 min from 100 min before a kickoff', fr.tagsMaxAge([NOON + 100 * MIN], NOON), 2 * MIN);
eq('not yet at 101', fr.tagsMaxAge([NOON + 101 * MIN], NOON), 10 * MIN);
eq('and not for one that has gone by', fr.tagsMaxAge([NOON - MIN], NOON), 10 * MIN);

const all = (t) => ({ tags: t, lineup: t, slate: t, rosters: t });
const keys = (f) => f.old.map((s) => s.key);
eq('everything just read: nothing is old', keys(fr.freshness({ at: all(NOON), kickoffs: [ONE], now: NOON })), []);
eq('5 min: the minute-by-minute polls are old', keys(fr.freshness({ at: all(NOON - 5 * MIN), kickoffs: [ONE], now: NOON })), ['lineup', 'slate']);
eq('7 min near a kickoff: so are the tags', keys(fr.freshness({ at: all(NOON - 7 * MIN), kickoffs: [ONE], now: NOON })), ['tags', 'lineup', 'slate']);
eq('7 min with no kickoff near: they are not', keys(fr.freshness({ at: all(NOON - 7 * MIN), kickoffs: [], now: NOON })), ['lineup', 'slate']);
eq('26 min: all four', keys(fr.freshness({ at: all(NOON - 26 * MIN), kickoffs: [], now: NOON })), ['tags', 'lineup', 'slate', 'rosters']);
eq('one that never arrived is not called old', fr.freshness({ at: { tags: 0, lineup: null, slate: undefined }, now: NOON }), { sources: [], old: [], passed: 0 });

const across = fr.freshness({ at: { slate: ONE - 10 * MIN }, kickoffs: [ONE, ONE, ONE + 200 * MIN], now: ONE + MIN });
eq('kickoffs that went by since the last scoreboard', across.passed, 2);
eq('are said, with the time of the last good read', fr.oldLines(across, utc),
  ['Game clocks and kickoffs are from 17:50', '2 games have reached kickoff since: Sleeper may have locked those players']);
eq('a late kickoff under a fresh scoreboard is ESPN\'s word, not ours',
  fr.freshness({ at: { slate: ONE + MIN }, kickoffs: [ONE], now: ONE + 2 * MIN }).passed, 0);
eq('the header\'s few words', fr.oldBrief(fr.freshness({ at: { tags: NOON - 30 * MIN, lineup: NOON - 9 * MIN, slate: NOON }, now: NOON }), utc),
  'Old data: injury tags 16:30, scores 16:51');
eq('nothing old, nothing said', [fr.oldBrief(fr.freshness({ at: all(NOON), now: NOON }), utc), fr.oldLines(fr.freshness({ at: all(NOON), now: NOON }), utc)], ['', []]);
eq('when each part was read', fr.readAt(fr.freshness({ at: { tags: NOON, slate: NOON - MIN }, now: NOON }), utc), 'Read at: injury tags 17:00, game clocks 16:59. Sleeper\'s tags can run 10 minutes behind.');

/* ----------------------------------------------- the page, through an outage */

let now = NOON;
Date.now = () => now;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
};
const el = { innerHTML: '' };
const meta = { textContent: '' };
globalThis.document = {
  documentElement: { classList: { contains: () => false } }, body: {},
  getElementById: (id) => (id === 'matchup' ? el : null), querySelector: (s) => (s === '#pl-meta' ? meta : null),
  addEventListener() {},
};
const warn = console.warn;
console.warn = () => {};

const PEOPLE = { 1: ['My Quarterback', 'QB', 'PHI', 20], 2: ['My Back', 'RB', 'DAL', 12], 11: ['Their Quarterback', 'QB', 'PHI', 18], 12: ['Their Back', 'RB', 'DAL', 10], 21: ['Free Back', 'RB', 'DAL', 13] };
const projected = Object.entries(PEOPLE).map(([player_id, [name, position, team, pts]]) => ({
  player_id, team, opponent: 'X', game_id: 'g', stats: { rush_yd: pts },
  player: { first_name: name.split(' ')[0], last_name: name.split(' ').slice(1).join(' '), position, team, injury_status: null } }));
const MATCHUPS = [
  { roster_id: 1, matchup_id: 1, points: 0, starters: ['1', '2'], players: ['1', '2'], players_points: {} },
  { roster_id: 2, matchup_id: 1, points: 0, starters: ['11', '12'], players: ['11', '12'], players_points: {} },
];
let down = false;
const asked = [];
globalThis.fetch = async (url) => {
  const what = String(url).includes('/projections/') ? 'projections' : 'matchups';
  asked.push(what);
  if (down) return new Response('no', { status: 503 });
  return new Response(JSON.stringify(what === 'projections' ? projected : MATCHUPS));
};
state.week = 16; state.seasonType = 2;
state.games = new Map([['g1', { id: 'g1', state: 'pre', date: new Date(ONE).toISOString(), home: { abbr: 'PHI' }, away: { abbr: 'DAL' } }]]);
Object.assign(state.sleeper, {
  leagueId: 'L1', myRosterId: 1, usersById: new Map(), myName: 'Me', oppName: 'Them',
  players: Object.fromEntries(Object.entries(PEOPLE).map(([id, p]) => [id, p.slice(0, 3)])),
  league: { name: 'Made up', scoring_settings: { rush_yd: 1 }, roster_positions: ['QB', 'RB', 'BN'], settings: {} },
  rosters: [{ roster_id: 1, players: ['1', '2'], reserve: null }, { roster_id: 2, players: ['11', '12'], reserve: null }],
});
async function poll() {
  await sleeper.pollMatchups(16);
  await projections.ensure(16, 2).catch(() => {});
  matchup.render();
}
const good = () => { state.status.scoreboardAt = now; state.sleeper.rostersAt = now; };

good();
await poll();
has('all read just now: the lineup is ready', el.innerHTML, /✓ Ready/);
eq('and nothing is called old', /Old data/.test(el.innerHTML), false);

// Sleeper stops answering at noon; ESPN and the clock go on.
down = true;
now += 3 * MIN; good();
asked.length = 0;
await poll();
eq('tags are asked for again after 3 min, this near a kickoff', asked, ['matchups', 'projections']);
has('one missed read changes nothing on screen', el.innerHTML, /✓ Ready/);

now += 5 * MIN; good();
await poll();
eq('8 min without an answer: no longer ready', /✓ Ready/.test(el.innerHTML), false);
has('the button says why', el.innerHTML, />⚠ Old data</);
has('so does the header', el.innerHTML, /class="mu-old"[^>]*>⚠ Old data: injury tags [\d:]+ .M, scores [\d:]+ .M</);
has('and the scores stay', el.innerHTML, /mu-pts/);
eq('with the advice under them', [matchup.forecast().canChange, matchup.forecast().best.changes], [true, []]);

state.players = { ...state.players, mode: 'stream', pos: 'all', q: '' };
const host = { innerHTML: '' };
renderStreamers(host);
has('Streamers keeps its list', host.innerHTML, /Free Back/);
has('under a warning', meta.textContent, /^⚠ Injury tags and projections are from .*Check Sleeper before you act/);

// Nothing polls any more (a hung connection): the header still ages by itself.
down = false; good();
await poll();
has('Sleeper answers again: ready', el.innerHTML, /✓ Ready/);
matchup.renderIfAged();
now += 7 * MIN;
matchup.renderIfAged();
has('no poll for 7 min: the header says so with no poll to redraw it', el.innerHTML, />⚠ Old data</);
eq('and Ready is gone', /✓ Ready/.test(el.innerHTML), false);

// The win-chance line is drawn from readings; old totals are not one.
Object.assign(state.games.get('g1'), { state: 'in', period: 2, clock: '10:00' });
const readings = () => Object.values(Object.fromEntries(store)).filter((v) => /^\{"v":\[\[/.test(v)).map((v) => JSON.parse(v).v.length);
good();
await poll();
const before = readings();
down = true;
now += 10 * MIN; good();
await poll();
eq('ten minutes of outage adds nothing to the win-chance line', [before, readings()], [[1], [1]]);

// Another week, or another league, never shows the copy that was kept.
down = true;
await sleeper.pollMatchups(17);
eq('a failed read for another week is an error', state.sleeper.error, 'Sleeper HTTP 503 for /league/L1/matchups/17');
await sleeper.pollMatchups(16);
eq('back on the week it has: shown again', state.sleeper.error, null);
state.sleeper.leagueId = 'L2';
await sleeper.pollMatchups(16);
eq('another league: an error', state.sleeper.error, 'Sleeper HTTP 503 for /league/L2/matchups/16');
state.sleeper.leagueId = 'L1'; state.sleeper.error = null;
await projections.ensure(17, 2).catch(() => {});
eq('last week\'s projections never stand in for this week\'s', [state.projections.rows, matchup.forecast().reason],
  [null, 'No forecast: Sleeper projections HTTP 503']);

console.warn = warn;
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
