// The weekly league recap: what a commissioner would post in the group chat
// about one completed week. Pure - no DOM, no fetch, no state. recap-ui.js
// loads the inputs and draws; tools/recap-test.mjs runs this offline.
//
// Every number is Sleeper's own or comes from a module that already checks
// itself against Sleeper:
//  - scores, margins and the median are Sleeper's matchup `points`, never a
//    sum of starters (CLAUDE.md: the matchup total is never computed here);
//  - the bench item is season.benchWeek(), the Bench tool's own arithmetic;
//  - projection beats and misses are projacc.pairs() over the week's starters;
//  - history notes read history.js games (managers keyed by user_id);
//  - the playoff line is playoffs.simulate()'s output, unchanged.
//
// Scores are compared in whole cents, as allPlay() does, so float noise can
// never split a tie or invent a winner.

import { medianOf, pct } from './playoffs.js';
import { benchWeek } from './season.js';
import { pairs as projPairs } from './projacc.js';
import { isOrphanKey } from './history.js';

const cents = (v) => Math.round(v * 100);
const r2 = (v) => Math.round(v * 100) / 100;

// The week's teams, games and byes, or the reason the week cannot be read.
// A row with no numeric score skips the whole week: a top score, a median or
// a closest game ranked around a hole would be a confident wrong answer.
function readWeek(entries) {
  if (!Array.isArray(entries) || !entries.length) return { skipped: 'Sleeper has no matchups for this week' };
  const missing = entries.filter((e) => typeof e.points !== 'number' || !Number.isFinite(e.points));
  if (missing.length) return { missing: missing.map((e) => e.roster_id) };
  return { rows: entries };
}

export function buildRecap({
  week, season, entries, median = false, nameOf = (rid) => `Roster ${rid}`,
  bench = null, projections = null, history = null, playoffs = null,
} = {}) {
  const out = { week, season, skipped: null, games: [], byes: [], top: null, low: null,
    blowout: null, closest: null, median: null, luckiest: null, unluckiest: null,
    bench: null, proj: null, playoffs: null, notes: [] };
  const wk = readWeek(entries);
  if (wk.missing) {
    out.skipped = `Week ${week} is skipped: Sleeper has no score yet for ${wk.missing.map(nameOf).join(', ')}.`;
    return out;
  }
  if (wk.skipped) { out.skipped = `Week ${week} is skipped: ${wk.skipped}.`; return out; }

  const { games, byes, notes } = pairGames(wk.rows, nameOf);
  out.games = games;
  out.byes = byes;
  out.notes.push(...notes);
  if (!games.length) { out.skipped = `Week ${week} is skipped: no two teams played each other.`; return out; }

  // Teams in a game only. A bye's score (a playoff week's eliminated teams,
  // an odd league) was not played for anything.
  const scored = games.flatMap((g) => [{ rid: g.a, c: g.ca }, { rid: g.b, c: g.cb }]);
  const extreme = (pick) => {
    const best = pick(...scored.map((s) => s.c));
    return { rids: scored.filter((s) => s.c === best).map((s) => s.rid).sort((a, b) => a - b), pts: best / 100 };
  };
  out.top = extreme(Math.max);
  out.low = extreme(Math.min);

  const byMargin = (pick) => {
    const m = pick(...games.map((g) => g.cm));
    return { games: games.flatMap((g, i) => (g.cm === m ? [i] : [])), margin: m / 100 };
  };
  out.blowout = byMargin(Math.max);
  out.closest = byMargin(Math.min);

  // Luck: the week's median by the rule Sleeper books league_average_match
  // with (playoffs.medianOf: the midpoint of the two middle scores), over
  // the teams that played. Strictly below or above: a score ON the median is
  // neither lucky nor unlucky. A tied game is neither a win nor a loss.
  // Compared doubled, never rounded: with an even count the midpoint can sit
  // on a half cent (100.00 and 100.01 -> 100.005), and rounding it would
  // put the 100.01 team ON the median when Sleeper books it above.
  const m2 = Math.round(medianOf(scored.map((s) => s.c)) * 2);
  const below = (c) => c * 2 < m2, above = (c) => c * 2 > m2;
  out.median = { value: m2 / 200, league: !!median, twoOh: null, ohTwo: null };
  if (median) {
    out.median.twoOh = games.filter((g) => !g.tie && above(g.ca)).map((g) => g.winner).sort((a, b) => a - b);
    out.median.ohTwo = games.filter((g) => !g.tie && below(g.cb)).map((g) => g.loser).sort((a, b) => a - b);
  }
  const lucky = games.map((g, i) => ({ g, i })).filter(({ g }) => !g.tie && below(g.ca));
  if (lucky.length) {
    const low = Math.min(...lucky.map(({ g }) => g.ca));
    out.luckiest = { games: lucky.filter(({ g }) => g.ca === low).map(({ i }) => i), pts: low / 100 };
  }
  const unlucky = games.map((g, i) => ({ g, i })).filter(({ g }) => !g.tie && above(g.cb));
  if (unlucky.length) {
    const high = Math.max(...unlucky.map(({ g }) => g.cb));
    out.unluckiest = { games: unlucky.filter(({ g }) => g.cb === high).map(({ i }) => i), pts: high / 100 };
  }

  if (history) for (const g of games) g.history = historyNote(g, week, season, history);
  if (bench) out.bench = worstBench(wk.rows, bench);
  if (projections) out.proj = projectionExtremes(week, wk.rows, projections);
  if (playoffs) out.playoffs = playoffPicture(week, playoffs, out.notes);
  return out;
}

