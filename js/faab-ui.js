// The FAAB mode of the Players view: what this league has actually paid on
// waivers, by position, the most recent winning claims, and what every team
// has left. Data only - there is no suggested bid, because the bid is the
// manager's decision. The logic is faab.js; this file fetches, caches and
// draws.
//
// Its data path is the league's own transactions, one call per week
// (/league/<id>/transactions/<week>, CORS *, a few KB gzipped,
// s-maxage=300). A finished week is cached slimmed for a week; the current
// transaction week for ten minutes, because claims are still being processed.
import { state } from './state.js';
import { SLEEPER, SEASON } from './config.js';
import * as store from './store.js';
import * as season from './season.js';
import * as sleeper from './sleeper.js';
import {
  waiverMode, slimClaims, winningClaims, bidsByPosition, budgets,
} from './faab.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const RECENT = 25;

// { key, loadingKey, claims, error, weeks } - key is league:week, so a new
// league or a new transaction week refetches; a load that lands after a
// league switch is discarded.
const load = { key: null, loadingKey: null, claims: null, error: null, weeks: 0, at: 0 };

// A load is re-read after ten minutes (claims are processed during the
// current week, and the budgets beside them come from rosters refreshed
// every ten), and a failed one after a minute rather than never.
const FRESH_MS = 6e5;
const RETRY_MS = 6e4;

export const cacheKey = (leagueId, week) => `faab:${SEASON}:${leagueId}:${week}`;

async function weekClaims(leagueId, week, current) {
  const key = cacheKey(leagueId, week);
  const cached = store.get(key);
  if (cached) return cached;
  const res = await fetch(`${SLEEPER}/league/${leagueId}/transactions/${week}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Sleeper HTTP ${res.status} for week ${week} transactions`);
  const claims = slimClaims(await res.json(), week);   // throws on a moved shape
  store.set(key, claims, week < current ? 7 * 864e5 : 6e5);
  return claims;
}

let noWeekAt = 0;
async function ensure(leagueId) {
  // render() calls this every time, so a failure waits before it asks again.
  if (Date.now() - noWeekAt < RETRY_MS) return;
  let week;
  try { week = Math.min((await season.nflWeeks()).week, season.LAST_WEEK); }
  catch (e) {
    noWeekAt = Date.now();
    load.error = e.message || String(e);
    render();
    return;
  }
  const want = `${leagueId}:${week}`;
  if (load.loadingKey === want) return;
  if (load.key === want && Date.now() - load.at < (load.error ? RETRY_MS : FRESH_MS)) return;
  load.loadingKey = want;
  load.error = null;
  render();
  try {
    const all = [];
    for (let w = 1; w <= week; w += 1) all.push(...await weekClaims(leagueId, w, week));
    if (load.loadingKey !== want) return;           // league switched mid-load
    load.claims = all;
    load.weeks = week;
    load.key = want;
    load.error = null;
    load.at = Date.now();
  } catch (e) {
    if (load.loadingKey !== want) return;
    console.error('[faab] transactions failed', e);
    load.error = e.message || String(e);
    load.key = want;
    load.claims = null;
    load.at = Date.now();
  } finally {
    if (load.loadingKey === want) load.loadingKey = null;
    render();
  }
}

function message(html) { return `<p class="pl-msg">${html}</p>`; }

const posOf = (pid) => (season.isTeamId(pid) ? 'DEF' : sleeper.playerPos(pid) || null);
const nameOf = (pid) => (season.isTeamId(pid) ? season.teamDefName(pid) : sleeper.playerName(pid) || `Player ${pid}`);
const money = (v) => (v == null ? '·' : `$${v}`);
const pctTxt = (v) => (v == null ? '' : ` <span class="cm-sub">${v}%</span>`);

