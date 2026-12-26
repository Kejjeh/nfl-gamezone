// Matchup swing alerts: the pure half.
//
// Everything here takes its inputs as arguments - no fetch, no KV, no clock -
// so `tools/worker-test.mjs` can drive every branch offline. The Worker
// (index.js) does the fetching and the storing; this file decides.
//
// The win probability itself is NOT reimplemented. It is the page's own model,
// `js/winprob.js`, imported read-only, so the phone and the header can never
// disagree about the number. This file only assembles the two sides from what
// the Worker can fetch cheaply, and decides when a change is worth a push.
import * as wp from '../../js/winprob.js';
import { TEAM_ALIASES } from '../../js/config.js';

/* ------------------------------------------------------------ config */

// The defaults are a judgement call, not a measurement, and they are the
// owner's to change - set SWING_LOW / SWING_HIGH / SWING_MOVE /
// SWING_COOLDOWN_MIN in wrangler.toml [vars]. Whole percentages there, because
// that is what a person types; fractions here.
//
//   low / high   push when P(win) newly drops to `low` or below, or rises to
//                `high` or above
//   move         push when P(win) has moved this far since the last push
//                (or since the first live reading, before any push)
//   hysteresis   once in a zone, P(win) has to come back this far past the
//                line before it counts as having left - so 69% <-> 71% on
//                alternate polls is one push, not one a minute
//   cooldownMin  no two swing pushes closer together than this. A swing that
//                is still true when the cooldown ends is sent then.
export const SWING_DEFAULTS = Object.freeze({
  low: 0.30, high: 0.70, move: 0.20, hysteresis: 0.05, cooldownMin: 3,
});

const VARS = {
  SWING_LOW: 'low', SWING_HIGH: 'high', SWING_MOVE: 'move', SWING_COOLDOWN_MIN: 'cooldownMin',
};

// Read the thresholds from the Worker's environment. A value that is set but
// unreadable switches swing alerts OFF and is named, rather than quietly
// falling back to a default: a typo in a threshold should be visible on
// /health, not discovered as a Sunday with no alerts - or with sixty.
export function swingConfig(env = {}) {
  const cfg = { ...SWING_DEFAULTS };
  const invalid = [];
  for (const [name, key] of Object.entries(VARS)) {
    const raw = env[name];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) { invalid.push(`${name}=${raw} (not a number)`); continue; }
    cfg[key] = key === 'cooldownMin' ? n : n / 100;
  }
  if (!invalid.length) {
    if (!(cfg.low > 0 && cfg.low < 0.5)) invalid.push(`SWING_LOW must be between 0 and 50 (got ${cfg.low * 100})`);
    if (!(cfg.high > 0.5 && cfg.high < 1)) invalid.push(`SWING_HIGH must be between 50 and 100 (got ${cfg.high * 100})`);
    if (!(cfg.move > 0 && cfg.move <= 1)) invalid.push(`SWING_MOVE must be above 0 and at most 100 (got ${cfg.move * 100})`);
    if (!(cfg.cooldownMin >= 0)) invalid.push(`SWING_COOLDOWN_MIN must be 0 or more (got ${cfg.cooldownMin})`);
  }
  return { cfg: invalid.length ? null : cfg, invalid };
}

/* -------------------------------------------------------- the decision */

// Which side of the lines P(win) is on, remembering where it was.
export function zoneOf(p, prevZone, cfg) {
  if (p >= cfg.high) return 'high';
  if (p <= cfg.low) return 'low';
  if (prevZone === 'high' && p > cfg.high - cfg.hysteresis) return 'high';
  if (prevZone === 'low' && p < cfg.low + cfg.hysteresis) return 'low';
  return 'mid';
}

