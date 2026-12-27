// Sleeper public API. Read-only, no auth, no key. Documented limit is 1000
// calls/min; we use roughly six.
//
// Design note: Sleeper's matchups endpoint already returns live per-player
// fantasy points under the league's own 43 scoring settings. We read those as
// truth rather than recomputing scoring from raw plays.
import { SLEEPER, SEASON, TTL } from './config.js';
import * as store from './store.js';
import { state } from './state.js';
import { timeLimit, PLAYERS_MS } from './net.js';

async function get(path, ms) {
  const res = await fetch(`${SLEEPER}${path}`, { cache: 'no-store', signal: timeLimit(ms) });
  if (!res.ok) throw new Error(`Sleeper HTTP ${res.status} for ${path}`);
  return res.json();
}

export const getNflState = () => get('/state/nfl');

// Sleeper answered, and the answer is no: asking again will not change it.
const final = (message) => Object.assign(new Error(message), { final: true });

export async function resolveUser(username) {
  const u = await get(`/user/${encodeURIComponent(username.trim())}`);
  if (!u || !u.user_id) throw final(`No Sleeper user "${username}"`);
  return u;
}

export const getLeagues = (userId) => get(`/user/${userId}/leagues/nfl/${SEASON}`);
export const getLeague = (leagueId) => get(`/league/${leagueId}`);
export const getRosters = (leagueId) => get(`/league/${leagueId}/rosters`);
export const getUsers = (leagueId) => get(`/league/${leagueId}/users`);
export const getMatchups = (leagueId, week) => get(`/league/${leagueId}/matchups/${week}`);
export const getWinnersBracket = (leagueId) => get(`/league/${leagueId}/winners_bracket`);

/* ---------- player dictionary ---------- */

// The full dict is ~14.6 MB raw. Fetched once a day, in the background, and
// immediately projected down to the four fields we need (~115 KB for ~2.7k
// active players) so it fits comfortably in localStorage.
//
// The slim table keeps only players on a team, because it is also the bridge's
// input and a teamless name would be one more candidate for a name-only match.
// But a league can start a player with no team: Aaron Rodgers (id 96, active,
// `team: null`) read "96" in Diagnostics and the matchup preview on
// 2026-12-04. So active players with no team keep a name and a position in a
// second, separate table (~6,700 players, every position, measured 2026-12-04) that only the name helpers read.
//
// A third table, `depth`, keeps Sleeper's depth_chart_order for quarterbacks,
// running backs, receivers and tight ends on a team (pid -> order, 1 =
// starter), and `spots` their depth_chart_position (a receiver's LWR, RWR or
// SWR), for the handcuffs list (handcuffs.js, running backs only) and the
// next-up list (nextup.js). Measured 2026-12-13: 98 QBs, 146 RBs, 151 TEs and
// 195 WRs on a team carried a spot and an order.
const DEPTH_POS = new Set(['QB', 'RB', 'WR', 'TE']);

export function slimPlayers(all) {
  const slim = {};
  const teamless = {};
  const depth = {};
  const spots = {};
  for (const [id, p] of Object.entries(all || {})) {
    if (!p) continue;
    const name = p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim();
    if ((p.active && p.team) || p.position === 'DEF') {
      slim[id] = [name, p.position || '', p.team || '', p.espn_id || null];
      const order = Number(p.depth_chart_order);
      if (DEPTH_POS.has(p.position) && p.team && p.depth_chart_order != null && Number.isFinite(order)) {
        depth[id] = order;
        if (p.depth_chart_position) spots[id] = String(p.depth_chart_position);
      }
    } else if (p.active && name) {
      teamless[id] = [name, p.position || ''];
    }
  }
  return { slim, teamless, depth, spots };
}

// Asked for by the header and by the bridge, whichever comes first: one download.
let playersAsk = null;
export function loadPlayers() {
  playersAsk ||= readPlayers().finally(() => { playersAsk = null; });
  return playersAsk;
}

const COPY_TTL = 8 * 864e5;     // Sunday to Sunday

