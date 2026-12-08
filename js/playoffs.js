// Playoff odds for a Sleeper league: the pure part. No fetch, no DOM, no
// state - playoffs-ui.js loads the data and draws the result, and
// tools/playoffs-test.mjs checks this file offline with a fixed seed.
//
// Method (chosen by the owner): each team's weekly score in the weeks still
// to play is drawn from its own season so far. Projections are not used.
// The weeks already booked use Sleeper's own `matchups` points, never a
// recomputed number, and the record built from them is checked against the
// record Sleeper itself carries on each roster before anything is simulated.
//
// Four modelling choices, decided by the owner on 2026-12-05 (issue #9) and
// stated in the UI caption (DEFAULTS below):
//   - the score distribution: normal from the team's mean and SD
//   - the tiebreak: points for, which is what Sleeper's brackets show
//   - the number of simulations: 10,000
//   - the week in progress: a week counts as played only once Sleeper has
//     booked it (`settings.last_scored_leg`); until then it is simulated
//     whole, its partial points ignored.
// Change none of them without asking the owner again.
//
// Measured 2026-11-30 on four public 2026 leagues (10, 12, 12 with a median
// game, 14 teams; 48 teams, weeks 1-11): the W/L/T and points for rebuilt
// from `matchups` matched every roster's `settings` exactly. Future weeks
// already carry their `matchup_id` pairings with `points: 0`. Three finished
// 2025 six-team brackets seeded by wins then points for, seeds 1 and 2 on a
// bye. No league exposes a tiebreak setting.

export const DEFAULTS = {
  sims: 10000,
  seed: 20261130,
  dist: 'normal',          // normal(mean, sd) of the team's own booked weeks
  tiebreak: 'points for',
};

// Byes we have seen a real Sleeper bracket give. A power-of-two field has
// none by construction; six was measured (seeds 1-2 skip round one). Any
// other size is not guessed: P(bye) is left out and the UI says why.
const BYES = { 2: 0, 4: 0, 6: 2, 8: 0, 16: 0 };

/* ---------- format ---------- */

// The league's playoff format, or the reason there is not one we can use.
// Never falls back to a typical format: a guessed playoff_teams would print
// a confident percentage for a race that does not exist.
export function readFormat(league) {
  const s = league?.settings;
  if (!s) return { ok: false, reason: 'the league has no settings' };

  const start = Number(s.playoff_week_start);
  if (!Number.isInteger(start) || start < 2) {
    return { ok: false, reason: 'the league sets no playoff start week (playoff_week_start)' };
  }
  const teams = Number(s.playoff_teams);
  if (!Number.isInteger(teams) || teams < 1) {
    return { ok: false, reason: 'the league sets no number of playoff teams (playoff_teams)' };
  }
  if (Number(s.divisions) > 1) {
    return { ok: false, reason: `the league has ${s.divisions} divisions, and how Sleeper seeds division winners has not been measured` };
  }
  if (s.playoff_seed_type != null && Number(s.playoff_seed_type) !== 0) {
    return { ok: false, reason: `the league uses playoff_seed_type ${s.playoff_seed_type}; only 0 (wins, then points for) has been measured` };
  }
  const firstWeek = Number(s.start_week) || 1;
  const lastScored = Number(s.last_scored_leg) || 0;
  const regEnd = start - 1;
  const byes = Object.hasOwn(BYES, teams) ? BYES[teams] : null;

  return {
    ok: true,
    firstWeek, regEnd, lastScored: Math.min(lastScored, regEnd),
    current: Number(s.leg) || null,   // the week Sleeper is on now
    playoffTeams: teams, byes,
    median: Number(s.league_average_match) === 1,
  };
}

/* ---------- season so far + schedule ---------- */

const pairsOf = (week, rows) => {
  const by = new Map();
  for (const r of rows) {
    if (r.matchup_id == null) {
      throw new Error(`week ${week}: roster ${r.roster_id} has no matchup_id`);
    }
    if (!by.has(r.matchup_id)) by.set(r.matchup_id, []);
    by.get(r.matchup_id).push(r);
  }
  const pairs = [];
  for (const [mid, ms] of by) {
    if (ms.length !== 2) {
      throw new Error(`week ${week}: matchup ${mid} has ${ms.length} teams, not 2`);
    }
    pairs.push(ms);
  }
  return pairs;
};

