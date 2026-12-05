// The "Proj" arrangement of the Players view: how far Sleeper's pre-game
// projections were from what each player actually scored, week by week, under
// the league's own rules. The arithmetic is in projacc.js; this file fetches,
// caches and draws.
//
// Actuals are the season table's own weekly maps (state.season.weeks), so
// they are the numbers already checked 1390/1390 against Sleeper and cost no
// extra fetch. Projections are one request per finished week, ~236 KB gzipped
// each, fetched only when this mode is opened and then kept scored in
// localStorage, keyed by the rules they were scored under (the same rule as
// the season table's `wkpts` key).
import { SEASON } from './config.js';
import { state } from './state.js';
import * as store from './store.js';
import * as season from './season.js';
import * as sleeper from './sleeper.js';
import * as pa from './projacc.js';

const HOST = 'https://api.sleeper.app/projections/nfl';
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const PLAYER_CAP = 200;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : v.toFixed(1));
// Signed to one decimal, judged on the rounded value so -0.03 reads 0.0, not -0.0.
const signed = (v) => {
  if (v == null) return '·';
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}`;
};
const pct = (v) => (v == null ? '·' : `${Math.round(v * 100)}%`);

// Module-local rather than in state.js: nothing else reads it.
const st = {
  key: null,             // `${rulesTag}:${leagueId}:${weeks}` the data below is for
  loading: false,
  error: null,
  weeks: new Map(),      // week -> { proj: Map, vocab: string[] }
  failed: [],            // weeks whose projections did not load
  scoredUnder: null,     // rules tag the projections in `weeks` were scored under
  starters: null,        // Map week -> Set of every roster's starters
  mine: null,            // Map week -> Set of my starters
  pop: null,             // 'starters' | 'all'; null = starters when a league is connected
  sort: 'bias',
  dir: 'desc',
};

/* ---------------------------------------------------------------- loading */

// `set` and `tag` are captured together before any await, so a league that
// connects mid-fetch cannot store league-scored rows under the defaults key.
async function loadWeek(week, set, tag) {
  const key = `projacc:${SEASON}:${week}:${tag}`;
  const cached = store.get(key);
  if (cached) {
    return { proj: new Map(cached.p.map(([pid, proj, pos, name, team]) => [pid, { proj, pos, name, team }])), vocab: cached.v };
  }
  const qs = new URLSearchParams({ season_type: 'regular' });
  for (const pos of POSITIONS) qs.append('position[]', pos);
  const res = await fetch(`${HOST}/${SEASON}/${week}?${qs}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Sleeper projections HTTP ${res.status} for week ${week}`);
  const list = await res.json();
  const proj = pa.scoreWeek(list, set);
  if (!proj.size) throw new Error(`Sleeper has no projections for week ${week}`);
  const vocab = [...pa.vocabulary(list)];
  store.set(key, {
    p: [...proj].map(([pid, x]) => [pid, x.proj, x.pos, x.name, x.team]),
    v: vocab,
  }, 7 * 864e5);
  return { proj, vocab };
}

// One week's projections scored under the rules in force, through the same
// cache as this view - the recap's beat-and-miss item reads it.
export function projectionsFor(week) {
  return loadWeek(week, season.settings(), season.rulesTag());
}

// Every roster's starters for each finished week, from the league's own
// matchups. Empty slots are "0" in `starters` and are not players.
async function loadStarters(weeks) {
  const lid = state.sleeper.leagueId;
  if (!lid) return { all: null, mine: null };
  const all = new Map(), mine = new Map();
  for (const w of weeks) {
    try {
      const rows = await sleeper.getMatchups(lid, w);
      const a = new Set(), m = new Set();
      for (const r of rows || []) {
        for (const id of r.starters || []) {
          if (!id || String(id) === '0') continue;
          a.add(String(id));
          if (r.roster_id === state.sleeper.myRosterId) m.add(String(id));
        }
      }
      if (a.size) { all.set(w, a); mine.set(w, m); }
    } catch (e) {
      console.warn(`[projacc] matchups week ${w} failed`, e);
    }
  }
  return { all, mine };
}

// The weeks that are over, by the same rule the Bench and Luck tools use
// (season.completedWeeks): before Sleeper's transaction week as it stood when
// the season's files were READ, and no later than display_week. A map loaded
// on a Monday night has no row for the Monday-night players, whatever Sleeper
// says the week is now, and pairs() would read each of them as a zero.
function finishedWeeks() {
  const s = state.season;
  return season.completedWeeks({ through: s.through, nflWeek: s.nflWeek, weeks: s.weeks });
}

// Projections and actuals must be scored under one set of rules. The season
// maps carry the tag they were scored under; if the rules have moved since
// (a league connected while the season was loading), nothing is paired until
// the season is rescored.
const rulesAgree = () => state.season.rulesTag === season.rulesTag();

export async function ensure() {
  // A new key (rules, league or weeks changed) restarts the load; the old
  // loop sees st.key move and stops writing.
  if (!state.season.loaded || !rulesAgree()) return;
  const weeks = finishedWeeks();
  const set = season.settings();
  const tag = season.rulesTag();
  const key = `${tag}:${state.sleeper.leagueId || '-'}:${state.sleeper.myRosterId ?? '-'}:${weeks.join(',')}`;
  if (st.key === key) return;

  st.loading = true;
  st.error = null;
  st.key = key;
  st.weeks = new Map();
  st.failed = [];
  st.starters = null;          // never pair the old league's lineups with new weeks
  st.mine = null;
  st.scoredUnder = tag;
  draw();
  try {
    for (const w of weeks) {
      try { st.weeks.set(w, await loadWeek(w, set, tag)); }
      catch (e) { console.warn(`[projacc] week ${w} failed`, e); st.failed.push(w); }
      if (st.key !== key) return;            // rules or league changed mid-load
      draw();
    }
    const s = await loadStarters(weeks);
    if (st.key !== key) return;
    st.starters = s.all;
    st.mine = s.mine;
  } catch (e) {
    st.error = e.message || String(e);
  } finally {
    if (st.key === key) st.loading = false;
    draw();
  }
}

/* --------------------------------------------------------------- measures */

function compute() {
  const ordered = [...st.weeks.keys()].sort((a, b) => a - b);
  const input = ordered.map((w) => ({
    week: w, proj: st.weeks.get(w).proj, actual: state.season.weeks.get(w) || null,
  }));

  const { kept, withheld } = pa.withholdRevised(input);

  const havePop = st.starters && st.starters.size;
  const pop = st.pop || (havePop ? 'starters' : 'all');
  const main = pa.pairs(kept, pop === 'starters' && havePop ? { starters: st.starters } : {});
  const mine = havePop && st.mine?.size ? pa.pairs(kept, { starters: st.mine }) : null;
  const leagueStarters = havePop ? pa.pairs(kept, { starters: st.starters }) : null;

  const vocab = new Set();
  for (const w of ordered) for (const k of st.weeks.get(w).vocab) vocab.add(k);

  return {
    weeks: kept.map((w) => w.week), withheld, pop, havePop, main, mine, leagueStarters,
    unprojected: pa.unprojectedKeys(vocab, season.settings()),
  };
}

/* ------------------------------------------------------------------ draw */

let hostEl = null;
function draw() { if (hostEl && state.players.mode === 'proj') render(hostEl); }

const PLAYER_COLS = [
  // Columns 6 and 8 are hidden on a phone by the shared `.pl-table` rule in
  // app.css, so the two least needed (projected and actual per game) sit there.
  { key: 'name',   label: 'Player' },
  { key: null,     label: 'Pos' },
  { key: 'games',  label: 'G',      num: true },
  { key: 'bias',   label: 'Bias',   num: true },
  { key: 'mae',    label: 'MAE',    num: true },
  { key: 'proj',   label: 'Proj/g', num: true },
  { key: 'beat',   label: 'Beat',   num: true },
  { key: 'actual', label: 'Pts/g',  num: true },
];

function headCells() {
  return PLAYER_COLS.map((c) => {
    const cls = c.num ? 'pl-c-num num' : (c.key === 'name' ? 'pl-c-name' : 'pl-c-pos');
    if (!c.key) return `<th class="${cls}">${c.label}</th>`;
    const on = c.key === st.sort;
    const aria = on ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return `<th class="${cls} pl-sort${on ? ' is-on' : ''}" aria-sort="${aria}">
      <button type="button" data-pa-sort="${c.key}">${c.label}<span class="pl-arrow" aria-hidden="true">${
        on ? (st.dir === 'asc' ? '▴' : '▾') : ''}</span></button></th>`;
  }).join('');
}

function posTable(list) {
  const rows = pa.byPosition(list);
  if (!rows.length) return '';
  return `<table class="pl-table pa-table">
    <thead><tr><th>Pos</th><th class="pl-c-num">N</th><th class="pl-c-num">Bias</th>
      <th class="pl-c-num">MAE</th><th class="pl-c-num">Beat</th><th class="pl-c-num">Proj</th>
      <th class="pl-c-num">Pts</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td><span class="pl-pos">${r.pos}</span></td>
      <td class="pl-c-num num">${r.n}</td>
      <td class="pl-c-num num pl-pts">${signed(r.bias)}</td>
      <td class="pl-c-num num">${n1(r.mae)}</td>
      <td class="pl-c-num num">${pct(r.beatShare)}</td>
      <td class="pl-c-num num">${n1(r.proj)}</td>
      <td class="pl-c-num num">${n1(r.actual)}</td>
    </tr>`).join('')}</tbody></table>`;
}

