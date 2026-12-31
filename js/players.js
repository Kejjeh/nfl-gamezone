// The Players view: a full-window sortable table of every fantasy-relevant
// player, scored under the connected league's own settings, with ownership
// taken from the league's rosters so your team and the free-agent pool sit in
// one list and can be compared directly.
//
// This view shares no data path with the live feed. Its numbers come from
// Sleeper's weekly stat files (see season.js), which means no ESPN call, no
// box-score parsing and no athlete bridge - so nothing here can be wrong in
// the ways the live leaders board can be.
import { state } from './state.js';
import * as season from './season.js';
import * as store from './store.js';
import * as alerts from './alerts.js';
import * as projView from './projacc-view.js';
import * as dvpUi from './defvpos-ui.js';
import * as streamUi from './streamers-ui.js';
import * as nextUpUi from './nextup-ui.js';
import * as rosUi from './ros-ui.js';
import * as addsUi from './adds-ui.js';
import * as usageUi from './usage-ui.js';
import * as faabUi from './faab-ui.js';
import * as trades from './trades.js';
import * as recapUi from './recap-ui.js';
import * as rec from './projrecord-ui.js';

const $ = (sel) => document.querySelector(sel);

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const n1 = (v) => (v == null ? '·' : v.toFixed(1));

// The table is a comparison surface, not a feed, but it is still DOM: 896
// relevant players at eight cells each is 8k nodes, which is twice what the
// capped play feed holds. The useful part of any sort is the top, so the rest
// is a note rather than markup. Search and the chips are how you reach past it.
const TABLE_CAP = 400;

let rowsCache = null;        // built rows, invalidated whenever inputs change
let builtFor = null;         // the season signature those rows were built from

/* ---------- row assembly ---------- */

function signature() {
  const s = state.season;
  return `${s.through}:${s.weeks.size}:${state.sleeper.leagueId || '-'}:${state.sleeper.myRosterId ?? '-'}:${basis().stamp}`;
}

// What Compare, the waiver alerts, Trade and the trade finder rank players on:
// Sleeper's projected points per game for the rest of the season (`proj`, from
// ros-ui.js - why is written there), or season points per game (`ppg`) when no
// projection can be had, which every caption then says. While the
// projections load the basis is not settled: the alerts wait (null, no badge)
// rather than flag players on one basis and then another.
function basis() {
  const v = rosUi.values();
  if (v.status === 'ready') {
    const wk = v.weeks.length > 1 ? `weeks ${v.weeks[0]}–${v.champ}` : `week ${v.weeks[0]}`;
    return { key: 'proj', settled: true, stamp: v.stamp, perGame: v.perGame, col: 'Proj',
      per: 'projected points a game', words: `Sleeper's projected points per game, ${wk}` };
  }
  const loading = v.status === 'loading';
  return { key: 'ppg', settled: !loading, stamp: loading ? 'loading' : 'ppg', perGame: null, col: 'PPG',
    per: 'points a game',
    words: loading ? 'season points per game until Sleeper\'s projections load'
      : `season points per game (no projections: ${v.reason})` };
}

function rows() {
  const sig = signature();
  if (rowsCache && builtFor === sig) return rowsCache;

  rowsCache = season.buildRows({
    weeks: state.season.weeks,
    players: state.sleeper.players,
    owners: season.ownerIndex(),
  });
  // null, never 0, for a player Sleeper does not project: no number is not a
  // projected zero (waiverAlerts skips a free agent with none, and a starter
  // with none reads 0 there, as an empty slot does).
  const per = basis().perGame;
  for (const r of rowsCache) r.proj = per ? per.get(String(r.id)) ?? null : null;
  builtFor = sig;
  return rowsCache;
}

export function invalidate() { rowsCache = null; builtFor = null; }

// What the points column shows, which is also what "sort by points" means.
// Selecting a week narrows the table to players who have a stats row that
// week - a player on a bye is absent rather than listed at zero, because zero
// would read as "played and did nothing".
function scoped() {
  const { week } = state.players;
  const all = rows();
  if (week == null) {
    for (const r of all) r.shown = r.pts;
    return all;
  }
  const out = [];
  for (const r of all) {
    // Cleared rather than left alone: the rows are reused between renders, and
    // compare mode looks players up by id instead of walking this list, so a
    // leftover `shown` from the previous scope would print a number from
    // another week beside a player who did not play this one.
    if (!r.byWeek.has(week)) { r.shown = null; continue; }
    r.shown = r.byWeek.get(week);
    out.push(r);
  }
  return out;
}

/* ---------- render ---------- */

const COLS = [
  { key: 'name',  label: 'Player', cls: 'pl-c-name' },
  { key: 'pos',   label: 'Pos',    cls: 'pl-c-pos' },
  { key: null,    label: 'Team',   cls: 'pl-c-team' },
  { key: 'owner', label: 'Owner',  cls: 'pl-c-own' },
  { key: 'pts',   label: 'Pts',    cls: 'pl-c-num num' },
  { key: 'games', label: 'G',      cls: 'pl-c-num num' },
  { key: 'ppg',   label: 'PPG',    cls: 'pl-c-num num' },
  { key: 'best',  label: 'Best',   cls: 'pl-c-num num' },
];

function head() {
  const { sort, dir } = state.players;
  return COLS.map((c) => {
    if (!c.key) return `<th class="${c.cls}">${c.label}</th>`;
    const active = c.key === sort;
    const aria = active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return `<th class="${c.cls} pl-sort${active ? ' is-on' : ''}" aria-sort="${aria}">
        <button type="button" data-sort="${c.key}">${c.label}<span class="pl-arrow" aria-hidden="true">${
          active ? (dir === 'asc' ? '▴' : '▾') : ''
        }</span></button>
      </th>`;
  }).join('');
}

function ownerCell(r) {
  if (!r.owner) return `<span class="pl-fa">Free agent</span>`;
  if (r.owner.mine) return `<span class="pl-mine">You</span>`;
  return `<span class="pl-taken">${esc(r.owner.label)}</span>`;
}

// Sleeper-wide adds over the last 24 hours. Context only: it says what other
// leagues are doing, not what the player will score in this one.
function trendTag(id) {
  const t = state.players.trending?.get(String(id));
  if (!t) return '';
  return ` <span class="pl-trend" title="#${t.rank} most-added on Sleeper in the last 24 hours (${
    t.count.toLocaleString()} adds across all leagues)">▲${t.rank}</span>`;
}

function body(list) {
  if (!list.length) {
    return `<tr><td colspan="${COLS.length}" class="pl-none">
        No players match those filters.</td></tr>`;
  }
  return list.slice(0, TABLE_CAP).map((r) => `<tr${r.owner?.mine ? ' class="is-mine"' : ''}>
      <td class="pl-c-name">${esc(r.name)}${trendTag(r.id)}</td>
      <td class="pl-c-pos"><span class="pl-pos">${esc(r.pos)}</span></td>
      <td class="pl-c-team">${esc(r.team)}</td>
      <td class="pl-c-own">${ownerCell(r)}</td>
      <td class="pl-c-num num pl-pts">${n1(r.shown)}</td>
      <td class="pl-c-num num">${r.games}</td>
      <td class="pl-c-num num">${n1(r.ppg)}</td>
      <td class="pl-c-num num">${n1(r.best)}</td>
    </tr>`).join('');
}

function meta(total, listed) {
  const s = state.season;
  const bits = [];

  if (state.players.week == null) {
    bits.push(s.through ? `Season through week ${s.through}` : 'Season');
  } else {
    bits.push(`Week ${state.players.week}`);
  }

  if (state.players.week == null && s.missing.length) {
    bits.push(`⚠ week${s.missing.length === 1 ? '' : 's'} ${s.missing.join(', ')} did not load and ${s.missing.length === 1 ? 'is' : 'are'} not counted`);
  }

  if (state.players.week == null ? s.kept.length : s.kept.includes(state.players.week)) {
    bits.push(`⚠ week${s.kept.length === 1 ? '' : 's'} ${s.kept.join(', ')} could not be read again: an earlier copy is shown`);
  }

  bits.push(listed >= total
    ? `${total} player${total === 1 ? '' : 's'}`
    : `${listed} of ${total} shown — search or filter to narrow`);

  // Which rules produced these numbers is not a detail. Without a league the
  // table is still useful, but it is not the user's scoring.
  bits.push(season.usingLeagueRules()
    ? `${esc(state.sleeper.league?.name || 'your league')} scoring`
    : 'full-PPR defaults — connect Sleeper for your own scoring');

  return bits.join(' · ');
}

