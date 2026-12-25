// Table-driven tests for js/winprob.js.
//
//   node tools/winprob-test.mjs
//
// Offline and deterministic. The eight fixtures in live-pwin-fixtures.mjs are
// real held-out snapshots of this league paired with the probability the
// gridiron reference implementation produced for them, so this harness checks
// the browser's arithmetic against a number computed in another language in
// another repo - not against itself.
//
// Everything else here is the part the fixtures cannot reach: they carry `f`
// and `proj` already computed, so the game clock and the projection scoring
// are tested directly.
import { state } from '../js/state.js';
import * as wp from '../js/winprob.js';
import * as preview from '../js/preview.js';
import { CONSTS, OT_FRACTION } from '../js/winprob-consts.js';
import { FIXTURES, MODEL } from './live-pwin-fixtures.mjs';

let pass = 0;
const failures = [];

function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

function near(name, got, want, tol) {
  if (Number.isFinite(got) && Math.abs(got - want) <= tol) { pass += 1; return; }
  failures.push(`${name}\n      got  ${got}\n      want ${want} +/- ${tol}`);
}

/* ------------------------------------------------- the held-out fixtures */

check('the fixtures are the shipped model', MODEL, CONSTS.version);
check('all eight fixtures are present', FIXTURES.length, 8);

// The fixture carries `now` per starter; a side's `now` is their sum, which is
// what Sleeper's matchup `points` holds.
const sideOf = (starters) => ({
  now: starters.reduce((t, s) => t + (s.now || 0), 0),
  starters,
});

let worst = 0;
FIXTURES.forEach((fx, i) => {
  const got = wp.pWin(sideOf(fx.sides[0]), sideOf(fx.sides[1])).p;
  worst = Math.max(worst, Math.abs(got - fx.expected_p));
  near(`fixture #${i} reproduces ${fx.expected_p}`, got, fx.expected_p, 0.0005);
});
// Stated rather than merely asserted: if a later change leaves the fixtures
// passing but drifts the error towards the tolerance, that is worth seeing.
check('the worst fixture error is far inside the tolerance', worst < 0.0002, true);

// The model should also be on the right side of most of these outcomes. Not a
// measure of accuracy - eight snapshots prove nothing - just a guard against
// a sign flip that still lands inside the tolerance on symmetric cases.
{
  const right = FIXTURES.filter((fx) => {
    const p = wp.pWin(sideOf(fx.sides[0]), sideOf(fx.sides[1])).p;
    return (p > 0.5) === (fx.won === 1);
  }).length;
  check('the favourite won in all eight', right, 8);
}

// Swapping the sides must mirror the probability exactly.
FIXTURES.forEach((fx, i) => {
  const a = wp.pWin(sideOf(fx.sides[0]), sideOf(fx.sides[1])).p;
  const b = wp.pWin(sideOf(fx.sides[1]), sideOf(fx.sides[0])).p;
  near(`fixture #${i} is symmetric under a swap`, a + b, 1, 1e-9);
});

/* ------------------------------------------------------------- the clock */

check('a clock parses', wp.clockSeconds('7:30'), 450);
check('a two-digit minute parses', wp.clockSeconds('12:05'), 725);
check('tenths under a minute parse', wp.clockSeconds('43.2'), 43.2);
check('an empty clock is missing, not zero', wp.clockSeconds(''), null);
check('a null clock is missing', wp.clockSeconds(null), null);
check('nonsense is missing', wp.clockSeconds('halftime'), null);

const game = (state_, period, clock) => ({ state: state_, period, clock });

check('before kickoff the whole game is left', wp.remainingFraction(game('pre', null, null)), 1);
check('a final game has nothing left', wp.remainingFraction(game('post', 4, '0:00')), 0);
// No game at all is zero, not one: a bye or an empty slot must not invent
// points on its side.
check('no game at all is nothing left', wp.remainingFraction(null), 0);
check('an undefined game is nothing left', wp.remainingFraction(undefined), 0);

check('Q2 7:30 is 0.625', wp.remainingFraction(game('in', 2, '7:30')), 0.625);
check('halftime is exactly half', wp.remainingFraction(game('in', 2, '0:00')), 0.5);
check('the opening kickoff is the whole game', wp.remainingFraction(game('in', 1, '15:00')), 1);
check('the two-minute warning in Q4 is 1/30th',
  wp.remainingFraction(game('in', 4, '2:00')), 120 / 3600);
check('Q4 0:00 is nothing left', wp.remainingFraction(game('in', 4, '0:00')), 0);

check('overtime is a stub', wp.remainingFraction(game('in', 5, '10:00')), OT_FRACTION);
check('a second overtime is the same stub', wp.remainingFraction(game('in', 6, '10:00')), OT_FRACTION);

// Degrade, never throw: ESPN has sent a live game with fields missing before.
check('a live game with no period has just kicked off',
  wp.remainingFraction(game('in', null, null)), 1);
check('a live game with an unreadable clock keeps its own quarter',
  wp.remainingFraction(game('in', 3, 'halftime')), (900 + 900) / 3600);
check('an unknown state is treated as over',
  wp.remainingFraction(game('weird', 2, '7:30')), 0);

/* ------------------------------------------- projections become points */

// A real week-9 Sleeper projection row for a kicker, captured 2026-11-15.
// Projections split missed field goals by distance and carry one 50-plus
// made band; the league scores a single fgmiss and a 50-59 band.
const KICKER = {
  fga: 2.32, fgm: 2, fgm_20_29: 0.31, fgm_30_39: 0.46, fgm_40_49: 0.41,
  fgm_50p: 0.41, fgm_yds: 67.44,
  fgmiss_30_39: 0.04, fgmiss_40_49: 0.04, fgmiss_50p: 0.12,
  gp: 1, pts_ppr: 8.57, xpa: 2.83, xpm: 2.71, xpmiss: 0.13,
};
const LEAGUE = {
  fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50_59: 5, fgm_60p: 6,
  fgmiss: -1, xpm: 1, xpmiss: -1, rec: 1,
};

