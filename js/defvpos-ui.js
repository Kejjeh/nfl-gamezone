// The Defences mode of the Players view: points allowed by position for every
// NFL team, and the user's roster against its fantasy playoff weeks. The pure
// logic is defvpos.js; this file fetches, caches and draws.
//
// Its own data path, not season.js's: the v1 weekly files season.js reads say
// nothing about who a player was playing (see defvpos.js for the measurement),
// so this reads the non-v1 rows that do. Both are scored with the same
// season.scoreWith() under the same season.settings() - the league's own
// rules, unmerged - and keyed on the same season.rulesTag().
import { SEASON, LS_PREFIX } from './config.js';
import * as store from './store.js';
import { state } from './state.js';
import * as season from './season.js';
import * as dvp from './defvpos.js';

const HOST = 'https://api.sleeper.app';
// The position filter is honoured (measured: week 11, 227 KB -> 87 KB
// gzipped, the same 623 fantasy rows). It matches fantasy_positions, so a few
// FB and two-way DB rows still arrive; reduceWeek() counts them.
const POS_QUERY = dvp.POSITIONS.map((p) => `position[]=${p}`).join('&');

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : v.toFixed(1));

// Module-local rather than in state.js: nothing outside this view reads it,
// and state.js is a file several open branches edit.
const dv = {
  loading: false, loaded: false, error: null,
  tag: null, through: 0, got: 0, total: 0, at: 0,
  weeks: new Map(), schedule: null,
  sort: 'team',
};

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Sleeper HTTP ${res.status} for ${url.replace(HOST, '')}`);
  return res.json();
}

// ~3 KB, and it moves only when the league reschedules a game.
async function loadSchedule() {
  const key = `dvpsched:${SEASON}`;
  const cached = store.get(key);
  if (cached) return cached;
  const games = await getJson(`${HOST}/schedule/nfl/regular/${SEASON}`);
  if (!Array.isArray(games) || !games.length) throw new Error('Sleeper returned an empty schedule');
  store.set(key, games, 6 * 36e5);
  return games;
}

// Stored reduced and already scored, so the key carries the rules tag for the
// same reason season.js's does. The current week is still moving; a finished
// one is kept for a week.
//
// The row shape gained the player id and a played flag (adjustAllowed), so
// the stored form is versioned: `v2.` in front of the rules tag. Bump it if
// reduceWeek() changes shape again, or old rows are read in the new one.
const ROWS_V = 'v2';
async function loadWeek(w, current, tag, set) {
  const key = `dvpwk:${SEASON}:${w}:${ROWS_V}.${tag}`;
  const cached = store.get(key);
  if (cached) return cached;
  const raw = await getJson(`${HOST}/stats/nfl/${SEASON}/${w}?season_type=regular&${POS_QUERY}`);
  const out = dvp.reduceWeek(raw, set);
  store.set(key, out, w < current ? 7 * 864e5 : 12e4);
  return out;
}

// How long a loaded set is trusted before the next render refreshes it in the
// background. Finished weeks come back from localStorage; only the current
// week (stored for two minutes) refetches, so a game going final reaches the
// tables without a page reload.
const REFRESH_MS = 12e4;

export async function ensureLoaded({ force = false } = {}) {
  if (dv.loading) return;
  // The rules and their tag are read once, together. Reading settings() per
  // week would let a league connecting mid-load score later weeks under new
  // rules and store them under the old tag.
  const tag = season.rulesTag();
  const set = season.settings();
  const same = dv.loaded && dv.tag === tag;
  if (same && !force && Date.now() - dv.at < REFRESH_MS) return;

  // A refresh under the same rules keeps the tables on screen while it runs.
  // A rules change does not: those numbers are now wrong.
  dv.loading = true;
  dv.error = null;
  if (!same) { dv.loaded = false; dv.got = 0; dv.total = 0; }
  render();

  const weeks = new Map();
  try {
    const { display } = await season.nflWeeks();
    dv.total = display;
    const schedule = dvp.scheduleIndex(await loadSchedule());
    for (let w = 1; w <= display; w += 1) {
      try {
        weeks.set(w, await loadWeek(w, display, tag, set));
      } catch (e) {
        // A missing week costs that week, and buildAllowed() lists it.
        console.warn(`[defvpos] week ${w} failed`, e);
      }
      dv.got = w;
      if (!same) render();
    }
    Object.assign(dv, { weeks, schedule, through: display, tag, loaded: true, at: Date.now() });
    pruneCache(`${ROWS_V}.${tag}`);
  } catch (e) {
    console.error('[defvpos] load failed', e);
    dv.error = e.message || String(e);
    dv.at = Date.now();          // a failed refresh waits as long as a good one
  } finally {
    dv.loading = false;
    render();
  }
}

// Weeks stored under rules no longer in force. The tag already stops them
// being read; this stops them piling up in localStorage (~15 KB a week per
// rule set tried).
function pruneCache(keepTag) {
  try {
    const stale = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${LS_PREFIX}dvpwk:`) && !k.endsWith(`:${keepTag}`)) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
  } catch (e) {
    console.warn('[defvpos] cache prune failed', e);
  }
}

