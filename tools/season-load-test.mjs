// Loading the season when Sleeper does not answer, and which week the season
// is really on: js/season.js, js/ros-ui.js fromWeek(), and the hourly reload.
//
//   node tools/season-load-test.mjs        expect: 39 passed, 0 failed
//
// Offline: Sleeper is stubbed and nothing is kept in localStorage.
import { state } from '../js/state.js';
import * as season from '../js/season.js';
import * as ros from '../js/ros-ui.js';
import { ensureLoaded, onRostersChange, render as drawPlayers } from '../js/players.js';
import { render as renderFaab } from '../js/faab-ui.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
const el = { '#pl-table': { innerHTML: '' }, '#pl-meta': { textContent: '' }, '#btn-view-badge': { hidden: true, textContent: '' } };
globalThis.document = { querySelector: (q) => el[q] || null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
console.warn = () => {};
const error = console.error;
console.error = () => {};

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
let now = Date.parse('2026-10-14T15:00:00Z');
Date.now = () => now;
const MIN = 60000;

/* ------------------------------------------------ Sleeper's own week */

const nfl = (week, display_week, season_type = 'regular', yr = '2026') => ({ week, display_week, season_type, season: yr });
const read = (st) => { try { return season.readNflState(st); } catch (e) { return e.message; } };
eq('mid-season: Tuesday, the next week has no results yet', read(nfl(6, 5)), { week: 6, display: 5 });
eq('August', read(nfl(2, 2, 'pre')), { week: 1, display: 1 });
eq('the NFL playoffs start again at 1: the season is over, not one week old', read(nfl(1, 1, 'post')), { week: 19, display: 18 });
eq('February', read(nfl(0, 0, 'off')), { week: 19, display: 18 });
eq('next season\'s August: this one is over', read(nfl(1, 1, 'pre', '2027')), { week: 19, display: 18 });
eq('no week is an error, not week 1', read({ season_type: 'regular' }), 'Sleeper did not say which week it is');

/* ------------------------------------------------ loading */

const down = new Set(['state']);
let asked = [];
let sleeperSays = nfl(6, 5);
let yards = 100;
const claimWeeks = [];
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };
globalThis.fetch = async (url) => {
  const u = String(url);
  const claims = /\/transactions\/(\d+)/.exec(u);
  if (claims) { claimWeeks.push(Number(claims[1])); return new Response('[]'); }
  if (/projections|schedule|trending/.test(u)) return new Response('no', { status: 503 });
  const what = u.includes('/state/nfl') ? 'state' : Number(/\/2026\/(\d+)/.exec(u)?.[1]);
  asked.push(what);
  if (down.has(what)) return new Response('down', { status: 503 });
  // He scores 10 x the week, as rushing yards at a tenth of a point.
  return new Response(JSON.stringify(what === 'state' ? sleeperSays : { 1: { rush_yd: yards * what }, 2: { rush_yd: 2 * yards * what } }));
};
const s = state.season;
const load = async () => { asked = []; await ensureLoaded(); };

onRostersChange(); await settle();
eq('the first roster poll does not start the first load: the feed goes first', asked, []);

// The FAAB view needs the week too.
const faabHost = { innerHTML: '' };
Object.assign(state.sleeper, { leagueId: 'L1', league: { name: 'Made up', settings: { waiver_type: 2, waiver_budget: 100 } }, rosters: [] });
state.players.mode = 'faab';
renderFaab(faabHost); await settle();
renderFaab(faabHost); renderFaab(faabHost); await settle();
eq('FAAB with no week: says why, and does not ask at every redraw', [asked, /Sleeper HTTP 503 for \/state/.test(faabHost.innerHTML)], [['state'], true]);
state.players.mode = 'table';
Object.assign(state.sleeper, { leagueId: null, league: null, rosters: null });

await load();
eq('Sleeper down at the start: an error, never "the season is week 1"', [s.loaded, s.error, [...s.weeks.keys()]],
  [false, 'Sleeper HTTP 503 for /state/nfl', []]);

down.clear(); [1, 2, 3, 4, 5].forEach((w) => down.add(w));
await load();
eq('not one week answers: an error, never an empty season', [s.loaded, s.error], [false, "Sleeper's weekly stats did not answer"]);

down.clear(); down.add(3);
asked = []; onRostersChange(); await settle();
eq('the roster poll tries a failed start again', [asked[0], s.loaded], ['state', true]);
eq('it answers: no reload needed', [s.loaded, s.error, s.through, s.nflWeek], [true, null, 5, 6]);
eq('the table says which week is not in it', /week 3 did not load and is not counted/.test(el['#pl-meta'].textContent), true);
eq('the week that failed is named, the others count', [s.missing, [...s.weeks.keys()].sort()], [[3], [1, 2, 4, 5]]);

