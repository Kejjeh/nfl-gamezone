// Table-driven tests for js/playoffs.js.
//
//   node tools/playoffs-test.mjs
//
// Offline and deterministic: fixed seed, hand-built leagues small enough to
// check on paper. Each league is written as Sleeper would serve it -
// `matchups` rows per week and `rosters` rows whose `settings` carry the
// record - and the rosters' record is typed in by hand, not derived, so the
// cross-check in buildSeason() is tested against an independent answer.
import * as po from '../js/playoffs.js';

let pass = 0;
const failures = [];

function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}
function near(name, got, want, tol) {
  if (Number.isFinite(got) && Math.abs(got - want) <= tol) { pass += 1; return; }
  failures.push(`${name}\n      got  ${got}\n      want ${want} +/- ${tol}`);
}
function throws(name, fn, match) {
  try { fn(); } catch (e) {
    if (match.test(e.message)) { pass += 1; return; }
    failures.push(`${name}\n      threw ${e.message}\n      want  ${match}`);
    return;
  }
  failures.push(`${name}\n      did not throw`);
}

// schedule: [[a, b], ...] per week; scores: { rosterId: points } per played
// week (future weeks score 0, as Sleeper serves them).
function matchups(schedule, scores) {
  const m = new Map();
  schedule.forEach((pairs, i) => {
    const wk = i + 1;
    const rows = [];
    pairs.forEach(([a, b], k) => {
      for (const id of [a, b]) {
        rows.push({ roster_id: id, matchup_id: k + 1, points: scores[i]?.[id] ?? 0 });
      }
    });
    m.set(wk, rows);
  });
  return m;
}
const roster = (id, w, l, t, pf) => ({
  roster_id: id,
  settings: { wins: w, losses: l, ties: t, fpts: Math.trunc(pf), fpts_decimal: Math.round((pf - Math.trunc(pf)) * 100) },
});
const league = (settings) => ({ settings: { start_week: 1, playoff_seed_type: 0, league_average_match: 0, ...settings } });
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));

/* ------------------------------------------------------------ the format */

{
  const f = po.readFormat(league({ playoff_week_start: 15, playoff_teams: 6, last_scored_leg: 11 }));
  check('a six-team bracket: regular season ends week 14', [f.ok, f.regEnd, f.lastScored], [true, 14, 11]);
  check('six playoff teams give two byes (measured on three real brackets)', f.byes, 2);
  check('four playoff teams give none', po.readFormat(league({ playoff_week_start: 15, playoff_teams: 4 })).byes, 0);
  check('an unmeasured bracket size leaves byes unknown, not guessed',
    po.readFormat(league({ playoff_week_start: 15, playoff_teams: 10 })).byes, null);
  check('booked weeks never run past the regular season',
    po.readFormat(league({ playoff_week_start: 15, playoff_teams: 6, last_scored_leg: 16 })).lastScored, 14);
  check('the median game is read from league_average_match',
    po.readFormat(league({ playoff_week_start: 15, playoff_teams: 6, league_average_match: 1 })).median, true);

  const refuse = (name, settings, re) => {
    const r = po.readFormat(league(settings));
    check(`${name}: refused`, r.ok, false);
    check(`${name}: says why`, re.test(r.reason || ''), true);
  };
  refuse('no playoff week', { playoff_week_start: 0, playoff_teams: 6 }, /playoff_week_start/);
  refuse('no playoff team count', { playoff_week_start: 15, playoff_teams: null }, /playoff_teams/);
  refuse('divisions', { playoff_week_start: 15, playoff_teams: 6, divisions: 2 }, /divisions/);
  refuse('an unmeasured seeding type', { playoff_week_start: 15, playoff_teams: 6, playoff_seed_type: 1 }, /playoff_seed_type 1/);
  check('no league at all is refused', po.readFormat(null).ok, false);
}

/* ------------------------------------- clinched and eliminated, by hand */