// Week median the way Sleeper's league_average_match books it: above the
// midpoint of the two middle scores wins, below loses (measured, see top).
export function medianOf(scores) {
  const s = [...scores].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

const result = (a, b) => (a > b ? 'w' : a < b ? 'l' : 't');

// matchupsByWeek: Map week -> Sleeper matchups rows. rosters: Sleeper
// /rosters rows. Returns each team's booked record and weekly scores plus the
// remaining schedule, or throws naming the first thing that is missing or
// does not agree with Sleeper's own record.
export function buildSeason(format, matchupsByWeek, rosters) {
  const ids = rosters.map((r) => r.roster_id);
  const teams = new Map(ids.map((id) => [id, { id, w: 0, l: 0, t: 0, pf: 0, scores: [] }]));
  const need = (week) => {
    const rows = matchupsByWeek.get(week);
    if (!rows?.length) throw new Error(`no matchups for week ${week}`);
    for (const r of rows) {
      if (!teams.has(r.roster_id)) throw new Error(`week ${week}: roster ${r.roster_id} is not in the league`);
    }
    if (rows.length !== teams.size) {
      throw new Error(`week ${week}: ${rows.length} matchup rows for ${teams.size} teams`);
    }
    return rows;
  };
  const book = (team, r) => { team[r] += 1; };

  for (let wk = format.firstWeek; wk <= format.lastScored; wk++) {
    // Numbers from here on, so a string can never concatenate into points
    // for; a null is missing, not zero (Number(null) would read it as 0).
    const rows = need(wk).map((r) => {
      const p = r.points == null ? NaN : Number(r.points);
      if (!Number.isFinite(p)) throw new Error(`week ${wk}: roster ${r.roster_id} has no points`);
      return { ...r, points: p };
    });
    for (const [a, b] of pairsOf(wk, rows)) {
      book(teams.get(a.roster_id), result(a.points, b.points));
      book(teams.get(b.roster_id), result(b.points, a.points));
    }
    const med = format.median ? medianOf(rows.map((r) => r.points)) : null;
    for (const r of rows) {
      const t = teams.get(r.roster_id);
      t.pf += r.points;
      t.scores.push(r.points);
      if (med != null) book(t, result(r.points, med));
    }
  }

  // The record rebuilt from matchups must be the one Sleeper shows. If it is
  // not, something about the format is not what this file assumes, and every
  // percentage downstream would be built on the wrong table.
  const off = [];
  for (const r of rosters) {
    const s = r.settings || {};
    const t = teams.get(r.roster_id);
    const pf = (Number(s.fpts) || 0) + (Number(s.fpts_decimal) || 0) / 100;
    if (t.w !== (s.wins ?? 0) || t.l !== (s.losses ?? 0) || t.t !== (s.ties ?? 0)
        || Math.abs(t.pf - pf) > 0.011) {
      off.push(`roster ${r.roster_id} reads ${t.w}-${t.l}-${t.t}, ${t.pf.toFixed(2)} from matchups but ${s.wins}-${s.losses}-${s.ties}, ${pf.toFixed(2)} on Sleeper`);
    }
  }
  if (off.length) throw new Error(`the record does not match Sleeper's: ${off.join('; ')}`);

  const remaining = [];
  for (let wk = format.lastScored + 1; wk <= format.regEnd; wk++) {
    remaining.push({ week: wk, pairs: pairsOf(wk, need(wk)).map(([a, b]) => [a.roster_id, b.roster_id]) });
  }

  for (const t of teams.values()) {
    const n = t.scores.length;
    t.mean = n ? t.scores.reduce((x, y) => x + y, 0) / n : NaN;
    t.sd = n > 1 ? Math.sqrt(t.scores.reduce((x, y) => x + (y - t.mean) ** 2, 0) / (n - 1)) : NaN;
  }
  if (remaining.length) {
    const thin = [...teams.values()].filter((t) => !(t.scores.length >= 2 && Number.isFinite(t.sd)));
    if (thin.length) throw new Error(`fewer than two booked weeks for roster ${thin.map((t) => t.id).join(', ')}, so no spread to draw from`);
  }
  return { teams, remaining, pooled: remaining.length ? pool(teams) : null };
}

// What the simulation draws from, as opposed to what each team has scored.
//
// A team's own average over a few weeks is its level plus luck: after six
// weeks at a weekly SD of ~23 it is off by ~9 points from sampling alone,
// about the size of the real gap between typical teams. Drawing from it as
// if it were exact reads a hot start as a strong team and makes the odds too
// sure. So, with every team on the same number of booked weeks n:
//
//   spread   one pooled weekly SD for the league (the mean of the teams'
//            variances); a six-week SD of one team is itself ~30% off
//   level    each average pulled toward the league average by
//            B = tau^2 / (tau^2 + sigma^2 / n), tau^2 being the spread of
//            the averages less what luck alone puts there (method of
//            moments, floored at 0) - empirical Bayes
//   doubt    what is left unknown about each level, sqrt(B * sigma^2 / n),
//            drawn once per simulation, so it reaches the odds
//
// Measured on simulated 12-team leagues (300 per setting, true-strength SD
// 6, 9 and 12, weekly SD 23; the audit's stats-audit/sim.mjs): log loss on
// who made the playoffs fell at every cut week and every setting - by 0.11
// to 0.18 at week 4, 0.04 to 0.07 at week 6, ~0.01 at week 10. B runs from
// ~0.4 early in a season to ~0.8 by week 12, so it matters most early.
export function pool(teams) {
  const list = [...teams.values()];
  const n = list[0]?.scores.length ?? 0;
  if (list.some((t) => t.scores.length !== n)) {
    throw new Error('teams have different numbers of booked weeks, so their averages cannot be pooled');
  }
  const k = list.length;
  const sigma2 = list.reduce((a, t) => a + t.sd ** 2, 0) / k;
  const grand = list.reduce((a, t) => a + t.mean, 0) / k;
  const between = k > 1 ? list.reduce((a, t) => a + (t.mean - grand) ** 2, 0) / (k - 1) : 0;
  const tau2 = Math.max(0, between - sigma2 / n);
  const B = tau2 + sigma2 / n > 0 ? tau2 / (tau2 + sigma2 / n) : 0;
  const sd = Math.sqrt(sigma2);
  const levelSd = Math.sqrt(B * sigma2 / n);
  for (const t of list) {
    t.drawMean = grand + B * (t.mean - grand);
    t.drawSd = sd;
    t.levelSd = levelSd;
  }
  return { n, grand, sd, tau: Math.sqrt(tau2), weight: B, levelSd };
}

/* ---------- percentages ---------- */

// Exact 0 and 1 are kept for "every simulation"; anything short of that is
// never rounded up into one, so a 99.96% does not read as a clinch. Shared by
// the Playoffs tab and the recap's playoff line.
export function pct(p) {
  if (p == null) return '—';
  if (p === 1) return '100%';
  if (p === 0) return '0%';
  if (p >= 0.995) return '>99%';
  if (p < 0.005) return '<1%';
  return `${Math.round(p * 100)}%`;
}

/* ---------- simulation ---------- */

// mulberry32: small, fast, and the same sequence in every browser and Node.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand) {
  // Box-Muller; 1 - rand() keeps log() off zero.
  const u = 1 - rand(), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Standings order: win share (a tie is half a win), then points for. Roster
// id last, only so an exact tie on both - possible when nothing is left to
// simulate - has one stable answer instead of a sort-dependent one.
export function rank(rows) {
  return [...rows].sort((a, b) =>
    (b.w + b.t / 2) / Math.max(1, b.w + b.l + b.t) - (a.w + a.t / 2) / Math.max(1, a.w + a.l + a.t)
    || b.pf - a.pf
    || a.id - b.id);
}

export function simulate(format, season, { sims = DEFAULTS.sims, seed = DEFAULTS.seed } = {}) {
  if (!(Number.isInteger(sims) && sims > 0)) throw new Error(`sims must be a positive integer, got ${sims}`);
  const rand = rng(seed);
  const base = [...season.teams.values()];
  const n = base.length;
  if (format.playoffTeams > n) throw new Error(`${format.playoffTeams} playoff teams in a ${n}-team league`);
  const index = new Map(base.map((t, i) => [t.id, i]));
  const make = new Array(n).fill(0), bye = new Array(n).fill(0), top = new Array(n).fill(0);
  const score = new Float64Array(n), level = new Float64Array(n);
  if (season.remaining.length && !base.every((t) => Number.isFinite(t.drawMean) && Number.isFinite(t.drawSd))) {
    throw new Error('the season has not been pooled (buildSeason does it), so there is nothing to draw from');
  }

  for (let s = 0; s < sims; s++) {
    const cur = base.map((t) => ({ id: t.id, w: t.w, l: t.l, t: t.t, pf: t.pf }));
    // Each team's level for this simulation (see pool()), then its weeks.
    for (let i = 0; i < n; i++) level[i] = base[i].drawMean + base[i].levelSd * normal(rand);
    for (const { pairs } of season.remaining) {
      for (let i = 0; i < n; i++) score[i] = level[i] + base[i].drawSd * normal(rand);
      for (const [a, b] of pairs) {
        const ia = index.get(a), ib = index.get(b);
        const r = result(score[ia], score[ib]);
        cur[ia][r] += 1;
        cur[ib][r === 'w' ? 'l' : r === 'l' ? 'w' : 't'] += 1;
      }
      const med = format.median ? medianOf(score) : null;
      for (let i = 0; i < n; i++) {
        cur[i].pf += score[i];
        if (med != null) cur[i][result(score[i], med)] += 1;
      }
    }
    const order = rank(cur);
    for (let k = 0; k < order.length; k++) {
      const i = index.get(order[k].id);
      if (k < format.playoffTeams) make[i] += 1;
      if (format.byes != null && k < format.byes) bye[i] += 1;
      if (k === 0) top[i] += 1;
    }
  }

  // Listed in today's standings order, so the table reads as the standings
  // with odds beside them rather than re-sorted by a number that moves.
  const byId = new Map(base.map((t, i) => [t.id, {
    id: t.id, w: t.w, l: t.l, t: t.t, pf: t.pf, mean: t.mean, sd: t.sd, drawMean: t.drawMean ?? null,
    make: make[i] / sims,
    bye: format.byes != null && format.byes > 0 ? bye[i] / sims : null,
    top: top[i] / sims,
  }]));
  return rank(base).map((t) => byId.get(t.id));
}

/* ---------- the bracket: title odds ---------- */

// A Sleeper bracket row is { r, m, t1, t2, t1_from, t2_from, w, l, p }:
// round, game number, the two rosters (null until known), where an unknown
// one comes from ({ w: m } the winner of game m, { l: m } its loser), the
// result, and the place the game decides (p: 1 is the final, measured 20/20
// against Sleeper's own champion in history.js).
//
// The simulation plays a bracket made of slots: { seed: k } for the k-th team
// of the simulated final standings, { roster: id } for a team already placed,
// { w: m } / { l: m } for a game's winner or loser. Two ways to get one, and
// never a typed-in format:
//   - liveBracket(): the league's own bracket, once the regular season is
//     booked. Its teams are placed and its finished games keep Sleeper's `w`.
//   - templateBracket(): before that, the shape of this league's last
//     finished bracket, each placed team turned back into the seed it held
//     in that season's final standings. A league whose last season had a
//     different number of playoff teams, divisions, another seed type, or a
//     bracket whose placed teams are not exactly seeds 1..N is refused.

const slotOf = (row, k) => {
  const from = row[`t${k}_from`];
  if (from && (from.w != null || from.l != null)) return from.w != null ? { w: from.w } : { l: from.l };
  const id = row[`t${k}`];
  return id != null ? { roster: id } : null;
};

// The checks every bracket must pass, whichever way it was made.
function finish(games, playoffTeams) {
  const byM = new Map(games.map((g) => [g.m, g]));
  if (byM.size !== games.length) throw new Error('the bracket lists a game number twice');
  const finals = games.filter((g) => g.p === 1);
  if (finals.length !== 1) throw new Error(`the bracket has ${finals.length} games for first place, not 1`);
  // The winners' path: games reached only from placed teams and winners.
  const path = new Set();
  const order = [...games].sort((a, b) => a.r - b.r || a.m - b.m);
  for (const g of order) {
    const ok = (s) => s && (s.seed != null || s.roster != null || (s.w != null && path.has(s.w)));
    if (ok(g.s1) && ok(g.s2)) path.add(g.m);
    for (const s of [g.s1, g.s2]) {
      const ref = s?.w ?? s?.l;
      if (ref != null && !(byM.has(ref) && byM.get(ref).r < g.r)) {
        throw new Error(`game ${g.m} takes a team from game ${ref}, which is not an earlier game`);
      }
    }
  }
  const final = finals[0];
  if (!path.has(final.m)) throw new Error('the final is not reached from the winners of the bracket');
  return { games: order, finalM: final.m, finalRound: final.r, path, playoffTeams };
}

// The league's own bracket, its teams placed. `rows` is /winners_bracket.
export function liveBracket(rows, playoffTeams) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Sleeper has no bracket for this league yet');
  const games = rows.map((row) => ({
    r: Number(row.r), m: Number(row.m), p: row.p ?? null,
    s1: slotOf(row, 1), s2: slotOf(row, 2),
    w: row.w ?? null, l: row.l ?? null,
  }));
  const placed = new Set();
  for (const g of games) for (const s of [g.s1, g.s2]) if (s?.roster != null) placed.add(s.roster);
  if (placed.size !== playoffTeams) {
    throw new Error(`the bracket places ${placed.size} teams, but the league sends ${playoffTeams}`);
  }
  return { ...finish(games, playoffTeams), live: true };
}