check('the projection row really carries no plain fgmiss', 'fgmiss' in KICKER, false);
check('and no fgm_50_59', 'fgm_50_59' in KICKER, false);

const derived = wp.derivedKeys(KICKER, LEAGUE);
near('fgmiss is the sum of the distance bands', derived.fgmiss, 0.20, 1e-9);
near('the 50-plus band becomes fgm_50_59', derived.fgm_50_59, 0.41, 1e-9);

// 0.31*3 + 0.46*3 + 0.41*4 + 0.41*5 + 2.71*1 - 0.13 - 0.20
near('a kicker scores under the league rules',
  wp.projectedPoints(KICKER, LEAGUE), 8.38, 0.005);

// The whole reason the aliases exist: without them a kicker is short by the
// 50-plus band and the misses, measured at 1.43 points on average across the
// 30 real week-9 kicker rows.
near('without the aliases the same kicker is 1.85 short',
  wp.projectedPoints(KICKER, LEAGUE) - 8.38 + 1.85,
  1.85, 0.005);
{
  const naive = Object.entries(LEAGUE)
    .reduce((t, [k, w]) => t + (typeof KICKER[k] === 'number' ? KICKER[k] * w : 0), 0);
  near('the naive dot product drops 2.05 of made kicks and 0.20 of misses',
    wp.projectedPoints(KICKER, LEAGUE) - naive, 2.05 - 0.20, 0.005);
}

// A league that does not score a key must not have it invented.
{
  const noMiss = { fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, xpm: 1 };
  check('a league that ignores misses gets no fgmiss', 'fgmiss' in wp.derivedKeys(KICKER, noMiss), false);
  check('and no fgm_50_59 either', 'fgm_50_59' in wp.derivedKeys(KICKER, noMiss), false);
}
// An upstream row that already carries the key is left alone rather than
// doubled - the weekly stats files carry both forms.
{
  const both = { ...KICKER, fgmiss: 3 };
  check('a row that already has fgmiss keeps it', 'fgmiss' in wp.derivedKeys(both, LEAGUE), false);
  near('and it is scored as given', wp.projectedPoints(both, LEAGUE),
    wp.projectedPoints(KICKER, LEAGUE) - 0.20 * -1 + 3 * -1, 0.005);
}

// A team defence: points-allowed tiers are 0/1 indicators, so the plain dot
// product handles them and nothing is derived.
{
  const DEF = { sack: 2.27, int: 0.69, fum_rec: 0.53, def_td: 0.16, blk_kick: 0.05,
    pts_allow: 15, pts_allow_14_20: 1, yds_allow: 283.09 };
  const rules = { sack: 1, int: 2, fum_rec: 2, def_td: 6, blk_kick: 2, pts_allow_14_20: 1 };
  check('a defence needs nothing derived', Object.keys(wp.derivedKeys(DEF, rules)).length, 0);
  near('a defence scores off its tier indicator', wp.projectedPoints(DEF, rules), 6.77, 0.005);
  // The raw points-allowed number must not be scored unless the league says so.
  check('raw pts_allow is ignored when unscored',
    wp.projectedPoints(DEF, rules) === wp.projectedPoints({ ...DEF, pts_allow: 99 }, rules), true);
}

check('no stats means no points', wp.projectedPoints(null, LEAGUE), 0);
check('no scoring means no points', wp.projectedPoints(KICKER, null), 0);

/* ------------------------------------------------------------ out tags */

for (const tag of ['Out', 'OUT', 'IR', 'Doubtful', 'Inactive', ' out ']) {
  check(`"${tag}" means he is done`, wp.isOut(tag), true);
}
for (const tag of ['Questionable', 'Probable', '', null, undefined]) {
  check(`"${tag}" does not zero him`, wp.isOut(tag), false);
}

/* ------------------------------------------------------- the arithmetic */

const starter = (pos, proj, f) => ({ pos, proj, f });

{
  const t = wp.starterTerms(starter('QB', 20, 1));
  near('a full game of a QB is all his projection', t.mu, 20, 1e-9);
  near('and his spread is a + b*proj', t.sd, CONSTS.a.QB + CONSTS.b.QB * 20, 1e-9);
}
{
  const t = wp.starterTerms(starter('QB', 20, 0));
  check('a finished starter contributes no mean', t.mu, 0);
  check('and no spread', t.sd, 0);
}
{
  // The spread shrinks as f^(g/2) = f^0.39. The study's prose calls that
  // faster than a square root; it is slower, because an exponent under 0.5
  // keeps more at every f < 1. Asserted in the direction the arithmetic
  // actually goes, so the wrong sentence cannot creep back into the code.
  const half = wp.starterTerms(starter('WR', 10, 0.5)).sd;
  const full = wp.starterTerms(starter('WR', 10, 1)).sd;
  near('half a game leaves f^(g/2) of the spread', half / full, Math.pow(0.5, CONSTS.g / 2), 1e-9);
  check('which is MORE than a square root would leave', half / full > Math.SQRT1_2, true);
  near('0.762 of it, against a square root 0.707', half / full, 0.7624, 0.0001);
}
{
  // An empty lineup slot: Sleeper writes "0" there and the caller resolves it
  // to nothing at all.
  const t = wp.starterTerms({ pos: '', proj: 0, f: 0 });
  check('an empty slot contributes nothing', [t.mu, t.sd], [0, 0]);
  // An unknown position degrades to mean-only rather than throwing.
  const u = wp.starterTerms(starter('LB', 10, 1));
  check('an unknown position still carries its mean', u.mu, 10);
  check('but contributes no spread', u.sd, 0);
}
{
  const t = wp.starterTerms(starter('RB', -3, 1));
  check('a negative projection cannot shrink the spread below its floor',
    t.sd, CONSTS.a.RB);
  check('though its mean stays negative', t.mu, -3);
}
{
  check('f is clamped above 1', wp.starterTerms(starter('QB', 10, 4)).mu, 10);
  check('and below 0', wp.starterTerms(starter('QB', 10, -1)).mu, 0);
}

