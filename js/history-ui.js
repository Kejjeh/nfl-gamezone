// The History tab in the stats panel: all-time records, head-to-head and
// champions for the connected league, from every finished season reachable
// through previous_league_id. The logic is js/history.js; this file only
// loads, caches and draws.
//
// Loaded on first open of the tab, never at boot: the live feed does not need
// it, and the first walk downloads about 44 KB gzipped per finished season
// (measured over 20 seasons). Each finished season is then kept in
// localStorage, reduced to about 11 KB, for a year - a finished season never
// changes, so a second open costs no request at all.
import { state } from './state.js';
import { SLEEPER } from './config.js';
import * as store from './store.js';
import { loadHistory, aggregate, winPct } from './history.js';

const KEEP = 365 * 864e5;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// One load per league. `forLeague` guards against a league switch landing
// while an older walk is still in flight.
const hist = { forLeague: null, loading: false, seasons: null, problems: [], error: null, sub: 'records' };

async function get(path) {
  const res = await fetch(`${SLEEPER}${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const cache = { get: (k) => store.get(k), set: (k, v) => store.set(k, v, KEEP) };

function load(rerender) {
  const league = state.sleeper.league;
  const id = state.sleeper.leagueId;
  Object.assign(hist, { forLeague: id, loading: true, seasons: null, problems: [], error: null });
  // Between the season's end and the league's renewal the connected league
  // is itself the newest finished season, so it starts the walk.
  const start = league?.status === 'complete' ? id : league?.previous_league_id;
  loadHistory(start, { get, cache })
    .then(({ seasons, problems }) => {
      if (hist.forLeague !== id) return;
      hist.seasons = seasons;
      hist.problems = problems;
    })
    .catch((e) => {
      if (hist.forLeague !== id) return;
      console.error('[history]', e);
      hist.error = e.message;
    })
    .finally(() => {
      if (hist.forLeague !== id) return;
      hist.loading = false;
      rerender();
    });
}

export function setSub(sub) { hist.sub = sub; }

// The finished seasons for the connected league, for the recap's history
// notes. Starts the same walk the History tab does (and shares its cache);
// `seasons` is null until it lands.
export function seasonsFor(rerender) {
  if (!state.sleeper.leagueId) return { loading: false, seasons: null, error: 'no league' };
  if (hist.forLeague !== state.sleeper.leagueId) load(rerender);
  return { loading: hist.loading, seasons: hist.seasons, error: hist.error };
}

// Forget the last walk, so the next render starts another. Finished seasons
// that loaded cleanly come back from the cache; only what failed is refetched.
export function retry() { hist.forLeague = null; }

export function render(rerender) {
  if (!state.sleeper.leagueId) return `<div class="panel-empty">Connect a league to see its history.</div>`;
  if (hist.forLeague !== state.sleeper.leagueId) load(rerender);
  if (hist.loading) return `<div class="panel-empty">Loading past seasons…</div>`;
  const retryBtn = `<button type="button" class="chip" data-histretry>Retry</button>`;
  if (hist.error) return `<div class="panel-empty">League history failed to load.<br>${esc(hist.error)}<br>${retryBtn}</div>`;

  // Aggregated here rather than when the walk finished: the current owners
  // decide who has "left", and on a league switch the rosters can arrive
  // after a walk served entirely from the cache.
  const owners = new Set(), coOwners = new Set();
  for (const r of state.sleeper.rosters || []) {
    if (r.owner_id) owners.add(r.owner_id);
    for (const c of r.co_owners || []) coOwners.add(c);
  }
  const d = aggregate(hist.seasons || [], { owners, coOwners, users: state.sleeper.usersById });
  const failed = hist.problems.some((p) => /failed to load/.test(p));
  const problems = hist.problems.length
    ? `<p class="ld-note">${hist.problems.map(esc).join('<br>')}${failed ? `<br>${retryBtn}` : ''}</p>` : '';
  if (!d.seasons) {
    return `<div class="panel-empty">No finished past seasons.<br>Sleeper links a league to last year's only once it has been renewed.</div>${problems}`;
  }

  const sub = hist.sub;
  const chips = [['records', 'Records'], ['h2h', 'Head-to-head'], ['champs', 'Champions']]
    .map(([k, label]) => `<button type="button" class="chip" data-histsub="${k}" aria-pressed="${k === sub}">${label}</button>`)
    .join('');

  const body = sub === 'h2h' ? h2hGrid(d) : sub === 'champs' ? champions(d) : records(d);
  const notes = d.notes.length ? `<p class="ld-note">${d.notes.map(esc).join('<br>')}</p>` : '';
  const scope = `<p class="ld-note">${d.seasons} finished season${d.seasons === 1 ? '' : 's'}, ${d.gamesCounted} games. The season in progress is not counted.</p>`;
  return `<div class="ld-chips">${chips}</div>${body}${scope}${notes}${problems}`;
}

