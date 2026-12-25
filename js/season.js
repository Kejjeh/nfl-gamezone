// Season-long and per-week fantasy numbers, straight from Sleeper.
//
// Measured 2026-11-10 against the league's own matchups endpoint: league
// fantasy points are exactly the dot product of Sleeper's stats record and the
// league's scoring_settings - 1390 of 1390 player-weeks across the nine
// completed weeks, team defences included. Sleeper names its stat fields and
// its scoring settings in the same vocabulary (rec, fgm_30_39, def_td,
// pts_allow_7_13), so there is nothing to reimplement here and nothing to
// parse. There is also no bridge in this path: both sides are Sleeper ids, so
// none of bridge.js's 58 unresolved athletes can affect these numbers.
//
// Season totals are SUMMED FROM THE WEEKLY FILES, never read from
// /stats/nfl/regular/2026. That aggregate lags by a whole game for whichever
// teams played most recently - measured the same day, 28 rows adrift, every
// one of them MIN or BUF, every one of them last played in week 9. Josh Allen
// read 234 passing yards, a touchdown and an interception short, 13.9 points
// of a 206-point season. The weekly files were each checked against Sleeper,
// so summing them is the only total that agrees with what the league actually
// awarded week by week.
import { SLEEPER, SEASON, LS_PREFIX } from './config.js';
import * as store from './store.js';
import { state } from './state.js';
import { timeLimit } from './net.js';
import * as scoring from './scoring.js';
import * as sleeper from './sleeper.js';
import { TEAMS } from './teams.js';
import { TEAM_ALIASES } from './config.js';
import { extractUsage } from './usage.js';

/* ---------- scoring ---------- */

// Fantasy points under one set of scoring settings. A stat the league does not
// score contributes nothing, and a setting with no matching stat contributes
// nothing - which is why the 11 settings that saw no stat in week 9
// (pass_2pt, safe, blk_kick, fgm_60p...) cost nothing to leave in.
export function scoreWith(stats, set) {
  if (!stats || !set) return 0;
  let pts = 0;
  for (const key in set) {
    const v = stats[key];
    if (typeof v === 'number') pts += v * set[key];
  }
  return Math.round(pts * 100) / 100;
}

// The connected league's own settings, unmerged. scoring.rules() layers the
// full-PPR defaults underneath, which is right for the live leaders board but
// wrong here: a default weight for a key this league deliberately does not
// score would quietly add points Sleeper never awarded. With no league
// connected there is nothing to be faithful to, so the defaults are the
// sensible fallback and the view says so.
export function settings() {
  const lg = state.sleeper.league?.scoring_settings;
  if (lg && Object.keys(lg).length) return lg;
  return scoring.rules();
}

export const usingLeagueRules = () =>
  !!Object.keys(state.sleeper.league?.scoring_settings || {}).length;

