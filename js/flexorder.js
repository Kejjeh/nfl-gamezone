// Keep a late swap open: the pure part of the start/sit popover's
// "flex flexibility" note.
//
// Sleeper locks each player at his own kickoff, and a player in a FLEX slot
// can be swapped for any bench player that slot takes, while one in a
// dedicated slot (RB, WR, TE) only for his own position. So when a FLEX holds
// an early-kickoff player and a dedicated slot holds a later one who also
// fits the FLEX, swapping the two costs nothing - same players, same points -
// and leaves the late player in the slot with the most options if his tag
// turns before his game. This finds those swaps; it never moves a player
// whose game has started or whose kickoff is unknown, and never suggests
// anything that changes who starts.
import { eligible } from './winprob.js';

const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const isFlex = (label) => POSITIONS.filter((p) => eligible(label, p)).length > 1;

// lineup: starter pids in slot order ('0' = empty). slots: the matching
// roster_positions labels. posFor(pid), kickoffOf(pid) -> ms or null,
// startedOf(pid) -> bool. gapMin: how much later counts as later (a 1:00
// game and a 1:00 game are the same window).
// Returns [{ flex, other, early, late, flexLabel, otherLabel, earlyAt, lateAt }]
// (slot indexes, pids, ms), at most one per FLEX slot, latest kickoff first.
export function flexMoves({ lineup, slots, posFor, kickoffOf, startedOf, gapMin = 30 }) {
  if (!Array.isArray(lineup) || !Array.isArray(slots) || lineup.length !== slots.length) return [];
  const gap = gapMin * 60 * 1000;
  const ok = (pid) => pid && pid !== '0' && !startedOf(pid) && Number.isFinite(kickoffOf(pid));
  const used = new Set();
  const out = [];
  slots.forEach((label, i) => {
    if (!isFlex(label)) return;
    const a = String(lineup[i]);
    if (!ok(a)) return;
    let best = null;
    slots.forEach((other, j) => {
      if (j === i || used.has(j) || isFlex(other)) return;
      const b = String(lineup[j]);
      if (!ok(b)) return;
      if (kickoffOf(b) - kickoffOf(a) < gap) return;
      if (!eligible(label, posFor(b)) || !eligible(other, posFor(a))) return;
      if (!best || kickoffOf(b) > kickoffOf(best.late)) best = { j, late: b };
    });
    if (!best) return;
    used.add(best.j);
    out.push({ flex: i, other: best.j, early: a, late: best.late, flexLabel: label, otherLabel: slots[best.j],
      earlyAt: kickoffOf(a), lateAt: kickoffOf(best.late) });
  });
  return out.sort((x, y) => y.lateAt - x.lateAt);
}
