// Adds & drops: before you add, claim or drop anyone, what he is worth to you
// in every week left, and what he is worth to each manager you may still face.
//
// Streamers answers "who helps me THIS week" and ROS "who scores most from
// here". Neither says what a player is worth in one later week, or what he
// would be worth to the team you play in it. Those two questions need every
// week at once and the other rosters, so they are asked here.
//
// Pure: no state, no DOM, no fetch. adds-ui.js gathers the inputs and draws.
//
// The numbers, all of them Sleeper's projections under the league's rules:
//
//   * A roster's week is its BEST lineup that week (season.optimalLineup), so
//     a player counts only for what he adds over whoever he pushes out. A bye
//     and a player Sleeper does not project are 0.
//   * Adding one player to a best lineup is worth max(0, his points - a
//     threshold), and the threshold depends only on his position: the lineup is
//     a matching of players to slots, so the newcomer replaces the cheapest
//     starter his position can reach. That threshold is read off once per
//     roster, week and position (`cutoffs`), which is what makes it possible to
//     look at every free agent and every week rather than a short list.
//     adds-test.mjs checks it against a full re-solve on random leagues.
//   * A game that has kicked off is locked. Its starters keep their slots and
//     its other players, free or rostered, can no longer be used.
//   * What a rival gains is also given as `only`: what he loses if this one
//     player is gone and every other free agent is still there for him. If the
//     next defence helps him as much, taking this one stops nothing, however
//     large the gain reads. Never more than the gain itself.
//   * A playoff week counts by the chance you play it, and a rival by the
//     chance you meet him that week (playoffs.simulateTitle's path). They order
//     the lists and are shown in words; no points figure is multiplied by them.
//
// Each of your adds is judged on its own, with one drop to make room.

import { optimalLineup, positionsForSlot } from './season.js';

// What is worth a headline. The owner's call, and the view states it.
export const ADDS_RULE = Object.freeze({
  minPoints: 1,       // projected points in one week, to you or kept from a rival
  weeksAhead: 3,      // this week and the next three; the tables show every week
  minMeet: 0.1,       // chance of facing a rival that week before he is a headline
  shown: 6,
});

const PROBE = 1e6;
const cents = (x) => Math.round(x * 100) / 100;
const real = (pid) => !!pid && pid !== '0';

/* ---------- one roster, one week ---------- */

// The slots and players that can still change. With nothing locked that is all
// of them. With games under way the lineup as set has to be known: a locked
// starter keeps his slot, so without `starters` which slots are open is
// unknown and the week is refused (null) rather than guessed.
function openWeek({ slots, players, starters, ptsOf, posOf, locked }) {
  const pool = (ids) => ids.filter(real).map((id) => ({ id, pos: posOf(id), pts: ptsOf(id) }));
  if (!locked) return { open: slots, pool: pool(players) };
  if (!Array.isArray(starters) || starters.length !== slots.length) return null;
  const open = slots.filter((_, i) => !real(starters[i]) || !locked(starters[i]));
  return { open, pool: pool(players.filter((id) => !locked(id))) };
}

/**
 * The best lineup's total over the slots still open, and for each position the
 * points a newcomer has to beat to get in (Infinity when no open slot takes
 * the position). null when the week cannot be read.
 */
export function cutoffs(a) {
  const w = openWeek(a);
  if (!w) return null;
  const base = optimalLineup(w.open, w.pool).total;
  const cut = {};
  for (const pos of a.positions) {
    if (!w.open.some((s) => positionsForSlot(s).has(pos))) { cut[pos] = Infinity; continue; }
    const t = optimalLineup(w.open, [...w.pool, { id: '\u0000probe', pos, pts: PROBE }]).total;
    cut[pos] = cents(base + PROBE - t);
  }
  return { base, cut };
}

const over = (ctx, pos, pts) => {
  const c = ctx?.cut[pos];
  return c == null || !Number.isFinite(c) ? 0 : Math.max(0, cents(pts - c));
};

/* ---------- who you may face ---------- */

