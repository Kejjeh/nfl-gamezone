// Play swing: how much each play moved the fantasy matchup's win chance.
//
// Offline and deterministic. A "reading" is what the header holds after one
// Sleeper matchups poll: when it arrived, both lineups, each starter's
// Sleeper points, P(win), and P(win) recomputed with the previous totals
// under the current clock (pHeld). The plays are shaped like feed plays
// after bridge.classifyPlay(): an id, the ESPN wallclock and the starters
// of either side the play involves.
import {
  swingBetween, attribute, describeSwing, isTurningPoint, cleanSwings,
  TURNING_MIN, MAX_GAP, LATE_SLACK,
} from '../js/playswing.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};
const throws = (fn) => { try { fn(); return false; } catch { return true; } };
const near = (a, b) => Math.abs(a - b) < 1e-9;

const T = Date.UTC(2026, 10, 29, 18, 30);   // a Sunday, 1:30 PM ET
const s = (n) => T + n * 1000;

// Two starters a side. A reading's pts covers both lineups.
const reading = (t, my, opp, pts, p, pHeld, extra = {}) => ({
  t, phase: 'live', mine: ['wr1', 'rb1'], theirs: ['qb2', 'NE'],
  my, opp, pts, p, pHeld, ...extra,
});
const r0 = reading(s(0), 20, 25, { wr1: 12, rb1: 8, qb2: 20, NE: 5 }, 0.40, null);

/* ---------- swingBetween: one reading pair ---------- */

// wr1 caught a 6.3-point ball. P went 0.40 -> 0.52, but 0.02 of that is the
// clock running down (pHeld 0.42): only 0.10 is the points.
const r1 = reading(s(25), 26.3, 25, { wr1: 18.3, rb1: 8, qb2: 20, NE: 5 }, 0.52, 0.42);
const w1 = swingBetween(r0, r1);
check('swing: window is the two reading times', w1 && w1.t0 === s(0) && w1.t1 === s(25));
check('swing: dp is the points part only, not the clock', w1 && near(w1.dp, 0.10), w1?.dp);
check('swing: names the one mover, with side and points', w1?.movers.length === 1
  && w1.movers[0].pid === 'wr1' && w1.movers[0].side === 'mine' && near(w1.movers[0].dpts, 6.3));

// An opponent mover is on their side.
const r1b = reading(s(25), 20, 31, { wr1: 12, rb1: 8, qb2: 26, NE: 5 }, 0.30, 0.41);
check('swing: an opponent mover is theirs, dp negative', (() => {
  const w = swingBetween(r0, r1b);
  return w.movers[0].side === 'theirs' && near(w.dp, -0.11);
})());

check('swing: nothing moved, no swing', swingBetween(r0, reading(s(25), 20, 25, r0.pts, 0.41, 0.41)) === null);
check('swing: no previous reading, no swing', swingBetween(null, r1) === null);

// No number pre-game (CLAUDE.md): either reading in the pre bucket is refused.
check('swing: current reading pre-game, no swing', swingBetween(r0, { ...r1, phase: 'pre' }) === null);
check('swing: previous reading pre-game, no swing', swingBetween({ ...r0, phase: 'pre' }, r1) === null);

// A lineup change between readings (a swap before kickoff) makes the two
// readings incomparable.
check('swing: lineup changed, no swing',
  swingBetween(r0, { ...r1, mine: ['wr1', 'rb9'], pts: { ...r1.pts, rb9: 0 } }) === null);

// A window longer than MAX_GAP (page asleep, tab throttled) holds too many
// plays to say anything about one of them.
check('swing: a gap over MAX_GAP is not a window', swingBetween(r0, { ...r1, t: s(0) + MAX_GAP + 1 }) === null);
check('swing: a gap of exactly MAX_GAP is', swingBetween(r0, { ...r1, t: s(0) + MAX_GAP }) !== null);

// The per-player numbers must explain the totals. If Sleeper's total moved
// by 6.3 but the starters' points say 4, the movers are not the whole story
// and nothing is attributed.
const odd = swingBetween(r0, reading(s(25), 26.3, 25, { wr1: 16, rb1: 8, qb2: 20, NE: 5 }, 0.52, 0.42));
check('swing: totals the movers do not explain are flagged', odd?.unexplained === true);
const moveNoMover = swingBetween(r0, reading(s(25), 22, 25, r0.pts, 0.45, 0.42));
check('swing: a total that moved with no mover is flagged, not dropped', moveNoMover?.unexplained === true
  && moveNoMover.movers.length === 0);
