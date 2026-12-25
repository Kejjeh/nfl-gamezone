// Injury-tag changes: the pure part. Sleeper's projection rows carry each
// player's live injury tag (projections.js, refetched at most every ten
// minutes). This compares the tags with the ones last seen and says what
// changed, for the players a manager cares about this week: every player on
// their roster, and the opponent's starters.
//
// Rules, so a gap never reads as news:
//   - A player is compared only when he has a row now AND had one before.
//     A row that is missing (no game, a failed fetch, a slimmer list) is not
//     "healthy" and is not a change; his last known tag is kept.
//   - The first look at a week is the baseline: nothing is reported, or
//     opening the page on Sunday would announce every tag set since Friday.
//   - A tag is compared case- and space-insensitively; null, '' and
//     'Active' all mean no tag.
import { isOut } from './winprob.js';

const norm = (t) => {
  const s = t == null ? '' : String(t).trim();
  return !s || s.toLowerCase() === 'active' || s.toLowerCase() === 'healthy' ? null : s;
};
const same = (a, b) => (a == null ? b == null : b != null && a.toLowerCase() === b.toLowerCase());

// baseline: { pid: tag|null } or null (never looked). rows: Map pid -> row
// with `.injury`. watch: Map pid -> { side: 'mine'|'theirs', starter }.
// Returns { changes: [{ pid, from, to, side, starter }], next } where next is
// the baseline to store; changes is empty on the first look.
export function diffTags(baseline, rows, watch) {
  const next = { ...(baseline || {}) };
  const changes = [];
  for (const [pid, w] of watch) {
    const row = rows?.get(String(pid));
    if (!row) continue;
    const to = norm(row.injury);
    const known = baseline != null && Object.hasOwn(baseline, pid);
    if (known && !same(norm(baseline[pid]), to)) {
      changes.push({ pid: String(pid), from: norm(baseline[pid]), to, side: w.side, starter: !!w.starter });
    }
    next[pid] = to;
  }
  return { changes, next };
}

// How much a change matters, for ordering and for whether to buzz: 2 a
// starter of yours now out (or back), 1 anything else of yours or a
// starter of theirs ruled out, 0 the rest.
export function weight(c) {
  const outNow = isOut(c.to), wasOut = isOut(c.from);
  if (c.side === 'mine' && c.starter && outNow !== wasOut) return 2;
  if (c.side === 'mine') return 1;
  return outNow && !wasOut ? 1 : 0;
}

export function describe(c, name) {
  const from = c.from || 'no tag', to = c.to || 'no tag';
  const whose = c.side === 'mine' ? (c.starter ? 'your starter' : 'your bench') : 'their starter';
  return `${name} (${whose}): ${from} → ${to}`;
}

// What to do about it, only where it is plain: your starter ruled out with
// his game still to come, or your bench player cleared. `started`: his game
// has kicked off, so Sleeper has locked him and there is nothing to do.
export function advice(c, started) {
  if (c.side !== 'mine' || started) return null;
  if (c.starter && isOut(c.to) && !isOut(c.from)) return 'swap him out before his kickoff';
  if (!c.starter && isOut(c.from) && !isOut(c.to)) return 'he is available again';
  return null;
}
