// Projection accuracy: Sleeper's pre-game projection for each player-week
// against the points the league actually paid him, both scored under the
// league's own rules.
//
// Pure functions: no DOM, no fetch, no state. `tools/projacc-test.mjs` runs
// them offline on small fixtures. The view is `projacc-view.js`.
//
// Is a finished week's projection still the pre-game one? Measured
// 2026-11-30 against weeks 9, 10 and 11 (`README.md`, "Projection accuracy"):
//
//  - Every row of a finished week carries the same `updated_at`, stamped about
//    05:00 UTC on the Tuesday after Monday night, so the timestamp cannot
//    answer the question either way.
//  - The numbers can. Over players projected for at least 5 PPR points the
//    mean absolute error was 5.09, 5.50 and 4.72 and the correlation 0.51,
//    0.61 and 0.60 - what a forecast looks like, not a record. Christian
//    McCaffrey was projected 22.55 and scored 46.3. Josh Jacobs played ten
//    snaps and J.K. Dobbins one, and both still carry a full projection.
//    Nothing in those rows has seen the game.
//
// That is evidence of no outcome-driven revision, not proof that nothing
// moved between kickoff and Tuesday. `looksRevised()` is the guard that
// stays: a week whose projections sit on top of the results is withheld
// rather than shown, because an accuracy table built on revised numbers
// would read as a superb forecaster.
import { isTeamId, teamDefName } from './season.js';
import { projectedPoints } from './winprob.js';

// Players projected under this many points are left out of the "everyone"
// population. Sleeper projects a long tail of 0.1-point depth players, and
// thousands of near-zero pairs would drag the mean error towards zero and say
// nothing. League starters are never thresholded: whatever a manager started
// is in.
export const MIN_PROJ = 1;

// A week whose mean absolute error is below this, over at least
// REVISED_MIN_PAIRS players, is treated as revised after the fact. Measured
// pre-game weeks run at about 5 points (above); a revised one would be near
// zero. The gap is wide enough that the exact cut does not matter.
export const REVISED_MAE = 1;
export const REVISED_MIN_PAIRS = 50;

const POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
const r2 = (v) => Math.round(v * 100) / 100;

/* -------------------------------------------------- one week's projections */

// Sleeper's projection list for one week -> pid -> { proj, pos, name, team },
// scored under `scoring` with winprob's projection-key aliases (fgm_50p,
// fgmiss_<band>). Rows with no `game_id` are the filler Sleeper serves for
// every player on a bye or without a team - measured week 9: 2,886 of 3,305
// rows, every one of them projected at nothing - and are dropped, so a bye is
// never read as a projection of zero that came true.
//
// The row's `injury_status` is ignored on purpose. It is the player's status
// today, not on the day of the game, so zeroing an "Out" player here would
// use information the projection never had.
export function scoreWeek(list, scoring) {
  if (!Array.isArray(list)) throw new Error('projections: not a list');
  if (!scoring || !Object.keys(scoring).length) throw new Error('projections: no scoring rules');
  const out = new Map();
  for (const row of list) {
    if (!row?.player_id || !row.game_id || !row.stats) continue;
    const pid = String(row.player_id);
    const pos = isTeamId(pid) ? 'DEF' : (row.player?.position || '');
    if (!POSITIONS.has(pos)) continue;
    const name = isTeamId(pid)
      ? teamDefName(pid)
      : [row.player?.first_name, row.player?.last_name].filter(Boolean).join(' ');
    out.set(pid, {
      proj: projectedPoints(row.stats, scoring),
      pos,
      name,
      team: row.team || row.player?.team || '',
    });
  }
  return out;
}

// Every stat key on any row with a game, added to `into`. The view keeps one
// union across all the weeks it compares, because one week's vocabulary is
// narrower than the endpoint's: a defence is projected into the single
// points-allowed band its expected score falls in, so a week where nobody is
// expected to hold an offence under 14 carries no pts_allow_7_13 at all.
export function vocabulary(list, into = new Set()) {
  for (const row of list || []) {
    if (!row?.game_id || !row.stats) continue;
    for (const k in row.stats) into.add(k);
  }
  return into;
}

// League scoring keys that no projection carries, even after the aliases.
// Points from these are in every actual and in no projection, so a position
// that earns them reads low by construction. Measured week 9 (419 rows with a
// game): st_ff, st_fum_rec, def_st_td, def_st_ff, def_st_fum_rec and
// fum_rec_td. Named in the UI rather than quietly absorbed into the bias.
export function unprojectedKeys(vocab, scoring) {
  const seen = new Set(vocab);
  // The aliases fill these from other keys (winprob.js ALIASES credits the
  // whole 50-plus band to fgm_50_59, so fgm_60p is covered by the same row).
  if ([...seen].some((k) => k.startsWith('fgmiss_'))) seen.add('fgmiss');
  if (seen.has('fgm_50p')) { seen.add('fgm_50_59'); seen.add('fgm_60p'); }
  // One points-allowed band is projected per defence; any band present means
  // the family is projected, just not every member of it in every week.
  const bands = [...seen].some((k) => k.startsWith('pts_allow_'));
  return Object.keys(scoring || {})
    .filter((k) => scoring[k] !== 0 && !seen.has(k) && !(bands && k.startsWith('pts_allow_')))
    .sort();
}

/* ------------------------------------------------------------- the pairs */

