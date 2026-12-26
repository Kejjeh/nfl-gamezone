// Streamers: which free agents would help THIS week, by Sleeper's own
// projection scored under the league's rules.
//
// Compare mode answers "is anyone better for the rest of the season" on
// season points per game. That is the wrong question for a kicker or a
// defence picked up for one week, or for a hole an injury opened on a Friday:
// the answer there is "who is projected to score the most on Sunday, among
// the players I can still add and start". Sleeper already projects every
// player each week (projections.js fetches it for the header's forecast), so
// this ranks that number rather than inventing one.
//
// Pure: no state, no DOM, no fetch. The view is in players.js.
//
// What it does NOT do:
// - It never adds its own matchup adjustment. Sleeper's projection already
//   prices the opponent in; the opponent's points-allowed rank is shown as
//   context only, never mixed into the order.
// - It never ranks a player who cannot help this week: rostered anywhere in
//   the league, tagged out (winprob.isOut, the header's own rule), no game
//   this week, or his game already kicked off (Sleeper locks him). Each is
//   counted, so the view can say how many were left out and why.
import { projectedPoints, isOut, eligible } from './winprob.js';

// The chips the player view already has. FLEX means the RB/WR/TE pool.
const POS_FILTER = {
  QB: ['QB'], RB: ['RB'], WR: ['WR'], TE: ['TE'], K: ['K'], DEF: ['DEF'],
  FLEX: ['RB', 'WR', 'TE'],
};

// What each of my lineup slots is worth this week, as the comparison a
// pickup has to beat. `mine` is a winprob.buildSide() result for my lineup,
// `slots` the roster_positions labels in the same order.
//
// A slot whose player's game has started is locked and cannot be swapped, so
// it is no target. An empty slot, a player tagged out or one with no game is
// worth 0 - the same rule as waiver alerts' "empty slot = 0".
// Returns null when the labels do not line up with the lineup: then which slot
// a free agent could go into is unknown, and a guess could suggest an illegal
// move (startSit refuses on the same condition).
export function slotValues(mine, slots) {
  const list = mine?.starters || [];
  if (!Array.isArray(slots) || slots.length !== list.length || !list.length) return null;
  return list.map((st, i) => {
    const empty = !st.pid || st.pid === '0';
    const zero = empty || st.out || st.noGame;
    return {
      index: i,
      slot: slots[i],
      pid: empty ? null : st.pid,
      proj: zero ? 0 : st.proj,
      locked: !empty && st.started,
      why: empty ? 'empty' : st.out ? 'out' : st.noGame ? 'no game' : null,
    };
  });
}

// The weakest open slot that takes this position: the one a pickup would
// replace. null if no open slot accepts the position at all.
export function targetFor(pos, values) {
  let best = null;
  for (const v of values || []) {
    if (v.locked || !eligible(v.slot, pos)) continue;
    if (!best || v.proj < best.proj) best = v;
  }
  return best;
}

// rows:     Map pid -> { stats, injury, pos, team, opp, gameId, name }
//           (projections.js keeps these off Sleeper's projection rows)
// owned:    Set of every rostered player id in the league
// values:   slotValues() result
// scoring:  the league's scoring settings, unmerged (season.settings())
// pos:      'all' or a key of POS_FILTER
// started:  (team) => true once that team's game has kicked off
// calledOff: (team) => true when that team's game was called off
// q:        optional search text, matched on name or team
export function streamers({ rows, owned, values, scoring, pos = 'all', started = () => false, calledOff = () => false, q = '', limit = 30 }) {
  const counts = { considered: 0, out: 0, noGame: 0, started: 0, noSlot: 0 };
  if (!rows || !values) return { list: [], counts };

  const allowed = pos === 'all' ? null : POS_FILTER[pos];
  const needle = String(q || '').trim().toLowerCase();
  const list = [];

  for (const [pid, r] of rows) {
    if (owned?.has(pid)) continue;
    if (!r?.pos || (allowed && !allowed.includes(r.pos))) continue;
    if (needle && !`${r.name || ''} ${r.team || ''}`.toLowerCase().includes(needle)) continue;

    // A row with no game id is bye filler; a row with a game but no opponent
    // is filler too (six kickers in week 14 of 2026, every one projected 0).
    if (!r.gameId || !r.opp || calledOff(r.team)) { counts.noGame += 1; continue; }
    if (isOut(r.injury)) { counts.out += 1; continue; }
    if (started(r.team)) { counts.started += 1; continue; }
    const target = targetFor(r.pos, values);
    if (!target) { counts.noSlot += 1; continue; }

    counts.considered += 1;
    const proj = projectedPoints(r.stats, scoring);
    list.push({
      pid, name: r.name || pid, pos: r.pos, team: r.team, opp: r.opp,
      injury: r.injury || null, proj,
      gain: proj - target.proj,
      target,
    });
  }

  // Biggest gain over the slot first. Within one position every candidate
  // faces the same slot, so this is projection order; across positions it
  // stops a 16-point QB who would lose to your 20-point QB from topping an
  // 8-point kicker who fills an empty slot (seen on "All", 2026-12-04).
  // Ties: projection, then id, so the order never jitters between renders.
  list.sort((a, b) => (b.gain - a.gain) || (b.proj - a.proj)
    || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0));
  return { list: list.slice(0, limit), total: list.length, counts };
}