/* ---------- compare: your lineup against the free pool ---------- */

// Every row keyed by Sleeper id, which is also what a roster lists - team
// defences included, since Sleeper calls those by team abbreviation on both
// sides.
function rowsById() {
  const m = new Map();
  for (const r of rows()) m.set(r.id, r);
  return m;
}

function myRoster() {
  const s = state.sleeper;
  return (s.rosters || []).find((r) => r.roster_id === s.myRosterId) || null;
}

const SLOT_LABEL = { WRRB_FLEX: 'W/R', REC_FLEX: 'W/T', SUPER_FLEX: 'SFLX', BN: 'BN' };
const slotName = (s) => SLOT_LABEL[s] || s;

// One lineup row, with what the best available player at that slot would add.
function compareRow(entry, i, all, selected) {
  const r = entry.row;
  const pos = positionsFor(entry);
  const by = basis().key;
  const cands = season.freeAgentsFor(all, pos, { minGames: state.players.minGames, limit: 1, by });
  const gap = season.upgradeGap(r, cands, by);

  // A rostered player with no stats row has still to be named: he is someone
  // the manager is carrying, and "Not in the stats" is not who. The slim
  // player dictionary knows him even when no weekly file does.
  // A rostered player with no stats row has still to be named: he is someone
  // the manager is carrying, and "not in the stats" is not who. The slim
  // dictionary knows him even when no weekly file does - unless he is not on
  // an NFL team at all, which is what its own filter excludes
  // (`(p.active && p.team) || DEF` in sleeper.js) and which is itself the
  // thing worth knowing about a roster spot.
  const slim = !r && entry.id ? state.sleeper.players?.[entry.id] : null;
  const name = r ? r.name
    : slim ? slim[0]
    : entry.id ? 'Inactive or unsigned' : 'Empty';
  const sub = r ? `${r.pos} ${r.team}`
    : slim ? `${slim[1]} ${slim[2] || 'FA'} · no points yet`
    : entry.id ? `id ${entry.id} · not on an NFL team` : '';
  // Always a cell, even when empty: the gap column is one grid track across
  // both sides, and a missing span shortens the row by one.
  const badge = gap == null ? '<span class="cm-gap"></span>'
    : gap > 0 ? `<span class="cm-gap is-up" title="The best free agent is ${gap} ${basis().per} better">+${gap.toFixed(1)}</span>`
    : `<span class="cm-gap">${gap.toFixed(1)}</span>`;

  return `<li>
      <button type="button" class="cm-row${i === selected ? ' is-on' : ''}" data-slot="${i}"
              aria-pressed="${i === selected}">
        <span class="cm-slot">${esc(slotName(entry.slot))}</span>
        <span class="cm-who"><span class="cm-name">${esc(name)}</span>
          <span class="cm-sub">${esc(sub)}</span>${recLine(entry.id)}</span>
        <span class="cm-n num">${r ? n1(r.shown) : '·'}</span>
        <span class="cm-n num">${r ? n1(r[by]) : '·'}</span>
        ${badge}
      </button>
    </li>`;
}

// A bench slot's position comes from whoever is standing in it, and the slim
// dictionary is the fallback for a player no weekly file has scored - a stash
// who has not played is the one most worth replacing, so leaving him with no
// candidates would hide the clearest upgrade on the roster.
// A player's record against his weekly projection this season, as a line
// under his name (projrecord.js). Empty when there is none yet.
function recLine(pid) {
  const b = pid ? rec.badge(pid, { compact: true }) : '';
  return b ? `<span class="cm-sub cm-rec">vs proj ${b}</span>` : '';
}

function positionsFor(entry) {
  const pos = entry.row?.pos
    || (entry.id ? state.sleeper.players?.[entry.id]?.[1] : null)
    || null;
  return season.positionsForSlot(entry.slot, pos);
}

function renderCompare() {
  const host = $('#pl-compare');
  if (!host) return;

  if (!state.sleeper.myRosterId) {
    host.innerHTML = `<p class="pl-msg">Connect Sleeper to compare your lineup.
      <span class="pl-sub">This view needs to know which players are yours.</span></p>`;
    return;
  }

  const all = scoped();
  const byId = rowsById();
  const slots = (state.sleeper.league?.roster_positions || [])
    .filter((p) => p !== 'BN' && p !== 'IR' && p !== 'TAXI');
  const { starters, bench } = season.lineupFor({ roster: myRoster(), slots, byId });
  const lineup = [...starters, ...bench];

  if (!lineup.length) {
    host.innerHTML = `<p class="pl-msg">No lineup for this week yet.</p>`;
    return;
  }

  const sel = Math.min(state.players.slot, lineup.length - 1);
  const picked = lineup[sel];
  const pos = positionsFor(picked);
  const b = basis();
  // Every free agent at the slot, not a short list: a close call has to be
  // made against all of them (week 14, 2026, compared two).
  rec.ensure();
  const cands = season.freeAgentsFor(all, pos, { minGames: state.players.minGames, limit: Infinity, by: b.key });
  const mineRow = picked.row;

  const left = `<div class="cm-side">
      <div class="cm-head"><h3>My team</h3>
        <span class="cm-cols num"><span>Pts</span><span>${b.col}</span><span>Gap</span></span></div>
      <ol class="cm-list">${starters.map((e, i) => compareRow(e, i, all, sel)).join('')}</ol>
      ${bench.length ? `<div class="cm-sep">Bench</div>
        <ol class="cm-list">${bench.map((e, i) => compareRow(e, starters.length + i, all, sel)).join('')}</ol>` : ''}
    </div>`;

  const posLabel = [...pos].join('/') || '—';
  const right = `<div class="cm-side">
      <div class="cm-head"><h3>Best free agents · ${esc(posLabel)}</h3>
        <span class="cm-cols num"><span>Pts</span><span>${b.col}</span><span>vs</span></span></div>
      ${cands.length ? `<ol class="cm-list">${cands.map((c) => {
        const d = mineRow ? Math.round((c[b.key] - (mineRow[b.key] ?? 0)) * 100) / 100 : null;
        return `<li><span class="cm-row is-static">
            <span class="cm-slot num">${c.games}g</span>
            <span class="cm-who"><span class="cm-name">${esc(c.name)}${trendTag(c.id)}</span>
              <span class="cm-sub">${esc(c.pos)} ${esc(c.team)}</span>${recLine(c.id)}</span>
            <span class="cm-n num">${n1(c.shown)}</span>
            <span class="cm-n num">${n1(c[b.key])}</span>
            ${d == null ? '<span class="cm-gap"></span>'
              : `<span class="cm-gap${d > 0 ? ' is-up' : ''}">${d > 0 ? '+' : ''}${d.toFixed(1)}</span>`}
          </span></li>`;
      }).join('')}</ol>`
      : pos.size === 0
      ? `<p class="pl-msg">Nothing to compare against.
         <span class="pl-sub">This slot holds a player who is not on an NFL team, so
         there is no position to suggest a replacement at. The spot itself is the
         finding.</span></p>`
      : `<p class="pl-msg">No free agent at this position with ${state.players.minGames}
         game${state.players.minGames === 1 ? '' : 's'} or more.
         <span class="pl-sub">Lower the minimum to widen the pool.</span></p>`}
    </div>`;

  host.innerHTML = left + right;

  // Pts follows the scope chips; the ranking and the gap do not. A waiver
  // decision is about the rest of the season, so both sides are ordered on
  // basis() - projected points per game from here, or season points per game
  // when there are no projections - however the points column is scoped.
  $('#pl-meta').textContent = [
    state.players.week == null
      ? `Pts: season through week ${state.season.through}`
      : `Pts: week ${state.players.week}`,
    `ranked on ${b.words}`,
    `${mineRow ? mineRow.name : 'an empty slot'} vs ${cands.length} free agent${cands.length === 1 ? '' : 's'}`,
    `at least ${state.players.minGames} game${state.players.minGames === 1 ? '' : 's'} played`,
    season.usingLeagueRules()
      ? `${state.sleeper.league?.name || 'your league'} scoring`
      : 'full-PPR defaults',
  ].join(' · ');
}