// A settled week must read 0 or 1. This is the handoff's own acceptance test:
// load a finished week and every starter has f = 0.
{
  const done = (now) => ({ now, starters: [starter('QB', 20, 0), starter('RB', 10, 0)] });
  const ahead = wp.pWin(done(100), done(90));
  check('a finished week that is won reads 1', ahead.p, 1);
  check('and says it is settled', ahead.settled, true);
  check('a finished week that is lost reads 0', wp.pWin(done(90), done(100)).p, 0);
  // A dead tie with nothing left is the only honest 50%.
  check('an exact tie with nothing left is a coin flip', wp.pWin(done(90), done(90)).p, 0.5);
}

{
  // Level scores, identical lineups, everything still to play: a coin flip.
  const side = () => ({ now: 0, starters: [starter('QB', 20, 1), starter('RB', 12, 1)] });
  const r = wp.pWin(side(), side());
  near('two identical sides at kickoff are a coin flip', r.p, 0.5, 1e-9);
  near('with no margin', r.margin, 0, 1e-9);
  near('and a projected final of their projections', r.projA, 32, 1e-9);
  check('a live week is not settled', r.settled, false);
}

{
  // `now` is taken as given and never summed from the starters: Sleeper's
  // matchup total is the truth this app uses everywhere.
  const withNow = { now: 50, starters: [starter('QB', 20, 1)] };
  const r = wp.pWin(withNow, { now: 0, starters: [starter('QB', 20, 1)] });
  near('the side totals are now plus what is still to come', r.projA, 70, 1e-9);
  check('a starter-level now field is ignored by pWin',
    wp.pWin({ now: 50, starters: [{ pos: 'QB', proj: 20, f: 1, now: 999 }] },
      { now: 0, starters: [starter('QB', 20, 1)] }).projA, 70);
}

check('a bigger lead is never less likely to hold',
  wp.pWin({ now: 20, starters: [starter('QB', 20, 1)] },
    { now: 0, starters: [starter('QB', 20, 1)] }).p
  >= wp.pWin({ now: 10, starters: [starter('QB', 20, 1)] },
    { now: 0, starters: [starter('QB', 20, 1)] }).p, true);

/* --------------------------------------------------------- matters most */

{
  // Two starters, one with his whole game left and one finished. Only the
  // first can still score, so only the first has any leverage.
  const mine = { now: 40, starters: [starter('WR', 15, 1), starter('WR', 15, 0)] };
  const theirs = { now: 40, starters: [starter('WR', 15, 1), starter('WR', 15, 1)] };

  check('a finished starter swings nothing', wp.swing(mine, theirs, 1), 0);
  check('a live starter swings something', wp.swing(mine, theirs, 0) > 0, true);
  check('an index off the end is harmless', wp.swing(mine, theirs, 9), 0);
  check('leverage is the handoff name for the same thing', wp.leverage, wp.swing);

  const board = wp.leaderboard(mine, theirs);
  check('the leaderboard ranks the live starter first', board[0].index, 0);
  check('and carries every starter', board.length, 2);
  check('a swing is never negative', board.every((r) => r.swing >= 0), true);

  // The same quantity on either side of the matchup: it answers "how much is
  // riding on this man", which is a question about him, not about who he
  // plays for.
  check('an opponent starter swings too', wp.swing(theirs, mine, 0) > 0, true);
}
{
  // The man with more still to come matters more, which is the whole point of
  // the marker.
  const mine = { now: 0, starters: [starter('RB', 20, 1), starter('RB', 4, 1)] };
  const theirs = { now: 0, starters: [starter('RB', 24, 1)] };
  check('the bigger remaining projection has the bigger swing',
    wp.swing(mine, theirs, 0) > wp.swing(mine, theirs, 1), true);
}

/* ------------------------------------------------------------- the CDF */

near('Phi(0) is a half', wp.phi(0), 0.5, 1e-9);
// 1.96 is the rounded quantile: Phi(1.96) is 0.97500210, not 0.975. The
// approximation's own error bound is 1.5e-7, so it is asserted against the
// true value rather than the textbook rounding.
near('Phi(1.96) is 0.97500210', wp.phi(1.96), 0.9750021048517796, 1e-6);
near('Phi(-1.96) mirrors it', wp.phi(-1.96), 0.0249978951482204, 1e-6);
near('and the exact 97.5th percentile lands on 0.975',
  wp.phi(1.959963984540054), 0.975, 1e-6);
near('Phi(1) is the textbook 0.8413', wp.phi(1), 0.8413447, 1e-6);
check('Phi is monotonic', wp.phi(0.5) < wp.phi(0.6), true);
check('Phi stays inside 0 and 1 far out', wp.phi(40) <= 1 && wp.phi(-40) >= 0, true);

/* ------------------------------------------ assembling a side for the UI */

{
  // A real week-12 shape: Sleeper lineup ids, an empty slot written "0", a
  // bye, an Out tag, a live game and a starter Sleeper never projected.
  const ROWS = {
    qb: { stats: { pass_yd: 250, pass_td: 2 }, injury: null },
    out: { stats: { rec: 5, rec_yd: 60 }, injury: 'Out' },
    q: { stats: { rec: 4, rec_yd: 50 }, injury: 'Questionable' },
    k: { stats: KICKER, injury: null },
  };
  const GAMES = {
    qb: game('in', 3, '7:30'),
    out: game('pre'),
    q: game('pre'),
    k: game('post'),
    np: game('pre'),
    // 'bye' has no game at all
  };
  const POS = { qb: 'QB', out: 'WR', q: 'WR', k: 'K', np: 'RB', bye: 'TE', odd: 'LB' };
  GAMES.odd = game('pre');
  const RULES = { ...LEAGUE, pass_yd: 0.04, pass_td: 4, rec_yd: 0.1 };
  const side = wp.buildSide({
    ids: ['qb', '0', 'bye', 'out', 'q', 'k', 'np', 'odd'],
    now: 31.4,
    scoring: RULES,
    rowFor: (pid) => ROWS[pid] || null,
    posFor: (pid) => POS[pid] || '',
    gameFor: (pid) => GAMES[pid] || null,
  });
  const by = Object.fromEntries(side.starters.map((s) => [s.pid, s]));

  check('now is Sleeper\'s total, passed through untouched', side.now, 31.4);
  check('every lineup slot becomes a starter, in order', side.starters.map((s) => s.pid),
    ['qb', '0', 'bye', 'out', 'q', 'k', 'np', 'odd']);
  check('an empty slot ("0") has nothing to play', by['0'].f, 0);
  check('a starter with no game on the board has nothing to play', by.bye.f, 0);
  check('an Out tag zeroes what is left even before kickoff', by.out.f, 0);
  check('and is flagged', by.out.out, true);
  check('Questionable plays', by.q.f, 1);
  check('a finished game has nothing left', by.k.f, 0);
  near('a live game carries its clock share', by.qb.f, (900 + 450) / 3600, 1e-9);
  near('a projection is scored under the league rules', by.qb.proj, 18, 1e-9);
  near('a kicker goes through the aliases', by.k.proj, 8.38, 0.005);
  check('a starter with game left and no projection is reported, not hidden',
    side.unprojected, ['np', 'odd']);
  check('and so is a position the model has no constants for', side.unknownPos, ['odd']);
  check('a bye with no projection is not reported - he has nothing to play', side.unprojected.includes('bye'), false);
}