/* ------------------------------------------------------------ drawing */

// A rank's tint, by thirds of however many teams are ranked: the same cut the
// playoff rating uses, so a green cell and an "easy" chip mean the same thing.
function tier(rank, ranked) {
  if (rank == null || !ranked) return '';
  const r = dvp.rate(rank, ranked);
  return r === 'easy' ? ' dvp-easy' : r === 'hard' ? ' dvp-hard' : '';
}

const ord = (n) => {
  if (n == null) return '·';
  const t = n % 100;
  const s = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${s}`;
};

// Signed to one decimal; anything that rounds to 0.0 reads 0.0, never -0.0.
const signed = (v) => {
  if (v == null) return '·';
  const t = Math.abs(v).toFixed(1);
  return t === '0.0' ? '0.0' : `${v > 0 ? '+' : '−'}${t}`;
};

function rankedCount(teams) {
  const out = {};
  for (const p of dvp.POSITIONS) out[p] = [...teams.values()].filter((e) => e.pos[p].rank != null).length;
  return out;
}

function slateHtml(allowed, ranked) {
  const s = state.sleeper;
  const roster = (s.rosters || []).find((r) => r.roster_id === s.myRosterId);
  const { weeks, fromLeague, twoWeekRounds } = dvp.playoffWeeks(s.league);
  const wkNote = (fromLeague ? '' : ' · league sets no playoff start, assumed week 15')
    + (twoWeekRounds ? ' · this league plays two-week rounds, which this does not model' : '');

  if (!roster) {
    return `<p class="pl-msg">Connect Sleeper to see your roster's playoff schedule.
      <span class="pl-sub">Points allowed by position, below, needs no league.</span></p>`;
  }

  const slate = dvp.playoffSlate({
    ids: roster.players || [], players: s.players, schedule: dv.schedule, allowed, weeks,
  });
  const order = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
  slate.sort((a, b) => (order.indexOf(a.pos) + 1 || 99) - (order.indexOf(b.pos) + 1 || 99)
    || (b.avgRank ?? -1) - (a.avgRank ?? -1));

  const cell = (e, w) => {
    if (w.bye) return `<td class="dvp-bye">BYE</td>`;
    if (w.unknown) return `<td class="dvp-none">?</td>`;
    return `<td class="dvp-wk${tier(w.rank, ranked[e.pos])}">${w.home ? 'vs' : '@'} ${esc(w.opp)}
        <span class="dvp-rk">${e.unranked ? '' : ord(w.rank)}</span></td>`;
  };

  const sub = (e) => {
    if (e.unknownPlayer) return s.players ? "not in Sleeper's active-player list" : 'player list still loading';
    if (e.noTeam) return 'not on an NFL team';
    if (e.unknownTeam) return `${e.team}: not on the schedule`;
    if (e.unranked) return `${e.pos} · not ranked here`;
    if (e.played < weeks.length && e.rating) return `rated on ${e.played} game${e.played === 1 ? '' : 's'}`;
    return '';
  };

  const rows = slate.map((e) => `<tr>
      <td class="pl-c-name">${esc(e.name || `id ${e.id}`)}
        ${sub(e) ? `<span class="dvp-note">${esc(sub(e))}</span>` : ''}</td>
      <td class="pl-c-pos"><span class="pl-pos">${esc(e.pos || '?')}</span></td>
      <td class="pl-c-team">${esc(e.team || '—')}</td>
      ${e.weeks.map((w) => cell(e, w)).join('')}
      <td class="pl-c-num num">${e.avgRank == null ? '·' : e.avgRank.toFixed(1)}</td>
      <td>${e.rating ? `<span class="dvp-rate dvp-${e.rating}">${e.rating}</span>` : '<span class="dvp-none">—</span>'}</td>
    </tr>`).join('');

  return `<h3 class="dvp-h">My playoff schedule · weeks ${weeks[0]}–${weeks[weeks.length - 1]}${esc(wkNote)}</h3>
    <p class="dvp-key">Rank of each opponent against that position, adjusted for the players it has
      faced: 1st allows the fewest points above what those players usually score (hardest), 32nd the
      most (easiest). Rating is the average rank over the non-bye weeks, in thirds. A position where
      no defence measurably differs is not ranked.</p>
    <div class="dvp-scroll"><table class="pl-table dvp-table">
      <thead><tr><th>Player</th><th>Pos</th><th>Team</th>
        ${weeks.map((w) => `<th>Wk ${w}</th>`).join('')}
        <th class="pl-c-num">Avg rank</th><th>Rating</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="${5 + weeks.length}" class="pl-none">No players on this roster.</td></tr>`}</tbody>
    </table></div>`;
}