/* ---------- waiver alerts ---------- */

const ALERTS_SHOWN = 3;

// Free agents who beat your weakest starter at a slot they could fill, on
// Compare mode's own basis (season.waiverAlerts). null when it cannot be
// worked out yet - no season, no league, no lineup - which must not read as
// "no upgrades", so the badge and the strip stay hidden rather than say 0.
function currentAlerts() {
  const s = state.sleeper;
  if (!s.myRosterId || !s.league) return null;
  const b = basis();                         // starts the projections loading
  if (!b.settled || !state.season.loaded) return null;
  if (rosUi.leagueOver()) return null;      // nobody left to pick up for
  const roster = myRoster();
  if (!roster) return null;
  const { starters } = season.lineupFor({ roster, slots: slotsOfLeague(), byId: rowsById() });
  if (!starters.length) return null;
  return season.waiverAlerts({
    rows: rows(), starters, minGames: state.players.minGames, trending: state.players.trending, by: b.key,
  });
}

function beatenName(b) {
  if (b.row) return b.row.name;
  if (!b.id) return `your empty ${slotName(b.slot)} slot`;
  return state.sleeper.players?.[b.id]?.[0] || 'a starter with no points';
}

function renderAlerts(list) {
  const n = list?.length || 0;

  // The count rides on whatever opens this view, so it is seen from the feed:
  // every player named here or in Adds & drops, once.
  const flagged = new Set([...(list || []).map((a) => String(a.fa.id)), ...addsUi.flagged()]);
  const badge = $('#btn-view-badge');
  if (badge) {
    badge.hidden = !flagged.size;
    badge.textContent = flagged.size > 9 ? '9+' : String(flagged.size);
  }
  const more1 = flagged.size - n;
  $('#btn-view')?.setAttribute('aria-label', ['Players table',
    n && `${n} waiver alert${n === 1 ? '' : 's'}`,
    more1 && `${more1} ${n ? 'more ' : ''}to weigh in Adds and drops`].filter(Boolean).join(', '));

  const host = $('#pl-alerts');
  if (!host) return;
  // Adds & drops asks the same question of every week, so the strip gives way.
  if (!n || state.players.mode === 'adds') { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;

  const minG = state.players.minGames;
  const b = basis();
  // Usage is context on an alert, never a ranking input: the list above is
  // already ordered by Compare's gap, and this only adds a line to it.
  const spikes = usageUi.spikeIndex(rows());
  const usageLine = (a) => {
    const sp = spikes.get(String(a.fa.id));
    return sp ? `<span class="cm-sub wa-usage">Usage: ${esc(usageUi.describe(sp))}</span>` : '';
  };
  // Each side's record against his weekly projection, flagged ones only:
  // context, never a ranking input, like usage.
  const alertRec = (a) => {
    const one = (id, nm) => { const bd = id ? rec.badge(id, { flaggedOnly: true }) : ''; return bd ? `${esc(nm)} ${bd}` : ''; };
    const x = [one(a.fa.id, a.fa.name), one(a.beats.id, beatenName(a.beats))].filter(Boolean);
    return x.length ? `<span class="cm-sub cm-rec">${x.join(' · ')}</span>` : '';
  };
  const items = list.slice(0, ALERTS_SHOWN).map((a) => `<li>
      <button type="button" class="wa-item" data-alert-slot="${a.beats.index}"
              title="Open Compare at ${esc(slotName(a.beats.slot))}">
        <span class="wa-who"><span class="cm-name">${esc(a.fa.name)}</span>${trendTag(a.fa.id)}
          <span class="cm-sub">${esc(a.fa.pos)} ${esc(a.fa.team)} · ${n1(a.value)} ${b.per}${
            b.key === 'ppg' ? ` over ${a.fa.games}` : ''}
            · vs ${esc(beatenName(a.beats))} (${esc(slotName(a.beats.slot))}) ${n1(a.beats.value)}</span>${usageLine(a)}${alertRec(a)}</span>
        <span class="cm-gap is-up">+${a.gap.toFixed(1)}</span>
      </button>
    </li>`).join('');
  const more = n > ALERTS_SHOWN ? ` · ${n - ALERTS_SHOWN} more in Compare` : '';
  const trend = state.players.trendingError ? ' · Sleeper trending unavailable' : '';

  host.innerHTML = `<div class="wa-head"><strong>Waiver alert${n === 1 ? '' : 's'}</strong>
      <span>${n} free agent${n === 1 ? '' : 's'} beat${n === 1 ? 's' : ''} a starter on ${esc(b.words)},
      ${minG}+ game${minG === 1 ? '' : 's'}${more}${trend}</span></div>
    <ol class="wa-list">${items}</ol>`;
}

// A desktop notification once per player per waiver week (Sleeper's
// transaction week), and only when one would actually show: a muted alert
// recorded as sent would never be sent.
function notifyAlerts(list) {
  const lid = state.sleeper.leagueId;
  const wk = state.season.nflWeek;
  if (!list?.length || !lid || !wk || !alerts.notifyEnabled()) return;
  const key = season.waiverSeenKey(lid, wk);
  const seen = store.get(key) || [];
  const fresh = season.unnotified(list, seen);
  if (!fresh.length) return;
  const top = fresh.slice(0, 3).map((a) => `${a.fa.name} +${a.gap.toFixed(1)}`).join(', ');
  const shown = alerts.notify(
    `${fresh.length} waiver upgrade${fresh.length === 1 ? '' : 's'}`,
    `${top}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''} (${basis().per} over your weakest starter)`,
  );
  // Android Chrome and a Home Screen app throw on `new Notification()`;
  // recording those as sent would silence them for the week.
  if (!shown) return;
  store.set(key, [...seen, ...fresh.map((a) => String(a.fa.id))], 8 * 864e5);
}

let trendingLoading = false;

async function ensureTrending() {
  if (trendingLoading) return;
  trendingLoading = true;
  try {
    state.players.trending = await season.loadTrending();
    state.players.trendingError = null;
  } catch (e) {
    console.warn('[players] trending adds failed', e);
    state.players.trendingError = e.message || String(e);
  } finally {
    trendingLoading = false;
    render();
  }
}

/* ---------- season tools: bench, luck, trade ---------- */

// 'dvp' (Defences: points allowed by position and the playoff schedule) is
// a tool too, but reads no season file: it is drawn before the season gate.
const TOOLS = new Set(['bench', 'luck', 'trade', 'finder', 'proj', 'dvp', 'stream', 'nextup', 'usage', 'faab', 'recap', 'ros', 'adds']);

const slotsOfLeague = () => (state.sleeper.league?.roster_positions || [])
  .filter((p) => p !== 'BN' && p !== 'IR' && p !== 'TAXI');

// Same fallbacks as ownerIndex() and sleeper.js, so a team reads the same
// name in every view.
function teamLabel(rid) {
  const s = state.sleeper;
  if (rid === s.myRosterId) return 'You';
  const r = (s.rosters || []).find((x) => x.roster_id === rid);
  if (!r) return `Roster ${rid}`;
  const u = s.usersById?.get(r.owner_id);
  return r.metadata?.team_name || u?.metadata?.team_name || u?.display_name || `Roster ${rid}`;
}

const scoringNote = () => (season.usingLeagueRules()
  ? `${state.sleeper.league?.name || 'your league'} scoring`
  : 'full-PPR defaults');

// Every completed week's league matchups, fetched the first time a tool that
// needs them is opened. Keyed on the league and the list of weeks, so a new
// league or a reloaded season with a newly finished week refetches and
// nothing else does. (The week list moves only when the season reloads.)
function wantedKey() {
  const s = state.season;
  const lid = state.sleeper.leagueId;
  if (!lid || !s.loaded) return null;
  const weeks = season.completedWeeks(s);
  return { key: `${lid}:${weeks.join(',')}`, lid, weeks };
}

async function ensureMatchups() {
  const want = wantedKey();
  const mu = state.season.matchups;
  if (!want || mu.key === want.key || mu.loadingKey === want.key) return;

  // Whatever is in flight for another key is abandoned rather than awaited:
  // its result is discarded below when it lands.
  mu.loadingKey = want.key;
  mu.loading = true;
  mu.error = null;
  render();
  let weeks = new Map();
  let error = null;
  try {
    weeks = await season.loadMatchups(want.lid, want.weeks);
  } catch (e) {
    console.error('[players] matchups load failed', e);
    error = e.message || String(e);
  }
  // A league switched while this was loading: these are the old league's
  // matchups, and drawing them against the new league's roster ids and
  // slots would print another league's weeks as yours.
  if (state.season.matchups !== mu || mu.loadingKey !== want.key) return;
  mu.weeks = weeks;
  mu.error = error;            // shown, not retried on every render
  mu.key = want.key;
  mu.loadingKey = null;
  mu.loading = false;
  render();
}

// The shared preamble of the two tools that read league matchups. Returns the
// HTML to show instead, or null when the tool can draw.
function matchupGate(what) {
  if (!state.sleeper.leagueId || !state.sleeper.myRosterId) {
    return `<p class="pl-msg">Connect Sleeper to see ${what}.
      <span class="pl-sub">It is built from your league's weekly matchups.</span></p>`;
  }
  const mu = state.season.matchups;
  if (mu.loading || mu.key !== wantedKey()?.key) {
    ensureMatchups();
    return `<p class="pl-msg">Loading your league's matchups…
      <span class="pl-sub">one request per completed week</span></p>`;
  }
  if (mu.error) {
    return `<p class="pl-msg">Could not load the league's matchups.
      <span class="pl-sub">${esc(mu.error)}</span></p>`;
  }
  if (!mu.weeks.size) {
    return `<p class="pl-msg">No completed weeks yet.
      <span class="pl-sub">The week being played is left out until it is over.</span></p>`;
  }
  return null;
}

/* recap: one finished week, for the group chat (recap.js, recap-ui.js) */

function renderRecap(host) {
  const gate = matchupGate('the weekly recap');
  if (gate) { host.innerHTML = gate; return; }
  recapUi.render(host);
}

/* bench: points left on the bench */

function benchWeeks() {
  const players = state.sleeper.players;
  const posOf = (id) => (season.isTeamId(id) ? 'DEF' : players?.[id]?.[1] || '');
  const slots = slotsOfLeague();
  const me = state.sleeper.myRosterId;
  const out = [];
  for (const [w, entries] of state.season.matchups.weeks) {
    const entry = entries.find((e) => e.roster_id === me);
    const opp = entry?.matchup_id != null
      ? entries.find((e) => e.matchup_id === entry.matchup_id && e.roster_id !== me)
      : null;
    out.push({
      week: w,
      opp,
      res: season.benchWeek({ entry, slots, weekPts: state.season.weeks.get(w), posOf }),
    });
  }
  return out;
}

const playerLabel = (id) => {
  if (season.isTeamId(id)) return { name: season.teamDefName(id), sub: `DEF ${id}` };
  const p = state.sleeper.players?.[id];
  return p ? { name: p[0], sub: `${p[1]} ${p[2] || 'FA'}` } : { name: `Player ${id}`, sub: 'not on an NFL team now' };
};

function flagText(res) {
  const bits = [];
  if (Math.abs(res.drift) > 0.01) {
    bits.push(`Your starters score ${(res.actual + res.drift).toFixed(2)} under the
      weekly stat file but Sleeper awarded ${res.actual.toFixed(2)}, most likely a stat
      correction since the file was cached.`);
  }
  if (res.ineligible.length) {
    bits.push(`${res.ineligible.map((id) => playerLabel(id).name).join(', ')} started at a
      position no slot here accepts, so this view has his position wrong (a second
      eligibility, or a slot kind it does not know).`);
  }
  const scoring = res.unplaced.filter((id) => (state.season.weeks.get(res.week)?.[id] ?? 0) !== 0);
  if (scoring.length || (res.lost == null && !res.ineligible.length)) {
    const who = (scoring.length ? scoring : res.unplaced).map((id) => playerLabel(id).name).join(', ');
    bits.push(`${who || 'A player'} could not be placed in a slot (no current position),
      so the best lineup may read low.`);
  }
  return bits.join(' ');
}

function renderBench(host) {
  const gate = matchupGate('points left on the bench');
  if (gate) { host.innerHTML = gate; return; }
  if (!state.sleeper.players) {
    host.innerHTML = `<p class="pl-msg">Waiting for the player list…
      <span class="pl-sub">Positions decide which slot a player can fill.</span></p>`;
    return;
  }

  const weeks = benchWeeks();
  for (const x of weeks) if (x.res) x.res.week = x.week;
  const totals = season.benchTotals(weeks.map((x) => x.res));
  const shown = weeks.filter((x) => x.res);
  if (!shown.length) {
    host.innerHTML = `<p class="pl-msg">You have no matchup in the completed weeks.</p>`;
    return;
  }

  let sel = shown.find((x) => x.week === state.players.benchWeek);
  if (!sel) sel = shown[shown.length - 1];

  const weekRow = (x) => {
    const r = x.res;
    const opp = x.opp ? `vs ${teamLabel(x.opp.roster_id)}` : 'no opponent';
    const result = x.opp && typeof x.opp.points === 'number'
      ? `${r.actual > x.opp.points ? 'W' : r.actual < x.opp.points ? 'L' : 'T'} ${r.actual.toFixed(1)}–${x.opp.points.toFixed(1)}`
      : '';
    // Would the best lineup have flipped the result? The one fact here that
    // is about the matchup rather than the roster.
    const flips = x.opp && !r.flagged && r.actual < x.opp.points && r.optimal > x.opp.points;
    const gap = r.flagged
      ? `<span class="cm-gap is-warn" title="Left out of the season total">?</span>`
      : `<span class="cm-gap${r.lost > 0 ? ' is-lost' : ''}">${r.lost.toFixed(1)}</span>`;
    return `<li>
        <button type="button" class="cm-row${x === sel ? ' is-on' : ''}" data-bweek="${x.week}"
                aria-pressed="${x === sel}">
          <span class="cm-slot">W${x.week}</span>
          <span class="cm-who"><span class="cm-name">${esc(opp)}</span>
            <span class="cm-sub">${esc(result)}${flips ? ' · best lineup wins' : ''}</span></span>
          <span class="cm-n num">${n1(r.actual)}</span>
          <span class="cm-n num">${n1(r.optimal)}</span>
          ${gap}
        </button>
      </li>`;
  };

  const r = sel.res;
  const wkPts = state.season.weeks.get(sel.week) || {};
  const inBest = new Set(r.lineup.map((e) => e.id).filter(Boolean));
  // A matchup's `players` is the whole roster that week, IR and taxi
  // included, and Sleeper keeps no record of who was on IR in which week -
  // only who is there now. So a bench pick who is on IR or taxi today is
  // marked rather than dropped: he may not have been startable that week.
  const mine = myRoster();
  const parked = new Set([...(mine?.reserve || []), ...(mine?.taxi || [])].map(String));
  const bestRows = r.lineup.map((e) => {
    const who = e.id ? playerLabel(e.id) : { name: 'Empty', sub: 'nobody eligible' };
    const benched = e.id && !r.started.has(e.id);
    const sub = benched && parked.has(e.id) ? `${who.sub} · on IR/taxi now; may not have been startable` : who.sub;
    return `<li><span class="cm-row is-static">
        <span class="cm-slot">${esc(slotName(e.slot))}</span>
        <span class="cm-who"><span class="cm-name">${esc(who.name)}</span>
          <span class="cm-sub">${esc(sub)}</span></span>
        <span class="cm-n num">${e.id ? n1(e.pts) : '·'}</span>
        <span class="cm-n num"></span>
        <span class="cm-gap${benched ? ' is-lost' : ''}">${benched ? 'BN' : ''}</span>
      </span></li>`;
  }).join('');
  const instead = [...r.started].filter((id) => !inBest.has(id)).map((id) => {
    const who = playerLabel(id);
    return `<li><span class="cm-row is-static">
        <span class="cm-slot">—</span>
        <span class="cm-who"><span class="cm-name">${esc(who.name)}</span>
          <span class="cm-sub">${esc(who.sub)}</span></span>
        <span class="cm-n num">${n1(wkPts[id] ?? 0)}</span>
        <span class="cm-n num"></span><span class="cm-gap"></span>
      </span></li>`;
  }).join('');

  host.innerHTML = `<div class="pl-compare">
      <div class="cm-side">
        <div class="cm-head"><h3>Your weeks</h3>
          <span class="cm-cols num"><span>Start</span><span>Best</span><span>Bench</span></span></div>
        <ol class="cm-list">${shown.map(weekRow).join('')}</ol>
        <div class="cm-sep cm-total">Season: started ${totals.actual.toFixed(1)},
          best ${totals.optimal.toFixed(1)}, <strong>${totals.lost.toFixed(1)}</strong> left on the bench
          over ${totals.weeks} week${totals.weeks === 1 ? '' : 's'}${totals.flagged
            ? ` · ${totals.flagged} week${totals.flagged === 1 ? '' : 's'} left out (marked ?)` : ''}</div>
      </div>
      <div class="cm-side">
        <div class="cm-head"><h3>Best lineup · week ${sel.week}</h3>
          <span class="cm-cols num"><span>Pts</span><span></span><span></span></span></div>
        ${r.flagged ? `<p class="pl-note">${esc(flagText(r))}</p>` : ''}
        <ol class="cm-list">${bestRows}</ol>
        ${instead ? `<div class="cm-sep">Started instead</div><ol class="cm-list">${instead}</ol>` : ''}
      </div>
    </div>`;

  $('#pl-meta').textContent = [
    `Completed weeks ${shown[0].week}–${shown[shown.length - 1].week}`,
    'started total is Sleeper\'s own; best lineup scored from the weekly stat files',
    'BN = was on your bench',
    scoringNote(),
  ].join(' · ');
}

/* luck: the all-play record */

function renderLuck(host) {
  const gate = matchupGate('the luck index');
  if (gate) { host.innerHTML = gate; return; }

  // Regular season only: playoff weeks pair only some teams, and the
  // standings this is read against stop at the playoffs.
  const lg = state.sleeper.league;
  const pws = Number(lg?.settings?.playoff_week_start) || 0;
  const weeks = new Map([...state.season.matchups.weeks].filter(([w]) => !pws || w < pws));
  const { teams, weeks: n, skipped } = season.allPlay(weeks);

  if (!n) {
    host.innerHTML = `<p class="pl-msg">No completed regular-season weeks to rank.</p>`;
    return;
  }

  const list = [...teams.values()].sort((a, b) => (b.apPct ?? -1) - (a.apPct ?? -1) || (b.luck ?? 0) - (a.luck ?? 0));
  const pct = (v) => (v == null ? '·' : v.toFixed(3).replace(/^0/, ''));
  const rec = (w, l, t) => `${w}-${l}${t ? `-${t}` : ''}`;
  // Luck in wins: actual wins against what the all-play rate says a team
  // scoring like that would have won over the same games.
  const luckWins = (r) => {
    const g = r.w + r.l + r.t;
    return g && r.apPct != null ? Math.round(((r.w + r.t / 2) - r.apPct * g) * 10) / 10 : null;
  };

  // Sleeper's own standings, as a check on the pairing. A median league adds
  // a game a week against the league median, which head-to-head pairs cannot
  // see, so the check only runs where it can be equal.
  const median = Number(lg?.settings?.league_average_match) === 1;
  let disagree = 0;
  if (!median) {
    for (const r of list) {
      const st = (state.sleeper.rosters || []).find((x) => x.roster_id === r.id)?.settings;
      if (st && (st.wins !== r.w || st.losses !== r.l || (st.ties || 0) !== r.t)) disagree += 1;
    }
  }

  host.innerHTML = `<div class="pl-wrap"><table class="pl-table pl-luck">
      <thead><tr>
        <th class="pl-c-name">Team</th>
        <th class="pl-c-num num">Record</th>
        <th class="pl-c-num num">Win%</th>
        <th class="pl-c-num num" title="Every team's score ranked against every other team's, every week">All-play</th>
        <th class="pl-c-num num">AP%</th>
        <th class="pl-c-num num" title="Actual wins minus the wins the all-play rate predicts over the same games">Luck</th>
      </tr></thead>
      <tbody>${list.map((r) => {
        const lk = luckWins(r);
        return `<tr${r.id === state.sleeper.myRosterId ? ' class="is-mine"' : ''}>
          <td class="pl-c-name">${esc(teamLabel(r.id))}</td>
          <td class="pl-c-num num">${rec(r.w, r.l, r.t)}</td>
          <td class="pl-c-num num">${pct(r.pct)}</td>
          <td class="pl-c-num num">${rec(r.apW, r.apL, r.apT)}</td>
          <td class="pl-c-num num pl-pts">${pct(r.apPct)}</td>
          <td class="pl-c-num num${lk > 0 ? ' pl-up' : lk < 0 ? ' pl-down' : ''}">${
            lk == null ? '·' : `${lk > 0 ? '+' : ''}${lk.toFixed(1)}`}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;

  $('#pl-meta').textContent = [
    `All-play over ${n} completed regular-season week${n === 1 ? '' : 's'}`,
    'Sleeper\'s matchup scores only',
    'Luck = actual wins minus all-play expected wins',
    skipped.length ? `week${skipped.length === 1 ? '' : 's'} ${skipped.join(', ')} skipped (a score was missing)` : null,
    median ? 'record is head-to-head only; the league\'s median games are not in it' : null,
    disagree ? `Sleeper's own standings differ for ${disagree} team${disagree === 1 ? '' : 's'} — it may not have processed the latest week yet` : null,
  ].filter(Boolean).join(' · ');
}

/* trade: two sides on basis() per game (projected, or season when none) */

const PICK_CAP = 40;

function renderTrade(host) {
  const byId = rowsById();
  const all = rows();
  const { give, get } = state.players.trade;
  const minG = state.players.minGames;
  const picked = new Set([...give, ...get]);
  const b = basis();
  const sideOf = (which) => season.tradeSide(state.players.trade[which], byId, minG, b.key);
  const A = sideOf('give');
  const B = sideOf('get');

  const ownerTxt = (r) => (r.owner ? (r.owner.mine ? 'yours' : r.owner.label) : 'free agent');

  const sideRows = (which, side) => side.rows.map((r) => {
    const short = side.short.includes(r.id);
    return `<li><span class="cm-row is-static${short ? ' is-short' : ''}">
        <span class="cm-slot num">${r.games}g</span>
        <span class="cm-who"><span class="cm-name">${esc(r.name)}</span>
          <span class="cm-sub">${esc(r.pos)} ${esc(r.team)} · ${esc(ownerTxt(r))}${
            short ? (r[b.key] == null && r.games >= minG ? ' · not projected, not counted' : ` · under ${minG} games, not counted`) : ''}</span></span>
        <span class="cm-n num">${n1(r.pts)}</span>
        <span class="cm-n num">${n1(r[b.key])}</span>
        <button type="button" class="tr-x" data-trade-del="${which}" data-id="${esc(r.id)}"
                aria-label="Remove ${esc(r.name)}">×</button>
      </span></li>`;
  }).join('');

  const sideBlock = (which, title, side) => `
      <div class="cm-head is-flat"><h3>${title}</h3>
        <span class="cm-cols num"><span>Pts</span><span>${b.col}</span><span></span></span></div>
      ${side.rows.length ? `<ol class="cm-list">${sideRows(which, side)}</ol>`
        : `<p class="pl-note">Add players from the list with ${which === 'give' ? 'Give' : 'Get'}.</p>`}
      <div class="cm-sep cm-total">${b.col} ${side.ppg.toFixed(1)} over ${side.counted} player${side.counted === 1 ? '' : 's'}${
        side.short.length ? ` · ${side.short.length} not counted (under ${minG} games${b.key === 'proj' ? ' or not projected' : ''})` : ''} · season ${side.pts.toFixed(1)} pts${
        side.missing.length ? ` · ${side.missing.length} with no stats this season, not counted` : ''}</div>`;

  // The comparison is between counted players only, and says so whenever
  // anyone was left out: a side reading 0.0 because its only player is under
  // the minimum is not a side worth nothing, and a green "+10" over it would
  // be the confident wrong answer this view exists to avoid.
  const delta = Math.round((B.ppg - A.ppg) * 10) / 10;
  const short = A.short.length + B.short.length;
  const comparable = A.counted && B.counted;
  const verdict = !A.rows.length || !B.rows.length
    ? 'Put players on both sides to compare.'
    : !comparable
    ? `Nothing to compare yet: ${A.counted ? 'the get' : 'the give'} side has no player with ${minG}+ games. Lower Min games to count them.`
    : `You get ${delta > 0 ? '+' : ''}${delta.toFixed(1)} ${b.per}${
      A.counted !== B.counted
        ? ` in a ${A.counted}-for-${B.counted}; per-game sums assume every player starts, so the side with more players reads high`
        : ''}${short ? `, leaving out ${short} player${short === 1 ? '' : 's'} under ${minG} games` : ''}.`;
  const tone = !comparable || short ? '' : delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : '';

  const pool = season.filterRows(all, { q: state.players.q })
    .filter((r) => !picked.has(r.id))
    .sort((x, y) => (y[b.key] ?? -1) - (x[b.key] ?? -1) || String(x.name).localeCompare(String(y.name)));
  const poolRows = pool.slice(0, PICK_CAP).map((r) => `<li><span class="cm-row tr-pick is-static${
      r.games < minG ? ' is-short' : ''}">
      <span class="cm-slot num">${r.games}g</span>
      <span class="cm-who"><span class="cm-name">${esc(r.name)}</span>
        <span class="cm-sub">${esc(r.pos)} ${esc(r.team)} · ${esc(ownerTxt(r))}</span></span>
      <span class="cm-n num">${n1(r[b.key])}</span>
      <span class="tr-add">
        <button type="button" data-trade-add="give" data-id="${esc(r.id)}" aria-label="Give ${esc(r.name)}">Give</button>
        <button type="button" data-trade-add="get" data-id="${esc(r.id)}" aria-label="Get ${esc(r.name)}">Get</button>
      </span>
    </span></li>`).join('');

  host.innerHTML = `<div class="pl-compare">
      <div class="cm-side">
        <p class="tr-verdict${tone}">${esc(verdict)}
          ${picked.size ? '<button type="button" class="tr-clear" data-trade-clear>Clear</button>' : ''}</p>
        ${sideBlock('give', 'You give', A)}
        ${sideBlock('get', 'You get', B)}
      </div>
      <div class="cm-side">
        <div class="cm-head"><h3>Players · by ${b.key === 'proj' ? 'projected' : 'season'} points per game</h3></div>
        ${poolRows ? `<ol class="cm-list">${poolRows}</ol>` : '<p class="pl-note">No player matches that search.</p>'}
        ${pool.length > PICK_CAP ? `<p class="pl-note">${pool.length - PICK_CAP} more — search to narrow.</p>` : ''}
      </div>
    </div>`;

  $('#pl-meta').textContent = [
    `Pts: season through week ${state.season.through}`,
    `valued on ${b.words}`,
    `players under ${minG} game${minG === 1 ? '' : 's'}${b.key === 'proj' ? ' or not projected' : ''} listed but not counted`,
    scoringNote(),
  ].join(' · ');
}

/* finder: trades that improve both teams' best lineup (js/trades.js) */

// The search is ~0.1-0.3 s on a 12-team league, so it runs once per set of
// inputs, not on every render: the season rows, the rosters object Sleeper
// last returned, and the minimum games.
let finderCache = null;

function finderResult() {
  const s = state.sleeper;
  const by = basis().key;
  const key = `${signature()}:${state.players.minGames}:${by}`;
  if (finderCache && finderCache.key === key && finderCache.rosters === s.rosters) return finderCache;
  const positions = s.league?.roster_positions || [];
  const t0 = performance.now();
  let res = null;
  let error = null;
  try {
    res = trades.findTrades({
      slots: slotsOfLeague(),
      rosterSize: positions.filter((p) => p !== 'IR' && p !== 'TAXI').length,
      mine: s.myRosterId,
      rosters: s.rosters || [],
      byId: rowsById(),
      minGames: state.players.minGames,
      by,
    });
  } catch (e) {
    console.error('[players] trade finder failed', e);
    error = e.message || String(e);
  }
  finderCache = { key, rosters: s.rosters, res, error, ms: Math.round(performance.now() - t0) };
  return finderCache;
}

function renderFinder(host) {
  if (!state.sleeper.leagueId || !state.sleeper.myRosterId || !state.sleeper.rosters) {
    host.innerHTML = `<p class="pl-msg">Connect Sleeper to find trades.
      <span class="pl-sub">It searches your roster against every other roster in your league.</span></p>`;
    return;
  }
  const { res, error, ms } = finderResult();
  if (error) {
    host.innerHTML = `<p class="pl-msg">Could not search for trades.
      <span class="pl-sub">${esc(error)}</span></p>`;
    return;
  }
  const byId = rowsById();
  const minG = state.players.minGames;
  const b = basis();
  const who = (id) => {
    const r = byId.get(id);
    return `<span class="fd-p">${esc(r?.name || playerLabel(id).name)}
      <span class="fd-pos">${esc(r?.pos || '')} ${n1(r?.[b.key])}</span></span>`;
  };
  const g1 = (v) => `+${v.toFixed(1)}`;

  const items = res.trades.map((t, i) => {
    const notes = [
      t.freesSpot === 'mine' ? 'frees a roster spot for you' : '',
      t.freesSpot === 'theirs' ? 'frees a roster spot for them' : '',
      t.mustCut === 'mine' ? 'your roster is full: you cut a bench player' : '',
      t.mustCut === 'theirs' ? 'their roster is full: they cut a bench player' : '',
    ].filter(Boolean);
    return `<li><button type="button" class="fd-row" data-finder="${i}"
        aria-label="Load trade ${i + 1} into Trade mode">
      <span class="fd-team">${esc(teamLabel(t.rosterId))}</span>
      <span class="fd-gain num"><span class="pl-up">You ${g1(t.gain.mine)}</span> · Them ${g1(t.gain.theirs)}</span>
      <span class="fd-side"><span class="fd-lbl">Give</span>${t.give.map(who).join('')}</span>
      <span class="fd-side"><span class="fd-lbl">Get</span>${t.get.map(who).join('')}</span>
      ${notes.length ? `<span class="fd-note">${esc(notes.join(' · '))}</span>` : ''}
    </button></li>`;
  }).join('');

  // Everyone the search could not value, by reason and team. Never dropped
  // quietly: a league full of rookies under the minimum would otherwise read
  // as "no trades" when it means "not enough games to judge".
  const left = [
    [res.short, `under ${minG} game${minG === 1 ? '' : 's'}${b.key === 'proj' ? ' or not projected' : ''}`],
    [res.held, 'on IR or taxi'],
    [res.missing, 'no stats this season'],
    [res.noPos, 'no position'],
  ].filter(([list]) => list.length);
  const leftN = left.reduce((n, [list]) => n + list.length, 0);
  const leftHtml = leftN ? `<details class="fd-left"><summary>${leftN} rostered player${
      leftN === 1 ? '' : 's'} not searched</summary>${left.map(([list, why]) => `<p><strong>${esc(why)}</strong>: ${
      list.map((x) => `${esc(byId.get(x.id)?.name || playerLabel(x.id).name)} (${esc(teamLabel(x.rosterId))})`).join(', ')}</p>`).join('')}</details>` : '';

  const more = res.total - res.trades.length;
  host.innerHTML = `<div class="fd">
      <p class="pl-note">Trades that raise <strong>both</strong> teams' best weekly lineup, valued on
        ${esc(b.words)}. Ranked by the smaller of the two gains, the one the other manager
        would also take. Tap one to open it in Trade, whose verdict sums the players' points per
        game without lineups, so a 2-for-1 that helps both lineups can read negative there.</p>
      ${items ? `<ol class="cm-list fd-list">${items}</ol>`
        : `<p class="pl-msg">No 1-for-1, 2-for-1 or 1-for-2 trade improves both lineups.
            <span class="pl-sub">Searched ${res.searched.teams} team${res.searched.teams === 1 ? '' : 's'}${
              leftN ? `; ${leftN} rostered players were not searched (below)` : ''}.</span></p>`}
      ${more > 0 ? `<p class="pl-note">${more} more mutual trade${more === 1 ? '' : 's'} not shown.</p>` : ''}
      ${leftHtml}
    </div>`;

  $('#pl-meta').textContent = [
    `Best lineup on ${b.words}`,
    `players with ${minG}+ game${minG === 1 ? '' : 's'}`,
    'both gains above 0',
    `${res.searched.teams} teams, ${res.searched.evaluated.toLocaleString()} trades valued in ${ms} ms`,
    scoringNote(),
  ].join(' · ');
}

function renderTool(host) {
  const m = state.players.mode;
  // Each tool writes its own meta line only once it can draw; until then the
  // previous mode's would otherwise describe numbers that are not on screen.
  $('#pl-meta').textContent = '';
  if (m === 'bench') renderBench(host);
  else if (m === 'luck') renderLuck(host);
  else if (m === 'proj') { projView.render(host); projView.ensure(); }
  else if (m === 'usage') usageUi.render(host, rows());
  else if (m === 'finder') renderFinder(host);
  else if (m === 'recap') renderRecap(host);
  else renderTrade(host);
}

export function render() {
  rec.ensure();
  const host = $('#pl-table');
  if (!host) return;

  syncControls();

  // Before any early return: the badge is read from the feed, whatever this
  // view is doing.
  const wa = currentAlerts();
  renderAlerts(wa);
  addsUi.renderStrip();
  notifyAlerts(wa);

  // Every arrangement reads the same rows; only the layout differs, so the
  // loading and error states below are shared and land in whichever
  // container is on screen.
  const mode = state.players.mode;
  const compare = mode === 'compare';
  const tool = TOOLS.has(mode);
  const cmp = $('#pl-compare');
  const toolEl = $('#pl-tool');
  host.hidden = compare || tool;             // #pl-table is itself the .pl-wrap
  if (cmp) cmp.hidden = !compare;
  if (toolEl) toolEl.hidden = !tool;
  const place = (html) => {
    if (tool && toolEl) toolEl.innerHTML = html;
    else if (compare && cmp) cmp.innerHTML = html;
    else host.innerHTML = html;
    $('#pl-meta').textContent = '';
  };

  // Defences has its own data path (defvpos-ui.js) and needs none of the
  // season files, so it must not wait behind their loading screen.
  if (mode === 'dvp') { if (toolEl) dvpUi.render(toolEl); return; }
  // Streamers reads this week's projections and the rosters, not the season
  // files, so it does not wait behind them either.
  if (mode === 'stream') { if (toolEl) streamUi.render(toolEl); return; }
  if (mode === 'nextup') { if (toolEl) nextUpUi.render(toolEl); return; }
  // ROS reads future weeks' projections, not the season files.
  if (mode === 'ros') { if (toolEl) rosUi.render(toolEl); return; }
  // Adds & drops: the same weeks, the rosters and who you may still face.
  if (mode === 'adds') { if (toolEl) addsUi.render(toolEl); return; }
  // FAAB reads the league's transactions, not the season files.
  if (mode === 'faab') { if (toolEl) faabUi.render(toolEl); return; }

  const s = state.season;
  if (s.error && !s.loaded) {
    place(`<p class="pl-msg">Could not load season stats.<br>
      <span class="pl-sub">${esc(s.error)}</span></p>`);
    return;
  }
  if (!s.loaded) {
    const got = s.weeks.size;
    place(`<p class="pl-msg">Loading the season…
      <span class="pl-sub">${got ? `${got} week${got === 1 ? '' : 's'} in` : 'one file per week'}</span></p>`);
    return;
  }

  if (compare) { renderCompare(); return; }
  if (tool) { if (toolEl) renderTool(toolEl); return; }

  const all = scoped();
  const filtered = season.filterRows(all, state.players);
  const sorted = season.sortRows(filtered, state.players.sort, state.players.dir);

  host.innerHTML = `<table class="pl-table">
      <thead><tr>${head()}</tr></thead>
      <tbody>${body(sorted)}</tbody>
    </table>`;
  $('#pl-meta').textContent = meta(sorted.length, Math.min(sorted.length, TABLE_CAP));
}

// The chips and the scope button live in the markup so that typing in the
// search box never rebuilds the box it is typed into.
function syncControls() {
  const p = state.players;
  const compare = p.mode === 'compare';

  for (const b of document.querySelectorAll('#pl-mode [data-mode]')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === p.mode));
  }

  // Compare mode takes the position from the selected lineup slot and the
  // ownership from the two columns, so those two controls would be controls
  // that control nothing. The minimum-games control is the opposite: it only
  // means anything once a free agent is being judged as a replacement.
  // The season tools say what they read in their own meta line: bench and luck
  // are whole-league, completed-weeks views with no filter that applies, and
  // trade ranks on season per-game whatever the scope chip says.
  const tool = TOOLS.has(p.mode);
  const show = (sel, on) => { const el = $(sel); if (el) el.hidden = !on; };
  // Projection accuracy is a tool that still filters by position and search,
  // and judges a player only on the minimum sample, like Compare and Trade.
  const proj = p.mode === 'proj';
  // Streamers filters by position and search like the table; it is always
  // free agents and always this week, so ownership and scope would do nothing.
  // Next up filters by position and search too (search matches team or name).
  // Adds & drops filters its tables the same way; its first list is not filtered.
  const stream = p.mode === 'stream' || p.mode === 'nextup' || p.mode === 'adds';
  // Usage and FAAB filter by position and search too; Usage is always free
  // agents and the latest completed week, FAAB always the whole season.
  const usage = p.mode === 'usage' || p.mode === 'faab';
  // ROS filters like the table (position, ownership, search); it has no
  // minimum-games control, because it divides by nothing played.
  const ros = p.mode === 'ros';
  show('#pl-pos', !compare && (!tool || proj || stream || usage || ros));
  show('#pl-own', !compare && (!tool || ros));
  show('#pl-scope', !tool);
  show('#pl-q', p.mode !== 'bench' && p.mode !== 'luck' && p.mode !== 'finder' && p.mode !== 'recap');
  show('#pl-min', compare || p.mode === 'trade' || p.mode === 'finder' || proj);

  const min = $('#pl-min-n');
  if (min && min.value !== String(p.minGames)) min.value = String(p.minGames);

  for (const b of document.querySelectorAll('#pl-pos [data-pos]')) {
    b.setAttribute('aria-pressed', String(b.dataset.pos === p.pos));
  }
  for (const b of document.querySelectorAll('#pl-own [data-own]')) {
    b.setAttribute('aria-pressed', String(b.dataset.own === p.own));
  }

  const scope = $('#pl-scope');
  if (scope) {
    const wk = state.weekOverride || state.week || state.season.through;
    scope.querySelector('[data-scope="season"]')?.setAttribute('aria-pressed', String(p.week == null));
    const weekBtn = scope.querySelector('[data-scope="week"]');
    if (weekBtn) {
      weekBtn.setAttribute('aria-pressed', String(p.week != null));
      weekBtn.textContent = wk ? `Week ${wk}` : 'Week';
      weekBtn.disabled = !wk;
    }
  }
}

