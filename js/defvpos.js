// Points allowed by position, and how hard each rostered player's fantasy
// playoff weeks look. Pure: no fetch, no DOM, no state. Everything it reads is
// an argument, so tools/defvpos-test.mjs can hand it small fixtures.
// Loading and drawing live in defvpos-ui.js.
//
// Where the opponent comes from - measured 2026-11-30, weeks 1-12 of 2026:
//
// - The v1 weekly stats file season.js reads (`/v1/stats/nfl/regular/...`)
//   carries no team and no opponent at all. It is a bare { pid: stats } map.
// - The non-v1 form (`api.sleeper.app/stats/nfl/<season>/<week>`) returns one
//   row per player-week with `team`, `opponent` and `game_id` beside the same
//   `stats` object. Those stats objects are IDENTICAL to the v1 file's on all
//   26,524 rows across the twelve weeks (no row missing from either side, no
//   value different), so scoring them with season.scoreWith() gives exactly
//   the points the 1390/1390 check verified.
// - `opponent` was present on all 8,280 QB/RB/WR/TE/K rows, agreed with ESPN's
//   scoreboard for that week on every one, and agreed with Sleeper's own
//   `/schedule/nfl/regular/<season>` on all 26,524 rows.
// - The row's `team` is the team he played for THAT week. 277 player-weeks
//   differ from the team in the player dictionary today (trades, releases),
//   which is why the dictionary's team is never used to place a past week.
//
// So the row's own opponent is the join, and the schedule is the check on it:
// a row whose (team, opponent) is not a game on that week's schedule is
// counted as unmatched and kept out of every average, never guessed at.
import { scoreWith } from './season.js';

export const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K'];
const POS = new Set(POSITIONS);

const r2 = (v) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------ one week */

// A week of raw non-v1 rows, projected down to what the averages need the
// moment it arrives: [pos, team, opponent, points] for the five positions.
// About 700 rows, ~20 KB as JSON, against ~2 MB raw.
//
// `position` comes from the row's own player record, the same field the slim
// dictionary keeps (sleeper.js), so a fullback is out of both the season table
// and these averages. The `position[]` query filter matches on
// fantasy_positions and so still returns a few FB and two-way DB rows; those
// are counted in `otherPos` rather than vanishing.
//
// Each row also carries the player id and whether he played (an offensive
// snap or any points: 36% of stats rows are a player who did not), which the
// opponent adjustment below needs to know what he usually scores.
export function reduceWeek(raw, set) {
  const out = { rows: [], otherPos: 0, noTeam: 0 };
  for (const r of Array.isArray(raw) ? raw : []) {
    const pos = r?.player?.position;
    if (!POS.has(pos)) { out.otherPos += 1; continue; }
    if (!r.team || !r.opponent) { out.noTeam += 1; continue; }
    const pts = scoreWith(r.stats, set);
    const played = Number(r.stats?.off_snp) > 0 || pts !== 0 ? 1 : 0;
    out.rows.push([pos, r.team, r.opponent, pts, String(r.player_id ?? ''), played]);
  }
  return out;
}

/* ------------------------------------------------------------ schedule */

// Sleeper's season schedule as week -> team -> { opp, home, status }. A team
// absent from a week it is otherwise on the schedule for is on a bye; a team
// absent from every week is not a team this schedule knows, which is a
// different thing and has to read differently.
export function scheduleIndex(games) {
  const byWeek = new Map();
  const teams = new Set();
  for (const g of Array.isArray(games) ? games : []) {
    const w = Number(g?.week);
    if (!w || !g.home || !g.away) continue;
    let m = byWeek.get(w);
    if (!m) { m = new Map(); byWeek.set(w, m); }
    m.set(g.home, { opp: g.away, home: true, status: g.status });
    m.set(g.away, { opp: g.home, home: false, status: g.status });
    teams.add(g.home); teams.add(g.away);
  }
  return { byWeek, teams };
}

// 'bye', 'unknown' (team on no week of the schedule), or the game.
export function gameFor(idx, team, week) {
  if (!team || !idx.teams.has(team)) return 'unknown';
  return idx.byWeek.get(week)?.get(team) || 'bye';
}

/* ------------------------------------------------- points allowed by team */

