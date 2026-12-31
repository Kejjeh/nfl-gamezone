// The live fantasy matchup strip in the header.
//
// These numbers come straight from Sleeper's matchups endpoint, computed under
// the league's own scoring settings, so they agree with the Sleeper app exactly.
// Nothing here recomputes scoring. The player counts below are not scoring:
// they classify each starter's GAME, which is what tells you whether a lead is
// safe.
import { state } from './state.js';
import { horizon } from './ros.js';
import * as espn from './espn.js';
import * as sleeper from './sleeper.js';
import * as wp from './winprob.js';
import * as pv from './preview.js';
import { bestLineup, reserveTraps } from './lineup.js';
import { swingBetween, cleanSwings } from './playswing.js';
import { row as projectionRow } from './projections.js';
import { settings as leagueRules } from './season.js';
import { notify, notifySupported } from './alerts.js';
import * as store from './store.js';
import { SEASON } from './config.js';
import { flexMoves } from './flexorder.js';
import { readiness, HEADLINE } from './ready.js';
import { pointsNeeded, needText } from './need.js';
import { readLine, impliedFor } from './vegas.js';
import { conditions, weatherText } from './weather.js';
import * as injuryWatch from './injurywatch-ui.js';
import * as iw from './injurywatch.js';
import * as rec from './projrecord-ui.js';
import { recordsWarning } from './projrecord.js';
import { oldLines, oldBrief, readAt } from './freshness.js';
import { current as freshNow, clock } from './freshness-ui.js';

// Three states, not two. "Hasn't kicked off" and "on the field right now" are
// completely different positions to be in when you are reading a scoreline, and
// a single "yet to play" count collapsed them together.
// Exported because the My Team panel shows the same breakdown.
export function lineupStates(ids) {
  const out = { pre: 0, live: 0, done: 0, unknown: 0 };
  for (const pid of ids || []) {
    // Team defences carry the team abbreviation as their id, so fall back to it.
    const g = espn.lineupGame(sleeper.playerTeam(pid) || pid);
    if (!g) out.unknown += 1;
    else if (g.state === 'pre') out.pre += 1;
    else if (g.state === 'in') out.live += 1;
    else out.done += 1;
  }
  return out;
}

// Only the non-zero parts, so a finished week reads "9 done" rather than
// "0 to play - 0 live - 9 done".
export function statesLabel(st) {
  if (!st) return '';
  if (!st.pre && !st.live && !st.done) return st.unknown ? 'no games on the board' : '';
  const parts = [];
  if (st.pre) parts.push(`${st.pre} to play`);
  if (st.live) parts.push(`${st.live} live`);
  if (st.done) parts.push(`${st.done} done`);
  // Bye weeks, inactives, and anything the scoreboard does not carry. Counting
  // only the players we resolved would quietly report 7 of 9 starters as the
  // whole lineup; those slots are worth nothing this week and should say so.
  if (st.unknown) parts.push(`${st.unknown} no game`);
  return parts.join(' \u00b7 ');
}

export function render() {
  const el = document.getElementById('matchup');
  if (!el) return;
  const s = state.sleeper;
  // Every early return below drops the start/sit popover: it lives on
  // document.body, so it would otherwise outlive the strip it belongs to and
  // stay open with stale swaps (and no way to close it).
  const bail = (html) => { el.innerHTML = html; renderPopover(null); renderPreview(null); };
  rec.ensure();

  if (s.error) {
    bail(`<div class="mu-empty">Sleeper: ${escapeHtml(s.error)}
      <button id="mu-connect">Retry</button></div>`);
    return;
  }
  if (s.leagueId && state.playoffs) {
    const h = horizon(s.league, 1);
    bail(`<div class="mu-empty">${escapeHtml(s.league?.name || 'League')}
      &mdash; Fantasy season over
      ${h.ok ? `<button id="mu-last" data-week="${h.champ}">See week ${h.champ}</button>` : ''}</div>`);
    return;
  }
  if (s.connecting || (s.leagueId && !s.matchupsKey)) {
    bail('<div class="mu-empty">Loading your matchup…</div>');
    return;
  }
  if (!s.leagueId) {
    bail(`<div class="mu-empty">Play feed only
      <button id="mu-connect">Connect Sleeper</button></div>`);
    return;
  }
  if (s.myPoints == null) {
    bail(`<div class="mu-empty">${escapeHtml(s.league?.name || 'League')}
      &mdash; no matchup for week ${state.week ?? '?'}</div>`);
    return;
  }

  const me = Number(s.myPoints) || 0;
  const opp = s.oppPoints == null ? null : Number(s.oppPoints) || 0;
  const total = opp == null ? me : me + opp;
  const leading = opp != null && me >= opp;

  // The bar used to split the two totals by share of points scored, which as
  // a forecast is worse than a coin flip (README, "Win probability"). With a
  // forecast it shows P(win); without one it falls back to the old split and
  // the caption says why there is no number.
  const fc = opp == null ? null : forecast();
  const pct = fc?.result
    ? Math.round(fc.result.p * 100)
    : (total > 0 ? Math.round((me / total) * 100) : 50);
  // Old totals under a running clock are not a reading of the matchup.
  if (fc?.result && !fc.fresh.old.length) recordWin(fc);
  if (fc?.result) recordSwing(fc);

  el.innerHTML = `
    <div class="mu">
      <div class="mu-side">
        <span class="mu-who">
          <span class="mu-label">${escapeHtml(s.myName || 'You')}</span>
          <span class="mu-left">${statesLabel(lineupStates(s.myLineup))}</span>
        </span>
        <span class="mu-pts ${leading ? 'lead' : ''}">${me.toFixed(1)}</span>
      </div>
      <div class="mu-mid">
        <div class="mu-bar"><i style="width:${pct}%"></i></div>
        ${fc ? captionHtml(fc) : ''}
        ${fc?.result ? sparkHtml() : ''}
      </div>
      ${fc?.result ? startSitButton(fc) : ''}
      ${fc ? previewButton() : ''}
      <div class="mu-side">
        <span class="mu-pts">${opp == null ? '&mdash;' : opp.toFixed(1)}</span>
        <span class="mu-who">
          <span class="mu-label">${escapeHtml(s.oppName || 'Opponent')}</span>
          <span class="mu-left">${statesLabel(lineupStates(s.oppLineup))}</span>
        </span>
      </div>
      <span class="mu-meta">${escapeHtml(s.league?.name || '')} &middot; Wk ${state.week ?? '?'}</span>
    </div>`;

  if (fc?.result) notifyHoles(fc.holes);
  renderPopover(fc);
  renderPreview(fc);
  shownAge = ageKey(fc);
}