// One reading in, one verdict out.
//
//   reading  { p, phase, week }   phase from winprob.phaseOf()
//   prev     what the last call returned as `next` (stored per subscription)
//   now      ms; passed in so the test controls the clock
//
// Returns { push, reason, next, from }. `next` is `prev` itself, unchanged,
// whenever nothing needs remembering - the caller writes KV only when the
// stored record actually changed, so a quiet minute must not produce a new
// object with the same contents.
//
// The baseline the move is measured from is the LAST PUSH, not the last poll.
// That is what makes one swing one push: after a push at 74%, readings of 75,
// 76 and 74 are measured against 74 and say nothing.
export function decideSwing(reading, prev, cfg, now) {
  const p = Number(reading?.p);
  if (!Number.isFinite(p) || p < 0 || p > 1) {
    // A NaN here would compare false against every threshold and never push,
    // which looks exactly like a quiet afternoon. Say it instead.
    throw new Error(`decideSwing: P(win) is not a probability (${reading?.p})`);
  }
  const keep = (reason) => ({ push: false, reason, next: prev ?? null, from: prev?.p ?? null });

  // Pre-game the model is barely better than a coin flip (held-out log loss
  // 0.663 against 0.693), so it never alerts there, and a pre-game reading is
  // not even used as a baseline: the first live reading is.
  if (reading.phase === 'pre') return keep('pre-game');
  // Every starter is finished. The result is not a swing.
  if (reading.phase === 'settled') return keep('settled');
  if (reading.phase !== 'live') throw new Error(`decideSwing: unknown phase ${reading.phase}`);

  // First live reading of the week: remember it, say nothing. Switching alerts
  // on at 80% must not announce that you are at 80%.
  if (!prev || prev.week !== reading.week) {
    return {
      push: false,
      reason: 'baseline',
      next: { week: reading.week, p, zone: zoneOf(p, null, cfg), pushedAt: 0 },
      from: null,
    };
  }

  const zone = zoneOf(p, prev.zone, cfg);
  const crossed = zone !== prev.zone && zone !== 'mid';
  // A hair of tolerance so 50% -> 70% counts as the 20 points it is.
  const moved = Math.abs(p - prev.p) >= cfg.move - 1e-9;

  if (!crossed && !moved) {
    // Drifted back into the middle: remember the zone (so coming back out is
    // a fresh crossing) but not the number - the move is still measured from
    // the last push.
    if (zone !== prev.zone) return { push: false, reason: 'left zone', next: { ...prev, zone }, from: prev.p };
    return keep('quiet');
  }

  if (prev.pushedAt && now - prev.pushedAt < cfg.cooldownMin * 60000) {
    // Leave the baseline where it was, so a swing that holds is sent once
    // the cooldown is over rather than lost.
    return keep('cooldown');
  }

  return {
    push: true,
    reason: crossed ? `crossed ${zone}` : 'moved',
    next: { week: reading.week, p, zone, pushedAt: now },
    from: prev.p,
  };
}

// The words on the lock screen. Whole percentages kept off 0 and 100, as the
// header does: "100%" with a game still running is a promise the model
// cannot make.
const pct = (p) => Math.min(99, Math.max(1, Math.round(p * 100)));

//
// `from` is the last push (or the baseline), not the last reading. For a move
// that is exactly the comparison that fired, so "Up from 48%" is true. For a
// crossing it is not: push at 74%, drift to 60%, climb back to 72% - that is a
// fresh crossing, and "Down from 74%" would point the wrong way. A crossing
// names only the line, and the number in the title says the rest.
export function swingMessage({ p, from, reason }, cfg) {
  const now = pct(p);
  const was = from == null || reason !== 'moved' ? null : pct(from);
  const dir = was == null ? '' : now > was ? `Up from ${was}%` : `Down from ${was}%`;
  const line = reason === 'crossed high' ? `Crossed ${Math.round(cfg.high * 100)}%.`
    : reason === 'crossed low' ? `Below ${Math.round(cfg.low * 100)}%.`
      : '';
  return {
    title: `${now}% to win`,
    body: [dir && `${dir}.`, line].filter(Boolean).join(' ') || 'Your matchup moved.',
    tag: 'gz-swing',
  };
}

/* ------------------------------------------------- assembling the sides */