// For each defence, the points each position scored against it, summed over
// the games it has played and averaged per game.
//
// A game counts only when Sleeper's schedule calls it `complete` AND both
// teams have rows in that week's file. A game still to finish is `pending`; a
// finished game the file has no rows for is `noRows`. Either would otherwise
// read as a defence that allowed nothing, which ranks it the toughest in the
// league. A week in 1..through that never loaded is in `weeksMissing`. None
// of these is dropped quietly: each is returned for the view to print.
//
// `games` is counted - one per complete game with rows - and is shared by all
// five positions, so a week a team's kicker never touched the ball is a real
// zero in a real game rather than a missing week.
export function buildAllowed({ weeks, schedule, through }) {
  const counts = {
    weeksLoaded: [], weeksMissing: [], pending: [], noRows: [], counted: [],
    unmatched: 0, unmatchedSample: [], otherPos: 0, noTeam: 0, rows: 0,
  };
  const teams = new Map();
  const team = (t) => {
    let e = teams.get(t);
    if (!e) {
      e = { team: t, games: 0, pos: {} };
      for (const p of POSITIONS) e.pos[p] = { pts: 0, avg: null, rank: null };
      teams.set(t, e);
    }
    return e;
  };
  for (const t of schedule.teams) team(t);

  for (let w = 1; w <= through; w += 1) {
    const wk = weeks.get(w);
    if (!wk) { counts.weeksMissing.push(w); continue; }
    counts.weeksLoaded.push(w);
    counts.otherPos += wk.otherPos || 0;
    counts.noTeam += wk.noTeam || 0;

    const sched = schedule.byWeek.get(w) || new Map();
    const withRows = new Set();
    for (const [, t] of wk.rows) withRows.add(t);

    // Which games count this week. Keyed on the defence.
    const counted = new Set();
    for (const [t, g] of sched) {
      if (!g.home) continue;                  // each game once, from the home side
      const label = { week: w, away: g.opp, home: t };
      if (g.status !== 'complete') { counts.pending.push(label); continue; }
      if (!withRows.has(t) || !withRows.has(g.opp)) { counts.noRows.push(label); continue; }
      counted.add(t); counted.add(g.opp);
      counts.counted.push(label);
      team(t).games += 1;
      team(g.opp).games += 1;
    }

    for (const row of wk.rows) {
      const [pos, t, opp, pts] = row;
      const g = sched.get(t);
      if (!g || g.opp !== opp) {
        counts.unmatched += 1;
        if (counts.unmatchedSample.length < 5) counts.unmatchedSample.push({ week: w, team: t, opp });
        continue;
      }
      if (!counted.has(opp)) continue;        // pending or rowless: counted above
      team(opp).pos[pos].pts = r2(team(opp).pos[pos].pts + pts);
      counts.rows += 1;
    }
  }

  for (const e of teams.values()) {
    for (const p of POSITIONS) e.pos[p].avg = e.games ? r2(e.pos[p].pts / e.games) : null;
  }
  rankAllowed(teams);
  return { teams, counts };
}

/* ------------------------------------- adjusted for who it has faced */

