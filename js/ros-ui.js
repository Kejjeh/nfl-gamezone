// The ROS mode of the Players view: every player's rest-of-season value, the
// sum of Sleeper's own weekly projections from the first week that has not
// kicked off through the league's championship week, scored under the
// league's rules. The logic is ros.js; this file fetches the weeks and draws.
//
// Cost: one projections fetch per week left (~236 KB gzipped each, the same
// endpoint the header reads), kept in memory for six hours, plus Sleeper's
// NFL schedule (~3 KB, shared with the Defences view's cache). Fetched only
// when the mode is opened.
import { SEASON } from './config.js';
import { state } from './state.js';
import * as store from './store.js';
import * as season from './season.js';
import * as projections from './projections.js';
import { scheduleIndex } from './defvpos.js';
import { horizon, rosValues, sortRos, playoffCells } from './ros.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : v.toFixed(1));

const MAX_AGE = 6 * 36e5;
const LIMIT = 150;
const weeks = new Map();        // week -> { rows, at } | { error, at }
let schedule = null;            // scheduleIndex() result, or { error }
let loading = false;
let sortKey = 'pts';
// The playoff streamer grid: one column per fantasy playoff week instead of
// per game / games / notes. Filter to DEF, K or TE and free agents for the
// streamers it is meant for.
let byWeek = false;

// The first week none of whose games has kicked off: the NFL's week until its
// first kickoff (Thursday night), the next one after. Never the week the page
// happens to show: looking back at week 8 made Compare, the waiver alerts and
// trades count weeks already played as still to come. Sleeper's own week
// (season.js) says where the season is; ESPN's scoreboard only when no week is
// pinned. null when neither has said yet. A kickoff seen is remembered, since
// moving to another week clears the scoreboard.
const kickedOff = new Set();
export function fromWeek() {
  const nfl = Number(state.season.nflWeek) || 0;
  const cur = state.weekOverride ? nfl : Math.max(nfl, Number(state.week) || 0);
  if (!cur) return null;
  if (Number(state.week) === cur && [...state.games.values()].some((g) => g.state && g.state !== 'pre')) kickedOff.add(cur);
  return kickedOff.has(cur) ? cur + 1 : cur;
}

// The league's championship week is behind us, by Sleeper's own week.
export function leagueOver() {
  const h = state.sleeper.league ? horizon(state.sleeper.league, 1) : null;
  return !!h?.ok && Number(state.season.nflWeek) > h.champ;
}

async function loadSchedule() {
  const key = `dvpsched:${SEASON}`;
  const cached = store.get(key);
  if (cached) return cached;
  const res = await fetch(`https://api.sleeper.app/schedule/nfl/regular/${SEASON}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Sleeper schedule HTTP ${res.status}`);
  const games = await res.json();
  if (!Array.isArray(games) || !games.length) throw new Error('Sleeper returned an empty schedule');
  store.set(key, games, MAX_AGE);
  return games;
}

async function load(list) {
  if (loading) return;
  const fresh = (w) => weeks.has(w) && Date.now() - weeks.get(w).at < MAX_AGE;
  const need = list.filter((w) => !fresh(w));
  if (!need.length && schedule) return;
  loading = true;
  try {
    if (!schedule) {
      try { schedule = scheduleIndex(await loadSchedule()); }
      catch (err) { schedule = { error: err.message }; }
    }
    await Promise.all(need.map(async (w) => {
      try { weeks.set(w, { rows: await projections.fetchWeek(w), at: Date.now() }); }
      catch (err) { weeks.set(w, { error: err.message, at: Date.now() }); }
    }));
  } finally {
    loading = false;
    render();
    for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } }
  }
}

/* ---------- the same values, for Compare, waiver alerts and trades ---------- */

