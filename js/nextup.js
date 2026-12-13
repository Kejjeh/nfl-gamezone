// Next up: when an NFL team's starter is ruled out, doubtful, or tagged with
// a concussion, the backups behind him on Sleeper's depth chart, and which of
// them are free agents in your league. Pure; the view and the notification
// are nextup-ui.js.
//
// Why it exists: on 2026-12-13 Cleveland's lead back was in the concussion
// protocol on Wednesday and ruled out on Friday, and the RB3 behind him was
// picked up at 12:43 AM Saturday by another manager. Nothing here said so:
// the usage alert needs the touches to have happened already, and the
// handcuffs list covers only your own running backs.
//
// What counts, so a gap never reads as news:
//   - "Down" is Sleeper's live injury tag on the projection row (refreshed
//     every ten minutes): winprob.isOut() (Out, IR, Doubtful, Sus, PUP...)
//     or any tag at all on a concussion. A player with no row is not judged.
//   - A down player matters only if he was the starter: the top of his room
//     on the depth chart, or he averaged NEXTUP_RULE.minOpps targets plus
//     carries over his games in the last completed weeks. Sleeper demotes an
//     injured starter down its chart (Judkins read 5th on Sunday), so the
//     chart alone would miss exactly the case this was built for; a fringe
//     player scratched as a coach's decision matters under neither rule.
//   - A room is the team and position, and for a receiver his depth-chart
//     spot (LWR, RWR, SWR): the slot receiver's backup is the next slot
//     receiver. A receiver with no such spot is in no room.
//   - The backups are the healthy players next on the chart in that room.
//     Nothing here guesses a backup from names or snaps; a player with no
//     depth order is not listed.
//   - Ranked by Sleeper's projection for the fantasy playoff weeks when the
//     rest-of-season numbers are loaded, else this week's. Sleeper's own
//     numbers, scored under the league's rules; no adjustment of our own.
import { isOut, projectedPoints } from './winprob.js';

// The thresholds are the owner's call, and the view states them.
export const NEXTUP_RULE = Object.freeze({
  recentWeeks: 3,                         // completed weeks the usage test reads
  minOpps: { RB: 10, WR: 5, TE: 4 },      // targets + carries per game played
  perRoom: { QB: 1, RB: 3, WR: 2, TE: 2 },// healthy backups listed per room
});

export const POSITIONS = new Set(['QB', 'RB', 'WR', 'TE']);

// A tag that takes a player out of the lineup, or a concussion of any tag
// (the protocol often starts as Questionable and ends as Out on Friday).
// Returns the words to show, or null.
export function downTag(row) {
  if (!row) return null;
  const tag = row.injury ? String(row.injury).trim() : '';
  const part = row.injuryPart ? String(row.injuryPart).trim() : '';
  const tagged = tag && !/^(active|healthy)$/i.test(tag);
  if (isOut(tag)) return part ? `${tag} (${part})` : tag;
  if (tagged && /concussion/i.test(part)) return `${tag} (${part})`;
  return null;
}

// A receiver's room is his spot; a receiver with no spot, or a return or
// odd spot (Sleeper lists KR, PR, and a WR at RB or TE), has no room: who
// is next behind him is not on the chart, so nothing is said about him.
const WR_SPOTS = new Set(['LWR', 'RWR', 'SWR']);
const roomKey = (team, pos, spot) => (pos !== 'WR' ? `${team}:${pos}` : WR_SPOTS.has(spot) ? `${team}:WR:${spot}` : null);

// Average targets + carries per game over the given weekly usage tables
// (season.js `usage`: pid -> 0 | [tgt, att, rzTgt, rzAtt]). null when he
// played in none of them.
export function recentOpps(pid, weeks) {
  let games = 0, opps = 0;
  for (const u of weeks || []) {
    const v = u?.[pid];
    if (v === undefined) continue;
    games += 1;
    if (Array.isArray(v)) opps += (v[0] || 0) + (v[1] || 0);
  }
  return games ? opps / games : null;
}

