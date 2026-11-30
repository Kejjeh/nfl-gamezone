// The live fantasy matchup strip in the header.
//
// These numbers come straight from Sleeper's matchups endpoint, computed under
// the league's own scoring settings, so they agree with the Sleeper app exactly.
// Nothing here recomputes scoring. The player counts below are not scoring:
// they classify each starter's GAME, which is what tells you whether a lead is
// safe.
import { state } from './state.js';
import * as espn from './espn.js';
import * as sleeper from './sleeper.js';
import * as wp from './winprob.js';
import { row as projectionRow } from './projections.js';
import { settings as leagueRules } from './season.js';

// Three states, not two. "Hasn't kicked off" and "on the field right now" are
// completely different positions to be in when you are reading a scoreline, and
// a single "yet to play" count collapsed them together.
// Exported because the My Team panel shows the same breakdown.
export function lineupStates(ids) {
  const out = { pre: 0, live: 0, done: 0, unknown: 0 };
  for (const pid of ids || []) {
    // Team defences carry the team abbreviation as their id, so fall back to it.
    const g = espn.gameForTeam(sleeper.playerTeam(pid) || pid);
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

  if (s.error) {
    el.innerHTML = `<div class="mu-empty">Sleeper: ${escapeHtml(s.error)}
      <button id="mu-connect">Retry</button></div>`;
    return;
  }
  if (!s.leagueId) {
    el.innerHTML = `<div class="mu-empty">Play feed only
      <button id="mu-connect">Connect Sleeper</button></div>`;
    return;
  }
  if (s.myPoints == null) {
    el.innerHTML = `<div class="mu-empty">${escapeHtml(s.league?.name || 'League')}
      &mdash; no matchup for week ${state.week ?? '?'}</div>`;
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
      </div>
      <div class="mu-side">
        <span class="mu-pts">${opp == null ? '&mdash;' : opp.toFixed(1)}</span>
        <span class="mu-who">
          <span class="mu-label">${escapeHtml(s.oppName || 'Opponent')}</span>
          <span class="mu-left">${statesLabel(lineupStates(s.oppLineup))}</span>
        </span>
      </div>
      <span class="mu-meta">${escapeHtml(s.league?.name || '')} &middot; Wk ${state.week ?? '?'}</span>
    </div>`;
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
  if (pr.error) return { reason: 'No forecast: ' + pr.error };
  if (!pr.rows) return { reason: 'Forecast loading…' };
  // With no player cache every starter has no team and no game, so every f
  // would be 0 and the week would read as decided. Wait instead.
  if (!s.players) return { reason: 'Forecast waits for the player list…' };
  if (!state.games.size) return { reason: 'Forecast waits for the scoreboard…' };

  const scoring = leagueRules();
  const gameFor = (pid) => espn.gameForTeam(sleeper.playerTeam(pid) || pid);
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
  return { result, phase, top, missing, odd };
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

  return `<span class="mu-wp mu-wp-${fc.phase}" title="${escapeHtml([title, ...notes].join(' '))}">${escapeHtml(text)}${warn}</span>${most}`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
