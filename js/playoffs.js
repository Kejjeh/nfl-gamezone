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