// The last list this browser stored, a day old or a week: names, positions and
// teams that hardly change, on screen while the day's list (14 MB) loads. Injury
// tags are not in it (projections.js). True when there is one.
export function storedPlayers() {
  const cached = store.get('sleeperPlayers');
  const cachedTeamless = store.get('sleeperTeamless');
  // v2 holds every QB/RB/WR/TE and their spots; the old RB-only key would
  // read as "no backups" at every other position, so it is not read.
  const cachedDepth = store.get('sleeperDepth:v2');
  // All or none: a cache written before the teamless or depth table existed
  // has no partner, and refetching once is the only way to fill it.
  if (cached && cachedTeamless && cachedDepth?.depth && cachedDepth?.spots) {
    state.sleeper.players = cached;
    state.sleeper.teamless = cachedTeamless;
    state.sleeper.depth = cachedDepth.depth;
    state.sleeper.spots = cachedDepth.spots;
    return true;
  }
  return false;
}

let todays = false;           // downloaded by this page, whether or not it could be stored

async function readPlayers() {
  if (todays && state.sleeper.players) return state.sleeper.players;
  const held = storedPlayers();
  if (held && store.get('sleeperPlayersToday')) return state.sleeper.players;

  let raw;
  try {
    raw = await get('/players/nfl', PLAYERS_MS);
  } catch (err) {
    if (!held) throw err;
    console.warn('[sleeper] player list failed, keeping the stored one', err);
    return state.sleeper.players;
  }
  const { slim, teamless, depth, spots } = slimPlayers(raw);
  const kept = [
    store.set('sleeperPlayers', slim, COPY_TTL),
    store.set('sleeperTeamless', teamless, COPY_TTL),
    store.set('sleeperDepth:v2', { depth, spots }, COPY_TTL),
  ];
  // Only a list stored whole is today's; else the next visit asks again.
  if (kept.every(Boolean)) store.set('sleeperPlayersToday', true, TTL.sleeperPlayers);
  store.del('sleeperDepth');
  state.sleeper.players = slim;
  state.sleeper.teamless = teamless;
  state.sleeper.depth = depth;
  state.sleeper.spots = spots;
  todays = true;
  return slim;
}

const known = (id) => state.sleeper.players?.[id] || state.sleeper.teamless?.[id];
export const playerName = (id) => known(id)?.[0] || String(id);
export const playerPos = (id) => known(id)?.[1] || '';
export const playerTeam = (id) => state.sleeper.players?.[id]?.[2] || '';

/* ---------- league + live matchup ---------- */

let connects = 0;
export async function connect(username, preferredLeagueId) {
  const s = state.sleeper;
  const ask = ++connects;
  const user = await resolveUser(username);

  const leagues = await getLeagues(user.user_id);
  if (!leagues || !leagues.length) {
    throw final('That Sleeper account has no 2026 NFL leagues.');
  }

  const league = leagues.find((l) => l.league_id === preferredLeagueId) || leagues[0];
  const [rosters, users] = await Promise.all([
    getRosters(league.league_id),
    getUsers(league.league_id).catch(() => []),
  ]);
  const mine = rosters.find(
    (r) => r.owner_id === user.user_id || (r.co_owners || []).includes(user.user_id)
  );

  // Typed into the dialog while the remembered league was still loading: the
  // last one asked for wins.
  if (ask !== connects) throw Object.assign(new Error('Another league was connected'), { superseded: true });

  // Nothing above touches the page's state, and nothing below waits, so a poll
  // never sees one league's id beside another's rosters.
  const was = ownerKey();
  s.username = user.username || username;
  s.userId = user.user_id;
  s.leagueId = league.league_id;
  s.league = league;
  s.allLeagues = leagues.map((l) => ({ id: l.league_id, name: l.name }));
  s.rosters = rosters;
  s.rostersAt = Date.now();
  // owner_id -> display name. Rosters carry metadata.team_name only when the
  // manager set one, so fall back to the Sleeper display name.
  s.usersById = new Map((users || []).map((u) => [u.user_id, u]));
  s.myRosterId = mine ? mine.roster_id : null;
  if (ownerKey() !== was) clearMatchup();
  s.error = null;
  return league;
}

// The matchup poll. A failed read keeps the last good one when it is for the
// same league and week: the header says how old it is (freshness.js). Clearing
// it took the scores and every start/sit warning off the page for one failed
// request, minutes before a kickoff. With nothing usable, `error` says why.
export async function pollMatchups(week) {
  const s = state.sleeper;
  try {
    if (await refreshMatchups(week)) s.error = null;
  } catch (err) {
    console.warn('[sleeper] matchups failed', err);
    if (err.superseded) return;
    s.error = s.matchupsKey === `${ownerKey()}:${week}` ? null : err.message;
  }
}

