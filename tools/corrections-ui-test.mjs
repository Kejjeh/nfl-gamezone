// The stat-correction watcher's glue (js/corrections-ui.js): what it logs and
// notifies when Sleeper's answers come back late, empty or not at all.
//
//   node tools/corrections-ui-test.mjs        expect: 0 failed
//
// Offline: Sleeper, localStorage and the notification are stubbed.
import { state } from '../js/state.js';
import { check, recent } from '../js/corrections-ui.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const shown = [];
globalThis.window = globalThis;
globalThis.document = { hidden: true, title: '' };
globalThis.Notification = class { constructor(title, o) { shown.push(`${title} | ${o?.body}`); } static permission = 'granted'; };
state.settings = { ...state.settings, notify: true };

let points = {};              // week -> { roster: points }, or an Error to throw
globalThis.fetch = async (url) => {
  const week = /\/matchups\/(\d+)/.exec(String(url))?.[1];
  if (!week) return new Response(JSON.stringify({ league_id: 'L1', settings: { start_week: 1, last_scored_leg: 14 } }));
  if (!points[week]) return new Response('down', { status: 503 });
  return new Response(JSON.stringify(Object.entries(points[week]).map(([rid, p]) => (
    { roster_id: Number(rid), matchup_id: rid < 3 ? 1 : 2, points: p }))));
};

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
let now = Date.parse('2026-12-16T15:00:00Z');
Date.now = () => now;
const hour = async () => {
  now += 61 * 60 * 1000;
  const { warn } = console;
  console.warn = () => {};
  try { await check(); } finally { console.warn = warn; }
};
const start = async () => {
  mem.clear(); shown.length = 0;
  Object.assign(state.sleeper, { leagueId: 'L1', myRosterId: 1, rosters: [], users: [] });
  points = { 13: { 1: 100, 2: 90, 3: 80, 4: 70 }, 14: { 1: 110, 2: 105, 3: 60, 4: 50 } };
  await hour();
};
const log = () => recent().map((d) => [d.week, d.roster, d.from, d.to, d.flipped]);

await start();
eq('the first read is a baseline', [log(), shown.length], [[], 0]);
points[13] = { 1: 100, 2: 90, 3: 82, 4: 70 };
points[14] = { 1: 104, 2: 105, 3: 60, 4: 50 };
await hour();
eq('a correction in each week is logged, newest first', log(), [[14, 1, 110, 104, true], [13, 3, 80, 82, false]]);
eq('and only mine, or a flipped result, is notified', shown.length, 1);
await hour();
eq('and it is said once', [log().length, shown.length], [2, 1]);

// The bug: week 13's new points were saved as the baseline, then week 14's
// read failed and everything found so far was thrown away with it.
await start();
points[13] = { 1: 88, 2: 90, 3: 80, 4: 70 };
const ok14 = points[14];
points[14] = null;
await hour();
eq('a correction survives the other week failing', log(), [[13, 1, 100, 88, true]]);
eq('and is notified', shown.length, 1);
points[14] = { ...ok14, 2: 111 };
await hour();
eq('the failed week is compared once it answers', log(), [[14, 2, 105, 111, true], [13, 1, 100, 88, true]]);

// A score missing from one read must not become a new baseline without it.
await start();
points[14] = { 1: null, 2: 105, 3: 60, 4: 50 };
await hour();
eq('a missing score reports nothing', log(), []);
points[14] = { 1: 104, 2: 105, 3: 60, 4: 50 };
await hour();
eq('and the correction is still found when it comes back', log(), [[14, 1, 110, 104, true]]);

// My score is corrected below my opponent's in a read that has no score for
// the opponent: the result still changed, and it was never said.
await start();
points[14] = { 1: 104, 2: null, 3: 60, 4: 50 };
await hour();
eq('a flipped result is seen against the opponent\'s last score', log(), [[14, 1, 110, 104, true]]);
points[14] = { 1: 104, 2: 105, 3: 60, 4: 50 };
await hour();
eq('and is said once', [log().length, shown], [1, [shown[0]]]);
eq('as a changed result', /flipped a result/.test(shown[0]), true);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
