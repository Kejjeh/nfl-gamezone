// Live fantasy win probability.
//
// Pure functions: no DOM, no fetch, no state. Everything here takes its inputs
// as arguments so `tools/winprob-test.mjs` can run the whole model offline
// against the held-out fixtures that came with the calibration.
//
// The model, fitted and tested in Kejjeh/gridiron (see `js/winprob-consts.js`
// for the numbers and what they are worth):
//
//   for each starter i on each side
//     f    = share of his game still to play
//     mu   = proj * f                     points still to come (a live
//                                         defence: liveDefenceMu)
//     sd   = f^(g/2) * (a[pos] + b[pos] * proj)
//
//   P(A wins) = Phi( (nowA - nowB + sum muA - sum muB) / (k * sqrt(sum sd^2)) )
//
// `now` is Sleeper's own live total and is never recomputed here - the same
// rule the matchup strip already follows. This module only ever adds what is
// still to come.
import { scoreWith } from './season.js';
import { TEAM_ALIASES } from './config.js';
import { CONSTS, OT_FRACTION, OUT_TAGS, PA_LIVE } from './winprob-consts.js';

const QUARTER_SECONDS = 900;
const REGULATION_SECONDS = 3600;

/* ------------------------------------------------------------ the clock */

// ESPN's displayClock is usually "M:SS", but under a minute some feeds send
// tenths ("43.2"). Anything else is a missing clock, not a zero one - see
// remainingFraction.
export function clockSeconds(display) {
  if (display == null) return null;
  const s = String(display).trim();
  if (!s) return null;
  if (s.includes(':')) {
    const [m, sec] = s.split(':');
    const mm = Number(m), ss = Number(sec);
    if (!Number.isFinite(mm) || !Number.isFinite(ss)) return null;
    return mm * 60 + ss;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// How much of a starter's game is still to play, 0..1.
//
// No game at all is 0, not 1: a player on a bye, an empty lineup slot, or
// anyone the scoreboard does not carry will score nothing this week, and
// treating him as a full game still to come would invent points on his side.
export function remainingFraction(game) {
  if (!game) return 0;
  if (game.state === 'pre') return 1;
  if (game.state !== 'in') return 0;           // post, or anything unexpected

  const period = Number(game.period);
  // Live with no period yet means the kickoff has just happened.
  if (!Number.isFinite(period) || period < 1) return 1;
  // Overtime: regulation is spent, so only a stub is left.
  if (period > 4) return OT_FRACTION;

  // A live game with an unreadable clock still has at least the rest of its
  // own quarter to run, so assume the quarter just started rather than
  // dropping the player to zero. Degrade, never throw - ESPN has sent
  // isRedZone with a null downDistanceText before now.
  const secs = clockSeconds(game.clock) ?? QUARTER_SECONDS;
  const left = (4 - period) * QUARTER_SECONDS + secs;
  return Math.min(1, Math.max(0, left / REGULATION_SECONDS));
}

/* ------------------------------------------------- projections -> points */

// Keys a league scores that Sleeper's *projection* rows do not carry, and
// what to build them from. Both were measured against the live endpoint on
// 2026-11-15 (week 9, 3,305 rows):
//
//   fgmiss      projections split misses by distance (fgmiss_30_39, ...) and
//               carry no plain fgmiss; the weekly stats files carry both.
//   fgm_50_59   projections carry one 50-plus band, fgm_50p, and no
//               fgm_50_59 or fgm_60p; the stats files carry both.
//
// The second one is not in the handoff and is the larger of the two. Scoring
// the 30 real week-9 kicker projections against Sleeper's own pts_std:
// without this mapping the mean error is 1.43 points and the worst 2.32; with
// it, 0.016 and 0.050, which is Sleeper's own two-decimal rounding. A plain
// dot product silently under-projects every kicker by about a point and a
// half, and a kicker is a tenth of a lineup.
//
// Each alias applies only if the league actually scores the target key and
// the row does not already carry it, so a league that scores none of these is
// untouched.
const ALIASES = [
  { target: 'fgmiss', from: /^fgmiss_/ },
  // 60-plus field goals are a rounding error against 50-59 (and the two bands
  // are worth 5 and 6 in every preset), so the whole 50-plus band is credited
  // to fgm_50_59 rather than split on a guess.
  { target: 'fgm_50_59', from: /^fgm_50p$/ },
];

// Sum every projection key the alias matches. Exported so the test can assert
// the derivation directly rather than only through a score.
export function derivedKeys(stats, scoring) {
  const out = {};
  if (!stats || !scoring) return out;
  for (const { target, from } of ALIASES) {
    if (!(target in scoring)) continue;        // this league does not score it
    if (typeof stats[target] === 'number') continue;   // already supplied
    let sum = 0, found = false;
    for (const key in stats) {
      if (!from.test(key)) continue;
      const v = stats[key];
      if (typeof v !== 'number') continue;
      sum += v;
      found = true;
    }
    if (found) out[target] = sum;
  }
  return out;
}

// A projection row scored under the league's own settings. Same dot product
// as the season table (`season.scoreWith`), so there is one scoring
// implementation in this repo, not two - plus the derived keys above.
export function projectedPoints(stats, scoring) {
  if (!stats || !scoring) return 0;
  const derived = derivedKeys(stats, scoring);
  return scoreWith(Object.keys(derived).length ? { ...stats, ...derived } : stats, scoring);
}

// Sleeper's injury_status, if it says this player is done for the week.
// Questionable and Probable are deliberately not here: those players mostly
// play, and zeroing them would be a bigger error than leaving them alone.
export function isOut(tag) {
  if (!tag) return false;
  return OUT_TAGS.includes(String(tag).trim().toLowerCase());
}

/* ------------------------------------------------------------ the model */

// Abramowitz & Stegun 7.1.26. Maximum error 1.5e-7, which is four orders
// below the +/-0.0005 the fixtures are checked to, and it costs no dependency.
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * z);
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-z * z));
}