/* ---------- loading ---------- */

// A page left open: the week in play and Sleeper's week number are read again
// hourly (~70 KB; finished weeks come from the cache), a week that did not load
// after ten minutes. Both hang off the roster poll below.
const REFRESH_MS = 36e5;
const RETRY_MS = 6e5;

// Called on first open rather than at boot - the live feed never needs these
// files, and nine of them is ~600 KB - except that a connected league loads
// them in the background for the waiver badge (onSleeperChange).
export async function ensureLoaded() {
  const s = state.season;
  if (s.loading) return;
  if (s.loaded && Date.now() - s.at < (s.missing.length || s.kept.length ? RETRY_MS : REFRESH_MS)) return;
  s.loading = true;
  s.error = null;
  render();

  try {
    await season.loadSeason(() => { invalidate(); render(); });
  } catch (e) {
    console.error('[players] season load failed', e);
    s.error = e.message || String(e);
  } finally {
    s.loading = false;
    invalidate();
  }
  // A league with other rules connected while this was loading: onSleeperChange
  // could not reset a load that had not finished, so these points are scored
  // under the old rules. Now that the load is over, throw them away and go
  // again. (The background load for the waiver badge makes this race likely.)
  if (s.loaded && s.rulesTag !== season.rulesTag()) {
    s.weeks = new Map();
    s.loaded = false;
    s.through = 0;
    ensureLoaded();
    return;
  }
  render();
}