// ESPN and Sleeper disagree on a few abbreviations (WSH/WAS, JAX/JAC, LV/LVR).
// Same rule as `sameTeam` in js/espn.js, from the same table in js/config.js;
// espn.js itself is not imported because it carries the page's state.
export function sameTeam(a, b) {
  if (!a || !b) return false;
  const x = String(a).toUpperCase(), y = String(b).toUpperCase();
  return x === y || TEAM_ALIASES[x] === y || TEAM_ALIASES[y] === x;
}

// The game a team plays this week, or null. One called off before kickoff is
// no game (as lineupGame() in js/espn.js): ESPN keeps it on the scoreboard as
// `post`, which reads as played.
export function teamGame(games, team) {
  if (!team) return null;
  return (games || []).find((g) => !g.calledOff && (sameTeam(g.home.abbr, team) || sameTeam(g.away.abbr, team))) || null;
}

// Sleeper's projection rows (api.sleeper.app/projections/...) carry the
// player's position, team and live injury tag alongside the stats - checked
// 2026-11-30 on 3,303 week-13 rows, position on every one. So the Worker
// needs neither the 14.6 MB player dictionary nor a second fetch for them.
// Only the rows for starters being tracked are kept.
export function slimProjections(list, wanted) {
  if (!Array.isArray(list)) throw new Error('Sleeper projections: not a list');
  if (!list.length) throw new Error('Sleeper projections: empty - week not projected yet');
  const want = new Set([...wanted].map(String));
  const rows = {};
  for (const r of list) {
    const pid = r?.player_id == null ? '' : String(r.player_id);
    if (!want.has(pid) || !r.stats) continue;
    rows[pid] = {
      stats: r.stats,
      pos: r.player?.position || '',
      team: r.team || r.player?.team || '',
      injury: r.player?.injury_status ?? null,
    };
  }
  return rows;
}

// P(win) for one matchup, from:
//
//   mine / theirs  Sleeper matchup entries: { starters: [pid], points }
//   scoring        the league's own scoring_settings, unmerged (as the page)
//   rows           slimProjections() output
//   games          normalizeGames() output, carrying period and clock
//
// Returns { result, phase, share } or { reason } - never a made-up number.
// A starter who is in neither the projections nor an empty slot cannot be
// placed in a game, and would otherwise read as finished (f = 0): the
// forecast refuses rather than swinging on a hole.
export function buildForecast({ mine, theirs, scoring, rows, games }) {
  if (!mine) return { reason: 'your roster is not in this week\'s matchups' };
  if (!theirs) return { reason: 'no opponent this week' };
  if (!scoring || !Object.keys(scoring).length) return { reason: 'league has no scoring settings' };

  const unplaced = [];
  const gameFor = (pid) => {
    const team = rows[pid]?.team || '';
    return teamGame(games, team);
  };
  const side = (m) => {
    for (const pid of m.starters || []) {
      const id = pid == null ? '' : String(pid);
      if (id && id !== '0' && !rows[id]) unplaced.push(id);
    }
    return wp.buildSide({
      ids: m.starters || [],
      now: m.points,
      scoring,
      rowFor: (pid) => (rows[pid] ? { stats: rows[pid].stats, injury: rows[pid].injury } : null),
      posFor: (pid) => rows[pid]?.pos || '',
      gameFor,
    });
  };
  const A = side(mine);
  const B = side(theirs);
  if (unplaced.length) return { reason: `no projection row for starter(s) ${unplaced.join(', ')}` };

  const result = wp.pWin(A, B);
  if (!Number.isFinite(result.p)) return { reason: 'model returned no number' };
  const share = wp.shareToCome(A, B);
  return { result, phase: wp.phaseOf(result, share), share, text: wp.describe(result, wp.phaseOf(result, share)).text };
}

// The two entries of one matchup, from Sleeper's /league/<id>/matchups/<week>.
export function pairFor(list, rosterId) {
  if (!Array.isArray(list)) throw new Error('Sleeper matchups: not a list');
  const mine = list.find((m) => Number(m.roster_id) === Number(rosterId)) || null;
  const theirs = mine && mine.matchup_id != null
    ? list.find((m) => m.matchup_id === mine.matchup_id && Number(m.roster_id) !== Number(rosterId)) || null
    : null;
  return { mine, theirs };
}