{
  const S = (proj, f) => ({ pos: 'RB', proj, f });
  near('share to come: all of it before kickoff',
    wp.shareToCome({ starters: [S(10, 1)] }, { starters: [S(20, 1)] }), 1, 1e-12);
  near('share to come is weighted by projection',
    wp.shareToCome({ starters: [S(10, 0), S(30, 1)] }), 0.75, 1e-12);
  check('share to come with nothing projected is 0, not NaN', wp.shareToCome({ starters: [] }), 0);
  // An Out starter, or one with no game, scores nothing whenever the clock
  // reads: his projection is neither played nor to come. Counting it in the
  // total but never as to-come made two Out starters read as a game under
  // way before any kickoff, and the header showed a percentage pre-game.
  near('an Out starter is not part of the share',
    wp.shareToCome({ starters: [S(10, 1), { proj: 30, f: 0, out: true }] }), 1, 1e-12);
  near('nor is a starter with no game',
    wp.shareToCome({ starters: [S(10, 1), { proj: 30, f: 0, noGame: true }] }), 1, 1e-12);
  // But an Out tag that lands after he has played (hurt Thursday, tagged
  // Friday) does not unplay his game: what he banked stays in the share.
  near('an Out starter who already played is still part of it',
    wp.shareToCome({ starters: [S(10, 1), { proj: 30, f: 0, out: true, started: true }] }), 0.25, 1e-12);
  near('a finished starter still is',
    wp.shareToCome({ starters: [S(10, 1), S(30, 0)] }), 0.25, 1e-12);

  check('over 90% to come is pre-game', wp.phaseOf({ settled: false }, 0.95), 'pre');
  check('90% exactly is live (the study bucket is >90%)', wp.phaseOf({ settled: false }, 0.9), 'live');
  check('settled beats any share', wp.phaseOf({ settled: true }, 1), 'settled');

  const names = { me: 'Mine', them: 'Theirs' };
  for (const p of [0.5, 0.52, 0.58, 0.61, 0.3, 0.9]) {
    const d = wp.describe({ p, margin: 0, settled: false }, 'pre', names);
    check(`pre-game at ${p} shows no number at all`, /\d/.test(d.text), false);
    check(`pre-game at ${p} says coin flip`, /coin flip/.test(d.text), true);
  }
  check('pre-game leans the right way',
    wp.describe({ p: 0.6 }, 'pre', names).text, 'Pre-game: near a coin flip, leaning Mine');
  check('and the other way',
    wp.describe({ p: 0.4 }, 'pre', names).text, 'Pre-game: near a coin flip, leaning Theirs');
  check('pre-game says why in its tooltip',
    /barely better than a coin flip/.test(wp.describe({ p: 0.6 }, 'pre', names).title), true);
  check('live is a whole percent', wp.describe({ p: 0.6437 }, 'live', names).text, '64% to win');
  check('live never claims 100% while games remain',
    wp.describe({ p: 0.9996 }, 'live', names).text, '99% to win');
  check('or 0%', wp.describe({ p: 0.0001 }, 'live', names).text, '1% to win');
  check('a settled week says who won', wp.describe({ p: 1, margin: 3 }, 'settled', names).text, 'Won');
  check('or that nobody did', wp.describe({ p: 0.5, margin: 0 }, 'settled', names).text, 'Tied');
  check('or lost', wp.describe({ p: 0, margin: -3 }, 'settled', names).text, 'Lost');
  check('a missing probability says nothing rather than 50%',
    wp.describe({ p: NaN }, 'live', names).text, '');
}

/* ------------------------------------------------- lineup slot eligibility */

// Sleeper's roster_positions vocabulary. FLEX is RB/WR/TE and nothing else: a
// QB in a FLEX is not a legal lineup in a standard league.
{
  for (const pos of ['RB', 'WR', 'TE']) check(`FLEX takes a ${pos}`, wp.eligible('FLEX', pos), true);
  for (const pos of ['QB', 'K', 'DEF']) check(`FLEX refuses a ${pos}`, wp.eligible('FLEX', pos), false);
  check('SUPER_FLEX takes a QB', wp.eligible('SUPER_FLEX', 'QB'), true);
  check('SUPER_FLEX refuses a K', wp.eligible('SUPER_FLEX', 'K'), false);
  check('WRRB_FLEX takes an RB', wp.eligible('WRRB_FLEX', 'RB'), true);
  check('WRRB_FLEX refuses a TE', wp.eligible('WRRB_FLEX', 'TE'), false);
  check('REC_FLEX takes a TE', wp.eligible('REC_FLEX', 'TE'), true);
  check('REC_FLEX refuses an RB', wp.eligible('REC_FLEX', 'RB'), false);
  check('a named slot takes its own position', wp.eligible('QB', 'QB'), true);
  check('and nothing else', wp.eligible('QB', 'RB'), false);
  check('DEF takes a DEF', wp.eligible('DEF', 'DEF'), true);
  // A slot this module has never seen is matched exactly rather than guessed
  // at: suggesting an illegal swap is worse than suggesting none.
  check('an unknown slot only takes its own name', wp.eligible('MYSTERY_FLEX', 'RB'), false);
  check('no position is eligible nowhere', wp.eligible('FLEX', ''), false);
  check('no slot takes nobody', wp.eligible('', 'RB'), false);
  check('bench slots are never lineup slots', wp.eligible('BN', 'RB'), false);
}