const ownerKey = () => `${state.sleeper.leagueId}:${state.sleeper.myRosterId}`;
let asks = 0;

// True when the answer was used. One that was overtaken - by a later request,
// or by a change of league or team while it was on its way - is dropped, and
// says nothing about the copy on screen, good or bad.
export async function refreshMatchups(week) {
  const s = state.sleeper;
  if (!s.leagueId || !week) return false;

  const ask = ++asks;
  const owner = ownerKey();
  const superseded = () => ask !== asks || owner !== ownerKey();
  let m;
  try {
    m = await getMatchups(s.leagueId, week);
  } catch (err) {
    err.superseded = superseded();
    throw err;
  }
  if (superseded()) return false;
  s.matchups = m;
  // When these numbers arrived. A play-swing window runs from one poll's
  // arrival to the next (playswing.js), so it is stamped here, once per
  // fetch, and not on every re-render of the header.
  s.matchupsAt = Date.now();
  s.matchupsKey = `${owner}:${week}`;

  const mine = m.find((x) => x.roster_id === s.myRosterId);
  if (!mine) { s.myPoints = null; s.oppPoints = null; return true; }

  const opp = mine.matchup_id != null
    ? m.find((x) => x.matchup_id === mine.matchup_id && x.roster_id !== s.myRosterId)
    : null;

  s.oppRosterId = opp ? opp.roster_id : null;
  s.myPoints = mine.points ?? 0;
  s.oppPoints = opp ? (opp.points ?? 0) : null;
  s.myLineup = (mine.starters || []).filter(Boolean);
  s.oppLineup = opp ? (opp.starters || []).filter(Boolean) : [];
  s.myStarters = new Set(s.myLineup);
  s.oppStarters = new Set(s.oppLineup);

  // roster_positions lists every slot including the bench; the starters array
  // lines up with the non-bench ones, in order, so this labels each row.
  s.slotLabels = (s.league?.roster_positions || [])
    .filter((x) => x !== 'BN' && x !== 'IR' && x !== 'TAXI');

  // Per-player live points for the badge subtitles. Taken from every roster in
  // the league, not just this matchup: it costs nothing (the payload is already
  // here) and it gives the scoring check a sample of a few hundred players
  // instead of thirty.
  const pts = new Map();
  for (const entry of m) {
    for (const [pid, v] of Object.entries(entry.players_points || {})) pts.set(pid, v);
  }
  s.pointsByPlayer = pts;

  s.myName = rosterLabel(s.myRosterId);
  s.oppName = opp ? rosterLabel(opp.roster_id) : null;
  return true;
}

// The NFL playoffs have no fantasy week: nobody is starting, and an answer still
// on its way is dropped. True when a matchup was on screen.
export function dropMatchup() {
  const had = !!state.sleeper.matchupsKey;
  asks += 1;
  clearMatchup();
  state.sleeper.error = null;
  return had;
}

// Another league or team: nothing of the old one's matchup may stay on screen
// under the new name, not even until the first answer.
function clearMatchup() {
  Object.assign(state.sleeper, {
    matchups: null, matchupsAt: 0, matchupsKey: null,
    myPoints: null, oppPoints: null, oppRosterId: null, myName: null, oppName: null,
    myLineup: [], oppLineup: [], myStarters: new Set(), oppStarters: new Set(),
    slotLabels: [], pointsByPlayer: new Map(),
  });
}

// The rosters poll. As above: an answer for the league just left is dropped.
export async function refreshRosters() {
  const s = state.sleeper;
  const owner = ownerKey();
  const rosters = await getRosters(s.leagueId);
  if (owner !== ownerKey()) return false;
  s.rosters = rosters;
  s.rostersAt = Date.now();
  return true;
}

export function rosterLabel(rosterId) {
  const s = state.sleeper;
  const r = s.rosters?.find((x) => x.roster_id === rosterId);
  if (!r) return `Roster ${rosterId}`;
  const u = s.usersById?.get(r.owner_id);
  return r.metadata?.team_name
    || u?.metadata?.team_name
    || u?.display_name
    || `Roster ${rosterId}`;
}