function allowedHtml(allowed, ranked, adj) {
  const q = (state.players.q || '').trim().toUpperCase();
  let list = [...allowed.teams.values()];
  if (q) list = list.filter((e) => e.team.includes(q));
  if (dv.sort === 'team') list.sort((a, b) => a.team.localeCompare(b.team));
  else list.sort((a, b) => (b.pos[dv.sort].value ?? -Infinity) - (a.pos[dv.sort].value ?? -Infinity));

  const th = (key, label, num = true) => {
    const on = dv.sort === key;
    return `<th class="pl-sort${num ? ' pl-c-num' : ''}${on ? ' is-on' : ''}" aria-sort="${on ? (key === 'team' ? 'ascending' : 'descending') : 'none'}">
      <button type="button" data-dvsort="${key}">${label}<span class="pl-arrow" aria-hidden="true">${on ? (key === 'team' ? '▴' : '▾') : ''}</span></button></th>`;
  };

  const rows = list.map((e) => `<tr>
      <td class="pl-c-team dvp-team">${esc(e.team)}</td>
      <td class="pl-c-num num">${e.games}</td>
      ${dvp.POSITIONS.map((p) => `<td class="pl-c-num num${tier(e.pos[p].rank, ranked[p])}"
        title="${esc(`raw: ${n1(e.pos[p].avg)} a game, ${ord(e.pos[p].rawRank)}; ${signed(e.pos[p].excess)} above those players' other games before shrinking`)}">${signed(e.pos[p].value)}
        <span class="dvp-rk">${adj[p]?.signal ? ord(e.pos[p].rank) : ''}</span></td>`).join('')}
    </tr>`).join('');

  const flat = dvp.POSITIONS.filter((p) => !adj[p]?.signal);
  return `<h3 class="dvp-h">Points allowed by position · per game, above what those players usually score</h3>
    <p class="dvp-key">Each defence's points allowed minus what the same players scored in their other
      games, pulled toward the league average by how much of it is noise (hover a cell for the raw number).
      ${flat.length ? `No defence measurably differs at ${flat.join(', ')} so far: not ranked.` : ''}</p>
    <div class="dvp-scroll"><table class="pl-table dvp-table">
      <thead><tr>${th('team', 'Team', false)}<th class="pl-c-num" title="Games counted">G</th>
        ${dvp.POSITIONS.map((p) => th(p, p)).join('')}</tr></thead>
      <tbody>${rows || `<tr><td colspan="7" class="pl-none">No team matches that search.</td></tr>`}</tbody>
    </table></div>`;
}