/* --------------------------------------------- holes in the lineup (Out) */

{
  const ROWS = {
    out: { stats: { rec: 5 }, injury: 'Out' },
    ir: { stats: { rec: 5 }, injury: 'IR' },
    q: { stats: { rec: 4 }, injury: 'Questionable' },
    liveout: { stats: { rec: 4 }, injury: 'Out' },
    doneout: { stats: { rec: 4 }, injury: 'Out' },
  };
  const GAMES = { out: game('pre'), ir: game('pre'), q: game('pre'),
    liveout: game('in', 2, '5:00'), doneout: game('post') };
  const POS = { out: 'WR', ir: 'RB', q: 'WR', bye: 'TE', liveout: 'WR', doneout: 'WR' };
  const side = wp.buildSide({
    ids: ['out', '0', 'bye', 'q', 'ir', 'liveout', 'doneout'],
    now: 0,
    scoring: { rec: 1 },
    rowFor: (pid) => ROWS[pid] || null,
    posFor: (pid) => POS[pid] || '',
    gameFor: (pid) => GAMES[pid] || null,
  });
  const by = Object.fromEntries(side.starters.map((s) => [s.pid, s]));
  check('a pre-game starter has not started', by.out.started, false);
  check('a live one has', by.liveout.started, true);
  check('a finished one has', by.doneout.started, true);
  check('a bye has not started - there is nothing to start', by.bye.started, false);
  check('the injury tag is carried for the words', by.ir.tag, 'IR');

  const holes = wp.lineupHoles(side, ['WR', 'FLEX', 'TE', 'WR', 'RB', 'WR', 'WR']);
  check('the holes are the Out, the empty slot, the bye and the IR, in lineup order',
    holes.map((h) => [h.pid, h.why]),
    [['out', 'out'], ['0', 'empty'], ['bye', 'no-game'], ['ir', 'out']]);
  check('a hole carries its slot', holes[1].slot, 'FLEX');
  check('and its tag', holes[3].tag, 'IR');
  check('Questionable is not a hole', holes.some((h) => h.pid === 'q'), false);
  // Once his game has kicked off he is locked in Sleeper: warning about him
  // then is noise the manager can do nothing about.
  check('an Out starter whose game is live is not a hole', holes.some((h) => h.pid === 'liveout'), false);
  check('nor one whose game is over', holes.some((h) => h.pid === 'doneout'), false);
  check('on IR through his bye: the tag is the reason given',
    wp.lineupHoles({ starters: [{ pid: 'x', out: true, noGame: true, started: false, tag: 'IR' }] }, ['RB']).map((h) => h.why), ['out']);
  const off = wp.buildSide({ ids: ['r'], now: 0, scoring: { rec: 1 }, rowFor: () => ({ stats: { rec: 8 }, injury: null }),
    posFor: () => 'RB', gameFor: () => ({ state: 'post', period: 0, calledOff: true }) });
  check('a game called off is a hole that can still be fixed',
    [off.starters[0].started, off.starters[0].f, wp.lineupHoles(off, ['RB']).map((h) => h.why)], [false, 0, ['no-game']]);
  check('no side, no holes', wp.lineupHoles(null, []), []);
}

/* ---------------------------------------------------------- start / sit */