// Compare, the waiver alerts, Trade and the trade finder rank players on what
// they are projected to score from here, not on what they scored so far: in
// Kejjeh/gridiron's seven-season ROS backtest, season points per game was the
// weakest or near-weakest predictor of the rest of the season at every
// position (ROS_BACKTEST.md), and a three-game average is mostly touchdown
// luck. Per game, so a bye is not held against a player and a lineup's value
// stays a sum of slots, as it was with points per game.
const listeners = new Set();
export function onLoaded(fn) { listeners.add(fn); return () => listeners.delete(fn); }

let valuesMemo = null;

// { status: 'ready', perGame: Map(pid -> points per projected game), weeks }
// | { status: 'loading' } | { status: 'unavailable', reason }.
// 'unavailable' is final for these inputs (no league, the season is over, no
// week projected) and the callers fall back to season points per game, saying
// so; 'loading' starts the fetch, and the callers wait rather than rank on one
// basis and then another.
export function values({ fetch: go = true } = {}) {
  const s = state.sleeper;
  if (!s.leagueId || !s.league) return { status: 'unavailable', reason: 'no league connected' };
  const from = fromWeek();
  // Sleeper's week arrives with the season files; wait for it, not for ever.
  if (!from && !state.season.error) return { status: 'loading' };
  const h = horizon(s.league, from);
  if (!h.ok) return { status: 'unavailable', reason: h.reason };
  const pending = h.weeks.filter((w) => !weeks.has(w)).length;
  if (pending || !schedule) {
    if (go) load(h.weeks);
    return { status: 'loading' };
  }
  const got = h.weeks.filter((w) => weeks.get(w)?.rows);
  if (!got.length) return { status: 'unavailable', reason: `Sleeper has no projections for weeks ${h.weeks[0]}-${h.champ}` };
  const scoring = season.settings();
  const key = `${got.map((w) => `${w}@${weeks.get(w).at}`).join(',')}|${season.rulesTag()}|${schedule?.error ? '-' : 's'}`;
  if (valuesMemo?.key !== key) {
    const vals = rosValues({ weeks: got.map((w) => ({ week: w, rows: weeks.get(w).rows })), scoring,
      playoff: h.playoff, schedule: schedule?.error ? null : schedule });
    const perGame = new Map();
    // Points over the fantasy playoff weeks still to come, for the next-up
    // list (nextup-ui.js); only weeks of the horizon that were fetched.
    const playoff = new Map();
    for (const v of vals.values()) { perGame.set(v.pid, v.perGame); playoff.set(v.pid, v.playoffPts); }
    const playoffWeeks = h.playoff.filter((w) => got.includes(w));
    valuesMemo = { key, value: { status: 'ready', perGame, playoff, playoffWeeks, weeks: got, champ: h.champ, stamp: key } };
  }
  return valuesMemo.value;
}

// The same weeks as they were fetched, one by one, for the view that compares
// week by week (adds-ui.js). `from` is the first week not yet kicked off and
// `champ` the championship week; past the championship's first kickoff `weeks`
// is empty and the week in play is the caller's to read.
// { status: 'ready', from, champ, playoff, weeks: [{ week, rows, error, at }],
//   schedule } | { status: 'loading' } | { status: 'unavailable', reason }
export function weekly({ fetch: go = true } = {}) {
  const s = state.sleeper;
  if (!s.leagueId || !s.league) return { status: 'unavailable', reason: 'no league connected' };
  const from = fromWeek();
  if (!from && !state.season.error) return { status: 'loading' };
  const all = horizon(s.league, 1);
  if (!all.ok) return { status: 'unavailable', reason: all.reason };
  if (!from) return { status: 'unavailable', reason: 'Sleeper did not say which week it is' };
  const h = horizon(s.league, from);
  const list = h.ok ? h.weeks : [];
  const need = list.filter((w) => !weeks.has(w));
  if (go && list.length) load(list);         // also refreshes what is past its six hours
  if (need.length || (list.length && !schedule)) return { status: 'loading' };
  return {
    status: 'ready', from, champ: all.champ, playoff: all.playoff,
    weeks: list.map((w) => ({ week: w, rows: null, error: null, ...weeks.get(w) })),
    schedule: schedule?.error ? null : schedule,
  };
}

