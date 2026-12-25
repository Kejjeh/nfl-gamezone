// Loading the record-against-projection data (js/projrecord-ui.js) when one
// week's projections do not answer.
//
//   node tools/projrecord-ui-test.mjs        expect: 0 failed
//
// Offline: Sleeper and localStorage are stubbed. Every write to localStorage
// is refused, as it is once the quota is full, so nothing can lean on it.
import { state } from '../js/state.js';
import * as season from '../js/season.js';
import { ensure, status, recordFor, onLoaded } from '../js/projrecord-ui.js';

globalThis.localStorage = { getItem: () => null, setItem() { throw new Error('quota'); }, removeItem() {} };
const { warn } = console;
console.warn = () => {};

const WEEKS = [1, 2, 3, 4, 5];
const down = new Set([3]);
let asked = [];
globalThis.fetch = async (url) => {
  const week = Number(/\/2026\/(\d+)/.exec(String(url))[1]);
  asked.push(week);
  if (down.has(week)) return new Response('down', { status: 503 });
  // Projected 10 rushing yards a point; he scores 4 under it every week.
  return new Response(JSON.stringify([{ player_id: '1', game_id: `g${week}`, team: 'KC', opponent: 'DEN',
    player: { first_name: 'Test', last_name: 'Back', position: 'RB' }, stats: { rush_yd: 100 } }]));
};
let now = Date.parse('2026-12-16T15:00:00Z');
Date.now = () => now;

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
// ensure() is what every render calls; wait for the load it starts, if any.
const render = async () => {
  asked = [];
  let done;
  const finished = new Promise((r) => { done = r; });
  const off = onLoaded(done);
  ensure();
  ensure();                       // a second render mid-load must not start another
  if (status().loading) await finished;
  off();
};

Object.assign(state.season, {
  weeks: new Map(WEEKS.map((w) => [w, { 1: 6 }])), through: 5, nflWeek: 6, loaded: true, rulesTag: season.rulesTag(),
});

await render();
eq('every finished week is asked for', asked, WEEKS);
eq('the week that failed is named', [status().weeks, status().failed], [[1, 2, 4, 5], [3]]);
eq('and the rest already make a record', recordFor('1')?.n, 4);

await render();
eq('the next render does not hammer Sleeper', asked, []);

now += 11 * 60 * 1000;
await render();
eq('ten minutes on, only the missing week is asked for', asked, [3]);
eq('still down: still named, and nothing else is lost', [status().failed, recordFor('1')?.n], [[3], 4]);

down.clear();
now += 11 * 60 * 1000;
await render();
eq('and when it answers the record is whole', [asked, status().failed, recordFor('1')?.n], [[3], [], 5]);

now += 60 * 60 * 1000;
await render();
eq('a full record is not loaded again', asked, []);

console.warn = warn;
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
