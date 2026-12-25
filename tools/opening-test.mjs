// What the page asks for as it opens, when some answers are late, old or missing:
// the player list (js/sleeper.js), two connects at once, a silent box score.
//
//   node tools/opening-test.mjs        expect: 15 passed, 0 failed
//
// Offline: Sleeper and ESPN are stubbed. The order of the boot itself is checked
// in the page by .claude/skills/verify/verify.mjs.
import { state } from '../js/state.js';
import * as store from '../js/store.js';

const disk = new Map();
globalThis.localStorage = {
  getItem: (k) => disk.get(k) ?? null,
  setItem(k, v) { if (full && k.includes('Depth')) throw new Error('quota'); disk.set(k, v); },
  removeItem: (k) => disk.delete(k), key: (i) => [...disk.keys()][i], get length() { return disk.size; },
};
let full = false;
console.warn = () => {};

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
let now = Date.parse('2026-10-11T15:00:00Z');
Date.now = () => now;
const DAY = 864e5;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// Every request waits until the test answers it, by a word in its address.
let waiting = [];
let asked = [];
globalThis.fetch = (url) => new Promise((ok) => { asked.push(String(url)); waiting.push({ url: String(url), ok }); });
const reply = async (word, body, status = 200) => {
  const hit = waiting.filter((w) => w.url.includes(word));
  waiting = waiting.filter((w) => !hit.includes(w));
  for (const w of hit) w.ok(new Response(JSON.stringify(body), { status }));
  await settle();
  return hit.length;
};
// A new visit: the same browser storage, a page that remembers nothing.
let visit = 0;
const open = async () => {
  waiting = []; asked = [];
  Object.assign(state.sleeper, { players: null, teamless: null, depth: null, spots: null });
  return import(`../js/sleeper.js?visit=${++visit}`);
};
const list = (team) => ({ 11: { full_name: 'Made Up', position: 'RB', team, active: true, depth_chart_order: 1, depth_chart_position: 'RB' } });

/* ------------------------------------------------ the player list */

let sleeper = await open();
eq('a first visit has no copy', sleeper.storedPlayers(), false);
let both = Promise.all([sleeper.loadPlayers(), sleeper.loadPlayers()]);
eq('asked for twice, downloaded once', await reply('/players/nfl', list('PHI')), 1);
await both;
eq('and in use', sleeper.playerTeam('11'), 'PHI');

sleeper = await open();
await sleeper.loadPlayers();
eq('the same day: no download', [asked.length, sleeper.playerTeam('11')], [0, 'PHI']);

now += 2 * DAY;
sleeper = await open();
eq('two days on, the copy is there at once', [sleeper.storedPlayers(), sleeper.playerTeam('11')], [true, 'PHI']);
both = sleeper.loadPlayers();
eq('and the day\'s list is still asked for', await reply('/players/nfl', list('DAL')), 1);
await both;
eq('and replaces it', sleeper.playerTeam('11'), 'DAL');

now += 2 * DAY;
sleeper = await open();
both = sleeper.loadPlayers();
await reply('/players/nfl', {}, 503);
eq('it cannot be read: the copy stands', [!!(await both), sleeper.playerTeam('11')], [true, 'DAL']);

now += 9 * DAY;
sleeper = await open();
both = sleeper.loadPlayers().then(() => 'loaded', (e) => e.message);
eq('a copy over eight days old is not used', sleeper.storedPlayers(), false);
await reply('/players/nfl', {}, 503);
eq('and then a failure is a failure', await both, 'Sleeper HTTP 503 for /players/nfl');

full = true;
both = sleeper.loadPlayers();
await reply('/players/nfl', list('NYG'));
await both; await sleeper.loadPlayers();
eq('no room to store it: used, not downloaded again by this page', [sleeper.playerTeam('11'), waiting.length], ['NYG', 0]);
eq('and not taken for the day\'s list by the next', store.get('sleeperPlayersToday'), null);
full = false;

/* ------------------------------------------------ which connect wins */

sleeper = await open();
const saved = sleeper.connect('saved').then(() => 'connected', (e) => (e.superseded ? 'superseded' : e.message));
await reply('/user/saved', { user_id: 'u1' });          // slow from here on
const typed = sleeper.connect('typed').then((l) => l.league_id, (e) => e.message);
await reply('/user/typed', { user_id: 'u2' });
await reply('/user/u2/leagues', [{ league_id: 'NEW' }]);
await reply('/league/NEW/', []);
await reply('/user/u1/leagues', [{ league_id: 'OLD' }]);
await reply('/league/OLD/', []);
eq('typed while the saved one was loading: the typed one stays', [await typed, await saved, state.sleeper.leagueId], ['NEW', 'superseded', 'NEW']);

const no = sleeper.connect('nobody').catch((e) => e.final);
await reply('/user/nobody', null);
eq('no such user is an answer, not a failure to try again', await no, true);

/* ------------------------------------------------ box scores */

const boxscore = await import('../js/boxscore.js');
const summary = () => ({ header: { competitions: [{ competitors: [] }] }, boxscore: { teams: [], players: [] } });
state.boxscores.clear(); waiting = []; asked = [];
boxscore.refresh(['1', '2', '3', '4', '5']);
await settle();
const first = asked.length;
for (const id of ['2', '3', '4', '5']) await reply(`event=${id}`, summary());
eq('three at a time, and a silent one holds up none of the others', [first, [...state.boxscores.keys()].sort()], [3, ['2', '3', '4', '5']]);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