function playerTable(list) {
  const minGames = state.players.minGames;
  // Position chips and search filter this list the same way they filter the
  // season table, applied to the pairs first so the "left out" count is of
  // the players being looked at. Ownership is not offered: accuracy is not a
  // roster fact.
  const pairsShown = season.filterRows(list, { pos: state.players.pos, own: 'all', q: state.players.q });
  const { rows: filtered, tooFew } = pa.byPlayer(pairsShown, minGames);
  const sorted = pa.sortPlayers(filtered, st.sort, st.dir);

  const mineIds = new Set();
  for (const set of st.mine?.values() || []) for (const id of set) mineIds.add(id);

  const bodyRows = sorted.length
    ? sorted.slice(0, PLAYER_CAP).map((r) => `<tr${mineIds.has(r.pid) ? ' class="is-mine"' : ''}>
        <td class="pl-c-name">${esc(r.name)}
          <span class="pl-c-team">${esc(r.team)}</span></td>
        <td class="pl-c-pos"><span class="pl-pos">${r.pos}</span></td>
        <td class="pl-c-num num">${r.games}</td>
        <td class="pl-c-num num pl-pts">${signed(r.bias)}</td>
        <td class="pl-c-num num">${n1(r.mae)}</td>
        <td class="pl-c-num num">${n1(r.proj)}</td>
        <td class="pl-c-num num">${pct(r.beatShare)}</td>
        <td class="pl-c-num num">${n1(r.actual)}</td>
      </tr>`).join('')
    : `<tr><td colspan="${PLAYER_COLS.length}" class="pl-none">No players match those filters.</td></tr>`;

  const note = [
    `${filtered.length} player${filtered.length === 1 ? '' : 's'} with at least ${minGames} game${minGames === 1 ? '' : 's'}`,
    tooFew ? `${tooFew} with fewer left out` : '',
    filtered.length > PLAYER_CAP ? `top ${PLAYER_CAP} shown` : '',
  ].filter(Boolean).join(' · ');

  return `<p class="pa-note">${note}</p>
    <table class="pl-table pa-table"><thead><tr>${headCells()}</tr></thead><tbody>${bodyRows}</tbody></table>`;
}

