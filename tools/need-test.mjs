// Tests for js/need.js.  node tools/need-test.mjs
import { pointsNeeded, needText } from '../js/need.js';
import * as wp from '../js/winprob.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

const mine = { now: 80, starters: [{ f: 0 }, { f: 0.5 }, { f: 1 }, { f: 0 }] };
const r = { projB: 120.25, muA: 33.4, settled: false };
check('need = their projected final less your points so far', pointsNeeded(r, mine, 'live'), { need: 40.25, target: 120.25, toCome: 33.4, left: 2 });
check('pre-game: no number', pointsNeeded(r, mine, 'pre'), null);
check('settled: nothing', pointsNeeded({ ...r, settled: true }, mine, 'live'), null);
check('no forecast: nothing', pointsNeeded(null, mine, 'live'), null);
check('the words', needText(pointsNeeded(r, mine, 'live')), 'Need 40.3 more to pass their projected 120.3 · 2 starters left project 33.4');
check('ahead already', needText({ need: -3, target: 77, toCome: 10, left: 1 }), 'Already past their projected 77.0');
check('exactly level is past, not 0.0 more', needText({ need: 0, target: 77, toCome: 10, left: 1 }), 'Already past their projected 77.0');
check('nobody left', needText({ need: 5, target: 85, toCome: 0, left: 0 }), 'Need 5.0 more to pass their projected 85.0 · none of yours left to play');
check('one left', needText({ need: 5, target: 85, toCome: 7, left: 1 }), 'Need 5.0 more to pass their projected 85.0 · 1 starter left projects 7.0');

// Against the real model: projB is their now plus their expected to come.
{
  const side = (now, starters) => ({ now, starters, unprojected: [], unknownPos: [], noOpponent: [] });
  const A = side(60, [{ pid: 'a', pos: 'RB', proj: 12, f: 0.5, out: false, started: true }]);
  const B = side(70, [{ pid: 'b', pos: 'WR', proj: 10, f: 1, out: false, started: false }]);
  const res = wp.pWin(A, B);
  const n = pointsNeeded(res, A, 'live');
  check('target is their points plus the model\'s still-to-come', Math.abs(n.target - (70 + res.muB)) < 1e-9, true);
  check('need is the target less your 60', Math.abs(n.need - (n.target - 60)) < 1e-9, true);
}

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