export const phi = (z) => 0.5 * (1 + erf(z / Math.SQRT2));

// One starter's contribution: the points still to come and their spread.
// An unknown position contributes mean but no spread rather than throwing -
// if Sleeper ever adds a slot this does not know, the number degrades instead
// of the panel disappearing.
export function starterTerms(starter, consts = CONSTS) {
  const f = Math.min(1, Math.max(0, Number(starter?.f) || 0));
  const proj = Number(starter?.proj) || 0;
  const a = consts.a[starter?.pos] ?? 0;
  const b = consts.b[starter?.pos] ?? 0;
  const sd = Math.pow(f, consts.g / 2) * (a + b * Math.max(proj, 0));
  // A live defence carries its own `mu` (buildSide, liveDefenceMu): proj * f
  // would count its points-allowed band twice.
  const mu = f > 0 && Number.isFinite(starter?.mu) ? starter.mu : proj * f;
  return { mu, sd };
}

// A side's totals. `now` is passed in, never summed from the starters:
// Sleeper's matchup `points` is the truth this app has always used, and it
// includes anything a starter-by-starter sum would miss.
export function sideTerms(side, consts = CONSTS) {
  let mu = 0, variance = 0;
  for (const s of side?.starters || []) {
    const t = starterTerms(s, consts);
    mu += t.mu;
    variance += t.sd * t.sd;
  }
  return { now: Number(side?.now) || 0, mu, variance };
}

// P(side A wins), plus the pieces the UI wants to show.
//
// With nothing left to play the spread is zero and the normal CDF is
// undefined, so the result is the settled one: whoever is ahead has won. A
// finished week must read 0 or 1, never 50%.
export function pWin(sideA, sideB, consts = CONSTS) {
  const A = sideTerms(sideA, consts);
  const B = sideTerms(sideB, consts);
  const margin = (A.now - B.now) + (A.mu - B.mu);
  const sd = consts.k * Math.sqrt(A.variance + B.variance);
  const p = sd > 0 ? phi(margin / sd) : (margin > 0 ? 1 : margin < 0 ? 0 : 0.5);
  return {
    p,
    margin,
    sd,
    muA: A.mu,
    muB: B.mu,
    projA: A.now + A.mu,
    projB: B.now + B.mu,
    settled: sd === 0,
  };
}

/* ---------------------------------------------------------- matters most */

// How much one starter still swings the matchup: P(win) if he delivers his
// whole remaining projection, minus P(win) if he delivers nothing.
//
// The handoff writes this as P(win | +10 for him) - P(win), and that does not
// work in this model. P depends on the two side totals and on the spread; a
// flat +10 on the side total is the same number whoever scored it, so every
// starter would tie. The model only tells starters apart through what each
// still has to come, so the question it can actually answer is "how much is
// still riding on this man" - his own best case against his own worst case.
//
// Both branches take his spread off the board, because either way his game is
// decided; what is left is the gap his points make. A starter with nothing
// left to play swings nothing, which is why a finished lineup has no marker.
//
// Always >= 0, and on the same scale for either side, so the opponent's
// starters can be ranked the same way.
export function swing(side, other, index, consts = CONSTS) {
  const starters = side?.starters || [];
  const s = starters[index];
  if (!s || !(Number(s.f) > 0)) return 0;

  const now = Number(side.now) || 0;
  const settled = starters.map((x, i) => (i === index ? { ...x, f: 0 } : x));
  const { mu } = starterTerms(s, consts);

  const hit = pWin({ now: now + mu, starters: settled }, other, consts).p;
  const bust = pWin({ now, starters: settled }, other, consts).p;
  return hit - bust;
}

