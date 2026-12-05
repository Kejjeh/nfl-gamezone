// Play swing: how much each play moved YOUR fantasy matchup's win chance.
//
// Pure. matchup.js hands in one reading per Sleeper matchups poll; feed.js
// hands in the plays. Nothing here fetches, and no fantasy point is computed:
// every number is Sleeper's (totals and per-player points from `matchups`)
// or the header's own P(win) (winprob.js).
//
// The honest unit is the WINDOW between two readings, not the play. Sleeper
// moves a total when it has counted a play, and the page sees that on its
// next poll; all it knows is that the points changed somewhere inside the
// window. So:
//
// - The change is split in two. P can move with no play at all, because the
//   clock runs (a lead is worth more with less time left) and projections are
//   refetched. matchup.js recomputes P with the PREVIOUS totals under the
//   CURRENT clock and projections (pHeld); `dp = p - pHeld` is the part the
//   points caused. Only that part is ever put on a play.
// - The window's change goes to the plays, inside the window, of the starters
//   whose own Sleeper points moved (the movers). A starter whose points did
//   not move (an incompletion, a 0-yard run) gets nothing.
// - A mover whose points moved with no play of his (a defence's sack) makes
//   the window shared too: the play shown is not the whole story.
// - When more than one such play shares a window, the change is NOT split
//   between them: Sleeper's update cannot tell them apart and play text is
//   never parsed for points (CLAUDE.md). Each card says how many it shares
//   with. Measured on week 12 of 2026 (two public 10-team leagues, ten
//   matchups, 2,955 plays): at the 25-second live poll 96.7% of windows that
//   hold a starter's play hold exactly one; at 60 seconds, 81.2%. With the
//   one-window lookback below, about 95.9% and 75.4% of windows with a mover
//   still have exactly one candidate (README, "What a play did to your
//   matchup").

// A window longer than this is not attributed at all. The live poll is 25 s;
// anything much longer is a page that slept or a throttled tab, and a change
// smeared over minutes of plays says nothing about any one of them.
export const MAX_GAP = 3 * 60e3;

// Sleeper can count a play after the poll that followed it. When a mover has
// no play inside the window, his unclaimed plays this far back are used
// instead, still marked as shared if there are several.
export const LATE_SLACK = 2 * 60e3;

// A per-player change below a cent is rounding, not a play.
const CENT = 0.005;

// "Turning points" keeps plays that moved the chance this much. Five points,
// the same bar the feed uses for an ESPN game swing (BIG_SWING). The owner's
// call, not a fitted number; the chip's title states it.
export const TURNING_MIN = 0.05;

const finite = (x, what) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`playswing: ${what} is not a number (${x})`);
  return x;
};

const sameList = (a, b) => a.length === b.length && a.every((x, i) => String(x) === String(b[i]));

// One reading pair -> { t0, t1, dp, drift, movers, unexplained } or null.
// null means there is nothing to say: no previous reading, a pre-game
// reading, a lineup change, a gap too long, or nothing moved.
export function swingBetween(prev, cur) {
  if (!prev || !cur) return null;
  if (prev.phase === 'pre' || cur.phase === 'pre') return null;
  finite(prev.t, 'previous reading time');
  finite(cur.t, 'reading time');
  if (cur.t <= prev.t) throw new Error(`playswing: readings out of order (${prev.t} then ${cur.t})`);
  if (cur.t - prev.t > MAX_GAP) return null;
  if (!sameList(prev.mine, cur.mine) || !sameList(prev.theirs, cur.theirs)) return null;

  const p = finite(cur.p, 'P(win)');
  const pHeld = finite(cur.pHeld, 'P(win) at the previous totals');
  const dMy = finite(cur.my, 'my total') - finite(prev.my, 'previous my total');
  const dOpp = finite(cur.opp, 'their total') - finite(prev.opp, 'previous their total');

  const movers = [];
  let unexplained = false;
  const sums = { mine: 0, theirs: 0 };
  for (const [side, ids] of [['mine', cur.mine], ['theirs', cur.theirs]]) {
    for (const raw of ids) {
      const pid = String(raw);
      if (!pid || pid === '0') continue;
      const a = prev.pts?.[pid];
      const b = cur.pts?.[pid];
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        // Cannot compare him, so cannot say the others are the whole story.
        if (a !== b) unexplained = true;
        continue;
      }
      const d = b - a;
      if (Math.abs(d) < CENT) continue;
      movers.push({ pid, side, dpts: d });
      sums[side] += d;
    }
  }
  // Sleeper's total is its starters' points, so the movers must add up to
  // the change in each total. If they do not, something moved that no
  // starter's number shows, and no play gets the credit.
  if (Math.abs(sums.mine - dMy) > 0.011 || Math.abs(sums.theirs - dOpp) > 0.011) unexplained = true;

  if (!movers.length && !unexplained) return null;
  return {
    t0: prev.t, t1: cur.t,
    dp: p - pHeld,
    drift: pHeld - finite(prev.p, 'previous P(win)'),
    movers,
    unexplained,
  };
}