// The shape of a finished season's bracket, as seeds. prevLeague, prevRosters
// and prevRows are that season's /league, /rosters and /winners_bracket.
export function templateBracket(format, prevLeague, prevRosters, prevRows) {
  const prev = readFormat({ settings: { ...(prevLeague?.settings || {}), last_scored_leg: 0 } });
  if (!prev.ok) throw new Error(`last season's format cannot be read: ${prev.reason}`);
  if (prev.playoffTeams !== format.playoffTeams) {
    throw new Error(`last season sent ${prev.playoffTeams} teams to the playoffs and this one sends ${format.playoffTeams}, so its bracket is not this one's`);
  }
  if (!Array.isArray(prevRows) || !prevRows.length) throw new Error('last season has no bracket to copy');
  const standings = rank((prevRosters || []).map((r) => {
    const s = r.settings || {};
    return { id: r.roster_id, w: s.wins ?? 0, l: s.losses ?? 0, t: s.ties ?? 0,
      pf: (Number(s.fpts) || 0) + (Number(s.fpts_decimal) || 0) / 100 };
  }));
  const seedOf = new Map(standings.map((t, i) => [t.id, i + 1]));
  const games = prevRows.map((row) => {
    const conv = (s) => {
      if (s?.roster == null) return s;
      const seed = seedOf.get(s.roster);
      if (seed == null) throw new Error(`last season's bracket names roster ${s.roster}, which had no record`);
      return { seed };
    };
    return { r: Number(row.r), m: Number(row.m), p: row.p ?? null, s1: conv(slotOf(row, 1)), s2: conv(slotOf(row, 2)), w: null, l: null };
  });
  const seeds = new Set();
  for (const g of games) for (const s of [g.s1, g.s2]) if (s?.seed != null) seeds.add(s.seed);
  const want = Array.from({ length: format.playoffTeams }, (_, i) => i + 1);
  if (seeds.size !== want.length || !want.every((k) => seeds.has(k))) {
    throw new Error(`last season's bracket placed seeds ${[...seeds].sort((a, b) => a - b).join(', ')}, not 1-${format.playoffTeams}, by its final standings`);
  }
  return { ...finish(games, format.playoffTeams), live: false };
}

