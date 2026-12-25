// Sleeper's weekly projections, for the live win probability.
//
// Endpoint measured 2026-11-29 (week 12): CORS `*`, 3,307 rows, ~236 KB
// gzipped. The same numbers are on `/v1/projections/nfl/regular/<season>/<week>`
// (98 KB, every one of the 3,307 rows identical on pts_ppr), but that form
// carries no injury tag, and `winprob.isOut()` needs one: 7 of week 12's
// Out/IR players still carried a projection over half a point. This form
// carries the player's live `injury_status` on every row, so one fetch serves
// both and the 14.6 MB player dictionary does not have to be refetched for it.
//
// Rows are kept raw and scored at render time under the league's own rules,
// because the rules can arrive after the projections do (a league connecting
// mid-session) and a pre-scored cache would then be quietly wrong - the same
// trap the season table's rules tag exists for.
import { SEASON } from './config.js';
import { state } from './state.js';
import { timeLimit } from './net.js';
import { tagsMaxAge } from './freshness.js';
import { kickoffs } from './freshness-ui.js';

const HOST = 'https://api.sleeper.app/projections/nfl';
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

// Postseason projections live under their own season type, like the stats.
const SEASON_TYPE = { 2: 'regular', 3: 'post' };

let inflight = null;

// Make sure state.projections holds this week's rows, refetching when they are
// stale or for another week: ten minutes, or two when a kickoff is near
// (freshness.js). Throws on a failed fetch. The old rows stay if they are this
// week's, and the page says their age; they are dropped if they were for a
// different week: a forecast built on last week's projections would look
// exactly like a real one.
export async function ensure(week, seasonType = 2) {
  const p = state.projections;
  const type = SEASON_TYPE[seasonType];
  if (!type || !week) {
    p.week = null; p.rows = null;
    p.error = type ? null : 'no projections outside the regular season and playoffs';
    return p;
  }
  const key = `${type}:${week}`;
  if (p.key === key && p.rows && Date.now() - p.at < tagsMaxAge(kickoffs(), Date.now())) return p;
  if (inflight?.key === key) return inflight.promise;

  if (p.key !== key) { p.rows = null; p.key = key; p.week = week; }
  const promise = (async () => {
    try {
      const rows = await fetchWeek(week, type);
      if (p.key === key) { p.rows = rows; p.at = Date.now(); p.error = null; }
      return p;
    } catch (err) {
      if (p.key === key) p.error = err.message;
      throw err;
    } finally {
      if (inflight?.key === key) inflight = null;
    }
  })();
  inflight = { key, promise };
  return promise;
}

// One week's projection rows, slimmed, as a Map(player_id -> row). Shared by
// the header's current week (ensure, above) and the rest-of-season view
// (ros-ui.js), which reads every week to the championship. Throws on a failed
// fetch and on an empty list: a week Sleeper has not projected is not a week
// where every player is projected at zero.
export async function fetchWeek(week, type = 'regular') {
  const qs = new URLSearchParams({ season_type: type });
  for (const pos of POSITIONS) qs.append('position[]', pos);
  const res = await fetch(`${HOST}/${SEASON}/${week}?${qs}`, { cache: 'no-store', signal: timeLimit() });
  if (!res.ok) throw new Error(`Sleeper projections HTTP ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) throw new Error('Sleeper projections: not a list');
  const rows = slimRows(list);
  if (!rows.size) throw new Error(`Sleeper has no projections for week ${week}`);
  return rows;
}

export function slimRows(list) {
  const rows = new Map();
  for (const r of list) {
    if (!r?.player_id || !r.stats) continue;
    const pl = r.player || {};
    rows.set(String(r.player_id), {
      stats: r.stats,
      injury: pl.injury_status ?? null,
      // What the tag is for (nextup.js: a concussion counts at any tag).
      injuryPart: pl.injury_body_part ?? null,
      // For the Streamers view (streamers.js): who and against whom, off
      // the same row, so a free agent outside the slim player cache still
      // has a name. A row with no game_id (bye filler) or no opponent
      // (zero-projection filler) is never ranked there.
      pos: pl.position || null,
      name: `${pl.first_name || ''} ${pl.last_name || ''}`.trim() || null,
      team: r.team || pl.team || null,
      opp: r.opponent || null,
      gameId: r.game_id || null,
    });
  }
  return rows;
}

export const row = (pid) => state.projections.rows?.get(String(pid)) || null;