// Windows -> plays. `swings` are swingBetween() results; `plays` are
// { id, ts, pids } with ts the ESPN wallclock and pids every starter (either
// side) the play involves. Returns { labels: Map(playId -> label), counts }.
// A label is { dp, n, uncovered, t0, t1, late }: n is how many plays share
// the window, `uncovered` how many movers moved with no play to show for it
// (a defence's sack or points-allowed band has no play of its own).
//
// Per mover, the candidates are his unclaimed plays from one window-length
// before t0 up to t1. A play one poll back that no window claimed is either
// one that scored nothing or one Sleeper counted late, and Sleeper's numbers
// cannot tell those apart, so it shares rather than losing to the newer one.
// A mover with nothing there falls back to LATE_SLACK.
//
// Recomputed from scratch whenever plays or windows change, because ESPN can
// deliver a play after the Sleeper poll that counted it.
export function attribute(swings, plays) {
  const labels = new Map();
  const out = { labels, unplaced: 0, unexplained: 0, late: 0, uncovered: 0 };
  const sorted = [...(plays || [])].sort((a, b) => a.ts - b.ts);
  const claimed = new Set();

  for (const w of [...(swings || [])].sort((a, b) => a.t1 - b.t1)) {
    finite(w.t0, 'window start');
    finite(w.t1, 'window end');
    finite(w.dp, 'window change');
    if (w.unexplained) { out.unexplained += 1; continue; }
    const movers = [...new Set(w.movers.map((m) => m.pid))];
    if (!movers.length) continue;
    const span = w.t1 - w.t0;
    const his = (pid, from) => sorted.filter((p) => !claimed.has(p.id)
      && p.ts > from && p.ts <= w.t1 && p.pids.includes(pid));

    const picked = new Map();
    let uncovered = 0;
    for (const pid of movers) {
      let mine = his(pid, w.t0 - span);
      if (!mine.length) mine = his(pid, w.t0 - LATE_SLACK);
      if (!mine.length) uncovered += 1;
      for (const p of mine) picked.set(p.id, p);
    }
    if (!picked.size) { out.unplaced += 1; continue; }
    const late = [...picked.values()].some((p) => p.ts <= w.t0);
    if (late) out.late += 1;
    if (uncovered) out.uncovered += 1;
    for (const p of picked.values()) {
      claimed.add(p.id);
      labels.set(p.id, { dp: w.dp, n: picked.size, uncovered, t0: w.t0, t1: w.t1, late });
    }
  }
  return out;
}

// Saved windows come back from localStorage. Anything malformed is dropped
// and counted, so one bad entry cannot make attribute() refuse the week.
export function cleanSwings(saved) {
  if (!Array.isArray(saved)) return { swings: [], dropped: 0 };
  const swings = saved.filter((w) => w && typeof w === 'object'
    && [w.t0, w.t1, w.dp].every((x) => typeof x === 'number' && Number.isFinite(x))
    && w.t1 > w.t0 && Array.isArray(w.movers)
    && w.movers.every((m) => m && typeof m.pid === 'string'));
  return { swings, dropped: saved.length - swings.length };
}

// The card's words: whole points, the same rounding as the header, and never
// 100. `others` is how many other plays share the window; `shared` is true
// when it is not this play's alone - other plays, or a mover with no play.
// null when the change rounds to nothing - "+0% to win" is not worth a tag.
export function describeSwing(label) {
  if (!label) return null;
  const pts = Math.min(99, Math.round(Math.abs(finite(label.dp, 'label change')) * 100));
  if (!pts) return null;
  const others = Math.max(0, (label.n || 1) - 1);
  const uncovered = Math.max(0, label.uncovered || 0);
  return {
    text: `${label.dp > 0 ? '+' : '−'}${pts}% to win`,
    others,
    uncovered,
    shared: others > 0 || uncovered > 0,
  };
}

export function isTurningPoint(label) {
  return !!label && Math.abs(label.dp) >= TURNING_MIN;
}
