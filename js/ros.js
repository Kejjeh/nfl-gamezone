// Rest-of-season value: Sleeper's own weekly projections, from next week
// through the league's championship week, scored under the league's rules
// and summed. Pure; ros-ui.js fetches the weeks and draws the table.
//
// Why Sleeper's numbers and not a model of our own: Kejjeh/gridiron graded
// its served projection against Sleeper's, and Sleeper's was closer in 7 of 8
// weeks (gridiron issue #45). Summing Sleeper's per-week projections also
// gets byes and matchups for free - each week's row already knows both.
//
// The rules, each chosen so a missing number is never read as a real zero:
//
//   * a row with a game (`gameId` and `opp`) is that week's projection,
//     scored with winprob.projectedPoints() - the same dot product, with the
//     kicker aliases, that the forecast and Streamers use;
//   * a row with no `gameId` is Sleeper's bye filler. It counts as a bye only
//     when Sleeper's NFL schedule proves the team is off that week (gridiron's
//     ros.py counts a bye only when the schedule proves it). If the schedule
//     shows the team playing, the week is a `conflict`; with no schedule, or
//     a team it does not know, `unconfirmed`. A projected game in a week the
//     schedule calls a bye is a `conflict` too, and is not summed;
//   * a row with a game id and no opponent is Sleeper's zero-projection
//     filler (six kickers in week 14 of 2026): 0, and named as `unprojected`;
//   * no row at all for a player in a week Sleeper did project: 0, and
//     counted as `missing`. A week Sleeper has not projected at all is left
//     out of the horizon and named by the view, never summed as zeros.
//
// Every one of these is 0 in the sum. Apart from a proven bye, each makes
// the player's total a floor (`floor`), and the view says so on his row.
//
// There is no minimum-games filter here: the value is forward-looking and
// does not divide by games played.

import { projectedPoints } from './winprob.js';
import { playoffWeeks, gameFor } from './defvpos.js';

const cents = (x) => Math.round((Number(x) || 0) * 100) / 100;

/**
 * The weeks to sum: `from` (next week) through the championship week.
 * Championship week is the last playoff round, from the league's settings by
 * the same rule as the Defences view (defvpos.playoffWeeks). With
 * `playoff_round_type` 1 the final round spans that week and the next (as
 * history.js reads the bracket); any other non-zero type has not been
 * measured, so it refuses rather than guess where the season ends.
 *
 * @returns {{ ok: true, weeks: number[], playoff: number[], champ: number } | { ok: false, reason: string }}
 */
export function horizon(league, from) {
  const st = league?.settings || {};
  const start = Number(st.playoff_week_start);
  if (!Number.isInteger(start) || start < 2) {
    return { ok: false, reason: 'the league sets no playoff start week (playoff_week_start)' };
  }
  const type = Number(st.playoff_round_type || 0);
  if (type !== 0 && type !== 1) {
    return { ok: false, reason: `the league uses playoff_round_type ${type}, which has not been measured` };
  }
  const { weeks: pw } = playoffWeeks(league);
  if (!pw.length) return { ok: false, reason: 'no playoff weeks' };
  let champ = pw[pw.length - 1];
  const playoff = [...pw];
  if (type === 1 && champ + 1 <= 18) { champ += 1; playoff.push(champ); }
  const f = Number(from);
  if (!Number.isInteger(f) || f < 1) return { ok: false, reason: 'no current week' };
  if (f > champ) return { ok: false, reason: `the fantasy season ended in week ${champ}` };
  const weeks = [];
  for (let w = f; w <= champ; w += 1) weeks.push(w);
  return { ok: true, weeks, playoff: playoff.filter((w) => w >= f), champ };
}

/**
 * @param {object}   a
 * @param {Array<{ week: number, rows: Map<string, object> }>} a.weeks
 *        projection rows per week, shaped as projections.js keeps them
 *        ({ stats, injury, pos, name, team, opp, gameId })
 * @param {object}   a.scoring   the league's scoring settings
 * @param {number[]} [a.playoff] the weeks summed again as `playoffPts`
 * @param {object}   [a.schedule] defvpos.scheduleIndex() of Sleeper's NFL
 *        schedule; without it no bye is confirmed
 * @returns {Map<string, object>} pid -> { pid, name, pos, team, injury, pts,
 *   playoffPts, games, byes, unconfirmed, missing, unprojected, conflict, perGame,
 *   floor, weeks }
 */