/**
 * Who you play in each week left, and how likely the week is.
 *
 * @param {object} a
 * @param {number[]} a.weeks
 * @param {number}   a.me        your roster id
 * @param {Array}    a.remaining playoffs.buildSeason().remaining: the regular
 *        season's unbooked weeks, [{ week, pairs: [[id, id]] }]
 * @param {Array}    a.path      simulateTitle().path: per round you reached,
 *        { round, sims, opps: [{ id, n }] }; null when there is none
 * @param {number}   a.sims      how many simulations path was counted over
 * @param {Function} a.weeksOf   playoff round -> the weeks it is played in
 * @param {Map}      [a.rows]    week -> Sleeper's matchups rows, for the weeks the
 *        two above say nothing about: the season's first weeks, before there is
 *        anything to simulate from, and any week the simulation refused
 * @returns {{ meet: Map, play: Map, unknown: number[] }} meet: week ->
 *   Map(roster id -> chance); play: week -> chance you have a game that counts.
 *   A week nothing is known about is in `unknown`, with play 1 and nobody to meet.
 */
export function schedule({ weeks, me, remaining = null, path = null, sims = 0, weeksOf = () => [], playoffStart = Infinity, rows = new Map() }) {
  const meet = new Map(), play = new Map(), unknown = [];
  for (const w of weeks) {
    const m = new Map();
    let p = null;
    const booked = remaining?.find((r) => r.week === w);
    if (booked) {
      const pair = booked.pairs.find((x) => x.includes(me));
      p = pair ? 1 : 0;
      if (pair) m.set(pair[0] === me ? pair[1] : pair[0], 1);
    } else if (w >= playoffStart && path && sims > 0) {
      p = 0;
      for (const rd of path) {
        if (!weeksOf(rd.round).includes(w)) continue;
        p = rd.sims / sims;
        for (const o of rd.opps) m.set(o.id, o.n / sims);
      }
    } else {
      const list = rows.get(w) || [];
      const mine = list.find((r) => r.roster_id === me);
      const opp = mine?.matchup_id == null ? null
        : list.find((r) => r.matchup_id === mine.matchup_id && r.roster_id !== me);
      if (opp) { p = 1; m.set(opp.roster_id, 1); }
    }
    if (p == null) { unknown.push(w); p = 1; }
    meet.set(w, m); play.set(w, p);
  }
  return { meet, play, unknown };
}

// The weeks a playoff round is played in: one week each, or with Sleeper's
// round type 1 a final that spans two (ros.horizon refuses type 2).
export function roundWeeks(league, finalRound) {
  const start = Number(league?.settings?.playoff_week_start);
  const two = Number(league?.settings?.playoff_round_type ?? 0) === 1;
  return (r) => (!Number.isInteger(start) || start < 1 ? []
    : r === finalRound && two ? [start + r - 1, start + r] : [start + r - 1]);
}

/* ---------- the comparison ---------- */

/**
 * @param {object}   a
 * @param {string[]} a.slots    the league's lineup slots
 * @param {number}   a.size     roster spots, IR and taxi not counted
 * @param {number}   a.me       your roster id
 * @param {Array}    a.rosters  Sleeper /rosters rows
 * @param {Map}      a.values   ros.rosValues(): pid -> { name, pos, team, injury,
 *        pts, floor, weeks: [{ week, kind, pts, opp }] }
 * @param {Function} a.posOf    pid -> position, for a player with no projection row
 * @param {Array}    a.weeks    [{ week, out?: (pid) => bool, locked?: (pid) => bool,
 *        lineups?: Map(roster id -> starters) }]; `out` is a player tagged out
 *        for THAT week, whose projection is not to be believed
 * @param {Map}      a.meet     schedule().meet
 * @param {Map}      a.play     schedule().play
 */
