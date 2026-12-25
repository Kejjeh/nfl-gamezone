// Tests for js/ready.js.  node tools/ready-test.mjs
import { readiness, HEADLINE } from '../js/ready.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

check('nothing to do: ready', readiness({}), { level: 'ready', lines: [] });
check('a hole is a fix', readiness({ holes: 1 }).level, 'fix');
check('a trap is a fix, worded', readiness({ traps: 1 }).lines[0].text, '1 IR-slot trap: Sleeper blocks every lineup move until it is cleared');
check('a fix outranks an improvement', readiness({ holes: 2, gain: 3 }).level, 'fix');
check('a projected gain is an improvement', readiness({ gain: 3.44 }).lines, [{ level: 'improve', text: 'The best lineup projects +3.4 points' }]);
check('under a cent is a tie, not a gain', readiness({ gain: 0.004 }).level, 'ready');
check('a late-swap move is an improvement', readiness({ flex: 2 }).lines[0].text, '2 late-swap moves open (same points)');
check('no projection is a check, and never makes it unready alone', readiness({ unprojected: 1 }), { level: 'ready', lines: [{ level: 'check', text: '1 starter has no projection: check by hand' }] });
check('order: fixes, improvements, checks', readiness({ unprojected: 1, flex: 1, gain: 1, holes: 1, traps: 1 }).lines.map((l) => l.level), ['fix', 'fix', 'improve', 'improve', 'check']);
check('old data is neither ready nor improvable', readiness({ gain: 3, old: ['Tags are from 12:41 PM'] }),
  { level: 'old', lines: [{ level: 'old', text: 'Tags are from 12:41 PM' }, { level: 'improve', text: 'The best lineup projects +3.0 points' }] });
check('but a hole is still a hole', readiness({ holes: 1, old: ['x'] }).level, 'fix');
check('every level has a headline', Object.keys(HEADLINE), ['fix', 'old', 'improve', 'ready']);

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