// One bracket played out. order: this simulation's standings (rows with id);
// draw(id): one weekly score for that team. Returns { winner, finalists,
// semis } as roster ids, and calls onGame(game, a, b, winner) per game
// played, for anyone who wants the path.
export function playBracket(br, order, draw, onGame) {
  const seedOf = new Map(order.map((t, i) => [t.id, i + 1]));
  const won = new Map(), lost = new Map();
  const who = (s) => (s == null ? null
    : s.seed != null ? order[s.seed - 1]?.id ?? null
      : s.roster != null ? s.roster
        : s.w != null ? won.get(s.w) ?? null : lost.get(s.l) ?? null);
  const semis = new Set(), finalists = [];
  const semiRound = br.finalRound - 1;
  for (const g of br.games) {
    const a = who(g.s1), b = who(g.s2);
    if (a == null || b == null) continue;
    if (br.path.has(g.m) && g.r === semiRound) { semis.add(a); semis.add(b); }
    if (g.m === br.finalM) finalists.push(a, b);
    let win;
    if (g.w != null) win = g.w;
    else {
      const x = draw(a), y = draw(b);
      // A tie goes to the better seed, as Sleeper's brackets do.
      win = x > y ? a : y > x ? b : ((seedOf.get(a) ?? 99) <= (seedOf.get(b) ?? 99) ? a : b);
    }
    won.set(g.m, win); lost.set(g.m, win === a ? b : a);
    if (onGame) onGame(g, a, b, win);
  }
  if (semiRound < 1) for (const id of finalists) semis.add(id);
  return { winner: won.get(br.finalM) ?? null, finalists, semis };
}