function message(html) {
  return `<p class="pl-msg">${html}</p>`;
}

export function render(host = $('#pl-tool')) {
  if (!host || state.players.mode !== 'ros') return;
  const s = state.sleeper;
  const meta = $('#pl-meta');
  if (meta) meta.textContent = '';

  if (!s.leagueId || !s.league) {
    host.innerHTML = message('Connect a Sleeper league: the season ends at its championship week.');
    return;
  }
  const from = fromWeek();
  if (!from && !state.season.error) {
    host.innerHTML = message('Waiting for Sleeper to say which week it is…');
    return;
  }
  const h = horizon(s.league, from);
  if (!h.ok) {
    host.innerHTML = message(`No rest-of-season value: ${esc(h.reason)}.`);
    return;
  }
  const pending = h.weeks.filter((w) => !weeks.has(w)).length;
  if (pending || !schedule) {
    load(h.weeks);
    host.innerHTML = message(`Loading Sleeper’s projections for weeks ${h.weeks[0]}–${h.champ}…`
      + `<br><span class="pl-sub">one file per week, ${h.weeks.length} week${h.weeks.length === 1 ? '' : 's'}</span>`);
    return;
  }
  load(h.weeks);   // refreshes anything past its six hours, then redraws

  // A week Sleeper has not projected is left out of the sum and named,
  // never summed as zeros.
  const got = h.weeks.filter((w) => weeks.get(w)?.rows).map((w) => ({ week: w, rows: weeks.get(w).rows }));
  const failed = h.weeks.filter((w) => weeks.get(w)?.error);
  if (!got.length) {
    host.innerHTML = message(`No projections for weeks ${h.weeks[0]}–${h.champ}.`
      + `<br><span class="pl-sub">${esc(weeks.get(failed[0])?.error || '')}</span>`);
    return;
  }

  const scoring = season.settings();
  const vals = rosValues({
    weeks: got, scoring, playoff: h.playoff,
    schedule: schedule?.error ? null : schedule,
  });
  const owners = season.ownerIndex();
  const rows = [];
  for (const v of vals.values()) {
    if (!season.POS_ORDER.includes(v.pos)) continue;
    rows.push({ ...v, name: v.name || v.pid, team: v.team || '', owner: owners.get(v.pid) || null });
  }
  const p = state.players;
  const shown = sortRos(season.filterRows(rows, p), sortKey);
  const top = shown.slice(0, LIMIT);

  const th = (key, label, title) => `<th class="pl-c-num"><button type="button" class="ros-sort"
    data-ros-sort="${key}" aria-pressed="${sortKey === key}" title="${esc(title)}">${label}</button></th>`;
  const note = (r) => {
    const bits = [];
    const byeWeeks = r.weeks.filter((w) => w.kind === 'bye').map((w) => w.week);
    if (byeWeeks.length) bits.push(`bye ${byeWeeks.join(', ')}`);
    for (const [k, word] of [['conflict', 'schedule disagrees'], ['unconfirmed', 'bye unconfirmed'],
      ['unprojected', 'no projection'], ['missing', 'no row']]) {
      const ws = r.weeks.filter((w) => w.kind === k).map((w) => w.week);
      if (ws.length) bits.push(`${word} wk ${ws.join(', ')}`);
    }
    return bits.join(' · ');
  };
  const toggle = `<div class="ros-bar"><button type="button" class="chip" data-ros-byweek aria-pressed="${byWeek}"
    title="One column per fantasy playoff week: filter to DEF, K or TE and free agents for a streaming plan">By playoff week</button></div>`;
  if (byWeek) {
    const cell = (c) => {
      if (!c) return '<td class="pl-c-num pl-sub">·</td>';
      if (c.kind === 'game') return `<td class="pl-c-num">${n1(c.pts)}<br><span class="pl-sub">${esc(c.opp || '')}</span></td>`;
      const word = { bye: 'bye', missing: 'no row', unprojected: 'no proj', conflict: '?', unconfirmed: 'bye?' }[c.kind] || c.kind;
      return `<td class="pl-c-num pl-sub">${esc(word)}</td>`;
    };
    host.innerHTML = toggle + (top.length ? `<table class="pl-table ros-table ros-weeks">
    <thead><tr>
      <th>Player</th><th>Pos</th><th>Owner</th>
      ${th('playoffPts', 'Playoffs', `Sleeper's projections, fantasy playoff weeks ${h.playoff.join(', ')}, under your league's rules`)}
      ${h.playoff.map((w) => `<th class="pl-c-num" title="Projected points and opponent, week ${w}">Wk ${w}</th>`).join('')}
    </tr></thead>
    <tbody>${top.map((r) => `<tr>
      <td class="pl-c-name">${esc(r.name)}${r.injury ? ` <span class="st-tag">${esc(r.injury)}</span>` : ''}</td>
      <td>${esc(r.pos)}</td>
      <td>${r.owner ? esc(r.owner.label) : '<span class="pl-sub">FA</span>'}</td>
      <td class="pl-c-num">${n1(r.playoffPts)}</td>
      ${playoffCells(r, h.playoff).map(cell).join('')}
    </tr>`).join('')}</tbody>
  </table>` : message('No player matches these filters.'));
  } else
  // The phone rule on .pl-table hides columns 6 and 8: per game and the
  // notes, the two a phone can best do without.
  host.innerHTML = toggle + (top.length ? `<table class="pl-table ros-table">
    <thead><tr>
      <th>Player</th><th>Pos</th><th>Owner</th>
      ${th('pts', 'ROS', `Sleeper's projections summed, weeks ${h.weeks[0]}-${h.champ}, under your league's rules`)}
      ${th('playoffPts', 'Playoffs', `The same, fantasy playoff weeks ${h.playoff.join(', ')} only`)}
      ${th('perGame', 'Per game', 'ROS over projected games')}
      ${th('games', 'Games', 'Weeks with a projected game')}
      <th>Notes</th>
    </tr></thead>
    <tbody>${top.map((r) => `<tr>
      <td class="pl-c-name">${esc(r.name)}${r.injury ? ` <span class="st-tag">${esc(r.injury)}</span>` : ''}</td>
      <td>${esc(r.pos)}</td>
      <td>${r.owner ? esc(r.owner.label) : '<span class="pl-sub">FA</span>'}</td>
      <td class="pl-c-num">${n1(r.pts)}${r.floor ? '<span title="Some weeks could not be counted; see notes">+</span>' : ''}</td>
      <td class="pl-c-num">${n1(r.playoffPts)}</td>
      <td class="pl-c-num">${n1(r.perGame)}</td>
      <td class="pl-c-num">${r.games}</td>
      <td class="pl-sub">${esc(note(r))}</td>
    </tr>`).join('')}</tbody>
  </table>` : message('No player matches these filters.'));

  if (meta) {
    meta.textContent = [
      `Weeks ${h.weeks[0]}–${h.champ}: Sleeper's projections under ${season.usingLeagueRules() ? 'your league’s rules' : 'full-PPR defaults'}`,
      `${shown.length} player${shown.length === 1 ? '' : 's'}${shown.length > top.length ? `, top ${top.length} shown` : ''}`,
      failed.length ? `week${failed.length === 1 ? '' : 's'} ${failed.join(', ')} not projected yet, left out` : null,
      schedule?.error ? `byes unconfirmed: ${schedule.error}` : null,
      'a + marks a total missing a week; a bye counts only when Sleeper’s schedule shows it',
    ].filter(Boolean).join(' · ');
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-ros-byweek]')) {
      byWeek = !byWeek;
      if (byWeek && sortKey !== 'playoffPts') sortKey = 'playoffPts';
      render();
      return;
    }
    const b = e.target.closest?.('[data-ros-sort]');
    if (!b) return;
    sortKey = b.dataset.rosSort;
    render();
  });
}
