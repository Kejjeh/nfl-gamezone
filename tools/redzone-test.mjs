// Tests for js/redzone.js.  node tools/redzone-test.mjs
import { redZoneStarters, redZoneLine } from '../js/redzone.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
const team = { g: 'DET', j: 'DET', a: 'GB', w: 'WAS', x: 'KC' };
const base = {
  home: 'DET', away: 'GB',
  lineups: { mine: ['g', 'x', 'DET', '0'], theirs: ['j', 'a'] },
  teamOf: (pid) => team[pid] || (/^[A-Z]{2,3}$/.test(pid) ? pid : ''),
  same: (a, b) => (a === 'WSH' ? 'WAS' : a) === (b === 'WSH' ? 'WAS' : b),
  nameOf: (pid) => pid.toUpperCase(),
};

check('the driving team\'s starters, both sides', redZoneStarters({ ...base, driving: 'DET' }), { mine: ['G'], theirs: ['J'], scope: 'driving' });
check('the other side of the ball is not named', redZoneStarters({ ...base, driving: 'GB' }), { mine: [], theirs: ['A'], scope: 'driving' });
check('no possession: everyone in the game, said as the game', redZoneStarters({ ...base, driving: null }), { mine: ['G'], theirs: ['J', 'A'], scope: 'game' });
check('a team defence is never named', redZoneStarters({ ...base, driving: 'DET' }).mine.includes('DET'), false);
check('ESPN WSH matches Sleeper WAS', redZoneStarters({ ...base, home: 'WSH', driving: 'WSH', lineups: { mine: ['w'], theirs: [] } }).mine, ['W']);
check('line, driving', redZoneLine({ mine: ['G'], theirs: ['J'], scope: 'driving' }), 'Starters on the drive - yours: G; theirs: J');
check('line, game', redZoneLine({ mine: [], theirs: ['A'], scope: 'game' }), 'Starters in this game - theirs: A');
check('line, nobody', redZoneLine({ mine: [], theirs: [], scope: 'driving' }), '');

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