let shownAge = '';
const ageKey = (fc) => (fc?.fresh ? `${oldBrief(fc.fresh, clock)}|${fc.fresh.passed}` : '');

// Redraw only when something on screen has gone old, or stopped being old.
export function renderIfAged() {
  if (!state.sleeper.leagueId || state.sleeper.error || state.sleeper.myPoints == null) return;
  if (ageKey(forecast()) !== shownAge) render();
}

/* ---------- win chance through the day (new look only) ---------- */

// Every render already computes P(win); this keeps a thinned history of it
// per league, roster and week so the new header can draw the day as a line.
// Only live and settled readings are kept: before kickoff the forecast is
// barely better than a coin flip (CLAUDE.md), and a line drawn from those
// would look like information. Nothing is fetched and nothing is recomputed.
const HIST_MAX = 400;          // a full Sunday at one point a minute
const HIST_MIN_GAP = 60e3;     // ...unless the chance moves a whole point
const HIST_END_GAP = 3600e3;   // how long after a live reading the result still ends the line
const HIST_TTL = 10 * 24 * 3600 * 1000;

function histKey() {
  const s = state.sleeper;
  return `wpHist:${SEASON}:${state.seasonType}:${state.week}:${s.leagueId}:${s.myRosterId}`;
}

let hist = { key: null, pts: [] };

function loadHist() {
  const key = histKey();
  if (hist.key !== key) {
    const saved = store.get(key);
    hist = { key, pts: Array.isArray(saved) ? saved.filter((x) => Array.isArray(x) && x.length === 2) : [] };
  }
  return hist.pts;
}

function recordWin(fc) {
  if (fc.phase === 'pre') return;
  const pts = loadHist();
  const p = Math.round(fc.result.p * 1000) / 1000;
  if (!Number.isFinite(p)) return;
  const now = Date.now();
  const last = pts[pts.length - 1];
  // A finished week gets one more point, its result, and only while the line is
  // being drawn. Looking back at it later must not push the real day out.
  if (fc.phase === 'settled' && !(last && last[1] !== p && now - last[0] < HIST_END_GAP)) return;
  if (last && now - last[0] < HIST_MIN_GAP && Math.abs(last[1] - p) < 0.01) return;
  pts.push([now, p]);
  if (pts.length > HIST_MAX) pts.splice(0, pts.length - HIST_MAX);
  store.set(hist.key, pts, HIST_TTL);
}

