// The Streamers mode of the Players view: free agents ranked by this week's
// Sleeper projection under the league's rules, each against the weakest open
// lineup slot that takes him. The logic is streamers.js; this file gathers
// its inputs from state and draws.
//
// It fetches nothing of its own. The projections are the header forecast's
// (projections.js, refreshed from pollMatchups at most every ten minutes);
// the lineup is built with the same winprob.buildSide() call the header uses,
// so "out", "no game" and "kicked off" mean exactly what they mean there.
import { state } from './state.js';
import { warning } from './freshness-ui.js';
import * as wp from './winprob.js';
import * as espn from './espn.js';
import * as sleeper from './sleeper.js';
import * as season from './season.js';
import * as projections from './projections.js';
import * as mix from './mix-ui.js';
import { slotValues, streamers } from './streamers.js';
import * as rec from './projrecord-ui.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : v.toFixed(1));
const signed = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(1);

const projWeek = () => state.sleeperWeek || state.week;

let fetching = false;

// The header normally has the projections already; opened before the first
// matchup poll, ask for them once and draw again when they land.
function ensureProjections() {
  if (fetching || state.projections.rows || state.projections.error) return;
  const week = projWeek();
  if (!week || !state.sleeper.leagueId) return;
  fetching = true;
  projections.ensure(week, state.seasonType)
    .catch(() => { /* error is on state.projections; render says it */ })
    .finally(() => { fetching = false; render(); });
}

function message(html) {
  return `<p class="pl-msg">${html}</p>`;
}

export function render(host = $('#pl-tool')) {
  if (!host || state.players.mode !== 'stream') return;
  const s = state.sleeper;
  const meta = $('#pl-meta');
  if (meta) meta.textContent = '';

  if (!s.leagueId || !s.rosters) {
    host.innerHTML = message('Connect a Sleeper league to see who is worth picking up this week.');
    return;
  }
  const pr = state.projections;
  if (pr.error && !pr.rows) {
    host.innerHTML = message(`No projections this week.<br><span class="pl-sub">${esc(pr.error)}</span>`);
    return;
  }
  if (!pr.rows) {
    ensureProjections();
    host.innerHTML = message('Loading this week’s projections…');
    return;
  }
  // Without the player cache the lineup has no positions or teams, so every
  // starter would read as "no game" and every slot as open at 0.
  if (!s.players) {
    host.innerHTML = message('Waiting for the player list…');
    return;
  }

  const scoring = season.settings();
  const gameFor = (pid) => espn.lineupGame(sleeper.playerTeam(pid) || pid);
  const posFor = (pid) => sleeper.playerPos(pid) || (season.isTeamId(pid) ? 'DEF' : '');
  const mine = wp.buildSide({
    ids: s.myLineup, now: 0, scoring, rowFor: projections.row, posFor, gameFor,
  });
  const mx = mix.current(scoring);
  const values = slotValues(mx?.on ? mx.side(mine) : mine, s.slotLabels);
  if (!values) {
    host.innerHTML = message('Your lineup does not line up with the league’s slot list, so which slot a pickup would fill is unknown.');
    return;
  }

  const owned = new Set();
  for (const r of s.rosters) for (const pid of r.players || []) owned.add(String(pid));

  const started = (team) => {
    const g = espn.lineupGame(team);
    return !!g && g.state !== 'pre';
  };
  // Sleeper still projects a player whose game was called off.
  const calledOff = (team) => !espn.lineupGame(team) && !!espn.gameForTeam(team);
  const p = state.players;
  rec.ensure();
  // Every viable free agent once a position is picked: a close call is
  // decided against all of them, not the two that came to mind (week 14,
  // 2026). "All" stays capped, since it spans every position.
  const cap = p.pos === 'all' ? 40 : Infinity;
  const res = streamers({
    rows: pr.rows, owned, values, scoring, pos: p.pos, started, calledOff, q: p.q,
    limit: mx?.on ? Infinity : cap,
  });
  if (mx?.on) res.list = mix.pickups(res.list, mx.points).slice(0, cap);

  const slotName = (t) => {
    const who = t.pid ? sleeper.playerName(t.pid) : null;
    const what = t.why === 'empty' ? 'empty' : who ? `${who}${t.why ? ` (${t.why})` : ''}` : '';
    return `${t.slot}${what ? `: ${what}` : ''}`;
  };
  // The slot holder's own record matters as much as the pickup's: the
  // week-14 TE Sleeper overrated all season was the one being kept.
  const slotRec = (t) => (t.pid ? rec.badge(t.pid, { compact: true, flaggedOnly: true }) : '');

  if (!res.list.length) {
    host.innerHTML = message('No free agent this week is projected to fill an open slot here.');
  } else {
    // The phone rule on .pl-table hides columns 6 and 8, so the game - the
    // column a phone can best do without, since the projection already
    // prices it in - sits sixth.
    host.innerHTML = `<table class="pl-table st-table">
      <thead><tr>
        <th>Free agent</th>
        <th>Pos</th>
        <th class="pl-c-num" title="${mx?.on ? 'Our projection mixed with Sleeper\'s' : 'Sleeper\'s projection'} for this week, scored under your league's rules">Proj</th>
        <th class="pl-c-num" title="His projection minus what the slot he would fill is projected to score now">vs slot</th>
        <th>Would replace</th>
        <th>Game</th>
        <th title="${esc(rec.ruleText())}">vs proj this season</th>
      </tr></thead>
      <tbody>${res.list.map((x) => `<tr>
        <td class="pl-c-name">${esc(x.name)}${x.injury ? ` <span class="st-tag">${esc(x.injury)}</span>` : ''}</td>
        <td>${esc(x.pos)}</td>
        <td class="pl-c-num">${n1(x.proj)}</td>
        <td class="pl-c-num${x.gain > 0 ? ' st-up' : ''}">${signed(x.gain)}</td>
        <td>${esc(slotName(x.target))} ${slotRec(x.target)}</td>
        <td>${esc(x.team || '')} v ${esc(x.opp)}</td>
        <td>${rec.badge(x.pid, { compact: true }) || '<span class="pl-sub">·</span>'}</td>
      </tr>`).join('')}</tbody>
    </table>`;
  }

  const c = res.counts;
  const left = [
    c.out && `${c.out} tagged out`,
    c.noGame && `${c.noGame} with no game`,
    c.started && `${c.started} already kicked off`,
    c.noSlot && `${c.noSlot} with no open slot`,
  ].filter(Boolean);
  if (meta) {
    meta.textContent = [
      warning(['tags', 'slate', 'rosters']),
      `Week ${pr.week ?? projWeek()}: ${mx?.on ? 'our projections and Sleeper\'s' : 'Sleeper\'s projections'} under ${season.usingLeagueRules() ? 'your league’s rules' : 'full-PPR defaults'}`,
      `${res.total ?? 0} free agent${res.total === 1 ? '' : 's'} could fill an open slot${res.total > res.list.length ? `, top ${res.list.length} shown` : ''}`,
      left.length ? `left out: ${left.join(', ')}` : null,
      mix.line(mx) || null,
      'the projection already prices in the opponent',
      rec.status().loaded ? 'vs proj: his season average minus Sleeper\'s projection, and games he beat it' : 'season records vs projection loading',
    ].filter(Boolean).join(' · ');
  }
}
