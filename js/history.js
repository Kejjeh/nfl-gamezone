// League history: every finished season reachable through Sleeper's
// `previous_league_id` chain, reduced to records, a head-to-head grid and a
// champions list. Pure logic plus one loader that takes its fetcher as an
// argument, so tools/history-test.mjs runs it offline on fixtures and
// tools/history-audit.mjs runs the same code against a live league.
//
// Measured 2026-11-30 on 20 finished seasons across 8 public league chains
// (never the user's league), and the reason for every rule below:
//
// - **A manager is a Sleeper `user_id`.** Team names changed between seasons
//   for 129 of 229 returning managers, so a name is no key. A `roster_id`
//   is worse, because it fails both ways: the same manager moved to another
//   roster_id in 2 of 229 season pairs, and the same roster_id belonged to a
//   *different* owner in 14 of 241 - joining on it would credit one person
//   with another's record.
// - A roster with no `owner_id` (1 in 28 seasons) is its own entity, keyed by
//   league and roster_id, and never merged with anyone.
// - Standings are the roster's own `settings` (wins/losses/ties/fpts). Rebuilt
//   from the regular-season matchups they matched 244 of 244 on W/L/T (median
//   leagues included); points for matched 242 of 244, so Sleeper's number is
//   used and the matchups are used only for head-to-head.
// - Champion and runner-up are the winner and loser of the winners-bracket
//   game with `p === 1`. That agreed with `metadata.latest_league_winner_
//   roster_id` on 20 of 20 seasons; a disagreement is reported, not resolved.
// - Bracket round r is played in week `playoff_week_start + r - 1`. With
//   `playoff_round_type === 1` the final round spans that week and the next.
//   Measured: every one of 154 bracket games paired to a shared matchup_id in
//   exactly those weeks. Round type 2 (every round two weeks) was not seen,
//   so its playoff games are left out with a note rather than guessed.

export const HISTORY_CACHE_VERSION = 1;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// The key a roster's results are filed under. An owner's user_id, or - for a
// roster nobody owns - a key no person can ever share.
const ownerOf = (roster) => (roster.owner_id && roster.owner_id !== '0' ? String(roster.owner_id) : null);

export function managerKey(roster, leagueId) {
  return ownerOf(roster) ?? `orphan:${leagueId}:${roster.roster_id}`;
}

export const isOrphanKey = (key) => String(key).startsWith('orphan:');

// Which bracket round is played in which weeks. null for a round type nobody
// has measured.
export function roundWeeks(league, round, maxRound) {
  const pws = league.settings?.playoff_week_start;
  const type = league.settings?.playoff_round_type ?? 0;
  if (!pws) return null;
  const w = pws + round - 1;
  if (type === 0) return [w];
  if (type === 1) return round === maxRound ? [w, w + 1] : [w];
  return null;
}

// Regular-season weeks: everything before the playoffs, or every scored week
// in a league that has none.
export function regularWeeks(league) {
  const pws = league.settings?.playoff_week_start;
  const last = pws ? pws - 1 : league.settings?.last_scored_leg;
  if (!Number.isInteger(last) || last < 1) {
    throw new Error(`league ${league.league_id}: no regular-season length (playoff_week_start ${pws}, last_scored_leg ${league.settings?.last_scored_leg})`);
  }
  return Array.from({ length: last }, (_, i) => i + 1);
}

// Every week whose matchups a season needs, given its bracket.
export function weeksToFetch(league, bracket) {
  const weeks = new Set(regularWeeks(league));
  const maxRound = Math.max(0, ...(bracket || []).map((m) => m.r || 0));
  for (const m of bracket || []) {
    for (const w of roundWeeks(league, m.r, maxRound) || []) weeks.add(w);
  }
  return [...weeks].sort((a, b) => a - b);
}

const fpts = (s) => (s?.fpts || 0) + (s?.fpts_decimal || 0) / 100;

