// Tests for js/corrections.js.  node tools/corrections-test.mjs
import { snapshot, diffSnapshots, weeksToWatch } from '../js/corrections.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
const rows = (pts) => Object.entries(pts).map(([rid, p], i) => ({ roster_id: Number(rid), matchup_id: Math.floor(i / 2) + 1, points: p }));

const a = snapshot(rows({ 1: 101.2, 2: 100.5, 3: 90, 4: 120 }));
check('snapshot in cents with the pairing', a, { 1: { c: 10120, m: 1 }, 2: { c: 10050, m: 1 }, 3: { c: 9000, m: 2 }, 4: { c: 12000, m: 2 } });
check('no change: nothing', diffSnapshots(a, snapshot(rows({ 1: 101.2, 2: 100.5, 3: 90, 4: 120 }))), []);
check('float noise under a cent is no change', diffSnapshots(a, snapshot(rows({ 1: 101.2000001, 2: 100.5, 3: 90, 4: 120 }))), []);
check('a correction that does not flip the game',
  diffSnapshots(a, snapshot(rows({ 1: 101.2, 2: 100.5, 3: 92.4, 4: 120 }))), [{ roster: 3, from: 90, to: 92.4, opp: 4, flipped: false }]);
check('a correction that flips the game',
  diffSnapshots(a, snapshot(rows({ 1: 101.2, 2: 102.1, 3: 90, 4: 120 }))), [{ roster: 2, from: 100.5, to: 102.1, opp: 1, flipped: true }]);
check('both teams corrected, the result flips: both say so',
  diffSnapshots(a, snapshot(rows({ 1: 99, 2: 100, 3: 90, 4: 120 }))).map((d) => [d.roster, d.flipped]), [[1, true], [2, true]]);
check('a win turned into a tie is a flip',
  diffSnapshots(a, snapshot(rows({ 1: 100.5, 2: 100.5, 3: 90, 4: 120 })))[0].flipped, true);
check('first read: no baseline, nothing reported', diffSnapshots(null, a), []);
const nul = snapshot([{ roster_id: 1, matchup_id: 1, points: null }, { roster_id: 2, matchup_id: 1, points: 80 }]);
check('a null score is skipped, never 0', nul, { 2: { c: 8000, m: 1 } });
check('a team missing before is not a change', diffSnapshots(nul, snapshot(rows({ 1: 70, 2: 80 }))), []);
check('weeks to watch: newest booked and the one before', weeksToWatch(14), [13, 14]);
check('week 1 only', weeksToWatch(1), [1]);
check('nothing booked', weeksToWatch(0), []);

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