// The playoff race as playoffs.simulate() left it, never re-simulated here.
// Only for the newest booked week (fmt.lastScored): the odds are built from
// Sleeper's record as it stands, which is not what it was after an older
// week. After the last regular-season week the field is set and the line
// names it; into the playoffs there is no line. "locks" and "out" are every
// simulation and no simulation - not a mathematical clinch, and the text
// says so. The cut line is the last team in and the first team out by the
// current standings, so no threshold of ours decides who is "on the bubble".
//
// playoffs: { fmt: playoffs.readFormat(), odds: playoffs.simulate(), sims }.
function playoffPicture(week, { fmt, odds, sims }, notes) {
  if (!fmt || !Array.isArray(odds) || !odds.length) return null;
  if (week > fmt.regEnd) return null;
  if (week !== fmt.lastScored) {
    notes.push(`Playoff odds are drawn only for the newest booked week (${fmt.lastScored}).`);
    return null;
  }
  const n = fmt.playoffTeams;
  if (week === fmt.regEnd) return { final: true, in: odds.slice(0, n).map((o) => o.id) };
  return {
    final: false, sims,
    locks: odds.filter((o) => o.make === 1).map((o) => o.id),
    out: odds.filter((o) => o.make === 0).map((o) => o.id),
    cut: odds.slice(n - 1, n + 1).map((o) => ({ rid: o.id, rank: odds.indexOf(o) + 1, make: o.make })),
  };
}

// The starter who beat his pre-game projection by the most, and the one who
// fell furthest short, across every lineup in the league: projacc.pairs()
// over the week's starters, so a starter with no projection row is counted
// in `unprojected` and never read as a projection of zero. Empty lists, not
// a 0.0 "winner", when nobody beat or missed.
//
// projections: { proj: projacc.scoreWeek() for the week, actual: the week's
// points by player }.
function projectionExtremes(week, rows, { proj, actual }) {
  if (!proj || !actual) return null;
  const owner = new Map();
  for (const e of rows) {
    for (const id of e.starters || []) if (id && String(id) !== '0') owner.set(String(id), e.roster_id);
  }
  const { list, unprojected } = projPairs([{ week, proj, actual }],
    { starters: new Map([[week, new Set(owner.keys())]]) });
  const pick = (sign) => {
    const errs = list.filter((x) => Math.sign(x.err) === sign).map((x) => cents(x.err));
    if (!errs.length) return [];
    const best = sign > 0 ? Math.max(...errs) : Math.min(...errs);
    return list.filter((x) => cents(x.err) === best)
      .map((x) => ({ pid: x.pid, rid: owner.get(x.pid), name: x.name, pos: x.pos, team: x.team,
        proj: r2(x.proj), actual: r2(x.actual), err: x.err }))
      .sort((a, b) => a.rid - b.rid || a.pid.localeCompare(b.pid));
  };
  return { beat: pick(1), miss: pick(-1), counted: list.length, unprojected };
}