// Four teams, two make it, four-week regular season, three weeks booked.
//   wk1 1v2 3v4   wk2 1v3 2v4   wk3 1v4 2v3   wk4 1v2 3v4 (to play)
// Team 1 is 3-0: the only team that can reach three wins is team 2, so
// team 1 finishes top two whatever happens. Team 4 is 0-3: at best 1-3,
// below team 1 (>= 3 wins) and team 2 (>= 2 wins). 100% and 0% exactly.
const SCHED4 = [[[1, 2], [3, 4]], [[1, 3], [2, 4]], [[1, 4], [2, 3]], [[1, 2], [3, 4]]];
const SCORES4 = [
  { 1: 118, 2: 100, 3: 92, 4: 80 },
  { 1: 120, 2: 104, 3: 90, 4: 78 },
  { 1: 122, 2: 96, 3: 88, 4: 82 },
];
const ROSTERS4 = [
  roster(1, 3, 0, 0, 360), roster(2, 2, 1, 0, 300),
  roster(3, 1, 2, 0, 270), roster(4, 0, 3, 0, 240),
];
const FMT4 = po.readFormat(league({ playoff_week_start: 5, playoff_teams: 2, last_scored_leg: 3 }));
{
  const season = po.buildSeason(FMT4, matchups(SCHED4, SCORES4), ROSTERS4);
  const t1 = season.teams.get(1);
  check('booked record rebuilt from matchups', [t1.w, t1.l, t1.t, t1.pf], [3, 0, 0, 360]);
  check('mean of the booked weeks', t1.mean, 120);
  check('sample SD of the booked weeks (118, 120, 122)', t1.sd, 2);
  check('one week left, with its pairings', season.remaining, [{ week: 4, pairs: [[1, 2], [3, 4]] }]);

  const odds = byId(po.simulate(FMT4, season, { sims: 2000 }));
  check('a clinched team reads exactly 100%', odds[1].make, 1);
  check('an eliminated team reads exactly 0%', odds[4].make, 0);
  check('an eliminated team never tops the table', odds[4].top, 0);
  near('the two spots add up to two', Object.values(odds).reduce((s, r) => s + r.make, 0), 2, 1e-12);
  near('the top seed adds up to one', Object.values(odds).reduce((s, r) => s + r.top, 0), 1, 1e-12);
  check('a four-team bracket has no bye column', odds[1].bye, null);
  check('listed in standings order', po.simulate(FMT4, season, { sims: 10 }).map((r) => r.id), [1, 2, 3, 4]);
  // Team 2 can only tie team 1 at 3-1 and then needs 60+ more points in one
  // week against a team whose spread is 2: points for decides it for team 1.
  check('team 1 keeps the top seed on points for', odds[1].top, 1);

  const again = po.simulate(FMT4, season, { sims: 2000 });
  check('the same seed gives the same answer', JSON.stringify(again), JSON.stringify(po.simulate(FMT4, season, { sims: 2000 })));
}

/* ----------------------------------------- nothing left to play, by hand */

{
  const fmt = po.readFormat(league({ playoff_week_start: 4, playoff_teams: 2, last_scored_leg: 3 }));
  const season = po.buildSeason(fmt, matchups(SCHED4.slice(0, 3), SCORES4), ROSTERS4);
  check('a finished regular season has nothing to simulate', season.remaining, []);
  const odds = byId(po.simulate(fmt, season, { sims: 50 }));
  check('and its odds are the final table', [odds[1].make, odds[2].make, odds[3].make, odds[4].make], [1, 1, 0, 0]);
  check('the top seed is the table leader', odds[1].top, 1);
}

/* ------------------------------ ties on record, broken on points for */

{
  // All four 1-1 after a two-week regular season; with nothing left, the
  // highest points for (team 1, 220) takes the one spot.
  const sched = [[[1, 2], [3, 4]], [[1, 3], [2, 4]]];
  // wk1: 1 beats 2, 4 beats 3; wk2: 3 beats 1, 2 beats 4. Everyone 1-1.
  const scores = [{ 1: 120, 2: 100, 3: 50, 4: 60 }, { 1: 100, 2: 80, 3: 110, 4: 70 }];
  const rosters = [roster(1, 1, 1, 0, 220), roster(2, 1, 1, 0, 180), roster(3, 1, 1, 0, 160), roster(4, 1, 1, 0, 130)];
  const fmt = po.readFormat(league({ playoff_week_start: 3, playoff_teams: 1, last_scored_leg: 2 }));
  const odds = byId(po.simulate(fmt, po.buildSeason(fmt, matchups(sched, scores), rosters), { sims: 5 }));
  check('a four-way tie on record goes to points for', odds[1].make, 1);
  check('exact ties on record and points for break on roster id, stably',
    po.rank([{ id: 3, w: 1, l: 1, t: 0, pf: 180 }, { id: 2, w: 1, l: 1, t: 0, pf: 180 }]).map((r) => r.id), [2, 3]);
  check('a tie is half a win', po.rank([
    { id: 1, w: 1, l: 1, t: 0, pf: 0 }, { id: 2, w: 1, l: 0, t: 1, pf: 0 }]).map((r) => r.id), [2, 1]);
}

