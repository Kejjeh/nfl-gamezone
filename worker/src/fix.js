// The lineup-lock reminder's "best fix": the pure half.
//
// When the reminder has a starter who will score nothing, it also says what
// to do about it: the best legal bench swap, or - when no bench player helps,
// or a free agent helps more - the top free agent for that slot. Example:
//   "Ruth Out (Out). Fix: start Kay Moore (+4.2), or add FA Lou Lutz (+6.0)."
//
// Nothing here fetches, stores or reads a clock; index.js does that. The
// rules are the page's own, imported rather than copied:
//   eligible()        which positions a lineup slot takes   (js/winprob.js)
//   isOut()           who is out                           (js/winprob.js)
//   projectedPoints() a projection under the league's rules (js/winprob.js)
//   streamers()       free agents for an open slot          (js/streamers.js)
//
// Never a fix that is illegal or unchecked. Every input a suggestion depends
// on - the league's slot labels lined up with the lineup, its scoring rules,
// every roster in the league (who is owned, who is on IR or taxi), the
// projections - must be present, or no fix is suggested at all and `reason`
// says which was missing. A bench player or free agent is suggested only if
// his game is on the scoreboard and has not kicked off, he is not out, the
// slot takes his position, and his projection is above zero.
import { projectedPoints, isOut, eligible } from '../../js/winprob.js';
import { streamers } from '../../js/streamers.js';
import { sameTeam } from './swing.js';

// Issue kinds (lineup.js checkLineup) that a player in the slot cannot score
// from. 'unknown' is not here: a starter the check could not see may be fine,
// and replacing him would be a guess.
const FIXABLE = new Set(['out', 'bye', 'no team', 'empty']);

// Whether bestFixes() would have anything to look at - so the Worker fetches
// the league and its rosters only when a fix could be suggested.
export const hasFixable = (issues) => (issues || []).some((i) => FIXABLE.has(i.kind));

const OFF_LINEUP = new Set(['BN', 'IR', 'TAXI']);

// league.roster_positions minus the bench, IR and taxi - the labels of the
// starters array, in order. Same filter as js/sleeper.js slotLabels.
export function slotLabels(rosterPositions) {
  if (!Array.isArray(rosterPositions)) return null;
  return rosterPositions.filter((x) => !OFF_LINEUP.has(x));
}

// Every row of Sleeper's /projections/nfl/<season>/<week>, keyed by player
// id, in the shape js/projections.js keeps (and streamers() reads). A row
// with no stats is kept with empty stats: bye players arrive that way.
export function projectionPool(list) {
  if (!Array.isArray(list)) throw new Error('Sleeper projections: not a list');
  if (!list.length) throw new Error('Sleeper projections: empty - week not projected yet');
  const pool = new Map();
  for (const r of list) {
    const pid = r?.player_id == null ? '' : String(r.player_id);
    if (!pid) continue;
    const pl = r.player || {};
    pool.set(pid, {
      stats: r.stats || {},
      injury: pl.injury_status ?? null,
      pos: pl.position || null,
      name: `${pl.first_name || ''} ${pl.last_name || ''}`.trim() || null,
      team: r.team || pl.team || null,
      opp: r.opponent || null,
      gameId: r.game_id || null,
    });
  }
  return pool;
}

// Who is owned anywhere in the league, and my own roster, from
// /league/<id>/rosters. An empty or malformed reply throws: read as "nobody
// owns anyone", it would offer every rostered star as a free agent.
export function leagueRosters(list, rosterId) {
  if (!Array.isArray(list)) throw new Error('Sleeper rosters: not a list');
  if (!list.length) throw new Error('Sleeper rosters: empty');
  const owned = new Set();
  let mine = null;
  for (const r of list) {
    for (const k of ['players', 'starters', 'reserve', 'taxi']) {
      for (const pid of r?.[k] || []) if (pid && pid !== '0') owned.add(String(pid));
    }
    if (Number(r?.roster_id) === Number(rosterId)) mine = r;
  }
  if (!mine) throw new Error(`Sleeper rosters: roster ${rosterId} is not in the league`);
  return { owned, mine };
}

