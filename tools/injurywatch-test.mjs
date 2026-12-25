// Tests for js/injurywatch.js: what counts as a tag change.
//   node tools/injurywatch-test.mjs
import * as iw from '../js/injurywatch.js';
import { state } from '../js/state.js';
import { tipFor } from '../js/injurywatch-ui.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

const rows = (o) => new Map(Object.entries(o).map(([pid, injury]) => [pid, { injury }]));
const watch = new Map([
  ['1', { side: 'mine', starter: true }], ['2', { side: 'mine', starter: false }],
  ['3', { side: 'theirs', starter: true }], ['4', { side: 'mine', starter: true }],
]);

{
  const first = iw.diffTags(null, rows({ 1: 'Questionable', 2: 'Out', 3: null, 9: 'Out' }), watch);
  check('the first look is a baseline: nothing reported', first.changes, []);
  check('...and it records every watched player with a row', first.next, { 1: 'Questionable', 2: 'Out', 3: null });

  const second = iw.diffTags(first.next, rows({ 1: 'Out', 2: 'Out', 3: 'Doubtful', 4: 'Questionable' }), watch);
  check('changes against the baseline, watched players only',
    second.changes, [
      { pid: '1', from: 'Questionable', to: 'Out', side: 'mine', starter: true },
      { pid: '3', from: null, to: 'Doubtful', side: 'theirs', starter: true },
    ]);
  check('a player first seen later is a baseline, not a change', second.changes.some((c) => c.pid === '4'), false);

  const gap = iw.diffTags(second.next, rows({ 2: null }), watch);
  check('a missing row is not a change and keeps the last tag', [gap.changes.map((c) => c.pid), gap.next['1']], [['2'], 'Out']);
  check('cleared: Out -> no tag', gap.changes[0], { pid: '2', from: 'Out', to: null, side: 'mine', starter: false });

  const caseOnly = iw.diffTags({ 1: 'Questionable' }, rows({ 1: ' questionable ' }), watch);
  check('case and spaces are not a change', caseOnly.changes, []);
  const active = iw.diffTags({ 1: null }, rows({ 1: 'Active' }), watch);
  check('Active is no tag', active.changes, []);
  const empty = iw.diffTags({}, rows({ 1: 'Out' }), watch);
  check('an empty baseline (looked, nobody tagged) is not a first look for players never seen', empty.changes, []);
}

{
  const c = (side, starter, from, to) => ({ pid: '1', side, starter, from, to });
  check('your starter ruled out weighs most', iw.weight(c('mine', true, 'Questionable', 'Out')), 2);
  check('your starter cleared weighs most', iw.weight(c('mine', true, 'Out', null)), 2);
  check('your starter newly Questionable is still yours', iw.weight(c('mine', true, null, 'Questionable')), 1);
  check('Doubtful counts as out, as isOut() says', iw.weight(c('mine', true, 'Questionable', 'Doubtful')), 2);
  check('their starter ruled out', iw.weight(c('theirs', true, 'Questionable', 'Out')), 1);
  check('their starter cleared is context only', iw.weight(c('theirs', true, 'Out', null)), 0);
  check('IR counts as out', iw.weight(c('mine', true, null, 'IR')), 2);
  check('the words', iw.describe(c('mine', true, 'Questionable', 'Out'), 'J. Gibbs'), 'J. Gibbs (your starter): Questionable → Out');
  check('advice: swap a starter ruled out', iw.advice(c('mine', true, 'Questionable', 'Out')), 'swap him out before his kickoff');
  check('advice: a bench player cleared', iw.advice(c('mine', false, 'Out', null)), 'he is available again');
  check('no advice once his game has kicked off', [
    iw.advice(c('mine', true, 'Questionable', 'Out'), true), iw.advice(c('mine', false, 'Out', null), true)], [null, null]);
  check('no advice about their team', iw.advice(c('theirs', true, null, 'Out')), null);
}

// The page's half: whose game it is comes from the scoreboard.
{
  const c = { pid: '1', side: 'mine', starter: true, from: 'Questionable', to: 'Out' };
  state.sleeper.players = { 1: ['Test Back', 'RB', 'KC'] };
  const at = (s) => {
    state.games = new Map([['g', { id: 'g', state: s, home: { abbr: 'KC' }, away: { abbr: 'DEN' } }]]);
    return tipFor(c);
  };
  check('ruled out before his kickoff: swap him', at('pre'), 'swap him out before his kickoff');
  check('ruled out during or after his game: nothing to do', [at('in'), at('post')], [null, null]);
}

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