/* -------------------------------------------------- the symmetric case */

// Eight identical teams: every booked week a league-wide tie (90 then 110),
// so all are 0-0-2 with 200 points, mean 100, SD 14.14. Six make it, two on
// a bye, one top seed - each the same for everyone, so 6/8, 2/8 and 1/8,
// and the sums are exact whatever the draws.
{
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  const rot = (k) => { // circle-method round robin
    const r = [ids[0], ...ids.slice(1).map((_, i) => ids[1 + ((i + k) % 7)])];
    return [0, 1, 2, 3].map((i) => [r[i], r[7 - i]]);
  };
  const sched = [0, 1, 2, 3, 4, 5].map(rot);
  const flat = (v) => Object.fromEntries(ids.map((id) => [id, v]));
  const rosters = ids.map((id) => roster(id, 0, 0, 2, 200));
  const fmt = po.readFormat(league({ playoff_week_start: 7, playoff_teams: 6, last_scored_leg: 2 }));
  const season = po.buildSeason(fmt, matchups(sched, [flat(90), flat(110)]), rosters);
  check('four weeks left to simulate', season.remaining.map((r) => r.week), [3, 4, 5, 6]);
  const odds = po.simulate(fmt, season, { sims: 10000 });
  near('six playoff spots sum to six', odds.reduce((s, r) => s + r.make, 0), 6, 1e-9);
  near('two byes sum to two', odds.reduce((s, r) => s + r.bye, 0), 2, 1e-9);
  near('one top seed sums to one', odds.reduce((s, r) => s + r.top, 0), 1, 1e-9);
  for (const r of odds) {
    near(`team ${r.id}: P(playoffs) is 6/8`, r.make, 0.75, 0.02);
    near(`team ${r.id}: P(bye) is 2/8`, r.bye, 0.25, 0.02);
    near(`team ${r.id}: P(top seed) is 1/8`, r.top, 0.125, 0.015);
  }
}

/* ------------------------------------------------------- the median game */

// Four teams, league_average_match on. Week 1: 100, 90, 80, 70; pairs 1v2,
// 3v4; median 85. Team 1 beats 2 and the median (2-0); team 2 loses to 1,
// beats the median (1-1); team 3 beats 4, loses to the median (1-1); team 4
// loses both (0-2). Week 2: 1v3, 2v4 scoring 70, 80, 90, 100, median 85 ->
// 1 and 2 lose twice, 3 and 4 win twice. Totals 2-2, 1-3, 3-1, 2-2, and
// 170 points each.
{
  const sched = [[[1, 2], [3, 4]], [[1, 3], [2, 4]], [[1, 4], [2, 3]]];
  const scores = [{ 1: 100, 2: 90, 3: 80, 4: 70 }, { 1: 70, 2: 80, 3: 90, 4: 100 }];
  const rosters = [roster(1, 2, 2, 0, 170), roster(2, 1, 3, 0, 170), roster(3, 3, 1, 0, 170), roster(4, 2, 2, 0, 170)];
  const fmt = po.readFormat(league({ playoff_week_start: 4, playoff_teams: 2, last_scored_leg: 2, league_average_match: 1 }));
  const season = po.buildSeason(fmt, matchups(sched, scores), rosters);
  check('median games are booked the way Sleeper books them',
    [1, 2, 3, 4].map((id) => { const t = season.teams.get(id); return `${t.w}-${t.l}`; }), ['2-2', '1-3', '3-1', '2-2']);
  const odds = po.simulate(fmt, season, { sims: 4000 });
  // Two games a week now (opponent + median), so a simulated week hands out
  // four wins and four losses across four teams, and the sums still hold.
  near('median league: two spots sum to two', odds.reduce((s, r) => s + r.make, 0), 2, 1e-9);
  check('without the median game the same rosters would not match Sleeper',
    (() => { try { po.buildSeason({ ...fmt, median: false }, matchups(sched, scores), rosters); return 'matched'; } catch (e) { return /does not match/.test(e.message); } })(), true);
}

/* ------------------------------------- what the simulation draws from */