/* ---------- wiring ---------- */

export function wire() {
  const root = $('#players');
  if (!root) return;

  root.addEventListener('click', (e) => {
    if (projView.onClick(e)) return;
    if (dvpUi.onClick(e)) return;
    if (recapUi.onClick(e)) return;
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      const key = sortBtn.dataset.sort;
      const p = state.players;
      // Same column twice flips direction; a new column starts in the
      // direction that column is interesting in.
      if (p.sort === key) p.dir = p.dir === 'desc' ? 'asc' : 'desc';
      else { p.sort = key; p.dir = (key === 'name' || key === 'pos' || key === 'owner') ? 'asc' : 'desc'; }
      render();
      return;
    }

    // An alert opens Compare on the starter it beats, where the free agent
    // sits in the right-hand list on the same basis.
    const alert = e.target.closest('[data-alert-slot]');
    if (alert) {
      state.players.mode = 'compare';
      // Alerts are season-wide; Compare's free-agent list drops anyone with
      // no row in a selected week, so a week scope would hide the very
      // player the alert names.
      state.players.week = null;
      state.players.slot = Number(alert.dataset.alertSlot);
      render();
      return;
    }

    if (e.target.closest('[data-adds-open]')) { state.players.mode = 'adds'; render(); return; }

    const mode = e.target.closest('[data-mode]');
    if (mode) { state.players.mode = mode.dataset.mode; render(); return; }

    const bweek = e.target.closest('[data-bweek]');
    if (bweek) {
      state.players.benchWeek = Number(bweek.dataset.bweek);
      render();
      // Stacked (a phone), the lineup is under all the weeks and the tap
      // would change nothing on screen. Read from the layout itself rather
      // than a third copy of the phone media query.
      const sides = document.querySelectorAll('#pl-tool .cm-side');
      if (sides.length === 2 && sides[1].offsetTop > sides[0].offsetTop) {
        sides[1].scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
      return;
    }

    const add = e.target.closest('[data-trade-add]');
    if (add) {
      const t = state.players.trade;
      const id = add.dataset.id;
      // One player on one side: adding him to the other moves him.
      t.give = t.give.filter((x) => x !== id);
      t.get = t.get.filter((x) => x !== id);
      t[add.dataset.tradeAdd].push(id);
      render();
      return;
    }
    // A finder suggestion opens in Trade mode, where the existing verdict
    // judges it on the same per-game basis.
    const fd = e.target.closest('[data-finder]');
    if (fd) {
      const t = finderCache?.res?.trades[Number(fd.dataset.finder)];
      if (t) {
        state.players.trade = { give: t.give.slice(), get: t.get.slice() };
        state.players.mode = 'trade';
        render();
      }
      return;
    }
    const del = e.target.closest('[data-trade-del]');
    if (del) {
      const t = state.players.trade;
      t[del.dataset.tradeDel] = t[del.dataset.tradeDel].filter((x) => x !== del.dataset.id);
      render();
      return;
    }
    if (e.target.closest('[data-trade-clear]')) {
      state.players.trade = { give: [], get: [] };
      render();
      return;
    }

    const slot = e.target.closest('[data-slot]');
    if (slot) { state.players.slot = Number(slot.dataset.slot); render(); return; }

    const pos = e.target.closest('[data-pos]');
    if (pos) { state.players.pos = pos.dataset.pos; render(); return; }

    const own = e.target.closest('[data-own]');
    if (own) { state.players.own = own.dataset.own; render(); return; }

    const scope = e.target.closest('[data-scope]');
    if (scope) {
      state.players.week = scope.dataset.scope === 'season'
        ? null
        : (state.weekOverride || state.week || state.season.through || null);
      render();
    }
  });

  // The recap's week picker is drawn into #pl-tool, so it is heard here.
  root.addEventListener('change', (e) => { recapUi.onChange(e); });

  // How much of a sample counts as evidence is the manager's call, not a
  // constant: one 30-point week makes a waiver flyer top the per-game table.
  const min = $('#pl-min-n');
  min?.addEventListener('change', () => {
    const v = Math.max(1, Math.min(18, Number(min.value) || 1));
    state.players.minGames = v;
    min.value = String(v);
    render();
  });

  const q = $('#pl-q');
  q?.addEventListener('input', () => { state.players.q = q.value; render(); });
  // Escape clears the search rather than leaving a filter you cannot see the
  // cause of; it does not close the view, which Escape does nowhere else here.
  q?.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !q.value) return;
    q.value = '';
    state.players.q = '';
    render();
    e.stopPropagation();
  });
}

