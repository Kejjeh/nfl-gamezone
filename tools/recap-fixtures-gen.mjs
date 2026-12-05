// Rebuild tools/recap-fixtures.mjs from one completed week of a public league.
//
//   node tools/recap-fixtures-gen.mjs <league_id> <week>
//
// Calls the LIVE Sleeper API (free, unauthenticated). The league id is read
// from the command line and never written anywhere: every user id, team name,
// display name and league id in the output is replaced (u01.., "Team A"..,
// "L-2025"..). Player ids are NFL players' Sleeper ids and are kept, because
// the projections and stat lines are keyed on them.
//
// Refuses to write when:
//  - the week is not finished (before Sleeper's transaction week, and booked
//    into the standings: settings.last_scored_leg),
//  - any rostered player's points, scored here from the weekly stats file
//    under the league's rules, differ from the players_points Sleeper itself
//    awarded him on that week's matchup. That pairing is the fixture's
//    upstream truth: a weekPts map that disagrees with Sleeper would test the
//    bench item against numbers the league never paid.
import { writeFileSync } from 'node:fs';
import { scoreWith } from '../js/season.js';
import { loadHistory } from '../js/history.js';

const V1 = 'https://api.sleeper.app/v1';
const PROJ = 'https://api.sleeper.app/projections/nfl';
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

const [leagueId, weekArg] = process.argv.slice(2);
const WEEK = Number(weekArg);
if (!leagueId || !Number.isInteger(WEEK) || WEEK < 1) {
  console.error('usage: node tools/recap-fixtures-gen.mjs <league_id> <week>');
  process.exit(2);
}