// SCORES4 by hand: means 120, 100, 90, 80; SDs 2, 4, 2, 2 over n = 3 weeks.
// Pooled variance (4 + 16 + 4 + 4) / 4 = 7. League mean 97.5. Spread of the
// means (22.5^2 + 2.5^2 + 7.5^2 + 17.5^2) / 3 = 291.667, less luck 7 / 3,
// gives tau^2 = 289.333 and B = 289.333 / 291.667.
{
  const season = po.buildSeason(FMT4, matchups(SCHED4, SCORES4), ROSTERS4);
  const B = (875 / 3 - 7 / 3) / (875 / 3);
  near('pooled weekly SD is the root of the mean variance', season.pooled.sd, Math.sqrt(7), 1e-9);
  near('the weight on a team\'s own average', season.pooled.weight, B, 1e-9);
  near('a team\'s level is pulled toward the league mean', season.teams.get(1).drawMean, 97.5 + B * 22.5, 1e-9);
  near('from both sides', season.teams.get(4).drawMean, 97.5 - B * 17.5, 1e-9);
  near('every team draws with the pooled spread', season.teams.get(2).drawSd, Math.sqrt(7), 1e-9);
  near('the doubt left about each level', season.teams.get(3).levelSd, Math.sqrt(B * 7 / 3), 1e-9);
  check('the team\'s own mean and SD are kept for the record', [season.teams.get(2).mean, season.teams.get(2).sd], [100, 4]);
}

// Averages no further apart than luck explains: no real spread is left, so
// every team draws from the league mean, with no doubt left about it.
{
  const sched = [[[1, 2], [3, 4]], [[1, 3], [2, 4]], [[1, 4], [2, 3]]];
  const scores = [{ 1: 110, 2: 90, 3: 105, 4: 95 }, { 1: 90, 2: 110, 3: 95, 4: 105 }];
  const rosters = [roster(1, 1, 1, 0, 200), roster(2, 1, 1, 0, 200), roster(3, 2, 0, 0, 200), roster(4, 0, 2, 0, 200)];
  const fmt = po.readFormat(league({ playoff_week_start: 4, playoff_teams: 2, last_scored_leg: 2 }));
  const season = po.buildSeason(fmt, matchups(sched, scores), rosters);
  check('luck explains it all: no weight on the own average', season.pooled.weight, 0);
  check('so every level is the league mean', [1, 2, 3, 4].map((id) => season.teams.get(id).drawMean), [100, 100, 100, 100]);
  check('and no doubt is left about it', season.teams.get(1).levelSd, 0);
}