// Raw points allowed say as much about the offences a defence happened to
// meet as about the defence, and with a dozen games most of the spread is
// noise. Graded on 2025 and 2026 (2026-12-06; README, "Points allowed,
// adjusted"): ranking on raw per-game points allowed predicted the next
// week WORSE than assuming every defence is average, at every position.
//
// So each defence is judged on what it allowed ABOVE what those same players
// usually score - each player's average over his other counted games
// (leave-one-out, so the game being judged is not its own yardstick) - and
// that excess is shrunk toward the league's by empirical Bayes, the method
// playoffs.js pool() uses: the share kept is tau^2 / (tau^2 + sigma^2 / n),
// tau^2 the spread between defences once game-to-game noise sigma^2 / n is
// taken off. Where the data shows no real spread (tau = 0, as RB and K in
// 2026 through week 12), every defence is the same and none is ranked:
// `signal: false`, and the view says so instead of colouring noise.
//
// Sets per position e.pos[p].excess (raw mean excess), .value (shrunk),
// .kept (the share of the raw excess kept), .rawRank (the rank on `avg`,
// from buildAllowed), and replaces .rank with the rank on `value`. Returns
// { [pos]: { signal, tau, sigma, grand } }.
export function adjustAllowed({ teams, weeks, counts }) {
  const games = counts.counted || [];
  const isCounted = new Set(games.flatMap((g) => [`${g.week}|${g.home}`, `${g.week}|${g.away}`]));
  // Every counted game each player played: what he usually scores.
  const seen = new Map();                 // pid -> [{ week, pts }]
  for (const [w, wk] of weeks) {
    for (const r of wk?.rows || []) {
      const [, t, , pts, pid, played] = r;
      if (!pid || !played || !isCounted.has(`${w}|${t}`)) continue;
      let list = seen.get(pid);
      if (!list) { list = []; seen.set(pid, list); }
      list.push({ week: w, pts });
    }
  }
  const excess = new Map();               // `${defence}|${pos}` -> [per-game excess]
  const push = (d, p, v) => {
    const k = `${d}|${p}`;
    if (!excess.has(k)) excess.set(k, []);
    excess.get(k).push(v);
  };
  for (const g of games) {
    const rows = weeks.get(g.week)?.rows || [];
    for (const [d, off] of [[g.home, g.away], [g.away, g.home]]) {
      const sum = Object.fromEntries(POSITIONS.map((p) => [p, 0]));
      for (const [pos, t, opp, pts, pid, played] of rows) {
        if (t !== off || opp !== d || !played) continue;
        const others = (seen.get(pid) || []).filter((x) => x.week !== g.week);
        if (!others.length) continue;     // no other game to compare him with
        sum[pos] += pts - others.reduce((a, x) => a + x.pts, 0) / others.length;
      }
      for (const p of POSITIONS) push(d, p, sum[p]);
    }
  }

  const out = {};
  for (const p of POSITIONS) {
    const list = [...teams.values()].filter((e) => excess.has(`${e.team}|${p}`));
    const stat = list.map((e) => {
      const xs = excess.get(`${e.team}|${p}`);
      return { e, n: xs.length, m: xs.reduce((a, b) => a + b, 0) / xs.length, xs };
    });
    let within = 0, df = 0;
    for (const t of stat) { for (const x of t.xs) within += (x - t.m) ** 2; df += t.n - 1; }
    const sigma2 = df > 0 ? within / df : 0;
    const grand = stat.length ? stat.reduce((a, t) => a + t.m, 0) / stat.length : 0;
    const between = stat.length > 1 ? stat.reduce((a, t) => a + (t.m - grand) ** 2, 0) / (stat.length - 1) : 0;
    const noise = stat.length ? stat.reduce((a, t) => a + sigma2 / t.n, 0) / stat.length : 0;
    const tau2 = Math.max(0, between - noise);
    const signal = tau2 > 0 && sigma2 > 0;
    for (const e of teams.values()) {
      const t = stat.find((x) => x.e === e);
      const kept = t && signal ? tau2 / (tau2 + sigma2 / t.n) : 0;
      Object.assign(e.pos[p], {
        excess: t ? r2(t.m) : null,
        value: t ? r2(grand + kept * (t.m - grand)) : null,
        kept: t ? r2(kept) : null,
        rawRank: e.pos[p].rank,
      });
    }
    out[p] = { signal, tau: r2(Math.sqrt(tau2)), sigma: r2(Math.sqrt(sigma2)), grand: r2(grand) };
  }
  rankAllowed(teams, 'value', (p) => out[p].signal);
  return out;
}

// Rank 1..N per position, 1 = allows the FEWEST points (the hardest matchup),
// N = allows the most (the easiest) - the way "ranks 32nd against the run"
// means the worst run defence. Ties share a rank (1, 2, 2, 4). A team with no
// counted game has no average and no rank, rather than a zero that would make
// it the stingiest defence in the league.
//
// `by` is the field ranked on ('avg' raw, 'value' adjusted); a position that
// `ok(p)` refuses gets no ranks at all.
export function rankAllowed(teams, by = 'avg', ok = () => true) {
  for (const p of POSITIONS) {
    const use = ok(p);
    const list = [...teams.values()].filter((e) => use && e.pos[p][by] != null)
      .sort((a, b) => a.pos[p][by] - b.pos[p][by]);
    let prev = null, rank = 0;
    list.forEach((e, i) => {
      if (e.pos[p][by] !== prev) { rank = i + 1; prev = e.pos[p][by]; }
      e.pos[p].rank = rank;
    });
    for (const e of teams.values()) if (!use || e.pos[p][by] == null) e.pos[p].rank = null;
  }
  return teams;
}

/* ---------------------------------------------------- playoff schedule */

