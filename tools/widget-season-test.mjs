// Which season and week the iPhone widget asks Sleeper for, around New Year.
//
//   node tools/widget-season-test.mjs        expect: 0 failed
//
// Offline: Scriptable, ESPN, Sleeper and the clock are stubbed, and the real
// ios/gamezone-widget.js runs from its main(). The league, the names and the
// scores are made up. As on Sleeper, the league exists under 2026 only.
import { createRequire } from 'node:module';

const RealDate = Date;
let now = 0;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [now])); }
  static now() { return now; }
};

let world, asked, files, captured;

const scores = (week) => [
  { roster_id: 1, matchup_id: 1, points: 100 + week, starters: ['11'], players_points: { 11: 9.5 } },
  { roster_id: 2, matchup_id: 1, points: 80 + week, starters: ['12'], players_points: { 12: 3 } },
];

function answer(url) {
  if (url.endsWith('/scoreboard')) return { events: [], ...world.espn };
  if (url.endsWith('/state/nfl')) {
    if (!world.sleeper) throw new Error('HTTP 503');
    return world.sleeper;
  }
  if (url.includes('/players/nfl')) return { 11: { full_name: 'Test Back', position: 'RB', team: 'KC' } };
  if (url.endsWith('/user/tester')) return { user_id: 'u1' };
  const leagues = /\/leagues\/nfl\/(\d+)$/.exec(url);
  if (leagues) return leagues[1] === '2026' ? [{ league_id: 'L1', name: 'Test League' }] : [];
  if (url.endsWith('/rosters')) return [{ roster_id: 1, owner_id: 'u1' }, { roster_id: 2, owner_id: 'u2' }];
  const week = /\/matchups\/(\d+)$/.exec(url);
  if (week) return scores(Number(week[1]));
  throw new Error(`unexpected request ${url}`);
}

class Node {
  constructor() { this.children = []; }
  addText(text) { const n = new Node(); n.text = text; this.children.push(n); return n; }
  addStack() { const n = new Node(); this.children.push(n); return n; }
  addSpacer() {} layoutHorizontally() {} layoutVertically() {} centerAlignContent() {} setPadding() {}
}
const text = (n) => [n.text, ...n.children.map(text)].filter(Boolean).join(' ');

Object.assign(globalThis, {
  Request: class { constructor(url) { this.url = url; } async loadJSON() { asked.push(this.url); return answer(this.url); } },
  FileManager: { local: () => ({
    documentsDirectory: () => '', joinPath: (a, b) => b, fileExists: (p) => files.has(p),
    readString: (p) => files.get(p), writeString: (p, s) => files.set(p, s),
  }) },
  Color: class {}, ListWidget: Node,
  Font: { systemFont: () => ({}), boldSystemFont: () => ({}) },
  Script: { setWidget: (w) => { captured = w; }, complete() {} },
  args: { widgetParameter: 'tester' },
  config: { widgetFamily: 'medium', runsInWidget: true },
});
const widget = createRequire(import.meta.url)('../ios/gamezone-widget.js');

const state = (season, season_type, week) => ({ season, season_type, week });
const board = (year, type, number) => ({ season: { year, type }, week: { number } });
async function show(date, sleeper, espn, { keep = false, family = 'medium' } = {}) {
  now = RealDate.parse(date);
  world = { sleeper, espn };
  asked = [];
  if (!keep) files = new Map();
  config.widgetFamily = family;
  await widget.main();
  return text(captured);
}

let passed = 0, failed = 0;
const check = (name, ok, got) => {
  if (ok) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${got}`);
};
const matchup = (week) => new RegExp(`${100 + week}\\.0\\s+–\\s+${80 + week}\\.0`);
const matchupsAsked = () => asked.filter((u) => u.includes('/matchups/')).length;

let out = await show('2026-12-31T20:00:00Z', state('2026', 'regular', 17), board(2026, 2, 17));
check('New Year\'s Eve: week 17 is shown', matchup(17).test(out), out);

out = await show('2027-01-01T12:00:00Z', state('2026', 'regular', 17), board(2026, 2, 17));
check('New Year\'s Day: still week 17 of 2026', matchup(17).test(out), out);
check('and 2027 is never asked for', !asked.some((u) => /leagues\/nfl\/2027/.test(u)), asked.join(' '));

for (const family of ['small', 'large', 'accessoryRectangular', 'accessoryInline', 'accessoryCircular']) {
  out = await show('2027-01-03T18:00:00Z', state('2026', 'regular', 17), board(2026, 2, 17), { family });
  check(`January 3, ${family}: your score is there`, out.includes('117.0'), out);
}

out = await show('2027-01-09T18:00:00Z', state('2026', 'regular', 18), board(2026, 2, 18));
check('January 9: week 18', matchup(18).test(out), out);

// Sleeper does not say which week it is.
out = await show('2027-01-03T18:00:00Z', null, board(2026, 2, 17));
check('Sleeper down: the scoreboard gives the season and the week', matchup(17).test(out), out);
out = await show('2027-01-03T18:00:00Z', {}, board(2026, 2, 17));
check('Sleeper answers nothing useful: the same', matchup(17).test(out), out);
out = await show('2027-01-03T18:00:00Z', null, {});
check('neither says: no matchup, and it says why', matchupsAsked() === 0 && /which NFL week/.test(out), out);
out = await show('2027-01-03T19:00:00Z', state('2026', 'regular', 17), board(2026, 2, 17), { keep: true });
check('and the next refresh asks again', matchup(17).test(out), out);

// The NFL playoffs count from 1 again; league week 1 was in September.
for (const [who, sleeper] of [['Sleeper', state('2026', 'post', 1)], ['the scoreboard', null]]) {
  out = await show('2027-01-16T21:00:00Z', sleeper, board(2026, 3, 1));
  check(`the NFL playoffs, from ${who}: September's matchup is not shown`, matchupsAsked() === 0 && !out.includes('101.0'), out);
  check(`the NFL playoffs, from ${who}: no error either`, /No games today/.test(out), out);
}

// The league is looked up again after six hours, not kept across a week.
await show('2027-01-05T06:00:00Z', state('2026', 'regular', 17), board(2026, 2, 17));
out = await show('2027-01-05T09:00:00Z', state('2026', 'regular', 18), board(2026, 2, 18), { keep: true });
check('three hours on: the stored league serves', !asked.some((u) => u.endsWith('/state/nfl')) && matchup(17).test(out), out);
out = await show('2027-01-05T13:00:00Z', state('2026', 'regular', 18), board(2026, 2, 18), { keep: true });
check('seven hours on: the new week', matchup(18).test(out), out);

// What the old script stored has no season, and its week could be a guess of 1.
files = new Map([['gz-league.json', JSON.stringify({ at: RealDate.parse('2027-01-03T17:00:00Z'),
  value: { username: 'tester', leagueId: 'L1', leagueName: 'Test League', rosterId: 1, week: 1 } })]]);
out = await show('2027-01-03T18:00:00Z', state('2026', 'regular', 17), board(2026, 2, 17), { keep: true });
check('the old script\'s stored week is not used', matchup(17).test(out), out);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