// players: slim table pid -> [name, pos, team, ...]
// depth:   pid -> depth_chart_order;  spots: pid -> depth_chart_position
// rows:    this week's projection rows (Map pid -> { stats, injury, injuryPart, gameId, opp })
// usage:   the last completed weeks' usage tables, any order (array), or null
//          when the season is not loaded: then only the chart's starters count
// ownerOf: pid -> roster id | null;  me: my roster id
// scoring: league rules;  playoff: Map pid -> playoff-weeks points, or null
// Returns { rooms, free, rule } - rooms where a starter is down, each with
// its down players and its backups; free = the free-agent backups, ranked.
export function nextUp({ players, depth, spots, rows, usage = null, ownerOf, me = null, scoring, playoff = null, rule = NEXTUP_RULE }) {
  const rooms = new Map();
  for (const [pid, p] of Object.entries(players || {})) {
    const pos = p?.[1], team = p?.[2];
    if (!POSITIONS.has(pos) || !team || !Number.isFinite(depth?.[pid])) continue;
    const k = roomKey(team, pos, spots?.[pid]);
    if (!k) continue;
    if (!rooms.has(k)) rooms.set(k, { key: k, team, pos, spot: pos === 'WR' ? spots[pid] : null, members: [] });
    rooms.get(k).members.push({ pid, order: depth[pid] });
  }

  const rowOf = (pid) => rows?.get?.(String(pid)) || null;
  const proj = (pid) => {
    const r = rowOf(pid);
    if (!r) return null;
    if (!r.gameId || !r.opp) return 0;            // bye or zero-projection filler
    return Math.round(projectedPoints(r.stats || {}, scoring || {}) * 100) / 100;
  };
  const out = [];
  for (const room of rooms.values()) {
    const m = room.members.sort((a, b) => a.order - b.order || a.pid.localeCompare(b.pid));
    const top = m[0].order;
    const down = [];
    for (const x of m) {
      const tag = downTag(rowOf(x.pid));
      if (!tag) continue;
      const opps = usage ? recentOpps(x.pid, usage) : null;
      const min = rule.minOpps[room.pos];
      const why = x.order === top ? 'starter' : (min != null && opps != null && opps >= min) ? 'usage' : null;
      if (why) down.push({ pid: x.pid, order: x.order, tag, why, opps: opps == null ? null : Math.round(opps * 10) / 10 });
    }
    if (!down.length) continue;
    const downIds = new Set(m.filter((x) => downTag(rowOf(x.pid))).map((x) => x.pid));
    const backups = m.filter((x) => !downIds.has(x.pid)).slice(0, rule.perRoom[room.pos] ?? 2).map((x) => {
      const owner = ownerOf?.(x.pid) ?? null;
      return {
        pid: x.pid, order: x.order, owner,
        mine: owner != null && owner === me,
        free: owner == null,
        proj: proj(x.pid),
        playoff: playoff ? (playoff.get(x.pid) ?? null) : null,
      };
    });
    // A room with nobody healthy left on the chart has no one to name.
    if (!backups.length) continue;
    out.push({ key: room.key, team: room.team, pos: room.pos, spot: room.spot, down, backups });
  }

  const value = (b) => (playoff ? (b.playoff ?? -1) : (b.proj ?? -1));
  const free = [];
  for (const r of out) for (const b of r.backups) if (b.free) free.push({ ...b, room: r.key, team: r.team, pos: r.pos, spot: r.spot, behind: r.down.map((d) => d.pid) });
  free.sort((a, b) => value(b) - value(a) || (b.proj ?? -1) - (a.proj ?? -1) || a.pid.localeCompare(b.pid));
  const best = new Map();
  for (const b of free) if (!best.has(b.room)) best.set(b.room, value(b));
  out.sort((a, b) => (best.get(b.key) ?? -2) - (best.get(a.key) ?? -2) || a.key.localeCompare(b.key));
  return { rooms: out, free, rule };
}

// The mark a notification leaves: the backup and who he is behind, so a
// long injury is announced once, and a second starter going down in the
// same room is news again.
export const markOf = (b) => `${b.pid}>${[...b.behind].sort().join('+')}`;

// The free-agent backups not yet announced, for the notification.
export function fresh(free, seen) {
  const s = new Set(seen || []);
  return (free || []).filter((b) => !s.has(markOf(b)));
}