function who(m) {
  const tag = m.orphan ? ' <span class="hs-tag">no owner</span>' : m.left ? ' <span class="hs-tag">left</span>' : '';
  const mine = m.key === state.sleeper.userId ? ' hs-me' : '';
  return `<td class="nm${mine}" title="${esc(m.teams.join(' / '))}">${esc(m.name)}${tag}</td>`;
}

function records(d) {
  const rows = d.managers.map((m) => `<tr>
      ${who(m)}
      <td>${m.seasons}</td>
      <td>${m.wins}-${m.losses}${m.ties ? `-${m.ties}` : ''}</td>
      <td>${winPct(m).toFixed(3).replace(/^0/, '')}</td>
      <td>${m.pf.toFixed(1)}</td>
      <td class="fp">${m.titles || ''}</td>
    </tr>`).join('');
  return `<div class="bx-cat hs-scroll"><table class="bx-table">
    <thead><tr><th class="nm">Manager</th><th title="Seasons">YRS</th><th>W-L</th><th>PCT</th><th title="Regular-season points for">PF</th><th title="Titles">TITLES</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="ld-note">Wins, losses and points are Sleeper's regular-season standings. Managers are matched across seasons by Sleeper account, so a renamed team stays with its manager.</p>`;
}

function h2hGrid(d) {
  const ms = d.managers;
  const head = ms.map((m, i) => `<th title="${esc(m.name)}">${i + 1}</th>`).join('');
  const rows = ms.map((a, i) => {
    const cells = ms.map((b) => {
      if (a.key === b.key) return '<td class="hs-self">–</td>';
      const c = d.h2h.get(a.key)?.get(b.key);
      if (!c) return '<td class="hs-none">·</td>';
      const cls = c.w > c.l ? 'hs-up' : c.w < c.l ? 'hs-down' : '';
      const tip = `${a.name} vs ${b.name}: ${c.w}-${c.l}${c.t ? `-${c.t}` : ''}, ${c.pf.toFixed(1)} to ${c.pa.toFixed(1)}${c.playoff ? `, ${c.playoff} in the playoffs` : ''}`;
      return `<td class="${cls}" title="${esc(tip)}">${c.w}-${c.l}${c.t ? `-${c.t}` : ''}</td>`;
    }).join('');
    return `<tr><td class="hs-n">${i + 1}</td>${who(ms[i])}${cells}</tr>`;
  }).join('');
  return `<div class="bx-cat hs-scroll"><table class="bx-table hs-grid">
    <thead><tr><th></th><th class="nm">Row vs column</th>${head}</tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="ld-note">Every regular-season game and every winners-bracket game, from Sleeper's weekly matchup scores. On a desktop, hover a cell for the points.</p>`;
}

function champions(d) {
  const rows = d.champions.map((c) => `<tr>
      <td>${esc(c.season)}</td>
      <td class="nm" title="${esc(c.championTeam || '')}">${c.champion ? esc(c.champion) : '<span class="hs-tag">unknown</span>'}</td>
      <td class="nm" title="${esc(c.runnerUpTeam || '')}">${c.runnerUp ? esc(c.runnerUp) : '–'}</td>
    </tr>`).join('');
  return `<div class="bx-cat"><table class="bx-table">
    <thead><tr><th>YEAR</th><th class="nm">Champion</th><th class="nm">Runner-up</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