// One finished season, reduced to what the history view needs. Small enough
// to keep in localStorage for good, which is the point: a finished season
// never changes.
//   raw = { league, rosters, users, bracket, weeks: { [week]: matchups[] } }
export function reduceSeason(raw) {
  const { league, rosters, users, bracket } = raw;
  const weeks = raw.weeks || {};
  const id = league.league_id;
  const notes = [];

  const usersById = new Map((users || []).map((u) => [u.user_id, u]));
  const byRoster = new Map();
  const teams = [];
  for (const r of rosters || []) {
    const key = managerKey(r, id);
    if (teams.some((t) => t.key === key)) {
      // Two rosters filed under one person would add their seasons together.
      throw new Error(`season ${league.season}: user ${key} owns two rosters`);
    }
    const owner = ownerOf(r);
    const u = owner ? usersById.get(owner) : null;
    const display = u?.display_name || null;
    const team = r.metadata?.team_name || u?.metadata?.team_name || display
      || (owner ? null : `Unowned roster ${r.roster_id}`);
    if (owner && !u) notes.push(`roster ${r.roster_id}'s owner is not in the league's user list`);
    const s = r.settings || {};
    if (!Number.isInteger(s.wins) || !Number.isInteger(s.losses)) {
      throw new Error(`season ${league.season}: roster ${r.roster_id} has no wins/losses`);
    }
    const t = {
      key, rosterId: r.roster_id, orphan: isOrphanKey(key),
      display, team,
      wins: s.wins, losses: s.losses, ties: s.ties || 0,
      pf: Math.round(fpts(s) * 100) / 100,
    };
    teams.push(t);
    byRoster.set(r.roster_id, t);
  }

  const games = [];
  let skipped = 0;
  const keyOf = (rid) => byRoster.get(rid)?.key ?? null;

  // Regular season: pair by matchup_id. Anything that is not exactly two
  // rosters with numeric points is counted and named, never guessed at.
  for (const w of regularWeeks(league)) {
    const m = weeks[w];
    // A finished season's regular week is never empty; an empty list is a
    // failed read, not a week nobody played.
    if (!Array.isArray(m) || !m.length) { notes.push(`week ${w} matchups missing`); continue; }
    const groups = new Map();
    for (const e of m) {
      if (e.matchup_id == null) continue;
      if (!groups.has(e.matchup_id)) groups.set(e.matchup_id, []);
      groups.get(e.matchup_id).push(e);
    }
    for (const pair of groups.values()) {
      const [a, b] = pair;
      if (pair.length !== 2 || num(a.points) == null || num(b.points) == null
          || keyOf(a.roster_id) == null || keyOf(b.roster_id) == null) { skipped += 1; continue; }
      games.push({ week: w, kind: 'reg', a: keyOf(a.roster_id), b: keyOf(b.roster_id), pa: a.points, pb: b.points });
    }
  }

  // Playoffs: the winners bracket says who met whom; the weeks' matchups give
  // the score. A two-week final is the sum of both weeks.
  let champion = null, runnerUp = null;
  const br = bracket || [];
  const maxRound = Math.max(0, ...br.map((m) => m.r || 0));
  const type = league.settings?.playoff_round_type ?? 0;
  let unreadRounds = false;
  for (const m of br) {
    if (m.p === 1) {
      champion = m.w != null ? keyOf(m.w) : null;
      runnerUp = m.l != null ? keyOf(m.l) : null;
    }
    if (m.t1 == null || m.t2 == null) continue;
    const ws = roundWeeks(league, m.r, maxRound);
    if (!ws) { unreadRounds = true; continue; }
    const pts = (rid) => {
      let sum = 0;
      for (const w of ws) {
        const e = (weeks[w] || []).find((x) => x.roster_id === rid);
        if (!e || num(e.points) == null) return null;
        sum += e.points;
      }
      return Math.round(sum * 100) / 100;
    };
    const pa = pts(m.t1), pb = pts(m.t2);
    if (pa == null || pb == null || keyOf(m.t1) == null || keyOf(m.t2) == null) { skipped += 1; continue; }
    // The bracket's own winner decides the game: a playoff tie on points
    // still sends someone through (the higher seed), and head-to-head must
    // agree with the title it led to.
    const winner = m.w != null ? keyOf(m.w) : null;
    games.push({ week: ws[0], kind: 'playoff', place: m.p ?? null, a: keyOf(m.t1), b: keyOf(m.t2), pa, pb, winner });
  }
  if (unreadRounds) notes.push(`playoff round type ${type} is not measured; its playoff games are left out of head-to-head`);
  if (skipped) notes.push(`${skipped} matchup${skipped === 1 ? '' : 's'} could not be paired and ${skipped === 1 ? 'is' : 'are'} left out`);

  if (league.status === 'complete' && league.settings?.playoff_week_start) {
    if (!champion) notes.push('the bracket names no champion');
    const meta = league.metadata?.latest_league_winner_roster_id;
    const champRid = br.find((m) => m.p === 1)?.w;
    if (meta != null && champRid != null && String(meta) !== String(champRid)) {
      notes.push(`the bracket's champion (roster ${champRid}) differs from the league record (roster ${meta})`);
    }
  }

  return {
    v: HISTORY_CACHE_VERSION,
    leagueId: id, season: String(league.season), name: league.name || '',
    status: league.status, previous: league.previous_league_id || null,
    median: !!league.settings?.league_average_match,
    teams, games, champion, runnerUp, notes,
  };
}