// A starter missing from one reading's points cannot be compared.
check('swing: a starter with no points on one side is unexplained', (() => {
  const { rb1, ...rest } = r1.pts;
  return swingBetween(r0, reading(s(25), 26.3, 25, rest, 0.52, 0.42))?.unexplained === true;
})());

// Fail loud on numbers that would print as NaN% to win.
check('swing: a non-finite P throws', throws(() => swingBetween(r0, { ...r1, p: NaN })));
check('swing: a missing pHeld throws', throws(() => swingBetween(r0, { ...r1, pHeld: null })));
check('swing: a reading out of order throws', throws(() => swingBetween(r1, r0)));

/* ---------- attribute: windows -> plays ---------- */

const swing = (t0, t1, dp, movers, extra = {}) => ({
  t0: s(t0), t1: s(t1), dp, drift: 0, unexplained: false,
  movers: movers.map((pid) => ({ pid, side: 'mine', dpts: 1 })), ...extra,
});
const play = (id, t, pids) => ({ id, ts: s(t), pids });

// One mover, one play of his in the window: the whole change is his.
{
  const { labels } = attribute([swing(0, 25, 0.11, ['wr1'])], [
    play('a', 10, ['wr1']),
    play('b', 12, ['rb1']),        // a starter whose points did not move
    play('c', 30, ['wr1']),        // after the reading: not yet counted
  ]);
  check('attribute: the one play gets the change', labels.get('a')?.n === 1 && near(labels.get('a').dp, 0.11));
  check('attribute: a non-mover gets nothing', !labels.has('b'));
  check('attribute: a play after the reading gets nothing', !labels.has('c'));
}

// A play at t1 is in the window; a play before the previous window's span
// is not looked at while the mover has one inside.
{
  const { labels } = attribute([swing(25, 50, 0.05, ['wr1'])], [play('old', 0, ['wr1']), play('edge1', 50, ['wr1'])]);
  check('attribute: a play at t1 is in the window', labels.get('edge1')?.n === 1);
  check('attribute: a play older than one window back is not', !labels.has('old'));
}

// Sleeper counted a play one poll late, and the same player has another play
// inside the window. Which one scored cannot be told from Sleeper's numbers,
// so neither gets the change alone (review finding: the in-window play used
// to take it all).
{
  const { labels } = attribute([swing(0, 25, 0.12, ['wr1'])], [play('catch', -10, ['wr1']), play('incomplete', 15, ['wr1'])]);
  check('attribute: a lagged play and an in-window play share', labels.get('catch')?.n === 2 && labels.get('incomplete')?.n === 2);
}

// One mover has a play, another mover moved with none (a defence's sack, a
// points-allowed band). The change is not all the play's, so it is shared
// with something no card shows (review finding: it used to read n=1).
{
  const { labels } = attribute([swing(0, 25, 0.01, ['wr1', 'NE'])], [play('wrcatch', 10, ['wr1'])]);
  const lab = labels.get('wrcatch');
  check('attribute: a mover with no play is counted as uncovered', lab?.n === 1 && lab.uncovered === 1);
  check('describe: an uncovered mover makes it shared', describeSwing({ dp: 0.08, n: 1, uncovered: 1 })?.shared === true);
  check('describe: a lone play with every mover covered is not shared', describeSwing({ dp: 0.08, n: 1, uncovered: 0 })?.shared === false);
}

// Two plays of movers share one window: each card carries the whole change
// and says it shares, never a made-up split.
{
  const { labels } = attribute([swing(0, 25, -0.08, ['wr1', 'qb2'])], [
    play('x', 5, ['qb2']), play('y', 20, ['wr1', 'rb1']),
  ]);
  check('attribute: shared window, both labelled n=2', labels.get('x')?.n === 2 && labels.get('y')?.n === 2);
  check('attribute: shared window, the change is not split', near(labels.get('x').dp, -0.08) && near(labels.get('y').dp, -0.08));
}

// Unsorted input, two windows: each play is claimed once, by its own window.
{
  const { labels } = attribute([swing(25, 50, 0.04, ['wr1']), swing(0, 25, 0.10, ['wr1'])], [
    play('late', 40, ['wr1']), play('early', 10, ['wr1']),
  ]);
  check('attribute: windows in time order, each claims its own play',
    near(labels.get('early')?.dp, 0.10) && near(labels.get('late')?.dp, 0.04));
}