{
  // A bench player is a buildSide() starter like any other, so the same
  // fields mean the same thing.
  const P = (pid, pos, proj, extra = {}) =>
    ({ pid, pos, proj, f: 1, out: false, started: false, tag: null, ...extra });
  const mine = {
    now: 0,
    starters: [
      P('qb', 'QB', 18),
      P('rb', 'RB', 6),
      P('wr', 'WR', 14),
      P('flex', 'TE', 7),
      P('lock', 'WR', 9, { f: 0.5, started: true }),
      { pid: '0', pos: '', proj: 0, f: 0, out: false, started: false, tag: null },
    ],
  };
  const slots = ['QB', 'RB', 'WR', 'FLEX', 'WR', 'FLEX'];
  const theirs = { now: 0, starters: [P('o1', 'QB', 20), P('o2', 'RB', 15), P('o3', 'WR', 15),
    P('o4', 'WR', 12), P('o5', 'TE', 8), P('o6', 'RB', 10)] };
  const bench = [
    P('rb2', 'RB', 12),
    P('qb2', 'QB', 25),
    P('k2', 'K', 30),
    P('busy', 'WR', 20, { f: 0.4, started: true }),
    P('hurt', 'WR', 20, { f: 0, out: true, tag: 'Out' }),
    P('byeb', 'RB', 0, { f: 0 }),
    P('wr3', 'WR', 3),
  ];
  const res = wp.startSit({ mine, theirs, slots, bench });
  const keys = res.swaps.map((s) => `${s.pid}>${s.replaces}@${s.index}`);

  check('a bench RB is offered for RB and both FLEX slots',
    keys.filter((k) => k.startsWith('rb2>')).sort(),
    ['rb2>0@5', 'rb2>flex@3', 'rb2>rb@1']);
  check('a bench QB only for the QB slot (FLEX is RB/WR/TE)',
    keys.filter((k) => k.startsWith('qb2>')), ['qb2>qb@0']);
  check('a kicker with no K slot is offered nowhere', keys.some((k) => k.startsWith('k2>')), false);
  check('a bench player whose game has kicked off is locked', keys.some((k) => k.startsWith('busy>')), false);
  check('an Out bench player is never offered', keys.some((k) => k.startsWith('hurt>')), false);
  check('a bench player with no game is never offered', keys.some((k) => k.startsWith('byeb>')), false);
  check('a starter whose game has kicked off is never swapped out',
    keys.some((k) => k.endsWith('@4')), false);

  check('swaps are ranked by the change in P(win), biggest first',
    res.swaps.every((s, i) => i === 0 || res.swaps[i - 1].delta >= s.delta), true);
  // Filling an empty slot is the biggest gain on the board: twelve points
  // against nothing.
  check('filling the empty slot ranks first', keys[0], 'rb2>0@5');
  check('each delta is the swap\'s P minus the base', res.swaps.every((s) =>
    Math.abs(s.p - res.base - s.delta) < 1e-12), true);
  near('the base is the lineup as set', res.base, wp.pWin(mine, theirs).p, 1e-12);
  {
    const s = res.swaps.find((x) => x.pid === 'rb2' && x.index === 1);
    const starters = mine.starters.map((x, i) => (i === 1 ? bench[0] : x));
    near('a swap is the same model with one starter replaced',
      s.p, wp.pWin({ ...mine, starters }, theirs).p, 1e-12);
  }
  check('a worse player is offered too, with a negative change',
    res.swaps.find((x) => x.pid === 'wr3' && x.index === 2).delta < 0, true);

  check('slots that do not line up with the lineup are refused, not guessed',
    wp.startSit({ mine, theirs, slots: slots.slice(1), bench }).error.length > 0, true);
  check('and offer no swaps', wp.startSit({ mine, theirs, slots: slots.slice(1), bench }).swaps, []);
  check('an empty bench offers nothing', wp.startSit({ mine, theirs, slots, bench: [] }).swaps, []);

  // The words. Pre-game the model is barely better than a coin flip, so a
  // swap gets an order and a direction, never a number.
  for (const d of [0.2, 0.031, 0.004, -0.01, -0.3, 0]) {
    const t = wp.describeSwap({ delta: d }, 'pre');
    check(`pre-game swap ${d} shows no digit`, /\d/.test(t), false);
  }
  check('pre-game a gain is said in words', wp.describeSwap({ delta: 0.08 }, 'pre'), 'helps');
  check('pre-game a loss is said in words', wp.describeSwap({ delta: -0.08 }, 'pre'), 'hurts');
  check('pre-game nothing is nothing', wp.describeSwap({ delta: 0.0001 }, 'pre'), 'no change');
  check('live a gain is whole points of win chance', wp.describeSwap({ delta: 0.0749 }, 'live'), '+7 pts');
  check('live a loss too', wp.describeSwap({ delta: -0.126 }, 'live'), '−13 pts');
  check('live one point is singular', wp.describeSwap({ delta: 0.012 }, 'live'), '+1 pt');
  check('live a sliver says so rather than +0', wp.describeSwap({ delta: 0.003 }, 'live'), 'under 1 pt');
  check('live a negative sliver too', wp.describeSwap({ delta: -0.003 }, 'live'), 'under 1 pt');
}

/* ---------------------------------------------------- matchup preview */