// Everything that was not counted, said out loud. A defence whose week did
// not load would otherwise just look stingier.
function metaText(teams, counts) {
  const bits = [`Weeks 1–${dv.through}`];
  const counted = [...teams.values()].reduce((n, e) => n + e.games, 0) / 2;
  bits.push(`${counted} games counted`);
  if (counts.weeksMissing.length) bits.push(`week${counts.weeksMissing.length === 1 ? '' : 's'} ${counts.weeksMissing.join(', ')} failed to load and ${counts.weeksMissing.length === 1 ? 'is' : 'are'} left out`);
  if (counts.pending.length) bits.push(`not yet final: ${counts.pending.map((g) => `${g.away}@${g.home} wk ${g.week}`).join(', ')}`);
  if (counts.noRows.length) bits.push(`final but no stats yet: ${counts.noRows.map((g) => `${g.away}@${g.home} wk ${g.week}`).join(', ')}`);
  if (counts.unmatched) bits.push(`${counts.unmatched} row${counts.unmatched === 1 ? '' : 's'} whose opponent is not on the schedule, left out`);
  if (counts.noTeam) bits.push(`${counts.noTeam} row${counts.noTeam === 1 ? '' : 's'} with no opponent, left out`);
  if (counts.otherPos) bits.push(`${counts.otherPos} FB/other-position rows not counted`);
  bits.push(season.usingLeagueRules()
    ? `${state.sleeper.league?.name || 'your league'} scoring`
    : 'full-PPR defaults — connect Sleeper for your own scoring');
  return bits.join(' · ');
}

// Drawn into the player view's shared tool host, #pl-tool, as the other
// season tools are. The background load calls this with no host.
export function render(host = $('#pl-tool')) {
  if (!host || state.players.mode !== 'dvp') return;

  if (!dv.loaded || dv.tag !== season.rulesTag()) {
    if (dv.error && !dv.loading) {
      host.innerHTML = `<p class="pl-msg">Could not load points allowed.<br>
        <span class="pl-sub">${esc(dv.error)}</span>
        <button type="button" class="dvp-retry" data-dvpretry>Try again</button></p>`;
      $('#pl-meta').textContent = '';
      return;
    }
    if (!dv.loading) { ensureLoaded(); return; }   // it renders the progress
    host.innerHTML = `<p class="pl-msg">Loading who played whom…
      <span class="pl-sub">${dv.total ? `${dv.got} of ${dv.total} weeks` : 'one file per week'}</span></p>`;
    $('#pl-meta').textContent = '';
    return;
  }

  // Loaded and current rules, but maybe old: refresh behind the tables.
  if (!dv.loading && Date.now() - dv.at >= REFRESH_MS) { ensureLoaded(); return; }

  const allowed = dvp.buildAllowed({ weeks: dv.weeks, schedule: dv.schedule, through: dv.through });
  const adj = dvp.adjustAllowed({ teams: allowed.teams, weeks: dv.weeks, counts: allowed.counts });
  const ranked = rankedCount(allowed.teams);
  host.innerHTML = `<div class="pl-dvp">${slateHtml(allowed, ranked) + allowedHtml(allowed, ranked, adj)}</div>`;
  $('#pl-meta').textContent = metaText(allowed.teams, allowed.counts)
    + (dv.error ? ` · last refresh failed (${dv.error}); showing the previous load` : '');
}

// Called from the player view's own click handler, like projacc-view.js's.
// True when the click was this mode's, so the caller stops there.
export function onClick(e) {
  if (e.target.closest('[data-dvpretry]')) { ensureLoaded({ force: true }); return true; }
  const b = e.target.closest('[data-dvsort]');
  if (!b) return false;
  dv.sort = b.dataset.dvsort;
  render();
  return true;
}