function sparkHtml() {
  if (!document.documentElement.classList.contains('ui-v2')) return '';
  const pts = loadHist();
  if (pts.length < 2) return '';
  const W = 300, H = 44, pad = 3;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
  const span = Math.max(1, t1 - t0);
  const xy = pts.map(([t, p]) => [
    ((t - t0) / span) * (W - 2 * pad) + pad,
    H - pad - p * (H - 2 * pad),
  ]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${xy[xy.length - 1][0].toFixed(1)} ${H} L${xy[0][0].toFixed(1)} ${H} Z`;
  const mid = (H / 2).toFixed(1);
  const fmt = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const pc = (p) => `${Math.min(99, Math.max(1, Math.round(p * 100)))}%`;
  const label = `Your win chance: ${pc(pts[0][1])} at ${fmt(t0)}, ${pc(pts[pts.length - 1][1])} now`;
  return `<svg class="mu-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}">`
    + `<title>${escapeHtml(label)}</title>`
    // The dashed line is 50%. Colours go in style, not presentation
    // attributes, so var() resolves everywhere. No end dot: the SVG stretches
    // to the column (preserveAspectRatio none), which would squash a circle.
    + `<line x1="0" y1="${mid}" x2="${W}" y2="${mid}" style="stroke:rgba(255,255,255,0.16)" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"></line>`
    + `<path d="${area}" style="fill:color-mix(in srgb, var(--mine) 12%, transparent)"></path>`
    + `<path d="${line}" style="fill:none;stroke:var(--mine)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>`
    + '</svg>';
}

/* ---------- play swing: one reading per Sleeper poll ---------- */

// Each Sleeper poll is one reading: both lineups, each starter's Sleeper
// points, P(win), and P(win) again with the PREVIOUS totals under the
// current clock and projections. The difference between those two is what
// the points did; the rest is the clock (playswing.js). The previous reading
// is kept in memory only, so the first poll after a load is a baseline and
// labels nothing - a window across a reload would span unknown minutes.
const SWING_MAX = 800;         // a whole Sunday of 25-second polls, with room

let lastReading = null;

function swingKey() {
  const s = state.sleeper;
  return `wpSwing:${SEASON}:${state.seasonType}:${state.week}:${s.leagueId}:${s.myRosterId}`;
}

function recordSwing(fc) {
  const s = state.sleeper;
  const ps = state.playSwing;
  const key = swingKey();
  if (ps.key !== key) {
    const { swings, dropped } = cleanSwings(store.get(key));
    if (dropped) console.warn(`[playswing] dropped ${dropped} malformed saved window(s) for this week`);
    ps.key = key;
    ps.swings = swings;
    ps.version += 1;
    lastReading = null;
  }
  const t = s.matchupsAt;
  if (!t || lastReading?.t === t) return;   // a re-render, not a new poll

  const mine = s.myLineup.map(String);
  const theirs = s.oppLineup.map(String);
  const pts = {};
  for (const pid of [...mine, ...theirs]) {
    const v = s.pointsByPlayer?.get(pid);
    if (v != null && Number.isFinite(Number(v))) pts[pid] = Number(v);
  }
  const prev = lastReading;
  const cur = {
    t, phase: fc.phase, mine, theirs, pts,
    my: Number(s.myPoints) || 0, opp: Number(s.oppPoints) || 0,
    p: fc.result.p,
    pHeld: prev ? wp.pWin({ ...fc.mine, now: prev.my }, { ...fc.theirs, now: prev.opp }).p : null,
  };
  lastReading = cur;
  if (!prev) return;

  let w;
  try {
    w = swingBetween(prev, cur);
  } catch (err) {
    // Loud, and nothing recorded: a NaN here would print as "NaN% to win".
    console.error('[playswing] reading refused', err);
    return;
  }
  if (!w) return;
  if (w.unexplained) console.warn("[playswing] Sleeper totals moved more than its starters' points explain; window left unlabelled", w);
  ps.swings.push(w);
  if (ps.swings.length > SWING_MAX) ps.swings.splice(0, ps.swings.length - SWING_MAX);
  ps.version += 1;
  store.set(key, ps.swings, HIST_TTL);
}

/* ---------- win probability ---------- */

let lastWarn = '|';

// Everything the forecast needs is already on the page: Sleeper's totals and
// lineups, the ESPN scoreboard's clock, and the projections. Nothing here
// fetches. Returns { result, phase, ... } or { reason } when it cannot be
// built - never a made-up 50%.
export function forecast() {
  const s = state.sleeper;
  const pr = state.projections;
  if (!pr.rows && pr.error) return { reason: 'No forecast: ' + pr.error };
  if (!pr.rows) return { reason: 'Forecast loading…' };
  // With no player cache every starter has no team and no game, so every f
  // would be 0 and the week would read as decided. Wait instead.
  if (!s.players) return { reason: 'Forecast waits for the player list…' };
  if (!state.games.size) return { reason: 'Forecast waits for the scoreboard…' };

  const scoring = leagueRules();
  const gameFor = (pid) => espn.lineupGame(sleeper.playerTeam(pid) || pid);
  const posFor = (pid) => sleeper.playerPos(pid) || (/^[A-Z]{2,3}$/.test(pid) ? 'DEF' : '');
  const side = (ids, now) => wp.buildSide({
    ids, now, scoring, rowFor: projectionRow, posFor, gameFor,
  });
  const mine = side(s.myLineup, s.myPoints);
  const theirs = side(s.oppLineup, s.oppPoints);
  const result = wp.pWin(mine, theirs);
  const phase = wp.phaseOf(result, wp.shareToCome(mine, theirs));

  // Matters most: the one starter, on either side, with the most riding on
  // him. swing() is on the same scale for both sides, so they rank together.
  let top = null;
  if (phase !== 'settled') {
    for (const [sd, other, ours] of [[mine, theirs, true], [theirs, mine, false]]) {
      for (const r of wp.leaderboard(sd, other)) {
        if (!top || r.swing > top.swing) top = { ...r, pid: sd.starters[r.index].pid, ours };
      }
    }
    if (top && top.swing < 0.01) top = null;
  }

  const missing = [...mine.unprojected, ...theirs.unprojected];
  const odd = [...mine.unknownPos, ...theirs.unknownPos];
  // Logged once per change, not on every 25-second render.
  const warnKey = `${missing.join(',')}|${odd.join(',')}`;
  if (warnKey !== lastWarn) {
    lastWarn = warnKey;
    if (missing.length) console.warn('[winprob] starters with game left and no projection:', missing);
    if (odd.length) console.warn('[winprob] starters the model has no position constants for:', odd);
  }
  // Holes and start/sit only matter while something can still be changed:
  // with no game left to kick off it is too late for either. Without this a
  // pinned finished week would shout about an empty slot nobody can fill.
  const canChange = phase !== 'settled'
    && [...state.games.values()].some((g) => g.state === 'pre');
  // Slot names only when they line up with the lineup; a hole is still a
  // hole without one, but a wrong slot name would send the manager elsewhere.
  const slots = s.slotLabels?.length === mine.starters.length ? s.slotLabels : [];
  const holes = canChange ? wp.lineupHoles(mine, slots) : [];
  const ss = canChange ? startSit(mine, theirs, scoring, posFor, gameFor) : null;
  const best = canChange ? bestFor(mine, scoring, posFor, gameFor) : null;
  const traps = canChange ? trapsFor(gameFor) : [];

  // How old each part is. The tags and rosters only matter while a lineup can
  // still change; a settled week's scores are not going to move.
  const fresh = freshNow(phase === 'settled' ? []
    : canChange ? ['tags', 'lineup', 'slate', 'rosters'] : ['lineup', 'slate']);

  return { result, phase, top, missing, odd, holes, ss, best, traps, mine, theirs, canChange, fresh };
}

// The best lineup by projection (js/lineup.js): locks, unprojected starters
// and ties handled there. Uses the same bench as start/sit.
function bestFor(mine, scoring, posFor, gameFor) {
  const ids = benchIds();
  if (!ids) return null;
  const bench = wp.buildSide({ ids, now: 0, scoring, rowFor: projectionRow, posFor, gameFor });
  return bestLineup({ slots: state.sleeper.slotLabels, mine, bench: bench.starters });
}

// Players in the IR slot without a tag the league allows there: Sleeper
// blocks every lineup move until they are moved out (js/lineup.js). The tag is
// the live one on the projection row; no row reads as "could not read".
function trapsFor(gameFor) {
  const s = state.sleeper;
  const roster = (s.rosters || []).find((r) => r.roster_id === s.myRosterId);
  if (!roster?.reserve?.length) return [];
  const entry = (s.matchups || []).find((x) => x.roster_id === s.myRosterId);
  const everyone = [...(entry?.players || roster.players || []), ...roster.reserve].map(String);
  const kickoffs = everyone.map((pid) => gameFor(pid)).filter((g) => g && g.state === 'pre').map((g) => g.date);
  return reserveTraps({
    reserve: roster.reserve,
    settings: s.league?.settings,
    tagFor: (pid) => { const r = projectionRow(pid); return r ? (r.injury ?? null) : undefined; },
    startedFor: (pid) => { const g = gameFor(pid); return !!g && g.state !== 'pre'; },
    kickoffs,
  });
}

// The bench is this week's roster (the matchup entry's `players`) minus the
// lineup, minus IR and taxi - those cannot be started.
function benchIds() {
  const s = state.sleeper;
  const entry = (s.matchups || []).find((x) => x.roster_id === s.myRosterId);
  const roster = (s.rosters || []).find((r) => r.roster_id === s.myRosterId);
  if (!entry || !Array.isArray(entry.players)) return null;
  const skip = new Set([...(entry.starters || []), ...(roster?.reserve || []), ...(roster?.taxi || [])]
    .map(String));
  return entry.players.map(String).filter((pid) => pid && pid !== '0' && !skip.has(pid));
}

let lastSsWarn = '';

function startSit(mine, theirs, scoring, posFor, gameFor) {
  const ids = benchIds();
  if (!ids) return { swaps: [], error: 'no roster for this week' };
  const bench = wp.buildSide({ ids, now: 0, scoring, rowFor: projectionRow, posFor, gameFor });
  const res = wp.startSit({ mine, theirs, slots: state.sleeper.slotLabels, bench: bench.starters });
  // Fail loud rather than ranking swaps against the wrong slot labels. Logged
  // once per change, not on every render.
  if (res.error && res.error !== lastSsWarn) console.warn('[start/sit] refused:', res.error);
  lastSsWarn = res.error || '';
  return { ...res, unprojected: bench.unprojected };
}

/* ---------- best lineup and the IR-slot trap, in the popover ---------- */

function trapText(t) {
  return `${sleeper.playerName(t.pid)} in IR slot`;
}

function trapBody(t) {
  const tag = t.tag === '?' ? 'He has a tag that could not be read'
    : t.tag ? `He is tagged ${t.tag}` : 'He has no injury tag';
  if (t.locked) {
    return `${tag}, which this league does not allow there, and his game has kicked off: `
      + 'Sleeper blocks every lineup move, add and drop until it ends.';
  }
  const when = t.deadline
    ? new Date(t.deadline).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : 'your first kickoff';
  return `${tag}, which this league does not allow there. Move him to the bench before ${when}, `
    + 'or Sleeper blocks every lineup move, add and drop.';
}

// Keep a late swap open (flexorder.js): the later kickoff belongs in FLEX,
// where any position the slot takes can still replace him.
function flexFor() {
  const s = state.sleeper;
  const gameFor = (pid) => espn.lineupGame(sleeper.playerTeam(pid) || pid);
  return flexMoves({
    lineup: (s.myLineup || []).map(String),
    slots: s.slotLabels || [],
    posFor: (pid) => sleeper.playerPos(pid) || (/^[A-Z]{2,3}$/.test(pid) ? 'DEF' : ''),
    kickoffOf: (pid) => { const g = gameFor(pid); const t = g?.date ? Date.parse(g.date) : NaN; return Number.isFinite(t) ? t : null; },
    startedOf: (pid) => { const g = gameFor(pid); return !!g && g.state !== 'pre'; },
  });
}

function flexHtml(name) {
  const moves = flexFor();
  if (!moves.length) return '';
  const at = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return '<p class="ss-sub">Keep a late swap open</p><ol class="ss-list ss-best">'
    + moves.map((m) => `<li><span class="ss-swap">Move <b>${escapeHtml(name(m.late))}</b> to ${escapeHtml(m.flexLabel)}, `
      + `${escapeHtml(name(m.early))} to ${escapeHtml(m.otherLabel)}</span></li>`).join('')
    + '</ol>'
    + `<p class="ss-note">Same players, same points. ${moves.map((m) => `${escapeHtml(name(m.late))} plays ${escapeHtml(at(m.lateAt))}, after ${escapeHtml(name(m.early))} (${escapeHtml(at(m.earlyAt))})`).join('; ')}: `
    + 'in the FLEX, a late tag can still be covered by any position the slot takes.</p>';
}

function bestHtml(best, name) {
  if (!best) return '';
  const out = ['<p class="ss-sub">Best lineup by projection</p>'];
  if (best.error) {
    out.push(`<p class="ss-note">Cannot build it: ${escapeHtml(best.error)}.</p>`);
    return out.join('');
  }
  if (!best.changes.length) {
    out.push('<p class="ss-note">Your lineup is already the best by projection.</p>');
  } else {
    out.push(`<ol class="ss-list ss-best">${best.changes.map((c) => `<li>`
      + `<span class="ss-swap">${c.moved ? 'Move' : 'Start'} <b>${escapeHtml(name(c.pid))}</b>`
      + `${c.replaces && !c.moved ? ` over ${escapeHtml(name(c.replaces))}` : ''}</span>`
      + `<span class="ss-slot">${escapeHtml(c.slot)}</span>${recPair(c.pid, c.moved ? null : c.replaces, name)}</li>`).join('')}</ol>`);
    out.push(`<p class="ss-note">+${best.gain.toFixed(1)} projected points `
      + `(${best.current.toFixed(1)} &rarr; ${best.best.toFixed(1)} in the slots that can still change).</p>`);
  }
  const fz = best.frozen.filter((f) => f.why === 'unprojected');
  if (fz.length) {
    out.push(`<p class="ss-note">Left in place, no projection: ${fz.map((f) => escapeHtml(name(f.pid))).join(', ')}.</p>`);
  }
  return out.join('');
}

/* ---------- record vs projection (projrecord.js) ---------- */

// Under a suggested move: both players' records against their projections
// this season, and a warning when the record argues against the move (the
// one projected higher has missed all season, or the other beaten it).
function recPair(pid, other, name) {
  const a = rec.recordFor(pid);
  const b = other && other !== '0' ? rec.recordFor(other) : null;
  if (!a && !b) return '';
  const warn = recordsWarning(a, b, { nameA: name(pid), nameB: other ? name(other) : '' });
  const line = [a && `${escapeHtml(name(pid))} ${rec.badge(pid)}`, b && `${escapeHtml(name(other))} ${rec.badge(other)}`]
    .filter(Boolean).join(' · ');
  return `<span class="ss-rec">${line}</span>${warn ? `<span class="ss-rec-warn">⚠ ${escapeHtml(warn)}</span>` : ''}`;
}

// Every player on my roster whose projection has been chronically wrong this
// season, so a close call is read against his record before the pick.
function recordsHtml() {
  const s = state.sleeper;
  const roster = (s.rosters || []).find((r) => r.roster_id === s.myRosterId);
  const ids = [...new Set([...(s.myLineup || []), ...(roster?.players || [])].map(String))]
    .filter((pid) => pid && pid !== '0');
  const flagged = ids.map((pid) => ({ pid, r: rec.recordFor(pid) })).filter((x) => x.r?.flag);
  if (!flagged.length) return '';
  flagged.sort((a, b) => Math.abs(b.r.gap) - Math.abs(a.r.gap));
  return '<p class="ss-sub">Projection misses all season</p><ul class="ss-tags">'
    + flagged.map((x) => `<li>${escapeHtml(sleeper.playerName(x.pid))} ${rec.badge(x.pid)}</li>`).join('')
    + '</ul><p class="ss-note">History says most of a season-long miss does not carry into the next week, so this is not a correction. '
    + 'A small projection edge is close to a coin flip either way: check gridiron\'s board and every free agent at the slot (Players → Streamers) before a close call.</p>';
}

/* ---------- lineup holes: header warning + one notification each ---------- */

function holeText(h) {
  if (h.why === 'empty') return `Empty ${h.slot || 'lineup'} slot`;
  const name = sleeper.playerName(h.pid);
  if (h.why === 'out') return `${name} is ${h.tag || 'out'}`;
  return `${name} has no game`;
}

function holeBody(h) {
  if (h.why === 'empty') return 'An empty slot scores nothing. There is still time to fill it.';
  if (h.why === 'no-game') return 'He has no game this week, so he scores nothing. There is still time to swap him.';
  return `Tagged ${h.tag || 'out'}, and his game has not kicked off: there is still time to swap him.`;
}

// Once per player (or empty slot) per week, remembered across reloads. Only
// marked as sent when a notification can actually be shown, so turning
// notifications on later still delivers the warning once.
function notifyHoles(holes) {
  if (!holes?.length || !state.settings.notify || !notifySupported()) return;
  if (Notification.permission !== 'granted') return;
  const key = `outAlerts:${SEASON}:${state.seasonType}:${state.week}`;
  const sent = new Set(store.get(key) || []);
  let changed = false;
  for (const h of holes) {
    const id = h.why === 'empty' ? `slot${h.index}` : `${h.pid}:${h.why}`;
    if (sent.has(id)) continue;
    // notify() reports whether one was actually shown: some browsers only
    // allow notifications from a service worker and throw here, and a
    // warning recorded as sent but never seen is worse than none.
    if (!notify(`Lineup: ${holeText(h)}`, holeBody(h))) continue;
    sent.add(id);
    changed = true;
  }
  if (changed) store.set(key, [...sent], 10 * 24 * 3600 * 1000);
}

/* ---------- start/sit popover ---------- */

let popOpen = false;

// The verdict (ready.js) from the checks already made for this render.
function readyFor(fc) {
  if (!fc?.canChange) return null;
  const best = fc.best && !fc.best.error ? fc.best : null;
  return readiness({
    traps: fc.traps?.length || 0,
    holes: fc.holes?.length || 0,
    gain: best?.gain || 0,
    flex: flexFor().length,
    unprojected: (best?.frozen || []).filter((f) => f.why === 'unprojected').length,
    old: oldLines(fc.fresh, clock),
  });
}

function readyHtml(fc) {
  const r = readyFor(fc);
  if (!r) return '';
  const mark = { fix: '⚠', old: '⚠', improve: '↑', check: '?' };
  return `<div class="ss-ready ss-ready-${r.level}"><b>${r.level === 'ready' ? '✓ ' : ''}${escapeHtml(HEADLINE[r.level])}</b>`
    + (r.lines.length ? `<ul>${r.lines.map((l) => `<li class="ss-r-${l.level}">${mark[l.level]} ${escapeHtml(l.text)}</li>`).join('')}</ul>` : '')
    + `<p class="ss-note">${escapeHtml(readAt(fc.fresh, clock))}</p>`
    + '</div>';
}

function startSitButton(fc) {
  const n = fc.holes.length + (fc.traps?.length || 0);
  if (!n && !fc.ss && !fc.best) return '';
  const level = n ? 'fix' : readyFor(fc)?.level;
  const ready = level === 'ready';
  const old = level === 'old';
  // Long label on desktop; on a phone the short one, so the button does not
  // squeeze the team names beside it.
  const warnings = [...(fc.traps || []).map(trapText), ...fc.holes.map(holeText)];
  const long = n ? `⚠ ${n === 1 ? warnings[0] : `${n} holes`}` : ready ? '✓ Ready' : old ? '⚠ Old data' : 'Start/sit';
  const short = n ? `⚠ ${n}` : ready ? '✓' : old ? '⚠' : '⇄';
  const title = n ? `${warnings.join('; ')}. Open start/sit.`
    : ready ? 'Ready for kickoff: no holes, no IR-slot trap, and the best lineup is set. Open start/sit.'
      : old ? `${oldLines(fc.fresh, clock).join('. ')}. Check in Sleeper. Open start/sit.`
      : 'Bench swaps, ranked by what each does to your chance to win';
  return `<button type="button" id="mu-ss" class="mu-ss${n || old ? ' warn' : ''}" aria-expanded="${popOpen}"
    aria-controls="mu-pop" aria-label="${escapeHtml(n || old ? title : 'Start/sit')}" title="${escapeHtml(title)}">`
    + `<span class="mu-ss-long">${escapeHtml(long)}</span><span class="mu-ss-short" aria-hidden="true">${short}</span></button>`;
}

function renderPopover(fc) {
  const available = !!fc?.result && (!!fc.ss || !!fc.best || fc.holes.length > 0 || fc.traps?.length > 0);
  if (!available) popOpen = false;
  let pop = document.getElementById('mu-pop');
  if (!popOpen) {
    if (pop) pop.hidden = true;
    return;
  }
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'mu-pop';
    pop.className = 'mu-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Start or sit');
    document.body.appendChild(pop);
  }
  pop.hidden = false;
  pop.innerHTML = popoverHtml(fc);
  // Under the button, wherever the header has wrapped it to (the phone
  // header is two rows tall, not --header-h).
  const btn = document.getElementById('mu-ss');
  if (btn) pop.style.top = `${Math.round(btn.getBoundingClientRect().bottom + 6)}px`;
}

