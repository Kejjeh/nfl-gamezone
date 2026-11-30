// The matchup preview: both lineups side by side, slot by slot.
//
// Pure: no DOM, no fetch, no state. It takes two buildSide() results (the
// same ones the header's forecast is built from) and Sleeper's own numbers,
// and returns rows for matchup.js to draw. Tested offline by
// tools/winprob-test.mjs.
//
// What it will not do:
//   - compute a matchup total. The totals are Sleeper's `matchups` points,
//     passed in as each side's `now` and handed back untouched. A sum of the
//     per-player points would miss anything Sleeper scores that is not in
//     `players_points`, and would disagree with the Sleeper app.
//   - put a win-probability number on anything before kickoff. Pre-game the
//     forecast is barely better than a coin flip (CLAUDE.md), so a swing is a
//     rank and a word there, never a figure.
import * as wp from './winprob.js';

// How many starters per side are marked as swinging the result, and the
// smallest swing worth marking. 0.01 is the header's "Matters most" floor:
// under one point of win chance the marker would be noise.
export const SWING_TOP = 3;
export const SWING_FLOOR = 0.01;

// One starter's cell.
//
//   status   'empty'    an empty lineup slot ("0")
//            'no-game'  bye, or a team the scoreboard does not carry
//            'pre'      not kicked off; `kickoff` is the ESPN date, or null
//            'live'     playing; `points` is Sleeper's so far, or null
//            'done'     played;  `points` likewise
//            'unknown'  a game in a state ESPN has never sent - said, not guessed
//   proj     the projection under the league's rules, or null when Sleeper
//            has no projection row for him (not 0: "unprojected" and
//            "projected at nothing" read differently)
function cell(s, pointsFor) {
  if (!s) return null;
  if (!s.pid || s.pid === '0') {
    return { pid: '', pos: '', proj: null, tag: null, out: false, status: 'empty',
      kickoff: null, points: null, hole: null, swing: null };
  }
  let status;
  if (s.noGame) status = 'no-game';
  else if (s.gameState === 'pre') status = 'pre';
  else if (s.gameState === 'in') status = 'live';
  else if (s.gameState === 'post') status = 'done';
  else status = 'unknown';

  let points = null;
  if (status === 'live' || status === 'done') {
    const v = pointsFor ? pointsFor(s.pid) : null;
    // Missing stays missing. A starter Sleeper has no number for shows a
    // dash, not a confident 0.0.
    points = v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
  }
  return {
    pid: s.pid,
    pos: s.pos || '',
    proj: s.projected ? s.proj : null,
    tag: s.tag ?? null,
    out: !!s.out,
    status,
    kickoff: status === 'pre' ? (s.kickoff ?? null) : null,
    points,
    hole: null,
    swing: null,
  };
}

// The starters on one side who still swing the result most, by swing(): rank
// 1 is the biggest. Nothing once the week is settled - every swing is 0.
function topSwings(side, other, phase) {
  if (phase === 'settled') return new Map();
  const out = new Map();
  let rank = 0;
  for (const r of wp.leaderboard(side, other)) {
    if (rank >= SWING_TOP || !(r.swing >= SWING_FLOOR)) break;
    rank += 1;
    out.set(r.index, { rank, value: r.swing });
  }
  return out;
}

// What a swing marker says. Pre-game: its place and a word, no digits beyond
// the rank. Live: whole points of win chance, as the header's tooltip does.
export function describeSwing(swing, phase) {
  if (!swing) return '';
  if (phase === 'pre') return swing.rank === 1 ? 'swings it most' : 'swings it';
  const pts = Math.round((Number(swing.value) || 0) * 100);
  return pts < 1 ? 'under 1 pt' : `${pts} pt${pts === 1 ? '' : 's'} riding`;
}

// The whole preview.
//
//   mine, theirs   buildSide() results; `now` is Sleeper's matchup points
//   slots          league.roster_positions minus BN/IR/TAXI. Used only when it
//                  lines up one-to-one with both lineups; otherwise every
//                  label is left blank and `slotsMatch` says so, because a
//                  wrong label would put a player in a slot he is not in.
//   pointsFor      pid -> Sleeper's players_points for him, or null
//   phase          wp.phaseOf() for this matchup
//   canChange      false once no game in the slate is left to kick off: the
//                  Out/bye/empty warnings are only raised while something can
//                  still be done, the same rule the header follows
export function buildPreview({ mine, theirs, slots = [], pointsFor = null, phase, canChange = true }) {
  if (!mine || !theirs) throw new Error('buildPreview needs both sides');
  if (!['pre', 'live', 'settled'].includes(phase)) throw new Error(`buildPreview: unknown phase ${phase}`);

  const a = mine.starters || [], b = theirs.starters || [];
  const n = Math.max(a.length, b.length);
  const slotsMatch = Array.isArray(slots) && slots.length === a.length && slots.length === b.length;
  const labels = slotsMatch ? slots : [];

  // The same check the header runs on your lineup, run on both. The slot
  // names go in only when they line up, as in matchup.js.
  const holesA = canChange ? wp.lineupHoles(mine, labels) : [];
  const holesB = canChange ? wp.lineupHoles(theirs, labels) : [];
  const swA = topSwings(mine, theirs, phase);
  const swB = topSwings(theirs, mine, phase);

  const fill = (starter, i, holes, sw) => {
    const c = cell(starter, pointsFor);
    if (!c) return null;
    const h = holes.find((x) => x.index === i);
    if (h) c.hole = { why: h.why, tag: h.tag };
    c.swing = sw.get(i) || null;
    return c;
  };

  const rows = [];
  for (let i = 0; i < n; i += 1) {
    rows.push({
      slot: labels[i] || '',
      mine: fill(a[i], i, holesA, swA),
      theirs: fill(b[i], i, holesB, swB),
    });
  }

  return {
    rows,
    phase,
    slotsMatch,
    // Sleeper's totals, passed straight through.
    totals: { mine: Number(mine.now) || 0, theirs: Number(theirs.now) || 0 },
    holes: { mine: holesA.length, theirs: holesB.length },
    lengthsDiffer: a.length !== b.length,
  };
}