// The evidence, replayed small and seeded: simulated leagues with a known
// strength per team, odds at week 4 from the shrunk draws and from each
// team's own average as if exact, scored against who made it. The shrunk
// odds must have the lower log loss (the audit measured 0.54 against 0.67
// on 300 leagues at this setting).
{
  const r = po.rng(99);
  const z = () => { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const T = 12, WEEKS = 14, CUT = 4, PO = 6, LEAGUES = 60;
  const fmt = po.readFormat(league({ playoff_week_start: WEEKS + 1, playoff_teams: PO, last_scored_leg: CUT }));
  const ids = [...Array(T)].map((_, i) => i + 1);
  let shrunk = 0, raw = 0, count = 0;
  const ll = (p, y) => -Math.log(Math.min(1 - 1e-4, Math.max(1e-4, y ? p : 1 - p)));
  for (let L = 0; L < LEAGUES; L++) {
    const mu = ids.map(() => 115 + 9 * z());
    const sched = [...Array(WEEKS)].map(() => {
      const o = [...ids].sort(() => r() - 0.5);
      return [...Array(T / 2)].map((_, i) => [o[2 * i], o[2 * i + 1]]);
    });
    const scores = sched.map(() => Object.fromEntries(ids.map((id) => [id, Math.round((mu[id - 1] + 23 * z()) * 100) / 100])));
    const fin = ids.map((id) => ({ id, w: 0, l: 0, t: 0, pf: 0 }));
    const rec = ids.map((id) => ({ id, w: 0, l: 0, pf: 0 }));
    sched.forEach((pairs, k) => {
      for (const [a, b] of pairs) {
        const [win, lose] = scores[k][a] > scores[k][b] ? [a, b] : [b, a];
        fin[win - 1].w += 1; fin[lose - 1].l += 1;
        if (k < CUT) { rec[win - 1].w += 1; rec[lose - 1].l += 1; }
      }
      for (const id of ids) { fin[id - 1].pf += scores[k][id]; if (k < CUT) rec[id - 1].pf += scores[k][id]; }
    });
    const made = new Set(po.rank(fin).slice(0, PO).map((t) => t.id));
    const rosters = rec.map((t) => roster(t.id, t.w, t.l, 0, Math.round(t.pf * 100) / 100));
    const season = po.buildSeason(fmt, matchups(sched, scores), rosters);
    const a = po.simulate(fmt, season, { sims: 400, seed: L + 1 });
    for (const t of season.teams.values()) { t.drawMean = t.mean; t.drawSd = t.sd; t.levelSd = 0; }
    const b = po.simulate(fmt, season, { sims: 400, seed: L + 1 });
    for (let i = 0; i < T; i++) { shrunk += ll(a[i].make, made.has(a[i].id)); raw += ll(b[i].make, made.has(b[i].id)); count += 1; }
  }
  console.log(`  week-4 replay: log loss ${(shrunk / count).toFixed(3)} shrunk vs ${(raw / count).toFixed(3)} own averages, ${LEAGUES} leagues`);
  check(`week-4 odds: shrunk draws beat own averages on log loss`, shrunk < raw, true);
}

/* ------------------------------------------------------------ fail loud */

{
  const m = matchups(SCHED4, SCORES4);
  const wrong = ROSTERS4.map((r) => (r.roster_id === 2 ? roster(2, 3, 0, 0, 300) : r));
  throws('a record that disagrees with Sleeper refuses', () => po.buildSeason(FMT4, m, wrong), /roster 2 reads 2-1-0/);

  const short = new Map(m); short.delete(4);
  throws('a missing future week names it', () => po.buildSeason(FMT4, short, ROSTERS4), /no matchups for week 4/);

  const noBooked = new Map(m); noBooked.delete(2);
  throws('a missing booked week names it', () => po.buildSeason(FMT4, noBooked, ROSTERS4), /no matchups for week 2/);

  const three = new Map(m);
  three.set(4, m.get(4).map((r) => ({ ...r, matchup_id: r.roster_id === 3 ? 1 : r.matchup_id })));
  throws('a matchup with three teams refuses', () => po.buildSeason(FMT4, three, ROSTERS4), /matchup 1 has 3 teams/);

  const unpaired = new Map(m);
  unpaired.set(4, m.get(4).map((r) => ({ ...r, matchup_id: r.roster_id === 4 ? null : r.matchup_id })));
  throws('a team with no pairing refuses', () => po.buildSeason(FMT4, unpaired, ROSTERS4), /roster 4 has no matchup_id/);

  const stranger = new Map(m);
  stranger.set(4, m.get(4).map((r) => ({ ...r, roster_id: r.roster_id === 4 ? 9 : r.roster_id })));
  throws('a roster the league does not have refuses', () => po.buildSeason(FMT4, stranger, ROSTERS4), /roster 9 is not in the league/);

  const nulled = new Map(m);
  nulled.set(2, m.get(2).map((r) => ({ ...r, points: r.roster_id === 3 ? null : r.points })));
  throws('a null score in a booked week is missing, not zero', () => po.buildSeason(FMT4, nulled, ROSTERS4), /week 2: roster 3 has no points/);

  const strings = new Map([...m].map(([w, rows]) => [w, rows.map((r) => ({ ...r, points: String(r.points) }))]));
  check('points served as strings still add up, not concatenate',
    po.buildSeason(FMT4, strings, ROSTERS4).teams.get(1).pf, 360);

  const fmt1 = po.readFormat(league({ playoff_week_start: 5, playoff_teams: 2, last_scored_leg: 1 }));
  throws('one booked week is no spread to draw from',
    () => po.buildSeason(fmt1, m, [roster(1, 1, 0, 0, 118), roster(2, 0, 1, 0, 100), roster(3, 1, 0, 0, 92), roster(4, 0, 1, 0, 80)]),
    /fewer than two booked weeks/);

  const unpooled = po.buildSeason(FMT4, m, ROSTERS4);
  for (const t of unpooled.teams.values()) delete t.drawMean;
  throws('a season with nothing to draw from refuses rather than drawing NaN', () => po.simulate(FMT4, unpooled), /not been pooled/);

  const season = po.buildSeason(FMT4, m, ROSTERS4);
  throws('more playoff teams than teams refuses', () => po.simulate({ ...FMT4, playoffTeams: 5 }, season), /5 playoff teams in a 4-team league/);
  throws('a bad simulation count refuses', () => po.simulate(FMT4, season, { sims: 0 }), /positive integer/);
}

/* ------------------------------------------------------------------ rng */

{
  const a = po.rng(7), b = po.rng(7);
  check('the RNG is seeded', [a(), a(), a()], [b(), b(), b()]);
  const r = po.rng(1);
  let lo = 1, hi = 0, sum = 0;
  for (let i = 0; i < 100000; i++) { const x = r(); lo = Math.min(lo, x); hi = Math.max(hi, x); sum += x; }
  check('draws stay in [0, 1)', lo >= 0 && hi < 1, true);
  near('and average a half', sum / 100000, 0.5, 0.005);
  check('the defaults the UI states', [po.DEFAULTS.sims, po.DEFAULTS.dist, po.DEFAULTS.tiebreak], [10000, 'normal', 'points for']);
}

/* ---------------------------------------------------------- the bracket */

// Sleeper's six-team bracket as its rows read: seeds 3v6 and 4v5 in round
// one, 1 and 2 waiting in round two, the final (p 1), third place (p 3) and
// fifth place (p 5). Teams are given as roster ids; rosterOfSeed says who.
function sixBracket(rs) {
  return [
    { r: 1, m: 1, t1: rs[3], t2: rs[6] },
    { r: 1, m: 2, t1: rs[4], t2: rs[5] },
    { r: 2, m: 3, t1: rs[1], t2: null, t2_from: { w: 2 } },
    { r: 2, m: 4, t1: rs[2], t2: null, t2_from: { w: 1 } },
    { r: 2, m: 5, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 }, p: 5 },
    { r: 3, m: 6, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 }, p: 1 },
    { r: 3, m: 7, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 }, p: 3 },
  ];
}
// Eight teams, one game a week, records computed (buildSeason's own check is
// tested above against typed-in records; here it only has to agree).
function league8(weeks, booked) {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  const sched = [], scores = [];
  for (let w = 0; w < weeks; w++) {
    const rot = ids.map((_, i) => ids[(i + w) % 8]);
    sched.push([[rot[0], rot[7]], [rot[1], rot[6]], [rot[2], rot[5]], [rot[3], rot[4]]]);
    // Team k averages 140 - 5k, with a small weekly wobble.
    scores.push(w < booked ? Object.fromEntries(ids.map((k) => [k, 140 - 5 * k + ((w * 7 + k * 3) % 11) - 5])) : {});
  }
  const rec = new Map(ids.map((k) => [k, { w: 0, l: 0, t: 0, pf: 0 }]));
  for (let w = 0; w < booked; w++) {
    for (const [a, b] of sched[w]) {
      const pa = scores[w][a], pb = scores[w][b];
      rec.get(a).pf += pa; rec.get(b).pf += pb;
      if (pa > pb) { rec.get(a).w++; rec.get(b).l++; } else if (pb > pa) { rec.get(b).w++; rec.get(a).l++; } else { rec.get(a).t++; rec.get(b).t++; }
    }
  }
  const rosters = ids.map((k) => roster(k, rec.get(k).w, rec.get(k).l, rec.get(k).t, rec.get(k).pf));
  return { m: matchups(sched, scores), rosters };
}