// The fantasy playoff weeks. Sleeper's `playoff_week_start` when the league
// sets one (6 of 17 leagues measured read 0), else week 15. One week per
// round, and the rounds come from the bracket size: 4 teams is 2 rounds, 6 or
// 8 is 3, 12 is 4. With no `playoff_teams`, 3 rounds. Never past week 18.
// `playoff_round_type` other than 0 means two-week rounds somewhere; that is
// not modelled, and `twoWeekRounds` lets the view say so rather than show
// the wrong weeks as if they were right.
export function playoffWeeks(league) {
  const st = league?.settings || {};
  const start = Number(st.playoff_week_start);
  const ok = Number.isInteger(start) && start >= 1 && start <= 18;
  const s = ok ? start : 15;
  const teams = Number(st.playoff_teams);
  const rounds = Number.isInteger(teams) && teams >= 2 ? Math.ceil(Math.log2(teams)) : 3;
  const weeks = [];
  for (let w = s; w < s + rounds && w <= 18; w += 1) weeks.push(w);
  return { weeks, fromLeague: ok, twoWeekRounds: !!Number(st.playoff_round_type) };
}

// Thirds of the ranked teams, on the average rank across the non-bye weeks:
// with 32 ranked, 1-10 hard, 11-21 neutral, 22-32 easy (rank / 32 at or under
// 1/3, over 2/3). Thirds are the owner's choice (issue #34, 2026-12-05) over
// quartiles, fifths and a points-based cut: the average over three playoff
// weeks already pulls players toward the middle, so thirds flag about a third
// of them and tighter cuts leave most rosters with almost nothing flagged.
// Scaled by how many teams are ranked, so a position with fewer ranked teams
// still splits in thirds.
export const RATING_CUTS = { hard: 1 / 3, easy: 2 / 3 };

export function rate(avgRank, ranked = 32) {
  if (avgRank == null || !ranked) return null;
  const f = avgRank / ranked;
  if (f <= RATING_CUTS.hard) return 'hard';
  if (f > RATING_CUTS.easy) return 'easy';
  return 'neutral';
}

// One entry per rostered player: his opponent and that opponent's rank at his
// position in each playoff week, then the average and rating.
//
// His team is the dictionary's current team - right for weeks still to come,
// unlike the past weeks above. Each problem is carried on the entry rather
// than skipped: `unknownPlayer` (not in the player dictionary at all - not
// loaded yet, or dropped from it as inactive), `noTeam` (in the dictionary
// with no NFL team), `unknownTeam` (a team the
// schedule does not list), `unranked` (a position this table does not cover,
// such as a team defence). A bye is `{ week, bye: true }` and does not count
// toward the average, so a player with two byes is rated on one game and says
// so through `played`.
export function playoffSlate({ ids, players, schedule, allowed, weeks }) {
  const ranked = {};
  for (const p of POSITIONS) {
    ranked[p] = [...allowed.teams.values()].filter((e) => e.pos[p].rank != null).length;
  }

  return (ids || []).map((raw) => {
    const id = String(raw);
    const slim = players?.[id];
    const isDef = /^[A-Z]{2,3}$/.test(id);
    const pos = isDef ? 'DEF' : (slim?.[1] || '');
    const team = isDef ? id : (slim?.[2] || '');
    const entry = {
      id, name: isDef ? id : (slim?.[0] || null), pos, team,
      weeks: [], avgRank: null, played: 0, rating: null,
      unknownPlayer: !isDef && !slim,
      noTeam: (isDef || !!slim) && !team, unknownTeam: false, unranked: !POS.has(pos),
    };

    const ranks = [];
    for (const w of weeks) {
      const g = gameFor(schedule, team, w);
      if (g === 'unknown') { entry.unknownTeam = !!team; entry.weeks.push({ week: w, unknown: true }); continue; }
      if (g === 'bye') { entry.weeks.push({ week: w, bye: true }); continue; }
      const d = allowed.teams.get(g.opp);
      const rank = entry.unranked ? null : (d?.pos[pos]?.rank ?? null);
      const avg = entry.unranked ? null : (d?.pos[pos]?.avg ?? null);
      const value = entry.unranked ? null : (d?.pos[pos]?.value ?? null);
      entry.weeks.push({ week: w, opp: g.opp, home: g.home, rank, avg, value });
      entry.played += 1;
      if (rank != null) ranks.push(rank);
    }

    if (ranks.length) {
      entry.avgRank = r2(ranks.reduce((a, b) => a + b, 0) / ranks.length);
      entry.rating = rate(entry.avgRank, ranked[pos]);
    }
    return entry;
  });
}
