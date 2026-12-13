// A player's record against his own projection this season: how far Sleeper's
// pre-game number has been from what he scored, on average, and how often he
// beat it. Shown beside a projection wherever one is used to choose a player
// (start/sit, best lineup, Streamers, Compare, waiver alerts, Next up), so a
// player Sleeper has overrated all season cannot win a close call unseen.
//
// Week 14 of 2026 is why: a TE projected 7.2 was started over a free agent
// projected 5.3. He had scored 5.1 a game against 6.9 projected, beating it 4
// times in 11; he scored 2.7, the free agent 17. Nothing on the page said so.
//
// What the record is NOT: a correction. gridiron's backtest of exactly this
// (scripts/research/bias_correction_backtest.py, PR 53; 2019-2025 season
// folds plus 2026) found that adding a player's shrunk miss to the
// projection fails the every-fold bar at every position, and that players
// this rule flags mostly stop missing: flagged "below" had missed by -2.8 a
// game and missed by -0.2 the next week on average; flagged "above", +3.8
// then +0.7. So nothing here re-ranks a player; the record is shown so a
// close call is made knowingly, and its tooltip says how little carries over.
//
// The pairs are projacc.js's (same projections, same actuals, same revision
// guard), so this record and the Proj mode's by-player table always agree.
//
// Pure: no state, no DOM, no fetch. Tested by tools/projrecord-test.mjs; the
// loader is projrecord-ui.js.
import { summarize } from './projacc.js';

// When a record is called chronic. The owner's call, not a fitted constant:
// at least `minGames` projected games, a mean miss of at least `gap` points
// either way, AND a beat share that agrees (under `beatBelow` for "over",
// above `beatAbove` for "under"). Both together, because one 30-point game can
// move a mean by 2.5 while the beat share barely moves. The week-14 TE reads
// -1.8 and 4 of 11 (36%): flagged. gridiron's bias-correction backtest
// (scripts/research/bias_correction_backtest.py) reports what players this
// rule flags did the following week; README, "Record vs projection".
export const RECORD_RULE = { minGames: 4, gap: 1.5, beatBelow: 0.4, beatAbove: 0.6 };

// pairs: projacc.pairs(...).list - { pid, week, proj, actual, ... }.
// Returns Map pid -> record. A player with no pair has no record (undefined),
// never a zero record: "no history" and "on the number" are different things.
export function records(pairs, rule = RECORD_RULE) {
  const by = new Map();
  for (const p of pairs || []) {
    if (!p?.pid) continue;
    let g = by.get(p.pid);
    if (!g) { g = []; by.set(p.pid, g); }
    g.push(p);
  }
  const out = new Map();
  for (const [pid, list] of by) {
    const s = summarize(list);
    out.set(pid, {
      n: s.n, gap: s.bias, beat: s.beat, beatShare: s.beatShare, proj: s.proj, actual: s.actual,
      weeks: list.map((x) => x.week).sort((a, b) => a - b),
      flag: flagOf(s, rule),
    });
  }
  return out;
}

// 'over' = Sleeper projects him too high (he scores under it), 'under' = too
// low, null = not chronic or too few games to say.
export function flagOf(s, rule = RECORD_RULE) {
  if (!s || !s.n || s.n < rule.minGames || s.bias == null) return null;
  if (s.bias <= -rule.gap && s.beatShare < rule.beatBelow) return 'over';
  if (s.bias >= rule.gap && s.beatShare > rule.beatAbove) return 'under';
  return null;
}

const signed = (v) => {
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(1)}`;
};

// "−1.8/g vs proj, beat 4 of 11". null for no record.
export function describe(rec) {
  if (!rec || !rec.n) return null;
  return `${signed(rec.gap)}/g vs proj, beat ${rec.beat} of ${rec.n}`;
}

// The short form for a table cell: "−1.8 · 4/11".
export function short(rec) {
  if (!rec || !rec.n) return null;
  return `${signed(rec.gap)} · ${rec.beat}/${rec.n}`;
}

// Words for what happened, not a forecast: the backtest above found the
// pattern mostly does not continue, so "overrated" would claim too much.
export function flagWord(flag) {
  return flag === 'over' ? 'below proj all year' : flag === 'under' ? 'above proj all year' : '';
}

// What 2019-2025 says happens next, for the tooltip (gridiron PR 53).
export const CARRYOVER = {
  over: 'Across 2019-2025, players with a record like this missed by 2.8 a game and then by only 0.2 the next week: most of it did not carry over.',
  under: 'Across 2019-2025, players with a record like this beat it by 3.8 a game and then by 0.7 the next week: a little carried over.',
};

// The sentence for a tooltip: what the record is and what the flag means.
export function explain(rec, rule = RECORD_RULE) {
  if (!rec || !rec.n) return 'No projected game with a result this season.';
  const base = `This season he has averaged ${rec.actual.toFixed(1)} against ${rec.proj.toFixed(1)} projected `
    + `(${signed(rec.gap)} a game) and beaten his projection ${rec.beat} of ${rec.n} times.`;
  if (rec.flag) return `${base} ${CARRYOVER[rec.flag]}`;
  if (rec.n < rule.minGames) return `${base} Too few games to call a pattern.`;
  return base;
}

// A move the projection prefers - start `a` over `b` - and the sentence that
// should stop it being made on projection alone: `a` has scored under his
// projection all season, or `b` over his. null when neither record argues
// against the move.
export function recordsWarning(a, b, { nameA = 'He', nameB = 'the other' } = {}) {
  const parts = [];
  if (a?.flag === 'over') parts.push(`${nameA} has scored under his projection all season (${describe(a)})`);
  if (b?.flag === 'under') parts.push(`${nameB} has scored over his all season (${describe(b)})`);
  return parts.length ? `${parts.join('; ')}.` : null;
}