// One { pid, week, pos, name, team, proj, actual, err } per player-week.
//
// weeks:    [{ week, proj: Map from scoreWeek, actual: { pid: points } }]
// starters: Map week -> Set of pids, or null for "everyone projected at
//           least MIN_PROJ".
//
// A projected player with a game and no stats row scored nothing: that is an
// inactive, and the league paid him zero, so it is a miss the projection made.
// A week with no actual map at all is a week whose stats failed to load, and
// it is skipped and counted rather than read as everyone scoring zero.
export function pairs(weeks, { starters = null, minProj = MIN_PROJ } = {}) {
  const out = [];
  const skipped = [];
  let unprojected = 0;          // starters with no projection row that week
  for (const wk of weeks) {
    if (!wk.actual) { skipped.push(wk.week); continue; }
    const pool = starters ? starters.get(wk.week) : null;
    if (starters && !pool) { skipped.push(wk.week); continue; }
    const ids = pool ? [...pool] : [...wk.proj.keys()];
    for (const pid of ids) {
      const p = wk.proj.get(pid);
      if (!p) { if (pool) unprojected += 1; continue; }
      if (!pool && p.proj < minProj) continue;
      const a = wk.actual[pid];
      const actual = typeof a === 'number' ? a : 0;
      if (!Number.isFinite(p.proj) || !Number.isFinite(actual)) {
        throw new Error(`projacc: non-numeric pair for ${pid} week ${wk.week}`);
      }
      out.push({ pid, week: wk.week, pos: p.pos, name: p.name, team: p.team,
        proj: p.proj, actual, err: r2(actual - p.proj) });
    }
  }
  return { list: out, skipped, unprojected };
}

/* --------------------------------------------------------------- summaries */

// Bias is actual minus projected, so positive means the projection was too
// low. `beat` counts strictly beating it: a player who lands exactly on his
// projection did not beat it. Empty input is `n: 0` with nulls, never zeros -
// a bias of 0.00 would read as a perfect forecaster.
export function summarize(list) {
  const n = list.length;
  if (!n) return { n: 0, bias: null, mae: null, beat: 0, beatShare: null, proj: null, actual: null };
  let e = 0, a = 0, beat = 0, sp = 0, sa = 0;
  for (const x of list) {
    e += x.err; a += Math.abs(x.err);
    sp += x.proj; sa += x.actual;
    if (x.actual > x.proj) beat += 1;
  }
  return {
    n, bias: r2(e / n), mae: r2(a / n), beat, beatShare: beat / n,
    proj: r2(sp / n), actual: r2(sa / n),
  };
}

export const POS_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

export function byPosition(list) {
  const groups = new Map(POS_ORDER.map((p) => [p, []]));
  for (const x of list) groups.get(x.pos)?.push(x);
  return POS_ORDER
    .map((pos) => ({ pos, ...summarize(groups.get(pos)) }))
    .filter((g) => g.n > 0);
}

// One row per player with at least `minGames` pairs. Fewer is too small a
// sample to call a projection biased for him, and how small is the manager's
// call (`state.players.minGames`), so the count left out is returned too.
export function byPlayer(list, minGames = 1) {
  const groups = new Map();
  for (const x of list) {
    let g = groups.get(x.pid);
    if (!g) { g = { pid: x.pid, pos: x.pos, name: x.name, team: x.team, rows: [] }; groups.set(x.pid, g); }
    g.rows.push(x);
  }
  const rows = [];
  let tooFew = 0;
  for (const g of groups.values()) {
    if (g.rows.length < minGames) { tooFew += 1; continue; }
    const { rows: list2, ...id } = g;
    rows.push({ ...id, ...summarize(list2), games: list2.length });
  }
  return { rows, tooFew };
}

// A week whose projections sit on top of its results was revised after the
// games, and comparing it says nothing about the forecast. Judged on the
// "everyone projected at least MIN_PROJ" population, which is the same size
// whatever league is connected.
export function looksRevised(list) {
  if (list.length < REVISED_MIN_PAIRS) return false;
  return summarize(list).mae < REVISED_MAE;
}

// Split weeks into the ones fit to compare and the ones withheld by the guard
// above. Judged per week on the "everyone" population, whatever is being
// shown, so a connected league cannot change which weeks are withheld.
export function withholdRevised(weeks) {
  const kept = [], withheld = [];
  for (const wk of weeks) {
    if (wk.actual && looksRevised(pairs([wk]).list)) withheld.push(wk.week);
    else kept.push(wk);
  }
  return { kept, withheld };
}

// Every comparator below puts the biggest number first, except name, which
// reads better A-Z. One reversal keeps both honest about which way `dir`
// points - the same rule as season.sortRows.
export function sortPlayers(rows, key = 'bias', dir = 'desc') {
  const out = rows.slice().sort(PA_SORTS[key] || PA_SORTS.bias);
  if ((dir === 'asc') !== (key === 'name')) out.reverse();
  return out;
}

export const PA_SORTS = {
  bias:  (a, b) => b.bias - a.bias,
  mae:   (a, b) => b.mae - a.mae,
  beat:  (a, b) => b.beatShare - a.beatShare,
  games: (a, b) => b.games - a.games,
  proj:  (a, b) => b.proj - a.proj,
  actual:(a, b) => b.actual - a.actual,
  name:  (a, b) => a.name.localeCompare(b.name),
};