// The biggest gap between the lineup a manager started and the best one his
// roster allowed that week: season.benchWeek(), the Bench tool's own
// arithmetic, run for every roster (a bye's lineup was still set). A week
// benchWeek flags (stat drift against Sleeper's points, a player it could
// not place) is left out and named, never ranked. `worst` is empty when
// every manager started his best lineup - "0 points" is not a winner.
//
// bench: { slots, weekPts, posOf } - the league's starting slots, the week's
// points by player (state.season.weeks, the table's checked numbers) and a
// position lookup.
function worstBench(rows, { slots, weekPts, posOf }) {
  if (!weekPts) return null;
  const res = [];
  const flagged = [];
  for (const e of rows) {
    const b = benchWeek({ entry: e, slots, weekPts, posOf });
    if (!b) continue;
    if (b.flagged || b.lost == null) { flagged.push(e.roster_id); continue; }
    res.push({ rid: e.roster_id, b });
  }
  const top = Math.max(0, ...res.map((x) => cents(x.b.lost)));
  const worst = top <= 0 ? [] : res.filter((x) => cents(x.b.lost) === top)
    .sort((a, b) => a.rid - b.rid)
    .map(({ rid, b }) => {
      const best = new Set(b.lineup.map((l) => l.id).filter(Boolean));
      const pts = (id) => weekPts[id] ?? 0;
      const byPts = (x, y) => y.pts - x.pts || String(x.id).localeCompare(String(y.id));
      return {
        rid, lost: b.lost, actual: b.actual, optimal: b.optimal,
        in: [...best].filter((id) => !b.started.has(id)).map((id) => ({ id, pts: pts(id) })).sort(byPts),
        out: [...b.started].filter((id) => !best.has(id)).map((id) => ({ id, pts: pts(id) })).sort(byPts),
      };
    });
  return { worst, flagged: flagged.sort((a, b) => a - b), counted: res.length };
}

// Rows grouped by matchup_id. A group of two is a game, listed winner first
// (a tie keeps Sleeper's row order). No matchup_id is a bye. Any other group
// is counted and named in a note rather than paired by guesswork.
function pairGames(rows, nameOf) {
  const groups = new Map();
  const byes = [];
  for (const e of rows) {
    if (e.matchup_id == null) { byes.push(e.roster_id); continue; }
    if (!groups.has(e.matchup_id)) groups.set(e.matchup_id, []);
    groups.get(e.matchup_id).push(e);
  }
  const games = [];
  const notes = [];
  for (const [mid, g] of [...groups].sort((x, y) => x[0] - y[0])) {
    if (g.length !== 2) {
      notes.push(g.length === 1
        ? `${nameOf(g[0].roster_id)} has no opponent in matchup ${mid}, so that game is left out.`
        : `Matchup ${mid} has ${g.length} teams, so it is left out.`);
      continue;
    }
    let [x, y] = g;
    const cx = cents(x.points), cy = cents(y.points);
    if (cy > cx) [x, y] = [y, x];
    const ca = cents(x.points), cb = cents(y.points);
    const tie = ca === cb;
    games.push({
      matchupId: mid, a: x.roster_id, b: y.roster_id, pa: ca / 100, pb: cb / 100, ca, cb,
      winner: tie ? null : x.roster_id, loser: tie ? null : y.roster_id, tie,
      margin: (ca - cb) / 100, cm: ca - cb,
    });
  }
  return { games, byes: byes.sort((a, b) => a - b), notes };
}