// A short stable fingerprint of whatever rules are in force. It goes in the
// cache key, which is the only way to make a stale score impossible: the
// weekly files are stored already scored, so a cache entry written under one
// set of rules is simply wrong under another. Invalidating on a league
// connecting cannot be made to cover it - the first connect races the first
// load, and a user switching leagues would read the previous league's points
// until something thought to clear them. Keying on the rules means a change
// misses the cache and refetches, which is cheap and cannot be got wrong.
export function rulesTag() {
  const set = settings();
  const flat = JSON.stringify(Object.keys(set).sort().map((k) => [k, set[k]]));
  let h = 0;
  for (let i = 0; i < flat.length; i += 1) h = (Math.imul(h, 31) + flat.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/* ---------- weekly stat files ---------- */

const TEAM_ID = /^[A-Z]{2,3}$/;
export const isTeamId = (id) => TEAM_ID.test(id);

const NAME_BY_ABBR = new Map(TEAMS.map(([, abbr, short]) => [abbr, short]));

// Sleeper says WAS where ESPN says WSH, and teams.js is generated from ESPN.
export function teamDefName(abbr) {
  const n = NAME_BY_ABBR.get(abbr) || NAME_BY_ABBR.get(TEAM_ALIASES[abbr]);
  return n ? `${n} D/ST` : `${abbr} D/ST`;
}

async function getJson(path) {
  const res = await fetch(`${SLEEPER}${path}`, { cache: 'no-store', signal: timeLimit() });
  if (!res.ok) throw new Error(`Sleeper HTTP ${res.status} for ${path}`);
  return res.json();
}

// Sleeper's own idea of where the season is. `week` is the transaction week,
// which is already 10 while week 10 has no stats at all; `display_week` is the
// last week with results. Defaulting to `week` shows an empty table.
//
// Outside this season's regular season its week number counts something else
// (the NFL playoffs start again at 1), so the season reads as finished: every
// week is over and the next one would be 19.
//
// A failed read falls back to the last answer, and throws without one. It used
// to answer "week 1", so one failed request at start showed week 1 as the whole
// season until a reload.
export const LAST_WEEK = 18;
let lastWeeks = null;

export function readNflState(st) {
  const week = Number(st?.week), display = Number(st?.display_week);
  const type = st?.season_type || 'regular';
  if (type === 'post' || type === 'off' || (st?.season && Number(st.season) > SEASON)) {
    return { week: LAST_WEEK + 1, display: LAST_WEEK };
  }
  if (!(week >= 1) && type !== 'pre') throw new Error('Sleeper did not say which week it is');
  return { week: week >= 1 && type === 'regular' ? week : 1, display: type === 'regular' ? (display >= 1 ? display : week) : 1 };
}

export async function nflWeeks() {
  const cached = store.get('nflWeeks');
  if (cached) { lastWeeks = cached; return cached; }
  try {
    lastWeeks = readNflState(await sleeper.getNflState());
    store.set('nflWeeks', lastWeeks, 3e5);
  } catch (e) {
    if (!lastWeeks) throw e;
    console.warn('[season] nfl state failed, keeping the last answer', e);
  }
  return lastWeeks;
}

// One week, projected down to { pid: points } the moment it arrives. The raw
// payload is ~534 KB and nine of them would be 4.8 MB against a ~5 MB
// localStorage cap, so the raw form is never stored - only the scored map,
// which is about 32 KB a week.
//
// A week before the current one is finished and can be kept for a week. The
// current one is still moving, so it gets two minutes.
async function loadWeek(week, current, tag) {
  const key = `wkpts:${SEASON}:${week}:${tag}`;
  const ukey = usageKey(week);
  const cached = store.get(key);
  const cachedUse = store.get(ukey);
  // A week whose usage could not be read is stored as { usage: null }, so it
  // does not cost a re-download of the whole file on every load.
  if (cached && cachedUse) return { pts: cached, usage: cachedUse.usage ?? null };

  const raw = await getJson(`/stats/nfl/regular/${SEASON}/${week}`);
  const ttl = week < current ? 7 * 864e5 : 12e4;
  let out = cached;
  if (!out) {
    const set = settings();
    out = {};
    for (const [pid, stats] of Object.entries(raw || {})) out[pid] = scoreWith(stats, set);
    store.set(key, out, ttl);
  }
  // Targets, carries and red-zone touches for the Usage mode, read from the
  // same file rather than a second fetch (usage.js). They are counts, not
  // points, so the key carries no rules tag. A file that cannot be read for
  // usage costs the Usage mode that week, never the points.
  let usage = null;
  try {
    const u = extractUsage(raw);
    if (u.bad) console.warn(`[season] week ${week}: ${u.bad} stat rows had unreadable usage counts`);
    store.set(ukey, u, ttl);
    usage = u.usage;
  } catch (e) {
    console.warn(`[season] week ${week} usage unreadable`, e);
    store.set(ukey, { usage: null, bad: null }, ttl);
  }
  return { pts: out, usage };
}

// Rules-independent: the counts are the same under any scoring.
export const usageKey = (week) => `wkuse:${SEASON}:${week}`;

// Every completed week, newest first so the table fills in from the end the
// user cares about. A week that does not load costs that week, not the view: it
// is listed in `state.season.missing` - or in `kept`, when an earlier copy is
// still there to show - the table says so, and players.js asks again. A copy
// read while its week was being played is `partial` until it is read again:
// completedWeeks() leaves it out, or Sunday's half week would stand as final
// on Tuesday. With no week at all there is no season to show, so that throws.
export async function loadSeason(onWeek) {
  const { week: nflWeek, display } = await nflWeeks();
  const tag = rulesTag();
  const weeks = new Map();
  const usage = new Map();
  const missing = [], kept = [];
  const partial = new Set();
  // A reload that cannot get a week keeps the copy already on screen.
  const held = state.season.loaded && state.season.rulesTag === tag ? state.season : null;

  for (let w = display; w >= 1; w -= 1) {
    try {
      const got = await loadWeek(w, display, tag);
      weeks.set(w, got.pts);
      if (got.usage) usage.set(w, got.usage);
      onWeek?.(weeks.size, display);
    } catch (e) {
      console.warn(`[season] week ${w} failed`, e);
      if (held?.weeks.has(w)) {
        weeks.set(w, held.weeks.get(w));
        if (held.usage.has(w)) usage.set(w, held.usage.get(w));
        kept.unshift(w);
        if (held.partial.has(w) || w >= held.nflWeek) partial.add(w);
      } else missing.unshift(w);
    }
  }
  if (!weeks.size) throw new Error("Sleeper's weekly stats did not answer");

  state.season.weeks = weeks;
  state.season.usage = usage;
  state.season.through = display;
  state.season.nflWeek = nflWeek;     // as it stood when the files were asked for
  state.season.missing = missing;
  state.season.kept = kept;
  state.season.partial = partial;
  state.season.at = Date.now();
  state.season.rulesTag = tag;      // what these numbers were scored under
  state.season.loaded = true;
  return weeks;
}

// Drop every stored week, whatever rules scored it. The rules tag already
// stops a stale entry being read, so this is housekeeping rather than
// correctness: without it, trying two leagues leaves both sets on disk.
export function pruneCache(keepTag = null) {
  try {
    const stale = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(`${LS_PREFIX}wkpts:`)) continue;
      if (keepTag && k.endsWith(`:${keepTag}`)) continue;
      stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
    return stale.length;
  } catch (e) {
    console.warn('[season] cache prune failed', e);
    return 0;
  }
}

/* ---------- league matchups, every completed week ---------- */

// The weeks whose games are all over. `week` is Sleeper's transaction week,
// which is the next week from Tuesday on and the current one while it is
// being played, so everything before it is finished; `through` (display_week)
// caps it because there are no scored stats past that. The bench and luck
// tools read only these - a week in progress would read as a bad week, and so
// would a `partial` copy of one that has ended since (loadSeason).
export function completedWeeks({ through, nflWeek, weeks, partial }) {
  const last = Math.min(through || 0, (nflWeek || 1) - 1);
  const out = [];
  for (let w = 1; w <= last; w += 1) if ((!weeks || weeks.has(w)) && !partial?.has(w)) out.push(w);
  return out;
}

// One league's matchups for the given weeks, slimmed to the five fields the
// tools read. These are Sleeper's own numbers and are never rescored, so the
// cache key is the league and the week, not the scoring rules. Sleeper's stat
// corrections land in the days after a game, so the newest finished week is
// kept for six hours and only older ones for a week - otherwise Luck would
// rank pre-correction scores with nothing to say so (Bench's drift check
// would catch it; Luck has no second source).
export async function loadMatchups(leagueId, weeks) {
  const out = new Map();
  const newest = Math.max(0, ...weeks);
  for (const w of weeks) {
    const key = `mu:${SEASON}:${leagueId}:${w}`;
    let rows = store.get(key);
    if (!rows) {
      const raw = await getJson(`/league/${leagueId}/matchups/${w}`);
      if (!Array.isArray(raw)) throw new Error(`Sleeper matchups for week ${w} were not a list`);
      rows = raw.map((m) => ({
        roster_id: m.roster_id,
        matchup_id: m.matchup_id ?? null,
        points: typeof m.points === 'number' ? m.points : null,
        starters: (m.starters || []).map(String),
        players: (m.players || []).map(String),
      }));
      store.set(key, rows, w === newest ? 6 * 36e5 : 7 * 864e5);
    }
    out.set(w, rows);
  }
  return out;
}

/* ---------- ownership ---------- */

// pid -> { label, mine }. Team defences sit in `players` as a bare team
// abbreviation, exactly as they do in the stats files, so they need no special
// casing. Anyone absent from every roster is a free agent.
export function ownerIndex() {
  const s = state.sleeper;
  const out = new Map();
  for (const r of s.rosters || []) {
    const mine = r.roster_id === s.myRosterId;
    const u = s.usersById?.get(r.owner_id);
    const label = mine
      ? 'You'
      : (r.metadata?.team_name || u?.metadata?.team_name || u?.display_name || `Roster ${r.roster_id}`);
    for (const pid of r.players || []) out.set(String(pid), { label, mine });
  }
  return out;
}

/* ---------- rows ---------- */

export const POS_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const FANTASY = new Set(POS_ORDER);

// One row per player, from the weekly maps. Pure: everything it reads is an
// argument, so the test harness can hand it fixtures.
//
// `games` is counted - the number of weeks the player has a stats row at all -
// rather than taken from the stats files' own `gp` or `gms_active`. Measured
// against that count over the 535 players who score more than a point: `gp`
// agreed on 370 and `gms_active` on 474. Neither is the number a per-game
// average should divide by.
export function buildRows({ weeks, players, owners }) {
  const rows = new Map();

  const ensure = (pid) => {
    let r = rows.get(pid);
    if (r) return r;

    const isDef = isTeamId(pid);
    const p = players?.[pid];
    const pos = isDef ? 'DEF' : (p?.[1] || '');
    const name = isDef ? teamDefName(pid) : (p?.[0] || '');
    const team = isDef ? pid : (p?.[2] || '');

    // Not a fantasy-relevant player, or one the slim dictionary has never
    // heard of. Either way there is nothing to show in a fantasy table.
    if (!FANTASY.has(pos) || (!isDef && (!name || !team))) { rows.set(pid, null); return null; }

    r = {
      id: pid, name, pos, team, isDef,
      owner: owners?.get(pid) || null,
      pts: 0, games: 0, best: null, byWeek: new Map(),
    };
    rows.set(pid, r);
    return r;
  };

  for (const [w, map] of weeks) {
    for (const pid in map) {
      const r = ensure(pid);
      if (!r) continue;
      const v = map[pid];
      r.byWeek.set(w, v);
      r.pts = Math.round((r.pts + v) * 100) / 100;
      r.games += 1;
      if (r.best == null || v > r.best) r.best = v;
    }
  }

  const out = [];
  for (const r of rows.values()) {
    if (!r) continue;
    r.ppg = r.games ? Math.round((r.pts / r.games) * 100) / 100 : null;
    out.push(r);
  }
  return out;
}

/* ---------- filtering and sorting ---------- */

export const OWNERSHIP = {
  all:  { label: 'Everyone', match: () => true },
  mine: { label: 'My team',  match: (r) => !!r.owner?.mine },
  free: { label: 'Free agents', match: (r) => !r.owner },
  // The pool a waiver decision is actually made from: what you have and what
  // you could have, with the ten other rosters - who are not available at any
  // price - left out. Sorted by any column, anyone above your player is an
  // upgrade, which neither "My team" nor "Free agents" can show on its own.
  minefree: { label: 'Mine + FA', match: (r) => !r.owner || !!r.owner.mine },
  taken: { label: 'Rostered', match: (r) => !!r.owner && !r.owner.mine },
};

// FLEX is what the league actually starts, so it earns a chip of its own.
const FLEX = new Set(['RB', 'WR', 'TE']);

export function filterRows(rows, { pos = 'all', own = 'all', q = '' } = {}) {
  const needle = q.trim().toLowerCase();
  const ownMatch = (OWNERSHIP[own] || OWNERSHIP.all).match;

  return rows.filter((r) => {
    if (pos === 'FLEX' ? !FLEX.has(r.pos) : pos !== 'all' && r.pos !== pos) return false;
    if (!ownMatch(r)) return false;
    if (needle && !r.name.toLowerCase().includes(needle)
      && !r.team.toLowerCase().includes(needle)) return false;
    return true;
  });
}

// `shown` is whatever the points column is currently displaying - the season
// total, or one week's score when a week is selected. The view sets it; every
// other column means the same thing in either scope.
const shown = (r) => (r.shown ?? r.pts);

export const SORTS = {
  pts:   (a, b) => shown(b) - shown(a),
  ppg:   (a, b) => (b.ppg ?? -1) - (a.ppg ?? -1),
  best:  (a, b) => (b.best ?? -1) - (a.best ?? -1),
  games: (a, b) => b.games - a.games,
  name:  (a, b) => a.name.localeCompare(b.name),
  pos:   (a, b) => POS_ORDER.indexOf(a.pos) - POS_ORDER.indexOf(b.pos) || shown(b) - shown(a),
  owner: (a, b) => (a.owner?.label || 'zzz').localeCompare(b.owner?.label || 'zzz') || shown(b) - shown(a),
};

/* ------------------------------------------- lineup against the free pool */

// Which positions can fill a lineup slot. Sleeper names flex slots by what
// they accept, and a league can carry several kinds; anything unrecognised
// falls back to the slot's own name, which is right for QB/RB/WR/TE/K/DEF and
// harmless for a slot type this league does not use.
export function positionsForSlot(slot, playerPos = null) {
  switch (slot) {
    case 'FLEX': return new Set(['RB', 'WR', 'TE']);
    case 'WRRB_FLEX': return new Set(['RB', 'WR']);
    case 'REC_FLEX': return new Set(['WR', 'TE']);
    case 'SUPER_FLEX': return new Set(['QB', 'RB', 'WR', 'TE']);
    case 'BN': case 'IR': case 'TAXI': case null: case undefined:
      return new Set(playerPos ? [playerPos] : []);
    default: return new Set([slot]);
  }
}

// The best unrostered players who could fill a slot. `minGames` is the one
// judgement call in here and it is deliberately a visible control rather than
// a constant: a free agent with one big week outranks a steady starter on
// points per game, and how much of a sample is enough before that counts as an
// upgrade is the manager's call, not this code's.
export function freeAgentsFor(rows, positions, { minGames = 1, limit = 12, by = 'ppg' } = {}) {
  // A free agent with no value on this basis (not projected) is not a
  // candidate, rather than one ranked last.
  const out = rows.filter((r) => !r.owner && positions.has(r.pos) && r.games >= minGames && r[by] != null);
  out.sort((a, b) => (b[by] ?? -1) - (a[by] ?? -1));
  return out.slice(0, limit);
}

// How much better the best available player is, on the measure being compared.
// null when there is nobody to compare against, which is a different thing
// from a zero gap and has to read differently.
// Your roster laid out as a lineup: every starting slot in the league's own
// order, then the bench. Reads the roster's own `starters` array rather than
// the matchup's copy, because that one is filtered of empty slots and so stops
// lining up with the slot labels the moment a slot is left empty.
export function lineupFor({ roster, slots, byId }) {
  if (!roster) return { starters: [], bench: [] };

  const ids = roster.starters || [];
  const used = new Set();
  const starters = slots.map((slot, i) => {
    const raw = ids[i];
    const id = raw && String(raw) !== '0' ? String(raw) : null;
    if (id) used.add(id);
    return { slot, id, row: id ? byId.get(id) || null : null };
  });

  const bench = (roster.players || []).map(String)
    .filter((id) => !used.has(id))
    .map((id) => ({ slot: 'BN', id, row: byId.get(id) || null }));

  return { starters, bench };
}

export function upgradeGap(mineRow, candidates, by = 'ppg') {
  if (!candidates.length) return null;
  const best = candidates[0][by];
  if (best == null) return null;
  const have = mineRow ? (mineRow[by] ?? 0) : 0;
  return Math.round((best - have) * 100) / 100;
}

/* ------------------------------------------------------- waiver alerts */

// Free agents worth a claim: those whose value beats the weakest starter in
// any slot that could take them. The basis is exactly Compare mode's - the
// row field `by` (players.js passes 'proj', Sleeper's rest-of-season points
// per projected game, or 'ppg', season points per game, when no projection
// can be had), `minGames` on the free agent only, an empty slot or a starter
// with no value worth zero - so an alert never disagrees with what Compare
// shows for the same slot. A tie is not an upgrade. Each free agent is
// flagged once, against his weakest eligible starter, biggest gap first.
//
// starters: lineupFor()'s `starters` ([{ slot, id, row }]).
export function waiverAlerts({ rows, starters, minGames = 1, trending = null, by = 'ppg' }) {
  const seats = starters.map((s, index) => ({
    index,
    slot: s.slot,
    id: s.id ?? null,
    row: s.row ?? null,
    value: s.row?.[by] ?? 0,
    accept: positionsForSlot(s.slot),
  }));
  const out = [];
  for (const fa of rows) {
    // A null value compared with `>` is false, which would hide him quietly;
    // skip him on purpose instead (no games, or nothing projected).
    if (fa.owner || fa[by] == null || fa.games < minGames) continue;
    let weakest = null;
    for (const s of seats) {
      if (!s.accept.has(fa.pos)) continue;
      if (!weakest || s.value < weakest.value) weakest = s;
    }
    if (!weakest || !(fa[by] > weakest.value)) continue;
    out.push({
      fa,
      value: fa[by],
      beats: { index: weakest.index, slot: weakest.slot, id: weakest.id, row: weakest.row, value: weakest.value },
      gap: cents(fa[by] - weakest.value),
      // Context, never a ranking input: Sleeper-wide adds say what other
      // leagues are doing, not what this player will score here.
      trending: trending?.get(String(fa.id))?.rank ?? null,
    });
  }
  out.sort((a, b) => b.gap - a.gap || b.value - a.value || String(a.fa.id).localeCompare(String(b.fa.id)));
  return out;
}

// Sleeper's trending adds -> Map(player id -> { rank, count }). Measured
// 2026-11-30: [{ player_id, count }] most-added first, team defences as bare
// abbreviations, `limit` capped at 100, `lookback_hours` defaulting to 24.
// A payload in any other shape throws: an empty index would read as "nobody
// is trending", which is a plausible wrong answer.
export function parseTrending(list) {
  if (!Array.isArray(list)) throw new Error('Sleeper trending adds were not a list');
  const out = new Map();
  list.forEach((x, i) => {
    if (!x || typeof x.player_id !== 'string' || !x.player_id || typeof x.count !== 'number') {
      throw new Error(`Sleeper trending row ${i} is not { player_id, count }`);
    }
    if (!out.has(x.player_id)) out.set(x.player_id, { rank: i + 1, count: x.count });
  });
  return out;
}

export const TRENDING_PATH = '/players/nfl/trending/add?lookback_hours=24&limit=100';

// Fetched at most every ten minutes: the CDN serves it with s-maxage=600, so
// asking sooner returns the same list. ~0.8 KB gzipped.
export async function loadTrending() {
  const cached = store.get('trendingAdds');
  if (cached) return parseTrending(cached);
  const raw = await getJson(TRENDING_PATH);
  const parsed = parseTrending(raw);          // validate before caching
  store.set('trendingAdds', raw, 6e5);
  return parsed;
}

// A desktop notification goes out once per player per week. The record of
// who has been announced is kept per league and week, so a new week (or a
// new league) starts clean.
export const waiverSeenKey = (leagueId, week) => `waiverSeen:${SEASON}:${leagueId}:${week}`;

export function unnotified(alerts, seen) {
  const had = new Set((seen || []).map(String));
  return alerts.filter((a) => !had.has(String(a.fa.id)));
}

/* ------------------------------------------- bench: the best legal lineup */

const cents = (v) => Math.round(v * 100) / 100;

// The highest-scoring lineup a manager could have set from `pool` into
// `slots` (roster_positions without BN/IR/TAXI). Exact, not greedy: filling
// slots one at a time goes wrong as soon as two flex kinds overlap without
// nesting (W/R and W/T), which a slot-by-slot greedy cannot see.
//
// Within one position only the top-k scorers are ever worth starting, so the
// search is over how many of each position start - a few thousand
// combinations at most - with Hall's condition deciding whether those counts
// fit the slots. Objective: fill as many slots as can be filled, then score
// the most. A fillable slot is filled even by a negative scorer, because the
// comparison is against a lineup the manager could actually have set.
//
// pool: [{ id, pos, pts }]. A player with no position is returned in
// `unplaced` rather than dropped, because he may be why the optimum reads low.
export function optimalLineup(slots, pool) {
  const accept = slots.map((s) => positionsForSlot(s));
  const unplaced = [];
  const ineligible = [];     // a known position no slot takes
  const byPos = new Map();
  for (const p of pool) {
    if (!p.pos) { unplaced.push(p.id); continue; }
    if (!accept.some((a) => a.has(p.pos))) { ineligible.push(p.id); continue; }
    if (!byPos.has(p.pos)) byPos.set(p.pos, []);
    byPos.get(p.pos).push(p);
  }
  const positions = [...byPos.keys()];
  for (const p of positions) byPos.get(p).sort((a, b) => b.pts - a.pts);

  // slots able to take at least one position in `mask`, for every mask
  const room = [];
  for (let mask = 0; mask < (1 << positions.length); mask += 1) {
    room[mask] = accept.filter((a) => positions.some((p, i) => (mask & (1 << i)) && a.has(p))).length;
  }
  const fits = (counts) => {
    for (let mask = 1; mask < room.length; mask += 1) {
      let need = 0;
      for (let i = 0; i < positions.length; i += 1) if (mask & (1 << i)) need += counts[i];
      if (need > room[mask]) return false;
    }
    return true;
  };

  const cap = positions.map((p, i) => Math.min(byPos.get(p).length, room[1 << i]));
  const prefix = positions.map((p) => {
    const out = [0];
    for (const pl of byPos.get(p)) out.push(out[out.length - 1] + pl.pts);
    return out;
  });

  let best = { filled: 0, pts: 0, counts: positions.map(() => 0) };
  const counts = positions.map(() => 0);
  const walk = (i, filled, pts) => {
    if (filled > slots.length) return;
    if (i === positions.length) {
      const p = cents(pts);
      if ((filled > best.filled || (filled === best.filled && p > best.pts)) && fits(counts)) {
        best = { filled, pts: p, counts: counts.slice() };
      }
      return;
    }
    for (let k = 0; k <= cap[i]; k += 1) {
      counts[i] = k;
      walk(i + 1, filled + k, pts + prefix[i][k]);
    }
    counts[i] = 0;
  };
  walk(0, 0, 0);

  // Seat the chosen players. Best scorer first, each into the most specific
  // free slot that takes him, so a back lands at RB before FLEX; only when no
  // free slot fits does he displace someone who can move (Kuhn's augmenting
  // path). The counts already passed Hall's condition, so everyone is seated.
  const chosen = positions.flatMap((p, i) => byPos.get(p).slice(0, best.counts[i]))
    .sort((a, b) => b.pts - a.pts);
  const order = slots.map((_, i) => i).sort((a, b) => accept[a].size - accept[b].size || a - b);
  const seat = slots.map(() => null);
  const tryPlace = (pl, seen) => {
    for (const s of order) if (!seat[s] && accept[s].has(pl.pos)) { seat[s] = pl; return true; }
    for (const s of order) {
      if (seen.has(s) || !accept[s].has(pl.pos)) continue;
      seen.add(s);
      const was = seat[s];
      seat[s] = pl;
      if (tryPlace(was, seen)) return true;
      seat[s] = was;
    }
    return false;
  };
  for (const pl of chosen) {
    if (!tryPlace(pl, new Set())) throw new Error(`optimalLineup: could not seat ${pl.id} after the counts fit`);
  }

  return {
    total: best.pts,
    lineup: slots.map((slot, i) => ({ slot, id: seat[i]?.id ?? null, pts: seat[i]?.pts ?? null })),
    unplaced,
    ineligible,
  };
}

// One week of one roster: the lineup started against the best it could have
// started. `entry` is that roster's row from Sleeper's matchups for the week,
// whose `players` is the roster as it stood that week (not today's) and whose
// `points` is what the league awarded. `weekPts` is that week's scored map,
// `posOf(id)` a position.
//
// `actual` is Sleeper's `points` and never a sum of starters. The sum is
// computed anyway, as a check: `drift` is ours minus Sleeper's, and a week
// where they differ (a stat correction after the file was cached, say) puts
// the optimum and the actual on two different bases, so it is flagged and
// left out of the season total rather than printed as a confident figure.
// An optimum below the actual is impossible on one basis - the started lineup
// is itself legal - so it means a player could not be placed, and `lost` is
// null rather than negative.
export function benchWeek({ entry, slots, weekPts, posOf }) {
  if (!entry || typeof entry.points !== 'number') return null;

  const started = new Set((entry.starters || []).map(String).filter((id) => id && id !== '0'));
  const ids = [...new Set([...(entry.players || []), ...started].map(String))];
  const pool = ids.map((id) => ({ id, pos: posOf(id) || '', pts: weekPts?.[id] ?? 0 }));
  const best = optimalLineup(slots, pool);

  let sum = 0;
  for (const id of started) sum += weekPts?.[id] ?? 0;
  const actual = cents(entry.points);
  const drift = cents(sum - actual);
  const gap = cents(best.total - actual);
  // Sleeper let him start, so some slot took him; that no slot here does
  // means our position for him is wrong (a second eligibility the slim
  // dictionary does not carry, or a slot kind this code does not know), and
  // the optimum is built on that wrong position. A benched one is just a
  // player who could not have started.
  const ineligible = best.ineligible.filter((id) => started.has(id));

  return {
    actual,
    optimal: best.total,
    lost: gap < 0 ? null : gap,
    lineup: best.lineup,
    started,
    unplaced: best.unplaced,
    ineligible,
    drift,
    // An unplaceable player who scored could have been in the optimum, so
    // the figure is a floor, not the answer - even when it looks sane.
    flagged: Math.abs(drift) > 0.01 || gap < 0 || ineligible.length > 0
      || best.unplaced.some((id) => (weekPts?.[id] ?? 0) !== 0),
  };
}

// Season sums over the weeks that are on one basis. `flagged` counts the
// weeks left out, so the view can say the total is partial.
export function benchTotals(weeks) {
  const out = { weeks: 0, actual: 0, optimal: 0, lost: 0, flagged: 0 };
  for (const w of weeks) {
    if (!w) continue;
    if (w.flagged) { out.flagged += 1; continue; }
    out.weeks += 1;
    out.actual = cents(out.actual + w.actual);
    out.optimal = cents(out.optimal + w.optimal);
    out.lost = cents(out.lost + w.lost);
  }
  return out;
}

/* --------------------------------------------- luck: the all-play record */

// Every team's score each week ranked against every other team's, beside the
// record its actual opponents gave it. Sleeper's matchup `points` only:
// nothing here is scored by this code. Scores are compared in whole cents so
// float noise cannot turn a tie into a win.
//
// weeks: Map(week -> [{ roster_id, matchup_id, points }]). A week with any
// missing score is skipped whole and named in `skipped`: ranking around a
// hole would hand every other team a free all-play win.
export function allPlay(weeks) {
  const teams = new Map();
  const team = (id) => {
    if (!teams.has(id)) teams.set(id, { id, w: 0, l: 0, t: 0, apW: 0, apL: 0, apT: 0 });
    return teams.get(id);
  };
  const skipped = [];
  let counted = 0;

  for (const [week, entries] of weeks) {
    if (!entries?.length || entries.some((e) => typeof e.points !== 'number')) { skipped.push(week); continue; }
    counted += 1;
    const c = entries.map((e) => ({ e, p: Math.round(e.points * 100) }));
    for (const a of c) {
      const r = team(a.e.roster_id);
      for (const b of c) {
        if (b === a) continue;
        if (a.p > b.p) r.apW += 1; else if (a.p < b.p) r.apL += 1; else r.apT += 1;
      }
      if (a.e.matchup_id == null) continue;
      const opp = c.find((b) => b !== a && b.e.matchup_id === a.e.matchup_id);
      if (!opp) continue;
      if (a.p > opp.p) r.w += 1; else if (a.p < opp.p) r.l += 1; else r.t += 1;
    }
  }

  const pct = (w, l, t) => (w + l + t ? Math.round(((w + t / 2) / (w + l + t)) * 1e4) / 1e4 : null);
  for (const r of teams.values()) {
    r.pct = pct(r.w, r.l, r.t);
    r.apPct = pct(r.apW, r.apL, r.apT);
    r.luck = r.pct == null || r.apPct == null ? null : Math.round((r.pct - r.apPct) * 1e4) / 1e4;
  }
  return { teams, weeks: counted, skipped };
}

/* --------------------------------------------------- trade: one side */

// One side of a trade on the basis Compare mode uses: season points per game,
// because a trade, like a waiver claim, is about the rest of the season.
// `ppg` sums only players with at least `minGames`; the rest are named in
// `short` rather than dropped, since leaving a player out of a total is
// exactly the quiet wrong answer a trade checker must not give. An id with no
// stats row at all is named in `missing`.
// `ppg` is the per-game sum on the basis `by` (see waiverAlerts): season
// points per game by default, Sleeper's projected points per game when the
// view passes 'proj'.
export function tradeSide(ids, byId, minGames = 1, by = 'ppg') {
  const out = { rows: [], pts: 0, ppg: 0, counted: 0, short: [], missing: [] };
  for (const id of ids) {
    const r = byId.get(String(id));
    if (!r) { out.missing.push(String(id)); continue; }
    out.rows.push(r);
    out.pts = cents(out.pts + r.pts);
    if (r.games >= minGames && r[by] != null) {
      out.ppg = cents(out.ppg + r[by]);
      out.counted += 1;
    } else {
      out.short.push(r.id);
    }
  }
  return out;
}

export function sortRows(rows, key = 'pts', dir = 'desc') {
  const cmp = SORTS[key] || SORTS.pts;
  const out = rows.slice().sort(cmp);
  // Every comparator above is written descending-first (biggest number at the
  // top) except the two alphabetical ones, which read better ascending. One
  // reversal here keeps all of them honest about which way "dir" points.
  const naturallyAscending = key === 'name' || key === 'pos' || key === 'owner';
  if ((dir === 'asc') !== naturallyAscending) out.reverse();
  return out;
}