{
  // Two real-shaped sides from buildSide(), so the preview is tested on the
  // exact objects the header builds, not hand-made ones.
  const ROWS = {
    qb: { stats: { pass_yd: 250, pass_td: 2 }, injury: null },
    rb: { stats: { rush_yd: 80 }, injury: 'Questionable' },
    wrout: { stats: { rec: 5 }, injury: 'Out' },
    live: { stats: { rec: 6, rec_yd: 70 }, injury: null },
    done: { stats: { rec: 4 }, injury: null },
    oqb: { stats: { pass_yd: 300, pass_td: 3 }, injury: null },
    orb: { stats: { rush_yd: 60 }, injury: null },
    owr: { stats: { rec: 3 }, injury: 'IR' },
    // olive and obye have no projection row
  };
  const KICK = '2026-11-29T18:00Z';
  const GAMES = {
    qb: { ...game('pre'), date: KICK }, rb: { ...game('pre'), date: KICK }, wrout: { ...game('pre'), date: KICK },
    live: game('in', 3, '7:30'), done: game('post', 4, '0:00'),
    oqb: { ...game('pre'), date: KICK }, orb: game('in', 2, '1:00'), owr: { ...game('pre'), date: KICK },
    olive: game('in', 1, '3:00'),
  };
  const POS = { qb: 'QB', rb: 'RB', wrout: 'WR', live: 'WR', done: 'TE',
    oqb: 'QB', orb: 'RB', owr: 'WR', olive: 'WR', obye: 'TE' };
  const scoring = { pass_yd: 0.04, pass_td: 4, rush_yd: 0.1, rec: 1, rec_yd: 0.1 };
  const build = (ids, now) => wp.buildSide({
    ids, now, scoring,
    rowFor: (pid) => ROWS[pid] || null,
    posFor: (pid) => POS[pid] || '',
    gameFor: (pid) => GAMES[pid] || null,
  });
  // Sleeper's totals deliberately disagree with any sum of players_points:
  // the preview must carry Sleeper's matchup number, never compute one.
  const mine = build(['qb', 'rb', 'wrout', 'live', 'done', '0'], 31.4);
  const theirs = build(['oqb', 'orb', 'owr', 'olive', 'obye', '0'], 17.9);
  const PTS = { live: 9.5, done: 11.2, orb: 6.1 };   // olive: Sleeper has nothing yet
  const slots = ['QB', 'RB', 'WR', 'WR', 'TE', 'FLEX'];
  const res = wp.pWin(mine, theirs);
  const phase = wp.phaseOf(res, wp.shareToCome(mine, theirs));
  const pv = preview.buildPreview({ mine, theirs, slots, pointsFor: (p) => PTS[p] ?? null, phase });

  check('one row per lineup slot', pv.rows.length, 6);
  check('rows carry their slot labels', pv.rows.map((r) => r.slot), slots);
  check('the totals are Sleeper\'s, untouched', pv.totals, { mine: 31.4, theirs: 17.9 });
  check('not the sum of the per-player points',
    pv.totals.mine === PTS.live + PTS.done, false);

  const m = pv.rows.map((r) => r.mine), t = pv.rows.map((r) => r.theirs);
  check('statuses, mine', m.map((c) => c.status), ['pre', 'pre', 'pre', 'live', 'done', 'empty']);
  check('statuses, theirs', t.map((c) => c.status), ['pre', 'live', 'pre', 'live', 'no-game', 'empty']);
  check('a pre-game starter carries his kickoff', m[0].kickoff, KICK);
  check('and no points', m[0].points, null);
  check('a live starter carries Sleeper\'s points so far', m[3].points, 9.5);
  check('a finished one too', m[4].points, 11.2);
  check('a live starter Sleeper has no number for reads null, not 0', t[3].points, null);
  near('projection is scored under the league\'s rules', m[0].proj, 250 * 0.04 + 2 * 4, 1e-9);
  check('no projection row is null, not 0', t[3].proj, null);
  check('an empty slot has no projection', m[5].proj, null);
  check('the injury tag is carried', m[1].tag, 'Questionable');
  check('Out is carried and flagged', [m[2].tag, m[2].out], ['Out', true]);

  // The same lineupHoles() check the header runs on your side, on theirs too.
  check('my holes: the Out WR and the empty FLEX',
    m.map((c) => c.hole?.why ?? null), [null, null, 'out', null, null, 'empty']);
  check('their holes: the IR WR, the bye and the empty FLEX',
    t.map((c) => c.hole?.why ?? null), [null, null, 'out', null, 'no-game', 'empty']);
  check('a hole carries its tag', t[2].hole.tag, 'IR');
  check('hole counts per side', pv.holes, { mine: 2, theirs: 3 });
  check('Questionable is not a hole', m[1].hole, null);
  {
    const late = preview.buildPreview({ mine, theirs, slots, phase, canChange: false });
    check('no warnings once nothing is left to kick off',
      late.rows.some((r) => r.mine.hole || r.theirs.hole), false);
    check('but a bye still reads as no game', late.rows[4].theirs.status, 'no-game');
  }

  // Swings: per side, biggest first, straight from leaderboard().
  const ranked = (cells) => cells.map((c, i) => [i, c.swing?.rank ?? 0]).filter(([, r]) => r)
    .sort((x, y) => x[1] - y[1]).map(([i]) => i);
  for (const [who, side, other, cells] of [['mine', mine, theirs, m], ['theirs', theirs, mine, t]]) {
    const want = wp.leaderboard(side, other).filter((r) => r.swing >= preview.SWING_FLOOR)
      .slice(0, preview.SWING_TOP).map((r) => r.index);
    check(`${who}: the fixture has starters worth marking`, want.length > 0, true);
    check(`${who}: the marked starters are leaderboard()'s top, in order`, ranked(cells), want);
    check(`${who}: at most ${preview.SWING_TOP} marked`, cells.filter((c) => c.swing).length <= preview.SWING_TOP, true);
  }
  check('a finished starter swings nothing', m[4].swing, null);
  check('an Out starter swings nothing', m[2].swing, null);
  check('an empty slot swings nothing', m[5].swing, null);
  {
    const sw = m.find((c) => c.swing?.rank === 1).swing;
    near('the swing value is swing() itself', sw.value,
      wp.swing(mine, theirs, m.findIndex((c) => c.swing?.rank === 1)), 1e-12);
  }

  // Pre-game: words and order only.
  check('pre-game a top swing is a word', preview.describeSwing({ rank: 1, value: 0.31 }, 'pre'), 'swings it most');
  for (const v of [0.31, 0.04, 0.012]) {
    for (const rank of [1, 2, 3]) {
      check(`pre-game swing ${v} #${rank} shows no digit`,
        /\d/.test(preview.describeSwing({ rank, value: v }, 'pre')), false);
    }
  }
  check('live a swing is whole points', preview.describeSwing({ rank: 1, value: 0.234 }, 'live'), '23 pts riding');
  check('live one point is singular', preview.describeSwing({ rank: 2, value: 0.011 }, 'live'), '1 pt riding');
  check('no swing says nothing', preview.describeSwing(null, 'live'), '');

  {
    const done = preview.buildPreview({ mine, theirs, slots, phase: 'settled', canChange: false });
    check('a settled week marks no swing', done.rows.some((r) => r.mine?.swing || r.theirs?.swing), false);
  }

  // Every game before kickoff, with Out starters on both sides: the phase is
  // pre-game and nothing the preview says about a swing carries a number.
  {
    const preGames = Object.fromEntries(Object.keys(POS).map((k) => [k, { ...game('pre'), date: KICK }]));
    const pb = (ids, now) => wp.buildSide({ ids, now, scoring,
      rowFor: (pid) => ROWS[pid] || null, posFor: (pid) => POS[pid] || '',
      gameFor: (pid) => preGames[pid] || null });
    const a = pb(['qb', 'rb', 'wrout', 'live', 'done'], 0);
    const b = pb(['oqb', 'orb', 'owr', 'olive'], 0);
    const ph = wp.phaseOf(wp.pWin(a, b), wp.shareToCome(a, b));
    check('all games pre-game with Out starters is the pre phase', ph, 'pre');
    const pre = preview.buildPreview({ mine: a, theirs: b, phase: ph });
    const words = pre.rows.flatMap((r) => [r.mine, r.theirs]).filter((c) => c?.swing)
      .map((c) => preview.describeSwing(c.swing, ph));
    check('pre-game some starters are still marked', words.length > 0, true);
    check('pre-game no swing text carries a digit', words.some((w) => /\d/.test(w)), false);
  }

  // Slot labels that do not line up are dropped, not guessed.
  {
    const bad = preview.buildPreview({ mine, theirs, slots: slots.slice(1), phase });
    check('mismatched slots are reported', bad.slotsMatch, false);
    check('and every label is blank', bad.rows.every((r) => r.slot === ''), true);
    check('the warnings still come, without slot names',
      bad.rows[2].theirs.hole?.why, 'out');
  }
  // Unequal lineups pad with null rather than shifting one side.
  {
    const short = build(['oqb', 'orb'], 5);
    const uneven = preview.buildPreview({ mine, theirs: short, slots, phase });
    check('unequal lineups keep the longer length', uneven.rows.length, 6);
    check('and pad the shorter side with null', uneven.rows[3].theirs, null);
    check('and say so', uneven.lengthsDiffer, true);
    check('and do not trust the labels', uneven.slotsMatch, false);
  }
  {
    let threw = false;
    try { preview.buildPreview({ mine, theirs, slots, phase: 'later' }); } catch { threw = true; }
    check('an unknown phase throws rather than guessing which rules apply', threw, true);
  }
  {
    const odd = build(['qb'], 0);
    odd.starters[0].gameState = 'delayed';
    check('a game state ESPN never sent is said, not guessed',
      preview.buildPreview({ mine: odd, theirs: odd, phase: 'live' }).rows[0].mine.status, 'unknown');
  }
}