// Walk the chain back from `startId` (normally the connected league's
// previous_league_id). `get(path)` returns parsed JSON or throws; `cache`
// is { get(key), set(key, value) } and only ever sees finished seasons.
// A season that fails to load is reported and stops the walk, because the
// link to the season before it lives in the one that failed.
export async function loadHistory(startId, { get, cache, maxSeasons = 30 } = {}) {
  const seasons = [];
  const problems = [];
  const seen = new Set();
  let id = startId;
  while (id && id !== '0') {
    if (seen.has(id)) { problems.push(`league chain loops back to ${id}`); break; }
    if (seen.size >= maxSeasons) { problems.push(`stopped after ${maxSeasons} seasons`); break; }
    seen.add(id);
    const key = `hist:v${HISTORY_CACHE_VERSION}:${id}`;
    let s = cache?.get(key);
    if (!s || s.v !== HISTORY_CACHE_VERSION) {
      try {
        const league = await get(`/league/${id}`);
        if (!league || !league.league_id) throw new Error('no such league');
        if (league.status !== 'complete') {
          problems.push(`${league.season} season is "${league.status}", not finished, so it is left out`);
          id = league.previous_league_id;
          continue;
        }
        const [rosters, users, bracket] = await Promise.all([
          get(`/league/${id}/rosters`),
          get(`/league/${id}/users`),
          league.settings?.playoff_week_start ? get(`/league/${id}/winners_bracket`) : Promise.resolve([]),
        ]);
        const wk = weeksToFetch(league, bracket);
        const lists = await Promise.all(wk.map((w) => get(`/league/${id}/matchups/${w}`)));
        const weeks = Object.fromEntries(wk.map((w, i) => [w, lists[i]]));
        s = reduceSeason({ league, rosters, users, bracket, weeks });
        // Only a clean season is kept. A note may be a transient gap (a week
        // that came back empty), and a year is too long to keep one.
        if (!s.notes.length) cache?.set(key, s);
      } catch (e) {
        problems.push(`league ${id} failed to load: ${e.message}`);
        break;
      }
    }
    seasons.push(s);
    id = s.previous;
  }
  return { seasons, problems };
}

// All-time numbers from reduced seasons.
//   current = { owners: Set of user_ids in the connected league, users: Map user_id -> user }
export function aggregate(seasons, current = {}) {
  const owners = current.owners || new Set();
  const coOwners = current.coOwners || new Set();
  const people = new Map();
  // Newest season first, so a manager is named as they were most recently.
  const ordered = [...seasons].sort((a, b) => Number(b.season) - Number(a.season));
  for (const s of ordered) {
    for (const t of s.teams) {
      let p = people.get(t.key);
      if (!p) {
        const cu = current.users?.get(t.key);
        p = {
          key: t.key, orphan: t.orphan,
          name: t.orphan ? `Unowned roster ${t.rosterId} (${s.season})`
            : (cu?.display_name || t.display || `Unknown manager ${String(t.key).slice(-4)}`),
          teams: [], left: !t.orphan && !owners.has(t.key) && !coOwners.has(t.key),
          seasons: 0, wins: 0, losses: 0, ties: 0, pf: 0, titles: 0, finals: 0,
        };
        people.set(t.key, p);
      }
      p.seasons += 1; p.wins += t.wins; p.losses += t.losses; p.ties += t.ties;
      p.pf = Math.round((p.pf + t.pf) * 100) / 100;
      if (t.team && !p.teams.includes(t.team)) p.teams.push(t.team);
    }
    if (s.champion && people.has(s.champion)) { people.get(s.champion).titles += 1; people.get(s.champion).finals += 1; }
    if (s.runnerUp && people.has(s.runnerUp)) people.get(s.runnerUp).finals += 1;
  }

  const managers = [...people.values()].sort((a, b) =>
    b.titles - a.titles || winPct(b) - winPct(a) || b.pf - a.pf);

  // h2h.get(a).get(b) = a's record against b, every regular-season and
  // winners-bracket game, plus points each way.
  const h2h = new Map();
  const cell = (a, b) => {
    if (!h2h.has(a)) h2h.set(a, new Map());
    const row = h2h.get(a);
    if (!row.has(b)) row.set(b, { w: 0, l: 0, t: 0, pf: 0, pa: 0, playoff: 0 });
    return row.get(b);
  };
  let gamesCounted = 0;
  for (const s of seasons) {
    for (const g of s.games) {
      const x = cell(g.a, g.b), y = cell(g.b, g.a);
      gamesCounted += 1;
      x.pf += g.pa; x.pa += g.pb; y.pf += g.pb; y.pa += g.pa;
      if (g.kind === 'playoff') { x.playoff += 1; y.playoff += 1; }
      const aWon = g.winner != null ? g.winner === g.a : g.pa > g.pb;
      const bWon = g.winner != null ? g.winner === g.b : g.pb > g.pa;
      if (aWon) { x.w += 1; y.l += 1; }
      else if (bWon) { x.l += 1; y.w += 1; }
      else { x.t += 1; y.t += 1; }
    }
  }

  const champions = ordered.map((s) => ({
    season: s.season, league: s.name,
    champion: s.champion ? people.get(s.champion)?.name ?? null : null,
    championTeam: s.teams.find((t) => t.key === s.champion)?.team ?? null,
    runnerUp: s.runnerUp ? people.get(s.runnerUp)?.name ?? null : null,
    runnerUpTeam: s.teams.find((t) => t.key === s.runnerUp)?.team ?? null,
  }));

  const notes = ordered.flatMap((s) => s.notes.map((n) => `${s.season}: ${n}`));
  return { managers, h2h, champions, notes, gamesCounted, seasons: ordered.length };
}

export function winPct(p) {
  const g = p.wins + p.losses + p.ties;
  return g ? (p.wins + p.ties / 2) / g : 0;
}