// Injury-tag changes this week (injurywatch-ui.js), newest first.
function tagChangesHtml() {
  const log = injuryWatch.recent(state.sleeperWeek || state.week).slice(0, 6);
  if (!log.length) return '';
  const time = (t) => new Date(t).toLocaleTimeString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return '<p class="ss-sub">Injury tags changed</p><ul class="ss-tags">'
    + log.map((c) => {
      const tip = injuryWatch.tipFor(c);
      return `<li class="${iw.weight(c) >= 2 ? 'ss-tag-hot' : ''}">${escapeHtml(iw.describe(c, sleeper.playerName(c.pid)))}`
        + `${tip ? ` <span class="ss-tag-tip">${escapeHtml(tip)}</span>` : ''}`
        + ` <span class="ss-tag-at">${escapeHtml(time(c.at))}</span></li>`;
    }).join('') + '</ul>';
}

function popoverHtml(fc) {
  const pre = fc.phase === 'pre';
  const name = (pid) => (!pid || pid === '0' ? 'the empty slot' : sleeper.playerName(pid));
  const parts = ['<div class="ss-head"><b>Start / sit</b>'
    + '<button type="button" id="mu-pop-close" aria-label="Close">&times;</button></div>'];
  parts.push(readyHtml(fc));

  if (fc.traps?.length) {
    parts.push(`<ul class="ss-holes">${fc.traps.map((t) => `<li>⚠ <b>${escapeHtml(trapText(t))}</b>. `
      + `${escapeHtml(trapBody(t))}</li>`).join('')}</ul>`);
  }
  if (fc.holes.length) {
    parts.push(`<ul class="ss-holes">${fc.holes.map((h) => `<li>⚠ ${escapeHtml(holeText(h))}`
      + `${h.why !== 'empty' && h.slot ? ` <span class="ss-slot">${escapeHtml(h.slot)}</span>` : ''}</li>`).join('')}</ul>`);
  }

  parts.push(tagChangesHtml());
  parts.push(recordsHtml());
  parts.push(bestHtml(fc.best, name));
  if (fc.canChange) parts.push(flexHtml(name));

  const ss = fc.ss;
  parts.push('<p class="ss-sub">One swap at a time</p>');
  if (!ss) {
    parts.push('<p class="ss-note">No bench swaps to weigh.</p>');
  } else if (ss.error) {
    parts.push(`<p class="ss-note">Cannot rank swaps: ${escapeHtml(ss.error)}.</p>`);
  } else {
    const helps = ss.swaps.filter((x) => x.delta > 0 && wp.describeSwap(x, 'pre') === 'helps');
    const rest = ss.swaps.length - helps.length;
    // Pre-game: order only, the reason said in words (CLAUDE.md, win
    // probability). Live: whole points, same rounding as the header.
    parts.push(pre
      ? '<p class="ss-note">Before kickoff the forecast is barely better than a coin flip, so these are in order, not measured.</p>'
      : `<p class="ss-note">Change in your chance to win, now ${Math.min(99, Math.max(1, Math.round(ss.base * 100)))}%.</p>`);
    if (helps.length) {
      parts.push(`<ol class="ss-list">${helps.map((x) => `<li>`
        + `<span class="ss-swap">Start <b>${escapeHtml(name(x.pid))}</b> over ${escapeHtml(name(x.replaces))}</span>`
        + `<span class="ss-slot">${escapeHtml(x.slot)}</span>`
        + `<span class="ss-delta">${escapeHtml(wp.describeSwap(x, fc.phase))}</span>${recPair(x.pid, x.replaces, name)}</li>`).join('')}</ol>`);
    } else {
      parts.push('<p class="ss-note">No bench swap improves your chances.</p>');
    }
    if (rest) parts.push(`<p class="ss-note">${rest} other legal swap${rest > 1 ? 's' : ''} would not help.</p>`);
    const np = ss.unprojected?.length || 0;
    if (np) parts.push(`<p class="ss-note">${np} bench player${np > 1 ? 's have' : ' has'} no projection and count${np > 1 ? '' : 's'} as zero.</p>`);
  }
  return parts.join('');
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest?.('#mu-pv')) { pvOpen = true; popOpen = false; render(); focusPreview(); return; }
    if (t.closest?.('#mu-pv-close') || (pvOpen && t.id === 'mu-preview')) { closePreview(); return; }
    if (t.closest?.('#mu-ss')) { popOpen = !popOpen; render(); return; }
    if (t.closest?.('#mu-pop-close')) { popOpen = false; render(); return; }
    if (popOpen && !t.closest?.('#mu-pop')) { popOpen = false; render(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pvOpen) { closePreview(); return; }
    if (e.key === 'Escape' && popOpen) { popOpen = false; render(); }
  });
}