// One line of series history for a game, or null when there is nothing worth
// saying. Managers are history.js keys (user_id), never roster ids or team
// names, which move between seasons; an unowned roster is nobody's rival.
//
// history: { games, keyOf } - `games` are history.js game records
// ({ season, week, kind, a, b, pa, pb, winner? }) from finished seasons plus
// this season's, `keyOf(rosterId)` the manager key. Only meetings strictly
// before this week count, whatever else the list holds. A playoff game is
// decided by the bracket's `winner`, as in history.aggregate().
//
// In order of preference:
//   first - the winner's first win in N meetings (at least 3, counting this one)
//   since - his first win over this opponent since an earlier season, with
//           at least one loss to him in between
//   streak - his Nth straight win (N >= 3)
// and `snapped`, the loser's own streak (>= 3) that this game ended.
function historyNote(g, week, season, { games, keyOf }) {
  if (g.tie) return null;
  const w = keyOf(g.winner), l = keyOf(g.loser);
  if (!w || !l || isOrphanKey(w) || isOrphanKey(l)) return null;
  const before = (x) => Number(x.season) < Number(season)
    || (String(x.season) === String(season) && x.week < week);
  const prior = (games || [])
    .filter((x) => ((x.a === w && x.b === l) || (x.a === l && x.b === w)) && before(x))
    .sort((x, y) => Number(x.season) - Number(y.season) || x.week - y.week);
  const res = prior.map((x) => {
    const won = x.winner != null ? x.winner : cents(x.pa) > cents(x.pb) ? x.a : cents(x.pb) > cents(x.pa) ? x.b : null;
    return { x, r: won === w ? 'w' : won === l ? 'l' : 't' };
  });
  const trailing = (r) => { let n = 0; for (let i = res.length - 1; i >= 0 && res[i].r === r; i -= 1) n += 1; return n; };
  const lost = trailing('l');
  const snapped = lost >= 3 ? lost : null;
  const wins = res.filter((y) => y.r === 'w');
  if (!wins.length && res.length >= 2) return { kind: 'first', n: res.length + 1, snapped };
  const last = wins.at(-1)?.x;
  // A drought: at least one loss to him since that last win, not just a tie.
  const lostSince = last && res.slice(res.findIndex((y) => y.x === last) + 1).some((y) => y.r === 'l');
  if (last && Number(last.season) < Number(season) && lostSince) {
    return { kind: 'since', season: String(last.season), snapped };
  }
  const streak = trailing('w') + 1;
  if (streak >= 3) return { kind: 'streak', n: streak, snapped };
  return snapped ? { kind: 'snapped', snapped } : null;
}

/* ------------------------------------------------------------- plain text */

const f2 = (v) => v.toFixed(2);
// A median can sit on a half cent; print it as such rather than round it
// onto a score it is not.
export const medianText = (v) => (Math.round(v * 1000) % 10 ? v.toFixed(3) : v.toFixed(2));
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${f2(Math.abs(v))}`;
const ordinal = (n) => {
  const t = n % 100;
  const s = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${s}`;
};
const and = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// The sentence for one game's history note, or '' when there is none.
export function historyText(g, nameOf) {
  const h = g.history;
  if (!h) return '';
  const W = nameOf(g.winner), L = nameOf(g.loser);
  const main = h.kind === 'first' ? `${W}'s first win over ${L} in ${h.n} meetings`
    : h.kind === 'since' ? `${W}'s first win over ${L} since ${h.season}`
    : h.kind === 'streak' ? `${W}'s ${ordinal(h.n)} straight win over ${L}`
    : '';
  const snap = h.snapped ? `ends ${L}'s ${h.snapped}-game run in this matchup` : '';
  if (main && snap) return `${main}; ${snap}`;
  return main || (snap ? `${W} ${snap}` : '');
}