// The best fix for each fixable issue, in lineup order.
//
//   issues    checkLineup() issues (each carries its lineup `index`)
//   starters  Sleeper's matchup `starters` for my roster
//   slots     slotLabels(league.roster_positions)
//   scoring   the league's scoring_settings, unmerged
//   pool      projectionPool()
//   rosters   leagueRosters() result
//   games     normalizeGames() for the week
//
// Returns { fixes, reason }. `reason` is set, and `fixes` empty, when an
// input is missing - a fix that could not be checked is never suggested.
// fixes: [{ index, slot, who, bench, fa }] where bench / fa are
// { pid, name, pos, proj } or null, and at least one is set.
export function bestFixes({ issues, starters, slots, scoring, pool, rosters, games }) {
  const holes = (issues || []).filter((i) => FIXABLE.has(i.kind));
  if (!holes.length) return { fixes: [], reason: null };
  if (!Array.isArray(starters)) return { fixes: [], reason: 'no lineup' };
  if (!Array.isArray(slots)) return { fixes: [], reason: 'league has no roster_positions' };
  if (slots.length !== starters.length) {
    return { fixes: [], reason: `${slots.length} lineup slots for ${starters.length} starters` };
  }
  if (!scoring || !Object.keys(scoring).length) return { fixes: [], reason: 'league has no scoring settings' };
  if (!(pool instanceof Map) || !pool.size) return { fixes: [], reason: 'no projections' };
  if (!rosters?.owned || !rosters?.mine) return { fixes: [], reason: 'no league rosters' };
  if (holes.some((h) => !Number.isInteger(h.index) || h.index < 0 || h.index >= starters.length)) {
    return { fixes: [], reason: 'issue without a lineup slot' };
  }

  const gameOf = (team) => (team
    ? (games || []).find((g) => sameTeam(g.home.abbr, team) || sameTeam(g.away.abbr, team)) || null
    : null);
  // Movable = his game is on this week's scoreboard and has not kicked off.
  // A team the scoreboard does not carry counts as not movable, never as
  // "not started": that is a bye, or a game this check cannot see.
  const movable = (team) => gameOf(team)?.state === 'pre';

  const inLineup = new Set(starters.map(String));
  const parked = new Set([...(rosters.mine.reserve || []), ...(rosters.mine.taxi || [])].map(String));
  const bench = (rosters.mine.players || []).map(String)
    .filter((pid) => pid && pid !== '0' && !inLineup.has(pid) && !parked.has(pid));

  const used = new Set();
  const fixes = [];
  for (const h of holes) {
    const slot = slots[h.index];

    let best = null;
    for (const pid of bench) {
      if (used.has(pid)) continue;
      const r = pool.get(pid);
      if (!r?.pos || !r.gameId || !r.opp) continue;         // no game this week
      if (isOut(r.injury) || !movable(r.team) || !eligible(slot, r.pos)) continue;
      const proj = projectedPoints(r.stats, scoring);
      if (!(proj > 0)) continue;
      if (!best || proj > best.proj || (proj === best.proj && pid < best.pid)) {
        best = { pid, name: r.name || pid, pos: r.pos, proj };
      }
    }

    // The page's Streamers ranking, aimed at this one slot. The slot is worth
    // 0 (empty, out, bye or no team), so gain is the projection itself.
    const taken = new Set([...rosters.owned, ...used]);
    const top = streamers({
      rows: pool,
      owned: taken,
      values: [{ index: h.index, slot, pid: null, proj: 0, locked: false, why: h.kind }],
      scoring,
      started: (team) => !movable(team),
      limit: 1,
    }).list[0];
    const fa = top && top.gain > 0 ? { pid: top.pid, name: top.name, pos: top.pos, proj: top.proj } : null;

    // The bench swap is free, so it leads. The free agent is offered when no
    // bench player helps, or when he helps more.
    const showFa = fa && (!best || fa.proj > best.proj) ? fa : null;
    if (!best && !showFa) continue;
    if (best) used.add(best.pid);
    if (showFa) used.add(showFa.pid);
    fixes.push({
      index: h.index,
      slot,
      who: h.kind === 'empty' ? `empty ${slot}` : h.name,
      bench: best,
      fa: showFa,
    });
  }
  return { fixes, reason: null };
}

const pts = (x) => `+${(Math.round(x * 10) / 10).toFixed(1)}`;

// The words. One hole: "Fix: start A (+4.2), or add FA B (+6.0)."
// Several: "Fix: start A for Ruth Out (+4.2); add FA B for empty K (+8.0)."
export function fixText(fixes) {
  if (!fixes?.length) return '';
  const one = fixes.length === 1;
  const part = (f) => {
    const forWho = one ? '' : ` for ${f.who}`;
    const s = f.bench ? `start ${f.bench.name}${forWho} (${pts(f.bench.proj)})` : null;
    const a = f.fa ? `add FA ${f.fa.name}${s ? '' : forWho} (${pts(f.fa.proj)})` : null;
    return [s, a].filter(Boolean).join(one ? ', or ' : ' or ');
  };
  return `Fix: ${fixes.map(part).join('; ')}.`;
}
