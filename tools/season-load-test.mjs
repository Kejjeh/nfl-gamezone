// Loading the season when Sleeper does not answer, and which week the season
// is really on: js/season.js, js/ros-ui.js fromWeek(), and the hourly reload.
//
//   node tools/season-load-test.mjs        expect: 24 passed, 0 failed
//
// Offline: Sleeper is stubbed and nothing is kept in localStorage.
import { state } from '../js/state.js';
import * as season from '../js/season.js';
import * as ros from '../js/ros-ui.js';
import { ensureLoaded } from '../js/players.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
globalThis.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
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
globalThis.fetch = async (url) => {
  const u = String(url);
  const what = u.includes('/state/nfl') ? 'state' : Number(/\/2026\/(\d+)/.exec(u)?.[1]);
  asked.push(what);
  if (down.has(what)) return new Response('down', { status: 503 });
  // He scores 10 x the week, as rushing yards at a tenth of a point.
  return new Response(JSON.stringify(what === 'state' ? nfl(6, 5) : { 1: { rush_yd: 100 * what } }));
};
const s = state.season;
const load = async () => { asked = []; await ensureLoaded(); };

await load();
eq('Sleeper down at the start: an error, never "the season is week 1"', [s.loaded, s.error, [...s.weeks.keys()]],
  [false, 'Sleeper HTTP 503 for /state/nfl', []]);

down.clear(); down.add(3);
await load();
eq('it answers: asked again without a reload', [s.loaded, s.error, s.through, s.nflWeek], [true, null, 5, 6]);
eq('the week that failed is named, the others count', [s.missing, [...s.weeks.keys()].sort()], [[3], [1, 2, 4, 5]]);

now += 9 * MIN; await load();
eq('not hammered', asked, []);
down.clear(); down.add(5);
now += 2 * MIN; await load();
eq('ten minutes on the missing week is read', [s.missing, s.weeks.get(3)[1]], [[], 30]);
eq('and one that now fails keeps its copy', s.weeks.get(5)[1], 50);

now += 59 * MIN; await load();
eq('a whole season is left alone for an hour', asked, []);
down.add('state');
now += 2 * MIN; await load();
eq('then read again; without Sleeper\'s week the last answer stands', [asked[0], s.loaded, s.through, s.nflWeek], ['state', true, 5, 6]);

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

console.error = error;
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