export function compare({ slots, size, me, rosters, values, posOf = () => '', weeks, meet, play, rule = ADDS_RULE }) {
  const positions = [...new Set(slots.flatMap((s) => [...positionsForSlot(s)]))];
  const takes = new Map(positions.map((p) => [p, slots.filter((s) => positionsForSlot(s).has(p)).length]));
  const pos = (pid) => values.get(pid)?.pos || posOf(pid) || '';
  const cells = new Map();
  for (const [pid, v] of values) cells.set(pid, new Map(v.weeks.map((c) => [c.week, c])));
  // Never below 0: a slot may be left empty, so a defence projected to lose
  // points is worth nothing, and dropping it is not a gain.
  const said = (pid, wk) => {
    const c = cells.get(pid)?.get(wk.week);
    return !c || c.kind !== 'game' || wk.out?.(pid) ? 0 : c.pts;
  };
  const pts = (pid, wk) => Math.max(0, said(pid, wk));

  const ids = (r) => [...new Set((r?.players || []).map(String))].filter(real);
  const owned = new Set(rosters.flatMap(ids));
  const mine = rosters.find((r) => r.roster_id === me);
  if (!mine) return null;
  const parked = new Set([...(mine.reserve || []), ...(mine.taxi || [])].map(String));
  const myIds = ids(mine);
  const active = myIds.filter((p) => !parked.has(p));

  const ctxFor = (roster, players, wk) => cutoffs({
    slots, players, positions, posOf: pos, ptsOf: (p) => pts(p, wk),
    starters: wk.lineups?.get(roster.roster_id), locked: wk.locked || null,
  });

  // Weeks my own lineup could not be read are left out, and said.
  const myCtx = weeks.map((wk) => ctxFor(mine, myIds, wk));
  const used = weeks.filter((_, i) => myCtx[i]);
  const unread = weeks.filter((_, i) => !myCtx[i]).map((w) => w.week);
  const base = myCtx.filter(Boolean);
  const chance = (wk) => play.get(wk.week) ?? 1;
  const weigh = (list) => list.reduce((s, x, i) => s + x * chance(used[i]), 0);

  const free = [];
  for (const pid of values.keys()) {
    if (owned.has(pid) || !takes.has(pos(pid))) continue;
    if (used.some((wk) => pts(pid, wk) > 0 && !wk.locked?.(pid))) free.push(pid);
  }
  const usable = (pid, wk) => (wk.locked?.(pid) ? null : pts(pid, wk));

  // The free agents that could matter to any lineup in a week: as many per
  // position as there are slots for it, and one more to stand in for each.
  const top = used.map((wk) => positions.flatMap((p) => free
    .filter((f) => pos(f) === p && usable(f, wk) > 0)
    .sort((a, b) => pts(b, wk) - pts(a, wk) || (a < b ? -1 : 1))
    .slice(0, takes.get(p) + 1)));

  // A roster's best week with the whole free pool open to it: which free
  // agents it would use, what it would lose without each, and the threshold a
  // player joining the pool (one you drop) would have to beat.
  const withFree = (roster, i) => {
    const wk = used[i];
    const all = [...ids(roster), ...top[i]];
    const solve = (list) => {
      const w = openWeek({ slots, players: list, starters: wk.lineups?.get(roster.roster_id), locked: wk.locked || null, posOf: pos, ptsOf: (p) => pts(p, wk) });
      return w && optimalLineup(w.open, w.pool);
    };
    const best = solve(all);
    if (!best) return null;
    const mineToo = new Set(ids(roster));
    const only = new Map();
    for (const seat of best.lineup) {
      if (!seat.id || mineToo.has(seat.id) || !(seat.pts > 0)) continue;
      only.set(seat.id, Math.max(0, cents(best.total - solve(all.filter((p) => p !== seat.id)).total)));
    }
    return { only, ctx: ctxFor(roster, all, wk) };
  };

  /* rivals: every roster you may face, and what each player would add */
  const rivals = new Map();
  used.forEach((wk, i) => {
    for (const [id, p] of meet.get(wk.week) || []) {
      const r = p > 0 && id !== me ? rosters.find((x) => x.roster_id === id) : null;
      if (!r) continue;
      if (!rivals.has(id)) rivals.set(id, { id, weeks: [] });
      const ctx = ctxFor(r, ids(r), wk);
      rivals.get(id).weeks.push({ week: wk.week, i, meet: p, ctx, pool: ctx ? withFree(r, i) : null });
    }
  });

  // What a rival gains from this player in each week you may face him, and how
  // much of it no other free agent would give him.
  const toRivals = (pid) => {
    const out = [];
    for (const r of rivals.values()) {
      const wks = [];
      for (const w of r.weeks) {
        const x = w.ctx ? usable(pid, used[w.i]) : null;
        const gain = x == null ? 0 : over(w.ctx, pos(pid), x);
        if (!(gain > 0)) continue;
        const only = owned.has(pid) ? over(w.pool.ctx, pos(pid), x) : w.pool.only.get(pid) || 0;
        wks.push({ week: w.week, meet: w.meet, gain, only });
      }
      if (wks.length) out.push({ id: r.id, weeks: wks, weight: wks.reduce((s, w) => s + w.only * w.meet, 0) });
    }
    const most = (r) => Math.max(...r.weeks.map((w) => w.gain * w.meet));
    return out.sort((a, b) => b.weight - a.weight || most(b) - most(a) || a.id - b.id);
  };

  /* your drops: what each player is worth to you, and to them */
  const drops = myIds.map((pid) => {
    const without = used.map((wk) => ctxFor(mine, myIds.filter((p) => p !== pid), wk));
    const loss = used.map((_, i) => Math.max(0, cents(base[i].base - (without[i]?.base ?? base[i].base))));
    return {
      pid, parked: parked.has(pid), loss, lossTotal: cents(loss.reduce((s, x) => s + x, 0)), lossWeight: weigh(loss),
      points: used.map((wk) => ({ week: wk.week, pts: said(pid, wk), kind: cells.get(pid)?.get(wk.week)?.kind || 'missing', out: !!wk.out?.(pid) })),
      total: cents(used.reduce((s, wk) => s + pts(pid, wk), 0)),
      locked: used.some((wk) => wk.locked?.(pid)),
      rivals: toRivals(pid), without,
    };
  });
  // Cheapest first: what the lineup loses, then what it hands a rival, then
  // the points themselves (cover for an injury).
  drops.sort((a, b) => a.lossWeight - b.lossWeight || (a.rivals[0]?.weight || 0) - (b.rivals[0]?.weight || 0)
    || a.total - b.total || (a.pid < b.pid ? -1 : 1));
  // Dropping a player from IR frees no spot. One whose game has started cannot
  // be dropped until the week is over, so the swap is worth nothing that week.
  const cuttable = drops.filter((d) => !d.parked);
  const spot = active.length < size;

  /* the free agents */
  const adds = free.map((pid) => {
    const gain = used.map((wk, i) => { const x = usable(pid, wk); return x == null ? 0 : over(base[i], pos(pid), x); });
    // The drop that leaves you best off with him, and the net of the two.
    let pick = spot ? { drop: null, net: gain, weight: weigh(gain) } : null;
    if (!spot) {
      for (const d of cuttable) {
        const net = used.map((wk, i) => {
          if (wk.locked?.(d.pid)) return 0;
          const x = usable(pid, wk);
          return cents((d.without[i]?.base ?? base[i].base) + (x == null ? 0 : over(d.without[i], pos(pid), x)) - base[i].base);
        });
        const weight = weigh(net);
        if (!pick || weight > pick.weight + 0.005) pick = { drop: d.pid, net, weight };
      }
    }
    return {
      pid, gain, net: pick?.net || gain.map(() => 0), drop: pick?.drop ?? null, noDrop: !pick,
      weight: pick ? pick.weight : 0,
      points: used.map((wk) => ({ week: wk.week, pts: said(pid, wk), kind: cells.get(pid)?.get(wk.week)?.kind || 'missing', locked: !!wk.locked?.(pid), out: !!wk.out?.(pid) })),
      total: cents(used.reduce((s, wk) => s + (usable(pid, wk) ?? 0), 0)),
      rivals: toRivals(pid),
    };
  });
  adds.sort((a, b) => b.weight - a.weight || (b.rivals[0]?.weight || 0) - (a.rivals[0]?.weight || 0)
    || b.total - a.total || (a.pid < b.pid ? -1 : 1));

  /* the best free player per position and week, by what he adds for you */
  const board = positions.map((p) => ({
    pos: p,
    weeks: used.map((wk, i) => {
      const list = free.filter((f) => pos(f) === p && usable(f, wk) > 0)
        .map((f) => ({ pid: f, pts: pts(f, wk), gain: over(base[i], p, pts(f, wk)), opp: cells.get(f)?.get(wk.week)?.opp ?? null }))
        .sort((a, b) => b.pts - a.pts || (a.pid < b.pid ? -1 : 1));
      return { week: wk.week, list: list.slice(0, 3), n: list.length };
    }),
  }));

  return {
    weeks: used.map((w) => w.week), unread,
    base: base.map((b) => b.base),
    adds, drops: drops.map(({ without, ...d }) => d), board,
    rivals: [...rivals.values()].map((r) => ({
      id: r.id,
      weeks: r.weeks.map((w) => ({
        week: w.week, meet: w.meet, read: !!w.ctx, base: w.ctx?.base ?? null,
        best: w.pool ? [...w.pool.only].map(([pid, only]) => ({ pid, only, gain: over(w.ctx, pos(pid), pts(pid, used[w.i])) }))
          .sort((x, y) => y.gain - x.gain || (x.pid < y.pid ? -1 : 1)) : [],
      })),
    })),
    key: headlines({ adds, drops, used, chance, wanted: used.map((_, i) => withFree(mine, i)?.only || new Map()), rule }),
  };
}