{
  const fmt6 = { playoffTeams: 6 };
  // Last season's final table: roster 8 best, then 7, 6 ... (seed k = roster 9 - k).
  const prevRosters = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => roster(id, id, 8 - id, 0, 1000 + id));
  const seedRoster = [null, 8, 7, 6, 5, 4, 3];
  const prevLeague = league({ playoff_week_start: 15, playoff_teams: 6 });
  const tpl = po.templateBracket(fmt6, prevLeague, prevRosters, sixBracket(seedRoster));
  check('template: placed teams become last season\'s seeds',
    tpl.games.filter((g) => g.r === 1).map((g) => [g.s1.seed, g.s2.seed]), [[3, 6], [4, 5]]);
  check('template: the byes are seeds 1 and 2', tpl.games.filter((g) => g.r === 2 && g.p == null).map((g) => g.s1.seed), [1, 2]);
  check('template: final in round 3, winners path skips the place games', [tpl.finalRound, [...tpl.path].sort()], [3, [1, 2, 3, 4, 6]]);

  // Strength by id: lower id stronger. Order = seeds 1..6 as roster ids.
  const order = [11, 12, 13, 14, 15, 16].map((id) => ({ id }));
  const strong = (id) => 200 - id;
  const res = po.playBracket(tpl, order, strong);
  check('the stronger team wins every game: seed 1 is champion', res.winner, 11);
  check('the final is seeds 1 and 2', res.finalists, [11, 12]);
  check('the semifinal round holds the byes and both round-one winners', [...res.semis].sort(), [11, 12, 13, 14]);
  const upset = po.playBracket(tpl, order, (id) => (id === 16 ? 999 : 200 - id));
  check('seed 6 can run the table', [upset.winner, [...upset.semis].sort()], [16, [11, 12, 14, 16]]);
  const tie = po.playBracket(tpl, order, () => 100);
  check('a tie on points goes to the better seed every time', tie.winner, 11);

  throws('a season with another number of playoff teams is not copied',
    () => po.templateBracket({ playoffTeams: 4 }, prevLeague, prevRosters, sixBracket(seedRoster)), /sent 6 teams .* this one sends 4/);
  throws('placed teams that are not seeds 1-6 are refused',
    () => po.templateBracket(fmt6, prevLeague, prevRosters, sixBracket([null, 8, 7, 6, 5, 4, 1])), /placed seeds 1, 2, 3, 4, 5, 8/);
  const noFinal = sixBracket(seedRoster).map((r) => ({ ...r, p: r.p === 1 ? null : r.p }));
  throws('a bracket with no final is refused', () => po.templateBracket(fmt6, prevLeague, prevRosters, noFinal), /0 games for first place/);
  throws('no bracket at all is refused', () => po.templateBracket(fmt6, prevLeague, prevRosters, []), /no bracket to copy/);
  throws('divisions last season are refused',
    () => po.templateBracket(fmt6, league({ playoff_week_start: 15, playoff_teams: 6, divisions: 2 }), prevRosters, sixBracket(seedRoster)), /divisions/);

  // The live bracket keeps Sleeper's results.
  const liveRows = sixBracket([null, 1, 2, 3, 4, 5, 6]);
  liveRows[0].w = 6; liveRows[0].l = 3;            // 6 beat 3 already
  const live = po.liveBracket(liveRows, 6);
  const lr = po.playBracket(live, [1, 2, 3, 4, 5, 6].map((id) => ({ id })), (id) => 200 - id);
  check('a booked upset stands whatever the draws say', [...lr.semis].sort(), [1, 2, 4, 6]);
  throws('a live bracket placing 5 teams in a 6-team league is refused',
    () => po.liveBracket(liveRows.map((r) => (r.m === 1 ? { ...r, t2: null } : r)), 6), /places 5 teams/);
  throws('an empty live bracket is refused', () => po.liveBracket([], 6), /no bracket/);

  // The whole simulation.
  const { m, rosters } = league8(14, 13);
  const fmt = po.readFormat(league({ playoff_week_start: 15, playoff_teams: 6, last_scored_leg: 13 }));
  const season = po.buildSeason(fmt, m, rosters);
  const odds = po.simulate(fmt, season, { sims: 4000 });
  const title = po.simulateTitle(fmt, season, tpl, { sims: 4000 });
  const sum = (k) => [...title.values()].reduce((a, r) => a + r[k], 0);
  near('one champion per simulation', sum('title'), 1, 1e-9);
  near('two finalists', sum('final'), 2, 1e-9);
  near('four semifinalists', sum('semis'), 4, 1e-9);
  near('six playoff teams', sum('make'), 6, 1e-9);
  check('the playoff odds are the same draws simulate() makes',
    odds.map((r) => title.get(r.id).make), odds.map((r) => r.make));
  check('title <= final <= semis <= playoffs for every team',
    [...title.values()].every((r) => r.title <= r.final && r.final <= r.semis && r.semis <= r.make), true);
  check('the best team is the likeliest champion',
    [...title.entries()].sort((a, b) => b[1].title - a[1].title)[0][0], 1);

  const done = league8(14, 14);
  const fmtDone = po.readFormat(league({ playoff_week_start: 15, playoff_teams: 6, last_scored_leg: 14 }));
  const seasonDone = po.buildSeason(fmtDone, done.m, done.rosters);
  check('a finished season has no pooled draw yet', seasonDone.pooled, null);
  const t2 = po.simulateTitle(fmtDone, seasonDone, tpl, { sims: 500 });
  near('it pools itself for the bracket', [...t2.values()].reduce((a, r) => a + r.title, 0), 1, 1e-9);
  const decided = sixBracket([null, 1, 2, 3, 4, 5, 6]).map((r) => ({ ...r }));
  Object.assign(decided[0], { w: 3, l: 6 }); Object.assign(decided[1], { w: 4, l: 5 });
  Object.assign(decided[2], { t2: 4, w: 4, l: 1 }); Object.assign(decided[3], { t2: 3, w: 2, l: 3 });
  Object.assign(decided[5], { t1: 4, t2: 2, w: 4, l: 2 });
  const t3 = po.simulateTitle(fmtDone, seasonDone, po.liveBracket(decided, 6), { sims: 200 });
  check('a finished bracket: its champion in every simulation', [t3.get(4).title, t3.get(1).title], [1, 0]);
}