// Kept as the handoff's name for the same quantity.
export const leverage = swing;

// Every starter's swing, biggest first, carrying the index back so the caller
// can mark the right row.
export function leaderboard(side, other, consts = CONSTS) {
  return (side?.starters || [])
    .map((s, i) => ({ index: i, pos: s.pos, swing: swing(side, other, i, consts) }))
    .sort((x, y) => y.swing - x.swing);
}

/* ------------------------------------------ a defence in a live game */

const PA_BANDS = [
  [0, 'pts_allow_0'], [6, 'pts_allow_1_6'], [13, 'pts_allow_7_13'], [20, 'pts_allow_14_20'],
  [27, 'pts_allow_21_27'], [34, 'pts_allow_28_34'], [Infinity, 'pts_allow_35p'],
];

// What the league pays a defence that has allowed `pa` points.
export function allowedBand(pa, scoring) {
  const n = Math.max(0, Math.round(Number(pa) || 0));
  for (const [hi, key] of PA_BANDS) if (n <= hi) return Number(scoring?.[key]) || 0;
  return 0;
}

const isTeam = (a, b) => {
  const x = String(a || '').toUpperCase(), y = String(b || '').toUpperCase();
  return !!x && (x === y || TEAM_ALIASES[x] === y || TEAM_ALIASES[y] === x);
};

// The score of the team a defence is playing, or null when the game does not
// name the defence on either side (then nothing is assumed).
export function opponentScore(game, team) {
  if (!game?.home || !game?.away) return null;
  if (isTeam(game.home.abbr, team)) return Number(game.away.score) || 0;
  if (isTeam(game.away.abbr, team)) return Number(game.home.score) || 0;
  return null;
}

// Points still to come for a defence in a live game. Sleeper's live total
// already holds allowedBand(points allowed so far), so what is left is the
// rest of the non-band projection plus the expected CHANGE of the band:
//
//   mu = projOther * f + E[band(paNow + X)] - band(paNow),  X ~ N(rate f, sd sqrt(f))
//
// The opponent's raw score stands in for points allowed (Sleeper takes off
// the opponent's defensive and return touchdowns): the same approximation the
// gridiron fit made. Graded on 2025-26: a live defence's points still to come
// were 3.5 too high mid-game and 7.1 too high early with proj * f; this reads
// 0.0 and 1.2 (README, "Live win probability").
export function liveDefenceMu({ stats, scoring, f, paNow, pa = PA_LIVE }) {
  const other = {};
  for (const k in stats || {}) if (!k.startsWith('pts_allow')) other[k] = stats[k];
  const projOther = projectedPoints(other, scoring);
  const rate = Number(stats?.pts_allow) > 0 ? Number(stats.pts_allow) : pa.rate;
  const m = rate * f, sdv = pa.sd * Math.sqrt(f);
  const now = Math.max(0, Math.round(Number(paNow) || 0));
  // Discretised normal over whole points more, the left tail folded onto 0.
  let e = 0, total = 0;
  for (let x = 0; x <= 100; x++) {
    const w = x === 0 ? phi((0.5 - m) / sdv) : phi((x + 0.5 - m) / sdv) - phi((x - 0.5 - m) / sdv);
    e += w * allowedBand(now + x, scoring);
    total += w;
  }
  return projOther * f + e / total - allowedBand(now, scoring);
}

/* ------------------------------------------------- assembling a side */

