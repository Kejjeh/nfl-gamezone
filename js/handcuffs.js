// Handcuffs: for each running back on your roster, the next back on his NFL
// team's Sleeper depth chart, and who holds him. Pure; the panel's My Team
// tab draws it (panel.js).
//
// The depth chart is Sleeper's `depth_chart_order` on the player dictionary
// (1 = the starter), kept for running backs only (sleeper.js `depth`). It is
// Sleeper's word, updated by Sleeper; nothing here guesses a backup from
// snaps or names. A back with no order is said to have none, and a team where
// nobody sits below him says so, rather than naming somebody.

// mine: roster pids. players: the slim table (pid -> [name, pos, team, ...]).
// depth: pid -> order (RB only). ownerOf(pid) -> roster id or null.
// Returns one entry per RB of yours, by his order then name:
//   { pid, team, order, cuff, cuffOrder, owner }   owner: roster id | null (free agent)
//   { pid, team, order: null, why: 'no-depth' }    not on the depth chart
//   { pid, team, order, why: 'none-below' }        nobody listed below him
export function handcuffs({ mine, players, depth, ownerOf }) {
  const out = [];
  const byTeam = new Map();
  for (const [pid, p] of Object.entries(players || {})) {
    if (p?.[1] !== 'RB' || !p[2] || !Number.isFinite(depth?.[pid])) continue;
    if (!byTeam.has(p[2])) byTeam.set(p[2], []);
    byTeam.get(p[2]).push({ pid, order: depth[pid] });
  }
  for (const pid of new Set((mine || []).map(String))) {
    const p = players?.[pid];
    if (p?.[1] !== 'RB') continue;
    const team = p[2] || null;
    const order = Number.isFinite(depth?.[pid]) ? depth[pid] : null;
    if (order == null || !team) { out.push({ pid, team, order: null, why: 'no-depth' }); continue; }
    const below = (byTeam.get(team) || []).filter((x) => x.pid !== pid && x.order > order)
      .sort((a, b) => a.order - b.order || a.pid.localeCompare(b.pid));
    if (!below.length) { out.push({ pid, team, order, why: 'none-below' }); continue; }
    const c = below[0];
    out.push({ pid, team, order, cuff: c.pid, cuffOrder: c.order, owner: ownerOf(c.pid) ?? null });
  }
  const nameOf = (pid) => players?.[pid]?.[0] || pid;
  return out.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || nameOf(a.pid).localeCompare(nameOf(b.pid)));
}

// pid -> roster id, from Sleeper's /rosters (players includes IR and taxi).
export function ownerIndex(rosters) {
  const m = new Map();
  for (const r of rosters || []) for (const pid of r.players || []) m.set(String(pid), r.roster_id);
  return (pid) => m.get(String(pid)) ?? null;
}