// Sleeper counted a play a poll late: the mover has nothing in the window,
// so his unclaimed play within LATE_SLACK before it is used.
{
  const { labels, late } = attribute([swing(0, 25, 0.12, ['wr1'])], [play('prior', -20, ['wr1'])]);
  check('attribute: late count falls back to the unclaimed play before', labels.get('prior')?.n === 1 && labels.get('prior').late === true);
  check('attribute: late fallbacks are counted', late === 1);
  const far = attribute([swing(0, 25, 0.12, ['wr1'])], [play('old', -LATE_SLACK / 1000 - 1, ['wr1'])]);
  check('attribute: not past LATE_SLACK', !far.labels.has('old') && far.unplaced === 1);
  // A play an earlier window already claimed is not reused.
  const twice = attribute([swing(-25, 0, 0.03, ['wr1']), swing(0, 25, 0.12, ['wr1'])], [play('once', -10, ['wr1'])]);
  check('attribute: a claimed play is not claimed again', near(twice.labels.get('once')?.dp, 0.03) && twice.unplaced === 1);
}

// An unexplained window labels nothing, and says so in the counts.
{
  const r = attribute([swing(0, 25, 0.2, ['wr1'], { unexplained: true })], [play('u', 10, ['wr1'])]);
  check('attribute: unexplained window labels nothing', !r.labels.has('u') && r.unexplained === 1);
}

// Fail loud on a malformed window rather than labelling with NaN.
check('attribute: non-finite dp throws', throws(() => attribute([swing(0, 25, NaN, ['wr1'])], [play('n', 10, ['wr1'])])));
check('attribute: empty input is empty, not a throw', attribute([], []).labels.size === 0);

/* ---------- cleanSwings: what comes back from localStorage ---------- */

// One bad saved entry must not blank every label for the week (review
// finding: attribute() threw and the whole week went unlabelled).
{
  const good = swing(0, 25, 0.1, ['wr1']);
  const { swings: kept, dropped } = cleanSwings([good, { t0: 'x' }, null, { ...good, dp: NaN }, { ...good, movers: 'no' }]);
  check('clean: keeps the good entry', kept.length === 1 && kept[0] === good);
  check('clean: counts what it dropped', dropped === 4);
  check('clean: not an array is empty', cleanSwings(undefined).swings.length === 0 && cleanSwings({}).dropped === 0);
}

/* ---------- describeSwing / isTurningPoint ---------- */

const d1 = describeSwing({ dp: 0.11, n: 1 });
check('describe: whole points, signed', d1?.text === '+11% to win', d1?.text);
check('describe: a lone play shares with nobody', d1?.others === 0);
const d2 = describeSwing({ dp: -0.094, n: 3 });
check('describe: a minus sign, not a hyphen', d2?.text === '−9% to win', d2?.text);
check('describe: shared window counts the others', d2?.others === 2);
check('describe: rounds to zero, no label', describeSwing({ dp: 0.004, n: 1 }) === null);
check('describe: never claims 100', describeSwing({ dp: 1, n: 1 })?.text === '+99% to win');
check('describe: nothing, nothing', describeSwing(null) === null && describeSwing(undefined) === null);

check('turning: at the bar', isTurningPoint({ dp: TURNING_MIN, n: 1 }));
check('turning: a drop counts as much as a rise', isTurningPoint({ dp: -0.2, n: 2 }));
check('turning: under the bar', !isTurningPoint({ dp: TURNING_MIN - 0.001, n: 1 }));
check('turning: no label, not a turning point', !isTurningPoint(null));

/* ---------- end to end: readings -> labels -> words ---------- */

// Three polls. wr1 scores between the first two; between the second and
// third the clock runs and nothing scores, which must label nothing even
// though P moved.
{
  const a = reading(s(0), 20, 25, { wr1: 12, rb1: 8, qb2: 20, NE: 5 }, 0.40, null);
  const b = reading(s(25), 26.3, 25, { wr1: 18.3, rb1: 8, qb2: 20, NE: 5 }, 0.52, 0.42);
  const c = reading(s(50), 26.3, 25, { wr1: 18.3, rb1: 8, qb2: 20, NE: 5 }, 0.55, 0.55);
  const sw = [swingBetween(a, b), swingBetween(b, c)].filter(Boolean);
  check('e2e: clock-only movement is no window', sw.length === 1);
  const { labels } = attribute(sw, [play('td', 18, ['wr1']), play('run', 40, ['rb1'])]);
  check('e2e: the catch reads +10% to win', describeSwing(labels.get('td'))?.text === '+10% to win');
  check('e2e: it is a turning point', isTurningPoint(labels.get('td')));
  check('e2e: the run after it has no label', !labels.has('run'));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