function beatLine(label, r) {
  const s = pa.summarize(r.list);
  if (!s.n) return '';
  return `<div class="pa-stat"><span class="pa-k">${label}</span>
    <span class="pa-v num">${pct(s.beatShare)}</span>
    <span class="pa-s">beat their projection · ${s.beat} of ${s.n} · bias ${signed(s.bias)}</span></div>`;
}

export function render(host) {
  hostEl = host;
  if (!host) return;
  const meta = document.querySelector('#pl-meta');

  if (!state.season.loaded) return;          // players.js shows the season's own loading state
  // Fail closed on mixed rules: projections scored one way against actuals
  // scored another would read as a bias that is really a scoring difference.
  if (!rulesAgree() || (st.scoredUnder && st.scoredUnder !== state.season.rulesTag)) {
    host.innerHTML = `<p class="pl-msg">Rescoring under the league's rules…
      <span class="pl-sub">The season was scored before the league's rules arrived.</span></p>`;
    if (meta) meta.textContent = '';
    return;
  }
  if (st.error) {
    host.innerHTML = `<p class="pl-msg">Could not load projections.<br><span class="pl-sub">${esc(st.error)}</span></p>`;
    return;
  }
  if (!st.weeks.size) {
    host.innerHTML = st.loading
      ? `<p class="pl-msg">Loading projections…<span class="pl-sub">one file per finished week</span></p>`
      : `<p class="pl-msg">No finished week to compare yet.${st.failed.length
        ? `<span class="pl-sub">Projections failed for week ${st.failed.join(', ')}.</span>
           <button type="button" class="pa-retry" data-pa-retry>Retry</button>` : ''}</p>`;
    if (meta) meta.textContent = '';
    return;
  }

  const c = compute();
  if (!c.weeks.length) {
    host.innerHTML = `<p class="pl-msg">Not shown: every week's projections sit on top of its results.
      <span class="pl-sub">Sleeper looks to have revised them after the games (weeks ${c.withheld.join(', ')}),
      so comparing them would measure nothing.</span></p>`;
    if (meta) meta.textContent = '';
    return;
  }

  const popChips = `<div class="pl-chips pa-pop" role="group" aria-label="Population">
      <button type="button" data-pa-pop="starters" aria-pressed="${c.pop === 'starters'}"${c.havePop ? '' : ' disabled'}>League starters</button>
      <button type="button" data-pa-pop="all" aria-pressed="${c.pop === 'all'}">Everyone ≥${pa.MIN_PROJ} pt</button>
    </div>`;

  const warn = [];
  if (c.withheld.length) {
    warn.push(`Week ${c.withheld.join(', ')} withheld: its projections sit within ${pa.REVISED_MAE} point of the results on average, which only a revised projection does.`);
  }
  if (st.failed.length) warn.push(`Projections failed to load for week ${st.failed.join(', ')}; ${st.failed.length === 1 ? 'it is' : 'they are'} left out.`);
  const retry = st.failed.length && !st.loading
    ? `<button type="button" class="pa-retry" data-pa-retry>Retry week ${st.failed.join(', ')}</button>` : '';
  if (c.main.skipped.length) warn.push(`No stats or no lineups for week ${c.main.skipped.join(', ')}; left out.`);
  if (c.unprojected.length) {
    warn.push(`Sleeper projects none of ${c.unprojected.join(', ')}, which this league scores, so positions that earn them read low by construction.`);
  }
  if (c.pop === 'starters' && c.main.unprojected) {
    warn.push(`${c.main.unprojected} starter-week${c.main.unprojected === 1 ? '' : 's'} had no projection row and ${c.main.unprojected === 1 ? 'is' : 'are'} not counted.`);
  }

  host.innerHTML = `<div class="pa">
    <div class="pa-top">
      ${popChips}
      ${c.leagueStarters ? beatLine('League starters', c.leagueStarters) : ''}
      ${c.mine ? beatLine('Your starters', c.mine) : ''}
    </div>
    ${warn.length ? `<ul class="pa-warn">${warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}${retry}
    <h3 class="pa-h">By position</h3>
    ${posTable(c.main.list)}
    <h3 class="pa-h">By player</h3>
    ${playerTable(c.main.list)}
  </div>`;

  if (meta) {
    meta.textContent = [
      `Weeks ${c.weeks[0]}–${c.weeks[c.weeks.length - 1]}`,
      `${c.main.list.length} player-weeks`,
      'bias = actual − projected, + means Sleeper projected too low',
      season.usingLeagueRules()
        ? `${state.sleeper.league?.name || 'your league'} scoring`
        : 'full-PPR defaults — connect Sleeper for your own scoring and starters',
      st.loading ? 'loading…' : '',
    ].filter(Boolean).join(' · ');
  }
}

/* ---------------------------------------------------------------- events */

// Returns true when it handled the click, so players.js can stop there.
export function onClick(e) {
  if (e.target.closest('[data-pa-retry]')) { st.key = null; ensure(); return true; }
  const pop = e.target.closest('[data-pa-pop]');
  if (pop && !pop.disabled) { st.pop = pop.dataset.paPop; draw(); return true; }
  const sort = e.target.closest('[data-pa-sort]');
  if (sort) {
    const key = sort.dataset.paSort;
    if (st.sort === key) st.dir = st.dir === 'desc' ? 'asc' : 'desc';
    else { st.sort = key; st.dir = key === 'name' ? 'asc' : 'desc'; }
    draw();
    return true;
  }
  return false;
}