/* ---------- matchup preview: both lineups, slot by slot ---------- */

let pvOpen = false;

function previewButton() {
  return `<button type="button" id="mu-pv" class="mu-ss" aria-haspopup="dialog" aria-expanded="${pvOpen}"`
    + ' aria-label="Matchup preview: both lineups" title="Both lineups side by side, slot by slot">'
    + '<span class="mu-ss-long">Lineups</span><span class="mu-ss-short" aria-hidden="true">&#9776;</span></button>';
}

function closePreview() {
  pvOpen = false;
  render();
  document.getElementById('mu-pv')?.focus();
}

function focusPreview() {
  document.getElementById('mu-pv-close')?.focus();
}

// The overlay lives on document.body like the start/sit popover; its card
// stays put between renders and only the body is replaced, so a live update
// every 25 seconds does not throw away the reader's scroll position.
function renderPreview(fc) {
  if (!fc) pvOpen = false;
  let ov = document.getElementById('mu-preview');
  if (!pvOpen) {
    if (ov) ov.hidden = true;
    return;
  }
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'mu-preview';
    ov.className = 'overlay pv-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-labelledby', 'pv-title');
    ov.innerHTML = '<div class="card pv-card"><div class="pv-head"><h2 id="pv-title">Matchup preview</h2>'
      + '<button type="button" id="mu-pv-close" aria-label="Close">&times;</button></div>'
      + '<div id="pv-body"></div></div>';
    document.body.appendChild(ov);
  }
  ov.hidden = false;
  document.getElementById('pv-body').innerHTML = previewHtml(fc);
}

