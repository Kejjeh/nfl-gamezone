// Tests for js/projrecord.js.  node tools/projrecord-test.mjs
import { records, flagOf, describe, short, explain, recordsWarning, RECORD_RULE } from '../js/projrecord.js';
import { pairs } from '../js/projacc.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

// A player-week pair as projacc.pairs() makes it.
const pr = (pid, week, proj, actual) => ({ pid, week, proj, actual, err: Math.round((actual - proj) * 100) / 100 });

// The week-14 case, shaped like it: 11 games, 6.9 projected, 5.1 scored a
// game, beat it 4 times.
const overActual = [9.0, 8.1, 7.4, 7.2, 4.0, 3.5, 3.0, 2.8, 4.3, 3.7, 3.1];
const over = overActual.map((a, i) => pr('TE1', i + 1, 6.9, a));
// A TE whose gap is small: should never be flagged.
const fine = [5.0, 7.1, 3.2, 6.4, 5.9, 4.0, 6.8, 5.5].map((a, i) => pr('TE2', i + 1, 5.3, a));
// Under-projected all season.
const under = [12, 9, 10, 4, 11, 13].map((a, i) => pr('WR1', i + 1, 7.0, a));
// One 30-point game drags the mean up 2.5 but he beat it 1 of 6: not chronic.
const spike = [30, 5, 4, 6, 5, 4].map((a, i) => pr('RB1', i + 1, 7.0, a));

const recs = records([...over, ...fine, ...under, ...spike]);
const te1 = recs.get('TE1');
check('week-14 shape: mean miss', te1.gap, -1.8);
check('week-14 shape: beat 4 of 11', [te1.beat, te1.n], [4, 11]);
check('week-14 shape: flagged overrated', te1.flag, 'over');
check('week-14 shape: words', describe(te1), '−1.8/g vs proj, beat 4 of 11');
check('week-14 shape: table form', short(te1), '−1.8 · 4/11');
check('small gap: no flag', recs.get('TE2').flag, null);
check('under-projected: flagged underrated', recs.get('WR1').flag, 'under');
check('one spike is not chronic (beat share disagrees)', recs.get('RB1').flag, null);
check('no pairs: no record, never a zero record', recs.get('NOBODY'), undefined);
check('weeks listed in order', te1.weeks, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

check('too few games: no flag', flagOf({ n: 3, bias: -4, beatShare: 0 }), null);
check('at the minimum: flagged', flagOf({ n: RECORD_RULE.minGames, bias: -4, beatShare: 0 }), 'over');
check('gap exactly at the rule flags', flagOf({ n: 6, bias: -1.5, beatShare: 0.2 }), 'over');
check('gap just under the rule does not', flagOf({ n: 6, bias: -1.49, beatShare: 0.2 }), null);
check('beat share exactly 40% does not flag over', flagOf({ n: 10, bias: -2, beatShare: 0.4 }), null);
check('empty: null', flagOf({ n: 0, bias: null }), null);

check('describe: no record is null', describe(null), null);
check('explain says how little carries over', explain(te1).includes('did not carry over'), true);
check('explain on too few games says so', explain({ n: 2, gap: -3, beat: 0, proj: 8, actual: 5, flag: null }).includes('Too few games'), true);
check('the 0.0 gap reads ±', short({ n: 5, gap: -0.02, beat: 2 }), '±0.0 · 2/5');

// The warning under a move the projection prefers.
check('start the overrated one: warned', recordsWarning(te1, recs.get('TE2'), { nameA: 'TE One', nameB: 'TE Two' }),
  'TE One has scored under his projection all season (−1.8/g vs proj, beat 4 of 11).');
check('bench the underrated one: warned', recordsWarning(recs.get('TE2'), recs.get('WR1'), { nameA: 'A', nameB: 'B' }),
  'B has scored over his all season (+2.8/g vs proj, beat 5 of 6).');
check('records agree with the move: no warning', recordsWarning(recs.get('WR1'), te1), null);
check('no records: no warning', recordsWarning(null, null), null);

// Through projacc.pairs(): the same pairs the Proj mode shows. A projected
// player with no stats row scored 0 and counts; a week with no actuals is
// skipped, never read as everyone scoring 0.
const proj = (rows) => new Map(rows.map(([pid, p]) => [pid, { proj: p, pos: 'TE', name: pid, team: 'X' }]));
const weeks = [
  { week: 1, proj: proj([['A', 7], ['B', 5]]), actual: { A: 3, B: 9 } },
  { week: 2, proj: proj([['A', 7], ['B', 5]]), actual: { B: 6 } },          // A inactive: 0
  { week: 3, proj: proj([['A', 7], ['B', 5]]), actual: null },              // failed load
  { week: 4, proj: proj([['A', 7], ['B', 5]]), actual: { A: 4, B: 7 } },
  { week: 5, proj: proj([['A', 7], ['B', 5]]), actual: { A: 8, B: 4 } },
];
const fromPairs = records(pairs(weeks).list);
check('inactive week counts as a 0 against his projection', fromPairs.get('A').n, 4);
check('failed week skipped', fromPairs.get('A').weeks, [1, 2, 4, 5]);
check('A: mean miss', fromPairs.get('A').gap, -3.25);
check('A: flagged over (beat 1 of 4)', fromPairs.get('A').flag, 'over');
check('B: beat 3 of 4, +1.5', [fromPairs.get('B').gap, fromPairs.get('B').beat, fromPairs.get('B').flag], [1.5, 3, 'under']);

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