async function get(url) {
  const r = await fetch(url.startsWith('http') ? url : V1 + url);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.replace(leagueId, '<league>')}`);
  return r.json();
}
const fail = (msg) => { console.error(`refusing to write: ${msg}`); process.exit(1); };

const nfl = await get('/state/nfl');
const league = await get(`/league/${leagueId}`);
const season = String(league.season);
if (WEEK >= Number(nfl.week) && season === String(nfl.season)) fail(`week ${WEEK} is not finished (Sleeper is on week ${nfl.week})`);
if (WEEK > Number(league.settings?.last_scored_leg || 0)) fail(`week ${WEEK} is not booked yet (last_scored_leg ${league.settings?.last_scored_leg})`);

const [rosters, users] = await Promise.all([get(`/league/${leagueId}/rosters`), get(`/league/${leagueId}/users`)]);
const pws = Number(league.settings?.playoff_week_start) || 0;
const lastWeek = Math.max(WEEK, pws ? pws - 1 : WEEK);
const weeks = {};
for (let w = 1; w <= lastWeek; w += 1) weeks[w] = await get(`/league/${leagueId}/matchups/${w}`);

/* ---- the week's points, checked against Sleeper ---- */
const stats = await get(`/stats/nfl/regular/${season}/${WEEK}`);
const set = league.scoring_settings;
const weekRows = weeks[WEEK];
const rostered = new Set(weekRows.flatMap((m) => (m.players || []).map(String)));
const WEEK_PTS = {};
let checked = 0;
const off = [];
for (const m of weekRows) {
  for (const pid of m.players || []) {
    const mine = scoreWith(stats[pid], set);
    const theirs = m.players_points?.[pid];
    if (typeof theirs !== 'number') { off.push(`${pid}: Sleeper gives no players_points`); continue; }
    if (Math.abs(mine - theirs) > 0.01) off.push(`${pid}: scored ${mine}, Sleeper ${theirs}`);
    checked += 1;
    if (stats[pid]) WEEK_PTS[pid] = mine;
  }
}
if (off.length) fail(`${off.length} of ${checked} players disagree with Sleeper:\n  ${off.join('\n  ')}`);

/* ---- positions and projections for the week's players ---- */
const allPlayers = await get('/players/nfl');
const POS = {};
for (const pid of rostered) {
  if (/^[A-Z]{2,3}$/.test(pid)) { POS[pid] = 'DEF'; continue; }
  const p = allPlayers[pid];
  if (p?.position) POS[pid] = p.position;
}
const qs = new URLSearchParams({ season_type: 'regular' });
for (const p of POSITIONS) qs.append('position[]', p);
const projList = await get(`${PROJ}/${season}/${WEEK}?${qs}`);
const starters = new Set(weekRows.flatMap((m) => (m.starters || []).map(String)).filter((x) => x !== '0'));
const PROJECTIONS = projList
  .filter((r) => starters.has(String(r.player_id)))
  .map((r) => ({
    player_id: String(r.player_id), game_id: r.game_id ?? null, team: r.team ?? null,
    player: { position: r.player?.position ?? null, first_name: r.player?.first_name ?? null,
      last_name: r.player?.last_name ?? null, team: r.player?.team ?? null },
    stats: r.stats,
  }));

/* ---- league history ---- */
const { seasons, problems } = await loadHistory(
  league.status === 'complete' ? leagueId : league.previous_league_id, { get });
if (problems.length) fail(`history: ${problems.join('; ')}`);

/* ---- anonymise ---- */
const userKey = new Map();
const letter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `Z${i}`);
[...rosters].sort((a, b) => a.roster_id - b.roster_id).forEach((r, i) => {
  if (r.owner_id) userKey.set(r.owner_id, `u${String(i + 1).padStart(2, '0')}`);
});
let past = 0;
const anonUser = (id) => {
  if (!userKey.has(id)) userKey.set(id, `x${String(++past).padStart(2, '0')}`);
  return userKey.get(id);
};
const leagueKey = new Map([[leagueId, `L-${season}`]]);
for (const s of seasons) leagueKey.set(s.leagueId, `L-${s.season}`);
const anonKey = (k) => {
  const m = /^orphan:([^:]+):(\d+)$/.exec(k);
  if (m) return `orphan:${leagueKey.get(m[1]) || 'L-?'}:${m[2]}`;
  return anonUser(k);
};

const ROSTERS = [...rosters].sort((a, b) => a.roster_id - b.roster_id).map((r, i) => ({
  roster_id: r.roster_id,
  owner_id: r.owner_id ? anonUser(r.owner_id) : null,
  team: `Team ${letter(i)}`,
  settings: {
    wins: r.settings?.wins ?? 0, losses: r.settings?.losses ?? 0, ties: r.settings?.ties ?? 0,
    fpts: r.settings?.fpts ?? 0, fpts_decimal: r.settings?.fpts_decimal ?? 0,
  },
}));

const MATCHUPS = {};
for (const [w, rows] of Object.entries(weeks)) {
  MATCHUPS[w] = rows.map((m) => {
    const out = { roster_id: m.roster_id, matchup_id: m.matchup_id ?? null, points: m.points ?? null };
    if (Number(w) === WEEK) {
      out.starters = (m.starters || []).map(String);
      out.players = (m.players || []).map(String);
    }
    return out;
  });
}

const HISTORY = seasons.map((s) => ({
  season: s.season,
  teams: s.teams.map((t) => ({ key: anonKey(t.key), rosterId: t.rosterId })),
  games: s.games.map((g) => ({
    week: g.week, kind: g.kind, a: anonKey(g.a), b: anonKey(g.b), pa: g.pa, pb: g.pb,
    ...(g.winner !== undefined ? { winner: g.winner == null ? null : anonKey(g.winner) } : {}),
  })),
}));

const keep = ['playoff_week_start', 'playoff_teams', 'league_average_match', 'divisions',
  'playoff_seed_type', 'start_week', 'last_scored_leg', 'leg', 'playoff_round_type'];
const LEAGUE = {
  league_id: `L-${season}`, season, name: 'Anonymised league',
  settings: Object.fromEntries(keep.filter((k) => league.settings?.[k] !== undefined).map((k) => [k, league.settings[k]])),
  roster_positions: league.roster_positions,
  scoring_settings: set,
};

const body = `// GENERATED by tools/recap-fixtures-gen.mjs - never hand-edit.
//
// One completed week of a real public Sleeper league, anonymised: user ids,
// team and display names and league ids are replaced. Player ids are kept.
// WEEK_PTS was scored from Sleeper's weekly stats file under the league's
// rules and checked against the players_points Sleeper awarded on the same
// matchup (${checked} of ${checked} rostered players agreed when generated).
// Generated ${new Date().toISOString().slice(0, 10)}.
export const WEEK = ${WEEK};
export const LEAGUE = ${JSON.stringify(LEAGUE)};
export const ROSTERS = ${JSON.stringify(ROSTERS)};
export const MATCHUPS = ${JSON.stringify(MATCHUPS)};
export const WEEK_PTS = ${JSON.stringify(WEEK_PTS)};
export const POS = ${JSON.stringify(POS)};
export const PROJECTIONS = ${JSON.stringify(PROJECTIONS)};
export const HISTORY = ${JSON.stringify(HISTORY)};
`;
writeFileSync(new URL('./recap-fixtures.mjs', import.meta.url), body);
console.log(`wrote tools/recap-fixtures.mjs: week ${WEEK}, ${ROSTERS.length} teams, ${checked}/${checked} players agree with Sleeper, ${PROJECTIONS.length} starter projections, ${HISTORY.length} past seasons, ${(body.length / 1024).toFixed(0)} KB`);