// Called by main.js when the Sleeper layer settles. A league arriving changes
// two things at once: who owns each player, and - if it arrived after the
// weekly files were already scored - which rules those points were computed
// under. The second is compared against the tag the season was actually loaded
// with rather than against the last thing this function saw, because the first
// connect races the first load and a guard on "what changed since last time"
// cannot see a race it was never told about.
// When the projections arrive (or fail), the basis changes: rebuild the rows
// and redraw, which recomputes the alerts and the badge.
rosUi.onLoaded(() => { invalidate(); finderCache = null; render(); });
rec.onLoaded(() => render());
addsUi.onLoaded(() => render());

// `feedIn` settles once the page's first plays and box scores are in.
export function onSleeperChange(feedIn = null) {
  invalidate();                               // ownership, at minimum
  if (!faabUi.isFor(state.sleeper.leagueId)) faabUi.reset();
  // A different league has different matchups. A fresh object also orphans
  // any load in flight for the old league, which then discards its result.
  const mu = state.season.matchups;
  const held = mu.loadingKey || mu.key;
  if (held && !held.startsWith(`${state.sleeper.leagueId}:`)) {
    state.season.matchups = { key: null, loadingKey: null, weeks: new Map(), loading: false, error: null };
  }

  const tag = season.rulesTag();
  if (state.season.loaded && state.season.rulesTag !== tag) {
    state.season.weeks = new Map();
    state.season.loaded = false;
    state.season.through = 0;
  }
  season.pruneCache(tag);

  // The waiver badge has to be right before the view is ever opened, so a
  // connected league loads the season in the background, after the feed's
  // first polls. Scored weeks are cached, so after the first load this is
  // the current week's file (~70 KB gzipped) and the trending list. Drawing
  // the badge also asks for the rest of the season's projections (basis()),
  // sixteen files as big as the one the header is waiting for.
  if (state.view === 'players') { ensureLoaded(); render(); }
  Promise.resolve(feedIn).then(() => {
    if (state.sleeper.leagueId) ensureTrending();
    render();
    setTimeout(() => { if (state.sleeper.leagueId && state.sleeper.myRosterId) ensureLoaded(); }, 4000);
  });
}

// The scoreboard poll: a game that kicked off, ended or was called off changes
// who can still be added or used this week. Nothing is drawn otherwise.
export function onSlate() { if (addsUi.moved()) render(); }

// The league poller refreshes rosters every ten minutes: a claim, a drop or a
// lineup change moves both ownership and the alerts.
export function onRostersChange() {
  invalidate();
  // Read again, or try again after a failure - never the first load, which
  // onSleeperChange() holds back until the feed's first polls are done.
  if (state.season.loaded || state.season.error) ensureLoaded();
  if (state.sleeper.leagueId) ensureTrending();
  else render();
}