// The few that matter: the free agents your own best lineup would use in a near
// week, a free agent a rival would gain from and could not replace, and a
// player of yours a rival would gain from if you let him go.
function headlines({ adds, drops, used, chance, wanted, rule }) {
  const near = used.filter((w) => w.week <= used[0]?.week + rule.weeksAhead).map((w) => w.week);
  const items = new Map();
  const put = (pid, kind, part, weight) => {
    const it = items.get(pid) || { pid, kind, you: null, rivals: [], weight: 0 };
    Object.assign(it, part);
    it.weight += weight;
    items.set(pid, it);
  };

  const good = adds.filter((a) => a.weight > 0).map((a) => ({ a, wks: used
    .map((w, i) => ({ week: w.week, i, net: a.net[i], play: chance(w) }))
    .filter((w) => near.includes(w.week) && w.play > 0 && w.net >= rule.minPoints) }));
  // The one your best lineup would use can be no bargain over the weeks left.
  // Then the best of those that are stands for that week, so an empty list
  // means that there is none.
  const chosen = new Set();
  used.forEach((w, i) => {
    const here = good.filter((g) => g.wks.some((x) => x.i === i));
    const fit = here.filter((g) => wanted[i].has(g.a.pid));
    for (const g of fit.length ? fit : here.sort((x, y) => y.a.net[i] - x.a.net[i]).slice(0, 1)) chosen.add(g);
  });
  for (const { a, wks } of chosen) {
    // A week the drop costs you more than he brings, near or not.
    const cost = used.map((w, i) => ({ week: w.week, net: a.net[i] })).filter((w) => w.net <= -0.05);
    put(a.pid, 'free', { you: { weeks: wks.map(({ i, ...w }) => w), cost, drop: a.drop } }, a.weight);
  }

  // You meet at most one of them in any week, so their shares add up.
  const exposed = (list) => {
    const rivals = [];
    let weight = 0;
    for (const r of list) {
      const wks = r.weeks.filter((w) => near.includes(w.week) && w.only >= rule.minPoints && w.meet >= rule.minMeet);
      if (!wks.length) continue;
      rivals.push({ id: r.id, weeks: wks });
      weight += wks.reduce((s, w) => s + w.only * w.meet, 0);
    }
    return rivals.length ? { rivals, weight } : null;
  };
  for (const a of adds) {
    const x = exposed(a.rivals);
    if (x) put(a.pid, 'free', { rivals: x.rivals }, x.weight);
  }
  for (const d of drops) {
    // A player your own lineup would miss needs no warning: this is about the
    // ones you would think of dropping.
    if (d.lossWeight >= rule.minPoints || !(d.total > 0)) continue;
    const x = exposed(d.rivals);
    if (x) put(d.pid, 'yours', { rivals: x.rivals }, x.weight);
  }
  return [...items.values()].sort((a, b) => b.weight - a.weight || (a.pid < b.pid ? -1 : 1));
}