export function rosValues({ weeks, scoring, playoff = [], schedule = null }) {
  const inPlayoff = new Set(playoff);
  const out = new Map();
  const blank = (pid) => ({
    pid, name: null, pos: null, team: null, injury: null,
    pts: 0, playoffPts: 0, games: 0, byes: 0, unconfirmed: 0, missing: 0, unprojected: 0, conflict: 0,
    weeks: [],
  });
  // Every player Sleeper projected in any week of the horizon.
  for (const { rows } of weeks) {
    for (const pid of rows.keys()) if (!out.has(pid)) out.set(pid, blank(pid));
  }
  // Later weeks overwrite the descriptive fields, so the latest row wins -
  // except the injury tag, which is the same live tag on every row.
  // What the NFL schedule says about a team in a week: 'bye', 'unknown'
  // (no schedule, or a team it does not know), or a game.
  const sched = (team, week) => (schedule && team ? gameFor(schedule, team, week) : 'unknown');
  for (const { week, rows } of weeks) {
    for (const [pid, v] of out) {
      const r = rows.get(pid);
      if (!r) { v.missing += 1; v.weeks.push({ week, kind: 'missing', pts: 0 }); continue; }
      v.name = r.name || v.name;
      v.pos = r.pos || v.pos;
      v.team = r.team || v.team;
      v.injury = r.injury ?? v.injury;
      const said = sched(r.team, week);
      if (!r.gameId) {
        // Sleeper's bye filler. A bye only when the schedule proves it.
        const kind = said === 'bye' ? 'bye' : said === 'unknown' ? 'unconfirmed' : 'conflict';
        v[kind === 'bye' ? 'byes' : kind] += 1;
        v.weeks.push({ week, kind, pts: 0 });
        continue;
      }
      if (!r.opp) { v.unprojected += 1; v.weeks.push({ week, kind: 'unprojected', pts: 0 }); continue; }
      // A projected game the schedule calls a bye: Sleeper and the schedule
      // disagree, so the projection is not summed.
      if (said === 'bye') { v.conflict += 1; v.weeks.push({ week, kind: 'conflict', pts: 0 }); continue; }
      const pts = projectedPoints(r.stats || {}, scoring);
      v.pts += pts;
      v.games += 1;
      if (inPlayoff.has(week)) v.playoffPts += pts;
      v.weeks.push({ week, kind: 'game', pts: cents(pts), opp: r.opp });
    }
  }
  for (const v of out.values()) {
    v.pts = cents(v.pts);
    v.playoffPts = cents(v.playoffPts);
    v.perGame = v.games ? cents(v.pts / v.games) : null;
    // The total leaves something out that may have scored.
    v.floor = v.missing + v.unprojected + v.conflict + v.unconfirmed > 0;
  }
  return out;
}

export const ROS_SORTS = {
  pts: (r) => r.pts,
  playoffPts: (r) => r.playoffPts,
  perGame: (r) => r.perGame ?? -Infinity,
  games: (r) => r.games,
};

export function sortRos(list, key = 'pts') {
  const f = ROS_SORTS[key] || ROS_SORTS.pts;
  return [...list].sort((a, b) => f(b) - f(a) || String(a.name).localeCompare(String(b.name)));
}

/**
 * One cell per fantasy playoff week for a rosValues() row: the playoff
 * streamer grid (ROS view, "By playoff week"). A week outside the horizon
 * (already kicked off) is null - left blank, never 0. A week the row could
 * not count keeps its kind ('bye', 'missing', 'unprojected', 'conflict',
 * 'unconfirmed') with no points, so the grid says why rather than showing 0.
 *
 * @returns {Array<{ week: number, kind: string, pts: number|null, opp: string|null } | null>}
 */
export function playoffCells(v, playoff) {
  const by = new Map((v?.weeks || []).map((w) => [w.week, w]));
  return (playoff || []).map((week) => {
    const w = by.get(week);
    if (!w) return null;
    return { week, kind: w.kind, pts: w.kind === 'game' ? w.pts : null, opp: w.opp ?? null };
  });
}