export function render(host = $('#pl-tool')) {
  if (!host || state.players.mode !== 'faab') return;
  const meta = $('#pl-meta');
  if (meta) meta.textContent = '';
  const s = state.sleeper;
  if (!s.leagueId || !s.league || !s.rosters) {
    host.innerHTML = message('Connect a Sleeper league to see what it pays on waivers.');
    return;
  }
  const mode = waiverMode(s.league);
  if (mode === 'none') {
    host.innerHTML = message(`${esc(s.league.name || 'This league')} does not bid on waivers.
      <span class="pl-sub">Its waivers run on priority order, so there is no budget to spend.</span>`);
    return;
  }
  if (mode === 'unknown') {
    host.innerHTML = message(`This league’s waiver type (${esc(String(s.league.settings?.waiver_type))}) has not been measured, so it is not read as FAAB or as priority.`);
    return;
  }

  const want = `${s.leagueId}:`;
  if (!load.key?.startsWith(want)) {
    // Not loaded for this league: nothing old may show.
    ensure(s.leagueId);
    host.innerHTML = message(load.error && !load.loadingKey
      ? `Could not read this league’s transactions.<br><span class="pl-sub">${esc(load.error)}</span>`
      : 'Loading this league’s waiver claims…');
    return;
  }
  ensure(s.leagueId);                         // a new transaction week refetches
  if (load.error) {
    host.innerHTML = message(`Could not read this league’s transactions.<br><span class="pl-sub">${esc(load.error)}</span>`);
    return;
  }

  const budget = s.league.settings?.waiver_budget;
  const { wins, otherFailures } = winningClaims(load.claims);
  const p = state.players;
  const needle = (p.q || '').trim().toLowerCase();
  const posOk = (pos) => p.pos === 'all' || (p.pos === 'FLEX' ? ['RB', 'WR', 'TE'].includes(pos) : pos === p.pos);

  // Budgets: Sleeper's own `waiver_budget_used`, never rebuilt from bids.
  const left = budgets(s.league, s.rosters);
  const mine = left?.find((r) => r.roster === s.myRosterId);
  const budgetHtml = left ? `
    <h3 class="dvp-h">Budget left</h3>
    <p class="dvp-key">${mine ? `You have <strong>${money(mine.left)}</strong> of ${money(budget)}.` : `Each team started with ${money(budget)}.`}
      Sleeper’s own figure (budget minus what it has charged), so traded FAAB is in it.</p>
    <div class="dvp-scroll"><table class="pl-table fa-table">
      <thead><tr><th>Team</th><th class="pl-c-num">Left</th><th class="pl-c-num">Spent</th></tr></thead>
      <tbody>${left.map((r) => `<tr class="${r.roster === s.myRosterId ? 'po-mine' : ''}">
        <td class="pl-c-name po-team">${esc(r.roster === s.myRosterId ? 'You' : sleeper.rosterLabel(r.roster))}</td>
        <td class="pl-c-num">${money(r.left)}</td>
        <td class="pl-c-num">${money(r.used)}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : message('This league has no numeric waiver budget.');

  // Distribution: every winning bid, by position.
  const dist = bidsByPosition(wins, posOf, budget).filter((d) => posOk(d.pos));
  const distHtml = `
    <h3 class="dvp-h">Winning bids by position</h3>
    <p class="dvp-key">Every processed claim this season, weeks 1-${load.weeks}. Percent is of the ${money(budget)} starting budget.</p>
    ${dist.length ? `<div class="dvp-scroll"><table class="pl-table fa-table">
      <thead><tr><th>Pos</th><th class="pl-c-num">Claims</th><th class="pl-c-num">Median</th><th class="pl-c-num">75th</th><th class="pl-c-num">Max</th><th class="pl-c-num">At $0</th></tr></thead>
      <tbody>${dist.map((d) => `<tr>
        <td>${esc(d.pos)}</td>
        <td class="pl-c-num">${d.n}</td>
        <td class="pl-c-num">${money(d.median)}${pctTxt(d.medianPct)}</td>
        <td class="pl-c-num">${money(d.p75)}${pctTxt(d.p75Pct)}</td>
        <td class="pl-c-num">${money(d.max)}${pctTxt(d.maxPct)}</td>
        <td class="pl-c-num">${d.zero}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : message('No winning claims at this position yet.')}`;

  // Recent comparable adds: the newest winning claims at the chosen position.
  // The phone rule on .pl-table hides columns 6 and 8, so "Won by" is 6th.
  const recent = wins.filter((w) => posOk(posOf(w.pid) || '?')
    && (!needle || nameOf(w.pid).toLowerCase().includes(needle))).slice(0, RECENT);
  const recentHtml = `
    <h3 class="dvp-h">Most recent winning claims</h3>
    <p class="dvp-key">Rivals are other teams’ claims on the same player in the same run that were outbid.</p>
    ${recent.length ? `<div class="dvp-scroll"><table class="pl-table fa-table">
      <thead><tr><th>Wk</th><th>Player</th><th>Pos</th><th class="pl-c-num">Bid</th><th class="pl-c-num">Rivals</th><th>Won by</th><th class="pl-c-num">Next bid</th></tr></thead>
      <tbody>${recent.map((w) => `<tr class="${w.roster === s.myRosterId ? 'po-mine' : ''}">
        <td>${w.week}</td>
        <td class="pl-c-name">${esc(nameOf(w.pid))}</td>
        <td>${esc(posOf(w.pid) || '?')}</td>
        <td class="pl-c-num">${money(w.bid)}</td>
        <td class="pl-c-num">${w.rivals}</td>
        <td>${esc(w.roster === s.myRosterId ? 'You' : sleeper.rosterLabel(w.roster))}</td>
        <td class="pl-c-num">${w.nextBid == null ? '·' : money(w.nextBid)}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : message('No winning claims match.')}`;

  host.innerHTML = `<div class="pl-dvp">${budgetHtml}${distHtml}${recentHtml}</div>`;
  if (meta) {
    meta.textContent = [
      `${wins.length} winning claim${wins.length === 1 ? '' : 's'} in weeks 1-${load.weeks}`,
      otherFailures ? `${otherFailures} claim${otherFailures === 1 ? '' : 's'} failed for other reasons (full roster, budget, locked drop) and are not counted as rivals` : null,
      'what the league has paid, not a suggested bid: the bid is yours',
    ].filter(Boolean).join(' · ');
  }
}

// Whether what is loaded (or loading) belongs to this league.
export const isFor = (leagueId) => !!leagueId
  && [load.key, load.loadingKey].some((k) => k?.startsWith(`${leagueId}:`));

// A league switch: drop what was loaded for the old one.
export function reset() {
  load.key = null; load.loadingKey = null; load.claims = null; load.error = null; load.weeks = 0; load.at = 0;
}
