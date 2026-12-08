// Tests for js/vegas.js.  node tools/vegas-test.mjs
import { readLine, impliedFor, lineText } from '../js/vegas.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

const l = readLine({ details: 'DET -7.5', overUnder: 48.5, spread: -7.5 }, 'DET', 'GB');
check('home favourite', l, { fav: 'DET', line: 7.5, total: 48.5 });
check('favourite implied (48.5 + 7.5) / 2', impliedFor(l, 'DET'), 28);
check('underdog implied (48.5 - 7.5) / 2', impliedFor(l, 'GB'), 20.5);
check('the two add to the total', impliedFor(l, 'DET') + impliedFor(l, 'GB'), 48.5);
check('away favourite read from the text, whatever the spread sign says',
  readLine({ details: 'GB -3', overUnder: 44, spread: -3 }, 'DET', 'GB'), { fav: 'GB', line: 3, total: 44 });
check('EVEN is a pick\'em', readLine({ details: 'EVEN', overUnder: 41 }, 'A', 'B'), { fav: null, line: 0, total: 41 });
check('pick\'em: half the total each', impliedFor(readLine({ details: 'PK', overUnder: 41 }, 'A', 'B'), 'A'), 20.5);
check('WAS on the line, WSH on the scoreboard', readLine({ details: 'WAS -2.5', overUnder: 45 }, 'WSH', 'DAL')?.fav, 'WSH');
check('a team not in the game: no line', readLine({ details: 'KC -3', overUnder: 45 }, 'DET', 'GB'), null);
check('no total: no line', readLine({ details: 'DET -3' }, 'DET', 'GB'), null);
check('a zero total: no line', readLine({ details: 'DET -3', overUnder: 0 }, 'DET', 'GB'), null);
check('unreadable text: no line', readLine({ details: 'DET +3', overUnder: 44 }, 'DET', 'GB'), null);
check('no odds: no line', readLine(undefined, 'DET', 'GB'), null);
check('no line: no implied total', impliedFor(null, 'DET'), null);
check('tile text', lineText(l), 'DET -7.5 · 48.5');
check('tile text, whole numbers', lineText({ fav: 'GB', line: 3, total: 44 }), 'GB -3 · 44');
check('tile text, pick\'em', lineText({ fav: null, line: 0, total: 41 }), 'Even · 41');
check('tile text, no line', lineText(null), '');

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