// Title odds: the regular season simulated as simulate() does (same seed,
// same draws, so the playoff columns there are unchanged), then the bracket
// played with each team's level for that simulation and fresh weekly draws
// from a second, separately seeded stream. Adds semis / final / title per
// team to simulate()'s rows.
//
// focus: a roster id. Its path is counted too - per round of the winners'
// path, who it met and how often it won - and returned as `.path`:
// [{ round, sims, opps: [{ id, n, won }] }], opponents most frequent first.
// `sims` is how many simulations it played that round at all.
export function simulateTitle(format, season, bracket, { sims = DEFAULTS.sims, seed = DEFAULTS.seed, focus = null } = {}) {
  if (!(Number.isInteger(sims) && sims > 0)) throw new Error(`sims must be a positive integer, got ${sims}`);
  const base = [...season.teams.values()];
  if (!base.every((t) => Number.isFinite(t.drawMean) && Number.isFinite(t.drawSd))) {
    if (base.every((t) => t.scores.length >= 2 && Number.isFinite(t.sd))) pool(season.teams);
    else throw new Error('fewer than two booked weeks for some team, so no spread to draw from');
  }
  const rand = rng(seed), prand = rng((seed ^ 0x9E3779B9) >>> 0);
  const n = base.length;
  const index = new Map(base.map((t, i) => [t.id, i]));
  const level = new Float64Array(n), score = new Float64Array(n);
  const semis = new Array(n).fill(0), fin = new Array(n).fill(0), title = new Array(n).fill(0);
  const make = new Array(n).fill(0);
  const path = new Map();
  for (let s = 0; s < sims; s++) {
    const cur = base.map((t) => ({ id: t.id, w: t.w, l: t.l, t: t.t, pf: t.pf }));
    for (let i = 0; i < n; i++) level[i] = base[i].drawMean + base[i].levelSd * normal(rand);
    for (const { pairs } of season.remaining) {
      for (let i = 0; i < n; i++) score[i] = level[i] + base[i].drawSd * normal(rand);
      for (const [a, b] of pairs) {
        const ia = index.get(a), ib = index.get(b);
        const r = result(score[ia], score[ib]);
        cur[ia][r] += 1;
        cur[ib][r === 'w' ? 'l' : r === 'l' ? 'w' : 't'] += 1;
      }
      const med = format.median ? medianOf(score) : null;
      for (let i = 0; i < n; i++) {
        cur[i].pf += score[i];
        if (med != null) cur[i][result(score[i], med)] += 1;
      }
    }
    const order = rank(cur).slice(0, format.playoffTeams);
    for (const t of order) make[index.get(t.id)] += 1;
    const draw = (id) => { const i = index.get(id); return level[i] + base[i].drawSd * normal(prand); };
    const res = playBracket(bracket, order, draw, focus == null ? null : (g, a, b, win) => {
      if (!bracket.path.has(g.m) || (a !== focus && b !== focus)) return;
      const opp = a === focus ? b : a;
      if (!path.has(g.r)) path.set(g.r, { n: 0, opps: new Map() });
      const rd = path.get(g.r);
      rd.n += 1;
      const o = rd.opps.get(opp) || { id: opp, n: 0, won: 0 };
      o.n += 1; if (win === focus) o.won += 1;
      rd.opps.set(opp, o);
    });
    for (const id of res.semis) semis[index.get(id)] += 1;
    for (const id of res.finalists) fin[index.get(id)] += 1;
    if (res.winner != null) title[index.get(res.winner)] += 1;
  }
  const out = new Map(base.map((t, i) => [t.id, {
    make: make[i] / sims, semis: semis[i] / sims, final: fin[i] / sims, title: title[i] / sims,
  }]));
  if (focus != null) {
    out.path = [...path.entries()].sort((a, b) => a[0] - b[0]).map(([round, rd]) => ({
      round, sims: rd.n,
      opps: [...rd.opps.values()].sort((a, b) => b.n - a.n || a.id - b.id),
    }));
  }
  return out;
}

