// Points needed: the live header's plain-numbers line beside the win chance.
// Their projected final is Sleeper's points so far plus what the model
// expects from their starters still to play (pWin's projB); what you need is
// that, less your points so far. Beside it, what your own starters still to
// play are expected to add (pWin's muA), and how many of them there are.
//
// Live only: before kickoff the projections are barely better than a coin
// flip (CLAUDE.md, win probability), and a "need 112.4" pre-game would read
// as a measured target. Nothing here is a total of its own; the points so far
// are Sleeper's, the rest is the model the header already uses.

// result: wp.pWin(mine, theirs). mine: buildSide() for your lineup.
// Returns { need, target, toCome, left } or null.
export function pointsNeeded(result, mine, phase) {
  if (phase !== 'live' || !result || result.settled) return null;
  if (![result.projB, result.muA].every(Number.isFinite) || !mine) return null;
  const left = (mine.starters || []).filter((s) => s.f > 0).length;
  return { need: result.projB - (Number(mine.now) || 0), target: result.projB, toCome: result.muA, left };
}

export function needText(n) {
  if (!n) return '';
  const one = (x) => x.toFixed(1);
  if (n.need <= 0) return `Already past their projected ${one(n.target)}`;
  const who = n.left === 1 ? '1 starter left projects' : `${n.left} starters left project`;
  return `Need ${one(n.need)} more to pass their projected ${one(n.target)} · ${n.left ? `${who} ${one(n.toCome)}` : 'none of yours left to play'}`;
}
