// FAAB bid guide: what this league has actually paid on waivers, by
// position, and what each team has left. Data only - there is no suggested
// bid anywhere in here, because the bid is the manager's decision. Pure;
// tested by tools/faab-test.mjs on real (anonymised) Sleeper transactions
// (tools/faab-fixtures.mjs). The fetching and drawing is faab-ui.js.
//
// Measured 2026-12-04 on 37 public 2026 leagues, weeks 1-14:
//   - `league.settings.waiver_type` was 2 in 32 leagues and 0 in 5. Every
//     waiver claim in a type-2 league carried `settings.waiver_bid` (3,395 of
//     3,395 processed, 4,642 of 4,642 failed); no claim in a type-0 league
//     did (0 of 419). So 2 is FAAB. Type 1 was never seen, and any type but 2
//     is read as "this league does not bid" only for the values seen; an
//     unknown one says so instead of guessing.
//   - `waiver_budget` is set on non-FAAB leagues too (the default 100), so it
//     cannot be the test.
//   - Every waiver claim adds exactly one player (8,456 of 8,456), and the
//     roster claiming it is `roster_ids[0]`.
//   - Winner and losers of one claim share the player and `status_updated`
//     (the processing run), but NOT always `leg`: 72 of 1,856 outbid claims
//     outside a guillotine league carry the week before or after the
//     winner's, in the same run. So a claim is paired on (player, run). 62
//     more were outbid by their own team's other claim on the same player,
//     and are not rivals. 1 lost to a commissioner move. A loser's
//     `metadata.notes` reads
//     "This player was claimed by another owner." (3,573 of 4,642 failures);
//     the rest failed for a full roster, a budget, or a locked drop.
//   - A third of winning bids are 0 (1,166 of 3,395).
//   - Remaining budget is `league.settings.waiver_budget` minus the roster's
//     `settings.waiver_budget_used`, which is on every roster (426 of 426).
//     Rebuilding `used` from the winning bids, with budget traded in
//     (`waiver_budget: [{ sender, receiver, amount }]` on a trade) taken off,
//     matched 391 of 426 rosters; the other 35 sit in three leagues whose
//     commissioners reset or edited budgets. So Sleeper's own `used` is the
//     number shown, never a rebuilt one.

export const FAAB_TYPE = 2;
const NOT_FAAB = new Set([0]);           // the only other value measured

// 'faab' | 'none' (a priority league) | 'unknown' (a value never measured).
export function waiverMode(league) {
  const t = league?.settings?.waiver_type;
  if (t === FAAB_TYPE) return 'faab';
  if (NOT_FAAB.has(t)) return 'none';
  return 'unknown';
}

const OUTBID = /claimed by another owner/i;

// One week's /league/<id>/transactions/<week> -> the waiver claims, slimmed
// to what the guide reads. Throws on a payload that is not a list, or on a
// FAAB waiver claim with no numeric bid: either means the shape moved, and an
// empty or bid-less week would read as "nobody paid anything".
export function slimClaims(list, week) {
  if (!Array.isArray(list)) throw new Error(`Sleeper transactions for week ${week} were not a list`);
  const out = [];
  list.forEach((t, i) => {
    if (!t || t.type !== 'waiver') return;
    const where = `week ${week} transaction ${i}`;
    const adds = t.adds && typeof t.adds === 'object' ? Object.keys(t.adds) : [];
    if (adds.length !== 1) throw new Error(`${where}: a waiver claim adds ${adds.length} players, expected 1`);
    const bid = t.settings?.waiver_bid;
    if (typeof bid !== 'number' || !Number.isFinite(bid) || bid < 0) {
      throw new Error(`${where}: a waiver claim has no numeric waiver_bid`);
    }
    const roster = Array.isArray(t.roster_ids) ? t.roster_ids[0] : undefined;
    if (typeof roster !== 'number') throw new Error(`${where}: a waiver claim has no roster`);
    if (t.status !== 'complete' && t.status !== 'failed') return;   // pending: not decided
    out.push({
      week,
      pid: String(adds[0]),
      roster,
      bid,
      won: t.status === 'complete',
      // Only a loser's reason matters: outbid, or failed for its own reasons.
      outbid: t.status === 'failed' ? OUTBID.test(t.metadata?.notes || '') : false,
      run: typeof t.status_updated === 'number' ? t.status_updated : null,
    });
  });
  return out;
}

// Every winning claim, each with the claims it beat: failed claims by other
// teams on the same player in the same processing run whose note says they
// were outbid. Newest first.
export function winningClaims(claims) {
  const groupKey = (c) => `${c.pid}:${c.run ?? `w${c.week}`}`;
  const losers = new Map();
  let otherFailures = 0;
  for (const c of claims) {
    if (c.won) continue;
    if (!c.outbid) { otherFailures += 1; continue; }
    const k = groupKey(c);
    if (!losers.has(k)) losers.set(k, []);
    losers.get(k).push(c);
  }
  const wins = claims.filter((c) => c.won).map((c) => {
    const beat = (losers.get(groupKey(c)) || []).filter((l) => l.roster !== c.roster);
    return {
      ...c,
      rivals: beat.length,
      nextBid: beat.length ? Math.max(...beat.map((l) => l.bid)) : null,
    };
  });
  wins.sort((a, b) => b.week - a.week || (b.run ?? 0) - (a.run ?? 0) || b.bid - a.bid
    || a.pid.localeCompare(b.pid));
  return { wins, otherFailures };
}

// Nearest-rank percentile of a sorted list.
function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[i];
}

// Winning bids by position. posOf(pid) -> 'RB' etc.; a player it cannot place
// is counted under '?' rather than dropped. Shares are of the league's
// starting budget, so a $1,000 league and a $100 one read alike.
export function bidsByPosition(wins, posOf, budget) {
  const by = new Map();
  for (const w of wins) {
    const pos = posOf(w.pid) || '?';
    if (!by.has(pos)) by.set(pos, []);
    by.get(pos).push(w.bid);
  }
  const share = (v) => (budget > 0 && v != null ? Math.round((v / budget) * 1000) / 10 : null);
  const out = [];
  for (const [pos, bids] of by) {
    bids.sort((a, b) => a - b);
    const med = pct(bids, 50);
    const p75 = pct(bids, 75);
    const max = bids[bids.length - 1];
    out.push({
      pos,
      n: bids.length,
      zero: bids.filter((b) => b === 0).length,
      median: med, p75, max,
      medianPct: share(med), p75Pct: share(p75), maxPct: share(max),
    });
  }
  const ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
  const rank = (p) => (ORDER.includes(p) ? ORDER.indexOf(p) : ORDER.length);
  out.sort((a, b) => rank(a.pos) - rank(b.pos) || a.pos.localeCompare(b.pos));
  return out;
}

// What every team has left, Sleeper's own numbers. null for the whole table
// when the league has no numeric budget; a roster without a numeric
// `waiver_budget_used` is listed with `left: null`, never as the full budget.
export function budgets(league, rosters) {
  const budget = league?.settings?.waiver_budget;
  if (typeof budget !== 'number' || !(budget >= 0)) return null;
  return (rosters || []).map((r) => {
    const used = r?.settings?.waiver_budget_used;
    const ok = typeof used === 'number' && Number.isFinite(used);
    return { roster: r.roster_id, used: ok ? used : null, left: ok ? budget - used : null };
  }).sort((a, b) => (b.left ?? -Infinity) - (a.left ?? -Infinity) || a.roster - b.roster);
}