/* ------------------------------------- a defence in a live game (PA_LIVE) */

{
  const sc = { sack: 1, int: 2, pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4,
    pts_allow_14_20: 1, pts_allow_21_27: 0, pts_allow_28_34: -1, pts_allow_35p: -4 };
  check('band: shutout', wp.allowedBand(0, sc), 10);
  check('band: 6 is 1-6', wp.allowedBand(6, sc), 7);
  check('band: 7 is 7-13', wp.allowedBand(7, sc), 4);
  check('band: 20 / 21', [wp.allowedBand(20, sc), wp.allowedBand(21, sc)], [1, 0]);
  check('band: 35 and up', wp.allowedBand(52, sc), -4);
  check('band: a league that scores none', wp.allowedBand(3, { sack: 1 }), 0);

  const game = { state: 'in', home: { abbr: 'WSH', score: 17 }, away: { abbr: 'DAL', score: 3 } };
  check('opponent score: Sleeper WAS is ESPN WSH', wp.opponentScore(game, 'WAS'), 3);
  check('opponent score: away side', wp.opponentScore(game, 'DAL'), 17);
  check('opponent score: neither side is null, not 0', wp.opponentScore(game, 'NYG'), null);

  // Hand-computed: 20 allowed, a hundredth of the game left, rate 24, sd 10:
  // X ~ N(0.24, 1). Any point at all (X rounds to >= 1) drops the band from
  // 14-20 (1) to 21-27 (0), so the band's expected change is -P(X > 0.5).
  const stats = { sack: 2, int: 1, pts_allow: 24, pts_allow_21_27: 1 };
  const mu = wp.liveDefenceMu({ stats, scoring: sc, f: 0.01, paNow: 20 });
  near('live DEF: band change late in a game', mu, 4 * 0.01 - (1 - wp.phi((0.5 - 0.24) / 1)), 1e-9);
  near('live DEF: the projected band itself is not added', wp.liveDefenceMu({ stats, scoring: sc, f: 0.5, paNow: 40 }), 4 * 0.5, 1e-9);

  // With bands that only fall as points go up, the rest of the game can only
  // cost a defence, so mu never beats the non-band projection still to come.
  let worst = -Infinity;
  for (const f of [0.05, 0.25, 0.5, 0.75, 0.99]) for (let pa = 0; pa <= 45; pa += 3) {
    worst = Math.max(worst, wp.liveDefenceMu({ stats, scoring: sc, f, paNow: pa }) - 4 * f);
  }
  check('live DEF: never above the non-band projection', worst <= 1e-12, true);
  // The old proj * f counted the band twice: a shut-out defence at half time
  // projected to allow 24 read 0.5 * (4 + 0) on top of the 10 already banked.
  const half = wp.liveDefenceMu({ stats, scoring: sc, f: 0.5, paNow: 0 });
  check('live DEF: a half-time shutout expects to lose band points', half < 2 - 3, true);

  const rowFor = (pid) => (pid === 'WAS' || pid === 'NYG' ? { stats, injury: null } : null);
  const side = (g) => wp.buildSide({ ids: ['WAS'], now: 10, scoring: sc, rowFor, posFor: () => 'DEF', gameFor: () => g });
  const live = side({ ...game, period: 3, clock: '15:00' });
  near('buildSide: a live defence carries its own mu', live.starters[0].mu,
    wp.liveDefenceMu({ stats, scoring: sc, f: 0.5, paNow: 3 }), 1e-12);
  const zero = side({ ...game, away: { abbr: 'DAL', score: 0 }, period: 3, clock: '15:00' });
  check('buildSide: a shutout so far is 0 allowed, not unknown', [zero.noOpponent, 'mu' in zero.starters[0]], [[], true]);
  check('buildSide: pre-game keeps proj * f', 'mu' in side({ ...game, state: 'pre' }).starters[0], false);
  const lost = wp.buildSide({ ids: ['NYG'], now: 0, scoring: sc, rowFor, posFor: () => 'DEF',
    gameFor: () => ({ ...game, period: 3, clock: '15:00' }) });
  check('buildSide: a game that names neither side is reported', lost.noOpponent, ['NYG']);
  check('buildSide: ... and keeps proj * f', 'mu' in lost.starters[0], false);
  near('sideTerms uses the defence mu', wp.sideTerms(live).mu, live.starters[0].mu, 1e-12);

  // swing() settles a starter with f = 0; his own mu must not survive that,
  // or his points would be counted in `now` and again in the sum.
  const other = { now: 50, starters: [{ pos: 'WR', proj: 10, f: 0.5 }] };
  const d = live.starters[0];
  const hit = wp.pWin({ now: 10 + d.mu, starters: [{ ...d, f: 0 }] }, other).p;
  const bust = wp.pWin({ now: 10, starters: [{ ...d, f: 0 }] }, other).p;
  near('swing settles a live defence once', wp.swing(live, other, 0), hit - bust, 1e-12);
  check('a settled defence adds nothing', wp.starterTerms({ ...d, f: 0 }).mu, 0);
}

/* ----------------------------------------------------------- the module */

// This path must not touch app state: everything above ran without a league
// connected, which is what makes the harness offline.
check('nothing here connected a league', state.sleeper.leagueId, null);

/* ----------------------------------------------------------------- report */

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