// One side of a matchup, from Sleeper's lineup ids, ready for pWin(). Every
// lookup is passed in, so the test runs it offline:
//
//   rowFor(pid)  -> { stats, injury } | null   (projections.js)
//   posFor(pid)  -> 'QB' | 'RB' | ... | ''     (Sleeper player cache)
//   gameFor(pid) -> normalized ESPN game | null
//
// `now` is Sleeper's own matchup total and is passed through untouched.
//
// What could not be filled is returned rather than quietly zeroed, so the
// header can say the forecast is missing something:
//   unprojected  starters with game still to play and no projection row
//   unknownPos   starters with game still to play whose position the model
//                has no constants for (they add mean but no spread)
//   noOpponent   live defences whose game names neither side as theirs, so
//                their points allowed so far are unknown (they keep proj * f)
export function buildSide({ ids, now, scoring, rowFor, posFor, gameFor, consts = CONSTS }) {
  const starters = [], unprojected = [], unknownPos = [], noOpponent = [];
  for (const raw of ids || []) {
    const pid = raw == null ? '' : String(raw);
    // Sleeper writes an empty lineup slot as "0". It scores nothing.
    if (!pid || pid === '0') {
      starters.push({ pid, pos: '', proj: 0, f: 0, out: false, started: false, tag: null, noGame: true,
        projected: false, gameState: null, kickoff: null });
      continue;
    }
    const row = rowFor(pid);
    const pos = posFor(pid) || '';
    const tag = row?.injury ?? null;
    const out = !!row && isOut(tag);
    // A game called off before kickoff is no game: read as finished, its
    // starter looked locked and the lineup read "Ready".
    const found = gameFor(pid);
    const game = found?.calledOff ? null : found;
    const f = out ? 0 : remainingFraction(game);
    const proj = row ? projectedPoints(row.stats, scoring) : 0;
    // Sleeper locks a player at his own kickoff, so `started` is what decides
    // whether he can still be moved in or out of the lineup. No game at all
    // is not started: a bye can still be benched.
    const started = !!game && game.state !== 'pre';
    if (f > 0 && !row) unprojected.push(pid);
    if (f > 0 && !(pos in consts.a)) unknownPos.push(pid);
    let mu;
    if (pos === 'DEF' && row && f > 0 && game?.state === 'in') {
      const paNow = opponentScore(game, pid);
      if (paNow == null) noOpponent.push(pid);
      else mu = liveDefenceMu({ stats: row.stats, scoring, f, paNow });
    }
    // `projected` keeps "no projection row" apart from "projected at zero",
    // and gameState/kickoff are what the matchup preview says about his game.
    starters.push({ pid, pos, proj, f, out, started, tag, noGame: !game,
      projected: !!row, gameState: game ? game.state : null, kickoff: game?.date ?? null,
      ...(mu === undefined ? {} : { mu }) });
  }
  return { now: Number(now) || 0, starters, unprojected, unknownPos, noOpponent };
}

/* --------------------------------------------- holes and start/sit swaps */

// Which positions each of Sleeper's flex slots (league.roster_positions)
// accepts. Any other slot - QB, RB, WR, TE, K, DEF, DL, LB, DB - takes only
// its own position. A slot this table has never seen is matched exactly
// rather than guessed at, because suggesting an illegal swap is worse than
// suggesting none.
const FLEX_SLOTS = {
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
  IDP_FLEX: ['DL', 'LB', 'DB'],
};
const NOT_A_LINEUP_SLOT = new Set(['BN', 'IR', 'TAXI']);

export function eligible(slot, pos) {
  if (!slot || !pos || NOT_A_LINEUP_SLOT.has(slot)) return false;
  const list = FLEX_SLOTS[slot];
  return list ? list.includes(pos) : slot === pos;
}

// Starters who will score nothing this week while there is still time to do
// something about it: an empty slot, a player with no game (bye, or a team the
// scoreboard does not carry), or one tagged out (isOut: Out, IR, Doubtful,
// Inactive). Once his game has kicked off he is locked in Sleeper, so he is no
// longer a hole worth shouting about. `side` is a buildSide() result.
export function lineupHoles(side, slots = []) {
  const out = [];
  (side?.starters || []).forEach((s, index) => {
    if (s.started) return;
    const why = !s.pid || s.pid === '0' ? 'empty'
      : s.out ? 'out'
      : s.noGame ? 'no-game'
      : null;
    if (why) out.push({ index, pid: s.pid, slot: slots[index] || '', why, tag: s.tag ?? null });
  });
  return out;
}