/* ------------------------------------------------------ path to the title */

{
  const { m, rosters } = league8(14, 13);
  const fmt = po.readFormat(league({ playoff_week_start: 15, playoff_teams: 6, last_scored_leg: 13 }));
  const prevRosters = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => roster(id, id, 8 - id, 0, 1000 + id));
  const tpl = po.templateBracket({ playoffTeams: 6 }, league({ playoff_week_start: 15, playoff_teams: 6 }), prevRosters, sixBracket([null, 8, 7, 6, 5, 4, 3]));
  const season = po.buildSeason(fmt, m, rosters);
  const plain = po.simulateTitle(fmt, season, tpl, { sims: 3000 });
  const seasonB = po.buildSeason(fmt, m, rosters);
  const t = po.simulateTitle(fmt, seasonB, tpl, { sims: 3000, focus: 3 });
  check('asking for a path changes no odds', [...t.entries()], [...plain.entries()]);
  check('no path unless asked', plain.path, undefined);
  check('rounds in order, the place games left out', t.path.map((r) => r.round), [1, 2, 3]);
  const r3 = t.path.find((r) => r.round === 3);
  near('final round played as often as the team reaches the final', r3.sims / 3000, t.get(3).final, 1e-9);
  near('wins in the final are its title odds', r3.opps.reduce((a, o) => a + o.won, 0) / 3000, t.get(3).title, 1e-9);
  check('opponents most frequent first', r3.opps.every((o, i, a) => i === 0 || a[i - 1].n >= o.n), true);
  check('never its own opponent', t.path.every((r) => r.opps.every((o) => o.id !== 3)), true);
  const r2 = t.path.find((r) => r.round === 2);
  near('semifinal round played as often as the team reaches it', r2.sims / 3000, t.get(3).semis, 1e-9);
}