// The recap as plain text for a group chat: one item per line, no markup,
// names and two-decimal points only. Items the recap could not compute are
// left out; notes saying why come last, so nothing is silently missing.
//
// opts: { nameOf(rid), playerName(id), league }
export function recapText(r, { nameOf = (rid) => `Roster ${rid}`, playerName = (id) => String(id), league = '' } = {}) {
  const lines = [`Week ${r.week} recap${league ? `: ${league}` : ''}`];
  if (r.skipped) return [...lines, '', r.skipped].join('\n');
  const names = (rids) => and(rids.map(nameOf));
  const game = (i) => r.games[i];
  const beat = (g) => (g.tie
    ? `${nameOf(g.a)} and ${nameOf(g.b)} tied at ${f2(g.pa)}`
    : `${nameOf(g.a)} ${f2(g.pa)} beat ${nameOf(g.b)} ${f2(g.pb)}`);
  const med = r.median;

  lines.push('');
  lines.push(`Top score: ${names(r.top.rids)}, ${f2(r.top.pts)}${r.top.rids.length > 1 ? ' each' : ''}`);
  lines.push(`Low score: ${names(r.low.rids)}, ${f2(r.low.pts)}${r.low.rids.length > 1 ? ' each' : ''}`);
  lines.push(`Biggest blowout: ${r.blowout.games.map((i) => beat(game(i))).join('; ')}, by ${f2(r.blowout.margin)}`);
  lines.push(r.closest.margin === 0
    ? `Closest game: ${r.closest.games.map((i) => beat(game(i))).join('; ')}`
    : `Closest game: ${r.closest.games.map((i) => beat(game(i))).join('; ')}, by ${f2(r.closest.margin)}`);
  if (r.luckiest) {
    lines.push(`Luckiest win: ${names(r.luckiest.games.map((i) => game(i).winner))} won on ${f2(r.luckiest.pts)}, below the ${medianText(med.value)} median${med.league ? ' (1-1 with the median game)' : ''}`);
  }
  if (r.unluckiest) {
    lines.push(`Unluckiest loss: ${names(r.unluckiest.games.map((i) => game(i).loser))} lost on ${f2(r.unluckiest.pts)}, above the ${medianText(med.value)} median${med.league ? ' (1-1 with the median game)' : ''}`);
  }
  if (med.league) {
    lines.push(`Median game (${medianText(med.value)}): 2-0 ${names(med.twoOh) || 'nobody'}; 0-2 ${names(med.ohTwo) || 'nobody'}`);
  }
  if (r.bench?.worst.length) {
    for (const b of r.bench.worst) {
      const swap = b.in.length && b.out.length
        ? ` (${and(b.in.map((p) => `${playerName(p.id)} ${f2(p.pts)}`))} sat for ${and(b.out.map((p) => `${playerName(p.id)} ${f2(p.pts)}`))})`
        : '';
      lines.push(`Worst bench call: ${nameOf(b.rid)} left ${f2(b.lost)} on the bench${swap}`);
    }
  } else if (r.bench && r.bench.counted) {
    lines.push('Worst bench call: none - every lineup counted was the best one available');
  }
  const proj = (label, list) => {
    for (const p of list) {
      lines.push(`${label}: ${p.name || playerName(p.pid)} (${p.pos}, ${nameOf(p.rid)}) scored ${f2(p.actual)}, projected ${f2(p.proj)}, ${signed(p.err)}`);
    }
  };
  if (r.proj) { proj('Beat his projection', r.proj.beat); proj('Missed his projection', r.proj.miss); }

  lines.push('', 'Results');
  for (const g of r.games) {
    const note = historyText(g, nameOf);
    lines.push(`${nameOf(g.a)} ${f2(g.pa)} - ${f2(g.pb)} ${nameOf(g.b)}${g.tie ? ' (tie)' : ''}${note ? `: ${note}` : ''}`);
  }
  if (r.byes.length) lines.push(`Bye: ${names(r.byes)}`);

  const po = r.playoffs;
  if (po) {
    lines.push('');
    if (po.final) {
      // Seeded by playoffs.rank(): record, then points for - the Playoffs
      // tab's stated tiebreak, which Sleeper may apply differently.
      lines.push(`Playoff field (by record, ties on points for): ${names(po.in)}`);
    } else {
      const bits = [];
      if (po.locks.length && po.out.length) bits.push(`${names(po.locks)} ${po.locks.length > 1 ? 'are' : 'is'} in every one and ${names(po.out)} in none.`);
      else if (po.locks.length) bits.push(`${names(po.locks)} ${po.locks.length > 1 ? 'are' : 'is'} in every one.`);
      else if (po.out.length) bits.push(`${names(po.out)} ${po.out.length > 1 ? 'are' : 'is'} in none.`);
      const open = po.cut.filter((c) => c.make > 0 && c.make < 1);
      if (open.length) bits.push(`On the cut line: ${open.map((c) => `#${c.rank} ${nameOf(c.rid)} ${pct(c.make)}`).join(', ')}.`);
      lines.push(`Playoff picture (${po.sims.toLocaleString('en-US')} simulations): ${bits.join(' ')}`);
    }
  }

  const notes = [...r.notes];
  if (r.bench?.flagged.length) notes.push(`Bench left out for ${names(r.bench.flagged)}: the week's stats and Sleeper's points disagree, or a player could not be placed.`);
  if (r.proj?.unprojected) notes.push(`${r.proj.unprojected} starter${r.proj.unprojected === 1 ? ' had' : 's had'} no projection.`);
  if (notes.length) lines.push('', ...notes);
  return lines.join('\n');
}