// Every legal single swap of a bench player into a lineup slot, with what it
// does to P(win), biggest gain first.
//
// A swap is legal when the bench player's game has not kicked off (and he is
// not out, and has a game at all - f > 0), the starter he replaces is not yet
// locked, and the slot accepts his position. Both players are pre-game, so
// neither has anything in Sleeper's `now`: swapping them is replacing one
// starter's terms with the other's and nothing else.
//
// `slots` must line up one-to-one with `mine.starters`. If it does not the
// labels are someone else's lineup, and every eligibility answer would be
// wrong while looking right, so it refuses instead.
export function startSit({ mine, theirs, slots, bench, consts = CONSTS }) {
  const starters = mine?.starters || [];
  if (!Array.isArray(slots) || slots.length !== starters.length) {
    return {
      base: null, swaps: [],
      error: `${slots?.length ?? 0} lineup slots for ${starters.length} starters`,
    };
  }
  const base = pWin(mine, theirs, consts).p;
  const swaps = [];
  for (const b of bench || []) {
    if (b.started || b.out || !(Number(b.f) > 0)) continue;
    starters.forEach((cur, index) => {
      if (cur.started || !eligible(slots[index], b.pos)) return;
      const next = starters.map((x, i) => (i === index ? b : x));
      const p = pWin({ ...mine, starters: next }, theirs, consts).p;
      swaps.push({ pid: b.pid, index, slot: slots[index], replaces: cur.pid, p, delta: p - base });
    });
  }
  swaps.sort((x, y) => y.delta - x.delta);
  return { base, swaps, error: null };
}

// What a swap's change says. Pre-game the forecast is barely better than a
// coin flip, so a swap gets a direction and its place in the list, never a
// number; live it is whole percentage points of win chance.
const NO_CHANGE = 0.0005;
export function describeSwap(swap, phase) {
  const d = Number(swap?.delta) || 0;
  if (phase === 'pre') {
    if (Math.abs(d) < NO_CHANGE) return 'no change';
    return d > 0 ? 'helps' : 'hurts';
  }
  const pts = Math.round(Math.abs(d) * 100);
  if (pts < 1) return 'under 1 pt';
  return `${d > 0 ? '+' : '−'}${pts} pt${pts === 1 ? '' : 's'}`;
}

// Share of both lineups' projected points still to come, 0..1. This is the
// axis the study bucketed its log loss on, so it is also what decides when
// the forecast is still a pre-game one.
//
// A starter with no game, or tagged out before his kickoff, is left out of
// both sums: his projection is neither played nor still to come. Counted in
// the total alone, two Out starters before any kickoff read as a game under
// way and the header showed a percentage. One tagged out after he has played
// (hurt Thursday, tagged Friday) stays in: his game was played.
export function shareToCome(...sides) {
  let left = 0, all = 0;
  for (const side of sides) {
    for (const s of side?.starters || []) {
      if ((s.out && !s.started) || s.noGame) continue;
      const proj = Math.max(Number(s.proj) || 0, 0);
      all += proj;
      left += proj * Math.min(1, Math.max(0, Number(s.f) || 0));
    }
  }
  return all > 0 ? left / all : 0;
}

// The study's "pre" bucket: more than 90% of projected points still to come.
// Held-out log loss there is 0.663 against a coin flip's 0.693.
export const PRE_GAME_SHARE = 0.9;

export function phaseOf(result, share) {
  if (result?.settled) return 'settled';
  return share > PRE_GAME_SHARE ? 'pre' : 'live';
}

// What the header says. Pre-game it is words only, no number at all: the
// forecast is barely better than a coin flip there and a percentage would
// claim a precision it does not have. Live it is a whole percent, kept off 0
// and 100 while anything is still to play - "100%" with a game running is a
// promise the model cannot make.
export function describe(result, phase, names = {}) {
  const me = names.me || 'You';
  const them = names.them || 'Opponent';
  const p = Number(result?.p);
  if (!Number.isFinite(p)) return { text: '', title: '' };

  if (phase === 'settled') {
    const m = Number(result.margin) || 0;
    return {
      text: m > 0 ? 'Won' : m < 0 ? 'Lost' : 'Tied',
      title: 'Every starter on both sides is finished. Sleeper can still correct a stat for a few days.',
    };
  }
  if (phase === 'pre') {
    const close = Math.abs(p - 0.5) < 0.05;
    return {
      text: close ? 'Pre-game: a coin flip'
        : `Pre-game: near a coin flip, leaning ${p > 0.5 ? me : them}`,
      title: 'Before kickoff this forecast is barely better than a coin flip: '
        + "Sleeper's pre-game projections are weak in this league. "
        + 'It sharpens as games are played.',
    };
  }
  const pct = Math.min(99, Math.max(1, Math.round(p * 100)));
  return {
    text: `${pct}% to win`,
    title: `${me}'s chance to win, from Sleeper's live totals plus the share `
      + "of each starter's projection still to come.",
  };
}