now += 9 * MIN; await load();
eq('not hammered', asked, []);
down.clear(); down.add(5);
now += 2 * MIN; await load();
eq('ten minutes on the missing week is read', [s.missing, s.weeks.get(3)[1]], [[], 30]);
eq('and one that now fails keeps its copy, and says so', [s.weeks.get(5)[1], s.kept, /week 5 could not be read again/.test(el['#pl-meta'].textContent)], [50, [5], true]);
eq('read after the week was over, it still counts as finished', season.completedWeeks(s), [1, 2, 3, 4, 5]);
down.clear();
now += 11 * MIN; await load();
eq('ten minutes on it is read again', [asked.includes(5), s.kept], [true, []]);

now += 59 * MIN; await load();
eq('a whole season is left alone for an hour', asked, []);
down.add('state');
now += 2 * MIN; await load();
eq('then read again; without Sleeper\'s week the last answer stands', [asked[0], s.loaded, s.through, s.nflWeek], ['state', true, 5, 6]);

// Sunday afternoon, week 6 half played; then Tuesday, and week 6 does not load.
down.clear(); sleeperSays = nfl(6, 6); yards = 50;
now += 61 * MIN; await load();
eq('Sunday: week 6 is on screen and not finished', [s.weeks.get(6)[1], season.completedWeeks(s)], [30, [1, 2, 3, 4, 5]]);
sleeperSays = nfl(7, 6); yards = 100; down.add(6);
now += 61 * MIN; await load();
eq('Tuesday, no answer: Sunday\'s copy is shown and never read as final', [s.weeks.get(6)[1], s.kept, season.completedWeeks(s)], [30, [6], [1, 2, 3, 4, 5]]);
now += 11 * MIN; await load();
eq('nor after a second failure', season.completedWeeks(s), [1, 2, 3, 4, 5]);
down.clear();
now += 11 * MIN; await load();
eq('until it is read again', [s.weeks.get(6)[1], season.completedWeeks(s)], [60, [1, 2, 3, 4, 5, 6]]);

// Points scored under one league's rules are never kept for another's.
state.sleeper.league = { scoring_settings: { rush_yd: 0.2 } };
down.add(6);
await season.loadSeason();
eq('other rules, and a week that fails: missing, not the old points', [s.missing, s.weeks.has(6), s.weeks.get(5)[1]], [[6], false, 100]);
down.clear(); state.sleeper.league = null; sleeperSays = nfl(6, 5);
await season.loadSeason();

/* ------------------------------------------------ the rest of the season */

const league = { scoring_settings: { rush_yd: 0.1 }, settings: { playoff_week_start: 15, playoff_teams: 6, playoff_round_type: 0 } };
Object.assign(state.sleeper, { leagueId: 'L1', league });
const slate = (st) => { state.games = new Map([['g', { id: 'g', state: st }]]); };
const at = (o) => { Object.assign(state, { weekOverride: null, ...o }); return ros.fromWeek(); };

slate('pre');
eq('before Thursday: this week counts', at({ week: 6 }), 6);
state.season.nflWeek = 6; slate('post');
eq('Tuesday, the page still on last week: the next one', at({ week: 5 }), 6);
eq('looking back at week 2 changes nothing', at({ week: 2, weekOverride: 2 }), 6);
eq('nor does looking ahead to week 9', at({ week: 9, weekOverride: 9 }), 6);
slate('in');
eq('Thursday, kicked off: from next week', at({ week: 6 }), 7);
slate('post');
eq('and that is remembered on another week', at({ week: 2, weekOverride: 2 }), 7);
state.season.nflWeek = 0;
eq('a pinned week before Sleeper has said: unknown', at({ week: 2, weekOverride: 2 }), null);
eq('so the values wait', ros.values({ fetch: false }).status, 'loading');

state.season.nflWeek = 17; slate('in');
eq('the final is on: the league is not over', [at({ week: 17 }), ros.leagueOver()], [18, false]);
state.season.nflWeek = 18;
eq('the week after, it is', ros.leagueOver(), true);

// Your back scores half what a free one does: an alert, until the league is over.
Object.assign(state.sleeper, {
  myRosterId: 1, players: { 1: ['My Back', 'RB', 'PHI'], 2: ['Free Back', 'RB', 'DAL'] }, myLineup: ['1'],
  rosters: [{ roster_id: 1, owner_id: 'u', players: ['1'], starters: ['1'] }],
});
league.roster_positions = ['RB', 'BN'];
s.rulesTag = season.rulesTag();
const badge = () => { drawPlayers(); return [el['#btn-view-badge'].hidden, el['#btn-view-badge'].textContent]; };
const playoffs = league.settings;
league.settings = {};                        // no playoff weeks set: nobody can say it is over
eq('a better free back: one alert', badge(), [false, '1']);
league.settings = playoffs;
eq('after the league\'s final: none', badge()[0], true);
await settle();

// January: Sleeper's week reads as 19, and there is no week 19 to ask for.
sleeperSays = nfl(1, 1, 'post');
now += 2 * MIN;
league.settings = { ...playoffs, waiver_type: 2, waiver_budget: 100 };
state.players.mode = 'faab';
renderFaab(faabHost); await settle();
eq('FAAB in January reads the 18 weeks there were', [claimWeeks.length, Math.max(...claimWeeks)], [18, 18]);

console.error = error;
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