/* ---------- the bracket, drawn ---------- */

// The winners' path as rounds of games for the Playoffs tab, with Sleeper's
// own points for each game's week. bracket: liveBracket() or
// templateBracket(); standings: today's order (rank() rows), which places a
// template's seeds and gives a live bracket's teams their seed. weekOf(r):
// the week round r is played, or null when a round is not one week.
// matchupsByWeek: Map week -> Sleeper matchups rows (may be missing).
//
// Returns [{ round, week, games: [{ m, a, b, winner }] }] where a and b are
// { id, seed, pts } or null (not decided yet). pts is Sleeper's matchup
// points, null when Sleeper has none; nothing is summed or recomputed. A
// game's winner is Sleeper's `w` only - never the higher score, since a
// week in progress has a leader and no winner.
export function bracketView(bracket, standings, weekOf, matchupsByWeek) {
  const seedOf = new Map(standings.map((t, i) => [t.id, i + 1]));
  const won = new Map();
  const who = (s) => (s == null ? null
    : s.seed != null ? standings[s.seed - 1]?.id ?? null
      : s.roster != null ? s.roster
        : s.w != null ? won.get(s.w) ?? null : null);
  const ptsOf = (week, id) => {
    if (week == null) return null;
    const row = (matchupsByWeek?.get(week) || []).find((r) => r.roster_id === id);
    const p = row?.points == null ? NaN : Number(row.points);
    return Number.isFinite(p) ? p : null;
  };
  const rounds = new Map();
  for (const g of bracket.games) {
    if (!bracket.path.has(g.m)) continue;
    const week = weekOf(g.r);
    const side = (s) => {
      const id = who(s);
      return id == null ? null : { id, seed: seedOf.get(id) ?? null, pts: ptsOf(week, id) };
    };
    const a = side(g.s1), b = side(g.s2);
    const winner = g.w ?? null;
    if (winner != null) won.set(g.m, winner);
    if (!rounds.has(g.r)) rounds.set(g.r, { round: g.r, week, games: [] });
    rounds.get(g.r).games.push({ m: g.m, a, b, winner, final: g.m === bracket.finalM });
  }
  return [...rounds.values()].sort((x, y) => x.round - y.round);
}