const STATUS_WORDS = { 'no-game': 'no game', empty: 'empty slot', unknown: 'game status unknown' };

function kickoffText(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'not started';
  return d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

// His game's forecast (weather.js), or null.
function weatherFor(pid) {
  const team = sleeper.playerTeam(pid) || (/^[A-Z]{2,3}$/.test(pid) ? pid : '');
  const g = team ? espn.lineupGame(team) : null;
  return g ? conditions(g.weather, g.indoor) : null;
}

// His NFL team's implied points from ESPN's betting line (vegas.js), or null.
function impliedTeamTotal(pid) {
  const team = sleeper.playerTeam(pid) || (/^[A-Z]{2,3}$/.test(pid) ? pid : '');
  const g = team ? espn.lineupGame(team) : null;
  if (!g) return null;
  const side = espn.sameTeam(team, g.home.abbr) ? g.home.abbr : g.away.abbr;
  return impliedFor(readLine(g.odds, g.home.abbr, g.away.abbr), side);
}

function cellHtml(c, phase, theirs) {
  if (!c) return '<div class="pv-cell pv-none">&mdash;</div>';
  if (c.status === 'empty') {
    return `<div class="pv-cell pv-hole"><div class="pv-name">Empty slot</div>`
      + `${c.hole ? '<div class="pv-warn">⚠ scores nothing</div>' : ''}</div>`;
  }
  const name = sleeper.playerName(c.pid);
  const team = sleeper.playerTeam(c.pid);
  const meta = [c.pos, team].filter(Boolean).join(' · ');
  // Points so far are Sleeper's per-player numbers, shown per player only.
  // A plain dash, not an entity: the status string is escaped below.
  const pts = c.points == null ? '—' : c.points.toFixed(1);
  const status = c.status === 'pre' ? kickoffText(c.kickoff)
    : c.status === 'live' ? `playing · ${pts}`
    : c.status === 'done' ? `played · ${pts}`
    : STATUS_WORDS[c.status] || c.status;
  const implied = c.status === 'pre' ? impliedTeamTotal(c.pid) : null;
  const proj = (c.proj == null ? 'no proj' : `proj ${c.proj.toFixed(1)}`)
    + (implied == null ? '' : ` · team total ${implied.toFixed(1)}`);
  const record = c.pid ? rec.badge(c.pid, { compact: true }) : '';
  const tag = c.tag ? `<span class="pv-tag${c.out ? ' out' : ''}">${escapeHtml(c.tag)}</span>` : '';
  const warn = c.hole
    ? `<div class="pv-warn">⚠ ${escapeHtml(c.hole.why === 'no-game' ? 'no game: scores nothing'
      : `${c.hole.tag || 'out'}: scores nothing`)}</div>` : '';
  // The rank is order, not a measure, so it shows pre-game too; the words
  // carry a number only once the matchup is live (pv.describeSwing).
  const swing = c.swing
    ? `<span class="pv-swing" title="${escapeHtml(theirs ? 'One of their starters with the most still riding on him' : 'One of your starters with the most still riding on him')}">`
      + `${c.swing.rank}. ${escapeHtml(pv.describeSwing(c.swing, phase))}</span>` : '';
  const wx = c.status === 'pre' ? weatherFor(c.pid) : null;
  const wxTag = wx?.flag ? `<span class="pv-wx" title="ESPN forecast">${escapeHtml(weatherText(wx))}</span>` : '';
  return `<div class="pv-cell${c.hole ? ' pv-hole' : ''}${c.status === 'live' ? ' pv-live' : ''}">`
    + `<div class="pv-name"><b>${escapeHtml(name)}</b> <span class="pv-meta">${escapeHtml(meta)}</span></div>`
    + `<div class="pv-line"><span>${proj}</span>${tag}<span class="pv-st">${escapeHtml(status)}</span>${wxTag}</div>`
    + `${record ? `<div class="pv-line">${record}</div>` : ''}`
    + `${warn}${swing ? `<div>${swing}</div>` : ''}</div>`;
}

function previewHtml(fc) {
  const s = state.sleeper;
  const me = escapeHtml(s.myName || 'You');
  const them = escapeHtml(s.oppName || 'Opponent');
  // Totals are Sleeper's matchup points, exactly what the header shows.
  const head = `<div class="pv-score"><span><b>${me}</b> ${(Number(s.myPoints) || 0).toFixed(1)}</span>`
    + `<span>${s.oppPoints == null ? '&mdash;' : (Number(s.oppPoints) || 0).toFixed(1)} <b>${them}</b></span></div>`;
  if (!fc.result) return `${head}<p class="ss-note">${escapeHtml(fc.reason || 'No forecast.')}</p>`;

  const p = pv.buildPreview({
    mine: fc.mine, theirs: fc.theirs, slots: s.slotLabels,
    pointsFor: (pid) => s.pointsByPlayer?.get(pid) ?? null,
    phase: fc.phase, canChange: fc.canChange,
  });
  const { text } = wp.describe(fc.result, fc.phase, { me: s.myName, them: s.oppName });
  const notes = [`<p class="ss-note pv-wp">${escapeHtml(text)}</p>`];
  if (fc.phase === 'pre') {
    notes.push('<p class="ss-note">Before kickoff the forecast is barely better than a coin flip, '
      + 'so the starters who swing it are in order, not measured.</p>');
  }
  if (!p.slotsMatch) notes.push('<p class="ss-note">Slot names left off: the league\'s slots do not line up with these lineups.</p>');
  if (fc.missing.length) notes.push(`<p class="ss-note">${fc.missing.length} starter${fc.missing.length > 1 ? 's' : ''} with no projection count as zero.</p>`);

  const rows = p.rows.map((r) => `<div class="pv-row"><div class="pv-slot">${escapeHtml(r.slot)}</div>`
    + `${cellHtml(r.mine, p.phase, false)}${cellHtml(r.theirs, p.phase, true)}</div>`).join('');
  return `${head}${notes.join('')}<div class="pv-grid">`
    + `<div class="pv-row pv-cols"><div></div><div>${me}</div><div>${them}</div></div>${rows}</div>`;
}

function captionHtml(fc) {
  const s = state.sleeper;
  if (!fc.result) return `<span class="mu-wp mu-wp-none">${escapeHtml(fc.reason)}</span>`;

  const { text, title } = wp.describe(fc.result, fc.phase, { me: s.myName, them: s.oppName });
  const notes = [];
  if (fc.missing.length) notes.push(`${fc.missing.length} starter${fc.missing.length > 1 ? 's' : ''} with no projection count as zero.`);
  if (fc.odd.length) notes.push(`${fc.odd.length} starter${fc.odd.length > 1 ? 's' : ''} in a position the model has no spread for.`);
  const warn = notes.length ? ' *' : '';

  let most = '';
  if (fc.top) {
    const name = sleeper.playerName(fc.top.pid);
    const pts = Math.round(fc.top.swing * 100);
    // Pre-game the swing is as soft as the forecast, so it gets no number.
    const tip = fc.phase === 'pre'
      ? `Most still riding on ${name}.`
      : `${name} delivering his full remaining projection rather than nothing moves the chance by ${pts} points.`;
    most = `<span class="mu-most" title="${escapeHtml(tip)}">Matters most: ${escapeHtml(name)}${fc.top.ours ? '' : ' (theirs)'}</span>`;
  }

  // Live only: what you need against their projected final (need.js).
  const nd = needText(pointsNeeded(fc.result, fc.mine, fc.phase));
  const need = nd ? `<span class="mu-need" title="Their points so far plus what the model expects from their starters still to play, less yours so far.">${escapeHtml(nd)}</span>` : '';

  const brief = oldBrief(fc.fresh, clock);
  const aged = brief ? `<span class="mu-old" title="${escapeHtml(oldLines(fc.fresh, clock).join('. '))}">⚠ ${escapeHtml(brief)}</span>` : '';

  return `<span class="mu-wp mu-wp-${fc.phase}" title="${escapeHtml([title, ...notes].join(' '))}">${escapeHtml(text)}${warn}</span>${aged}${most}${need}`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
