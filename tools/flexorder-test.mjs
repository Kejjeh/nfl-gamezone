// Tests for js/flexorder.js: the late-kickoff-in-FLEX suggestion.
//   node tools/flexorder-test.mjs
import { flexMoves } from '../js/flexorder.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
const H = 3600 * 1000;
const T1 = Date.UTC(2026, 11, 13, 18), T4 = T1 + 3.4 * H, SNF = T1 + 7.3 * H;
const pos = { q: 'QB', r1: 'RB', r2: 'RB', w1: 'WR', w2: 'WR', t: 'TE', f1: 'RB', f2: 'WR', k: 'K', d: 'DEF' };
const kick = { q: T1, r1: T4, r2: T1, w1: SNF, w2: T1, t: T1, f1: T1, f2: T1, k: T1, d: T1 };
const slots = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX', 'K', 'DEF'];
const lineup = ['q', 'r1', 'r2', 'w1', 'w2', 't', 'f1', 'f2', 'k', 'd'];
const base = { lineup, slots, posFor: (p) => pos[p], kickoffOf: (p) => kick[p] ?? null, startedOf: () => false };

{
  const m = flexMoves(base);
  check('both FLEXes get the latest players who fit, latest first',
    m.map((x) => [x.flexLabel, x.early, x.late, x.otherLabel]), [['FLEX', 'f2', 'w1', 'WR'], ['FLEX', 'f1', 'r1', 'RB']]);
  check('each other slot is used once', new Set(m.map((x) => x.other)).size, m.length);
}
{
  const m = flexMoves({ ...base, kickoffOf: (p) => (p === 'r1' ? T1 + 20 * 60 * 1000 : kick[p]) });
  check('20 minutes later is the same window', m.map((x) => x.late), ['w1']);
}
{
  const m = flexMoves({ ...base, startedOf: (p) => p === 'w1' });
  check('a started player is never moved', m.some((x) => x.late === 'w1' || x.early === 'w1'), false);
}
{
  const m = flexMoves({ ...base, posFor: (p) => (p === 'f2' ? 'TE' : pos[p]) });
  check('the early FLEX player must fit the other slot (a TE does not go to WR)',
    m.find((x) => x.early === 'f2'), undefined);
}
{
  const m = flexMoves({ ...base, kickoffOf: (p) => (p === 'w1' ? null : kick[p]) });
  check('an unknown kickoff is never moved', m.some((x) => x.late === 'w1'), false);
}
{
  const late = { ...kick, f1: SNF, f2: SNF };
  check('FLEX already holds the late players: nothing to do', flexMoves({ ...base, kickoffOf: (p) => late[p] }), []);
}
{
  const sf = ['QB', 'RB', 'WR', 'SUPER_FLEX'];
  const m = flexMoves({ lineup: ['q', 'r1', 'w1', 'f1'], slots: sf, posFor: (p) => pos[p], kickoffOf: (p) => kick[p], startedOf: () => false });
  check('a superflex counts as a FLEX (its RB swaps with the RB, not the WR)', m.map((x) => [x.flexLabel, x.late]), [['SUPER_FLEX', 'r1']]);
}
{
  const k = { a: T1, b: T1, c: T4, d: SNF };
  const run = (lineup, slots, kickoff = k) => flexMoves({ lineup, slots, posFor: () => 'RB', startedOf: () => false,
    kickoffOf: (p) => kickoff[p] ?? null }).map((x) => [x.early, x.late]);
  check('of two later players, the latest', run(['a', 'd', 'c'], ['FLEX', 'RB', 'RB']), [['a', 'd']]);
  check('whichever slot he is in', run(['a', 'c', 'd'], ['FLEX', 'RB', 'RB']), [['a', 'd']]);
  check('one later player is offered to one FLEX only', run(['a', 'b', 'd'], ['FLEX', 'FLEX', 'RB']), [['a', 'd']]);
  check('never FLEX for FLEX', run(['a', 'd'], ['FLEX', 'WRRB_FLEX']), []);
  check('exactly 30 minutes later counts as later', run(['a', 'c'], ['FLEX', 'RB'], { a: T1, c: T1 + H / 2 }), [['a', 'c']]);
}
check('mismatched slots: nothing', flexMoves({ ...base, slots: slots.slice(1) }), []);
check('an empty FLEX is not moved', flexMoves({ ...base, lineup: lineup.map((p) => (p === 'f1' || p === 'f2' ? '0' : p)) }), []);

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