/* ------------------------------------------------------- the bracket view */

{
  const rows = sixBracket([null, 1, 2, 3, 4, 5, 6]);
  Object.assign(rows[0], { w: 6, l: 3 });              // round 1: 6 upset 3
  const live = po.liveBracket(rows, 6);
  const standings = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id }));
  const mu = new Map([
    [15, [{ roster_id: 3, points: 101.5 }, { roster_id: 6, points: 110.25 }, { roster_id: 4, points: 90 }, { roster_id: 5, points: '95.5' }]],
    [16, [{ roster_id: 1, points: 40.1 }, { roster_id: 2, points: 55 }, { roster_id: 6, points: null }]],
  ]);
  const v = po.bracketView(live, standings, (r) => 14 + r, mu);
  check('three rounds, place games left out', v.map((r) => [r.round, r.week, r.games.length]), [[1, 15, 2], [2, 16, 2], [3, 17, 1]]);
  check('a booked game carries Sleeper\'s winner and points', v[0].games[0], { m: 1, a: { id: 3, seed: 3, pts: 101.5 }, b: { id: 6, seed: 6, pts: 110.25 }, winner: 6, final: false });
  check('an unbooked game has no winner, whoever leads', v[0].games[1].winner, null);
  check('points served as a string are read as a number', v[0].games[1].b.pts, 95.5);
  check('the winner moves on; the undecided slot stays empty',
    [v[1].games.find((g) => g.m === 4).b?.id, v[1].games.find((g) => g.m === 3).b], [6, null]);
  check('a null score is null, not 0', v[1].games.find((g) => g.m === 4).b.pts, null);
  check('a future week has no points', v[2].games[0].final && v[2].games[0].a, null);
  const tplRows = sixBracket([null, 8, 7, 6, 5, 4, 3]);
  const tpl = po.templateBracket({ playoffTeams: 6 }, league({ playoff_week_start: 15, playoff_teams: 6 }),
    [1, 2, 3, 4, 5, 6, 7, 8].map((id) => roster(id, id, 8 - id, 0, 1000 + id)), tplRows);
  const today = [5, 1, 7, 2, 8, 3, 4, 6].map((id) => ({ id }));
  const tv = po.bracketView(tpl, today, () => null, new Map());
  check('a template is placed by today\'s standings', tv[0].games.map((g) => [g.a.id, g.b.id]), [[7, 3], [2, 8]]);
  check('...with the byes on top', tv[1].games.map((g) => g.a.id), [5, 1]);
}

/* ----------------------------------------------------------------- report */

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
