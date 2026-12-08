// Stat corrections: the pure part. Sleeper books a week on Tuesday
// (`last_scored_leg`), and stat corrections can still move its matchup
// points for days after. In the playoffs a correction can flip a result
// after the fact. This compares a fresh read of a booked week's matchup
// points with the last read, in whole cents, and says which teams moved
// and whether any game's winner changed.
//
// Sleeper's points are truth here; nothing is recomputed. A team with no
// points in either read is skipped, never read as 0. The first read of a
// week is the baseline and reports nothing.

const cents = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 100));

// rows: Sleeper /matchups/<week> rows ({ roster_id, matchup_id, points }).
export function snapshot(rows) {
  const out = {};
  for (const r of rows || []) {
    const c = cents(r.points);
    if (c != null) out[r.roster_id] = { c, m: r.matchup_id ?? null };
  }
  return out;
}

// prev, next: snapshot()s of the same week. Returns
// [{ roster, from, to, opp, flipped }] (points, not cents), roster order.
// `flipped`: this team's game had a winner (or a tie) that the correction
// changed. A game is judged only when both teams are in both reads.
export function diffSnapshots(prev, next) {
  if (!prev || !next) return [];
  const out = [];
  const oppOf = (snap, rid) => {
    const m = snap[rid]?.m;
    if (m == null) return null;
    const o = Object.keys(snap).find((k) => k !== String(rid) && snap[k].m === m);
    return o == null ? null : o;
  };
  const sign = (a, b) => Math.sign(a - b);
  for (const rid of Object.keys(next).sort((a, b) => Number(a) - Number(b))) {
    if (!prev[rid] || prev[rid].c === next[rid].c) continue;
    const opp = oppOf(next, rid);
    let flipped = false;
    if (opp != null && prev[opp] && next[opp] && oppOf(prev, rid) === opp) {
      flipped = sign(prev[rid].c, prev[opp].c) !== sign(next[rid].c, next[opp].c);
    }
    out.push({ roster: Number(rid), from: prev[rid].c / 100, to: next[rid].c / 100, opp: opp == null ? null : Number(opp), flipped });
  }
  return out;
}

// The booked weeks worth re-reading: the newest booked week and the one
// before it, where corrections still land.
export function weeksToWatch(lastScored, firstWeek = 1) {
  const l = Number(lastScored) || 0;
  return [l - 1, l].filter((w) => w >= firstWeek);
}
