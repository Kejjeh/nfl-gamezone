// Adds & drops: the view (the Players view's "Adds & drops" mode), the strip
// above the other modes and its share of the header badge. The logic is
// adds.js; this file gathers its inputs from state and draws.
//
// Nothing here is asked for by hand: the comparison is made as soon as the
// league, the rosters and the projections are in, and again whenever one of
// them changes, so it is on the page whichever week it is opened.
//
// It adds one load of its own to a connected page: the league's schedule and
// playoff odds (playoffs-ui.js, about 17 small requests an hour, shared with
// the Playoffs tab and the recap; about 35 in the first two weeks of a season,
// when the odds cannot be worked out and the pairings are read here). The weeks' projections are the ones the
// waiver alerts already read (ros-ui.js), and the week on screen is the
// header's own copy (projections.js), which is minutes old, not hours.
import { state } from './state.js';
import * as espn from './espn.js';
import * as sleeper from './sleeper.js';
import * as season from './season.js';
import * as rosUi from './ros-ui.js';
import * as poUi from './playoffs-ui.js';
import * as po from './playoffs.js';
import { rosValues } from './ros.js';
import { isOut } from './winprob.js';
import { budgets, waiverMode } from './faab.js';
import { warning, clock } from './freshness-ui.js';
import { ADDS_RULE, compare, schedule, roundWeeks } from './adds.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : v.toFixed(1));
const plus = (v) => `+${v.toFixed(1)}`;
const span = (ws) => (ws.length < 2 ? `week ${ws[0]}`
  : ws.at(-1) - ws[0] === ws.length - 1 && ws.length > 2 ? `weeks ${ws[0]}–${ws.at(-1)}`
    : `weeks ${ws.slice(0, -1).join(', ')} and ${ws.at(-1)}`);

const LIST = 30;            // free players listed; the search reaches the rest
const HOUR = 36e5;
const MINUTE = 6e4;

const listeners = new Set();
export function onLoaded(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const redraw = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } };

/* ---------- the inputs ---------- */

// The last season the odds were worked out from, kept while they are read
// again, so an hourly refresh does not blank the view.
let held = null;

function seasonNow() {
  const id = state.sleeper.leagueId;
  // Background work: it queues behind the season files, which queue behind the
  // feed's first polls (players.js), unless the view itself is open.
  const open = state.view === 'players' && state.players.mode === 'adds';
  const mine = (c) => (c?.leagueId === id && c.me === state.sleeper.myRosterId ? c : null);
  if (!open && !state.season.loaded && !state.season.error) return { cur: mine(held), pending: !mine(held), error: null };
  const o = poUi.oddsFor(redraw);
  const c = mine(poUi.current());
  // The season came but its bracket did not answer: the odds already here are
  // better than none, and the view says how old they are.
  const kept = !!(c && !c.title && poUi.readFailed(c.titleError) && mine(held)?.title);
  if (c?.season && !kept) held = c;
  const use = mine(held);
  return { cur: use, pending: !use && o.loading, error: o.error || (kept ? c.titleError : null) };
}

// Who plays whom, straight from Sleeper, for the weeks the odds say nothing
// about: they need two booked weeks, and week 1 is when most adds are made.
// Kept week by week: one that does not answer costs that week alone, and only
// it is asked for again, less and less often. The page is drawn again only
// when something new came in.
const RETRY = [1, 5, 15, 60];           // minutes
let pairs = { id: null, rows: new Map(), at: new Map(), failed: new Map(), loading: false };
function schedulePairs(weeks) {
  const id = state.sleeper.leagueId;
  if (pairs.id !== id) pairs = { id, rows: new Map(), at: new Map(), failed: new Map(), loading: false };
  const p = pairs;
  const due = weeks.filter((w) => {
    const f = p.failed.get(w);
    if (f) return Date.now() - f.at >= RETRY[Math.min(f.n, RETRY.length) - 1] * MINUTE;
    return !p.at.has(w) || Date.now() - p.at.get(w) > HOUR;
  });
  if (due.length && !p.loading) {
    p.loading = true;
    const before = JSON.stringify([...p.rows]) + [...p.failed.keys()];
    Promise.all(due.map(async (w) => {
      try {
        const got = await sleeper.getMatchups(id, w) || [];
        p.rows.set(w, got.map((r) => ({ roster_id: r.roster_id, matchup_id: r.matchup_id })));
        p.at.set(w, Date.now());
        p.failed.delete(w);
      } catch (e) {
        p.failed.set(w, { n: (p.failed.get(w)?.n || 0) + 1, at: Date.now(), error: e.message || String(e) });
      }
    })).then(() => {
      p.loading = false;
      if (pairs !== p) return;
      if (JSON.stringify([...p.rows]) + [...p.failed.keys()] !== before) redraw();
      const wait = [...p.failed.values()].map((f) => f.at + RETRY[Math.min(f.n, RETRY.length) - 1] * MINUTE - Date.now());
      if (wait.length) setTimeout(() => { if (pairs === p && state.sleeper.leagueId === id) schedulePairs(weeks); }, Math.max(1000, Math.min(...wait) + 50)).unref?.();
    });
  }
  // Settled once every week asked for has been answered or has failed.
  return { rows: p.rows, done: weeks.every((w) => p.at.has(w) || p.failed.has(w)), error: weeks.map((w) => p.failed.get(w)?.error).find(Boolean) || null,
    bad: weeks.filter((w) => p.failed.has(w)) };
}

const teamOf = (rows, pid) => rows.get(pid)?.team || sleeper.playerTeam(pid) || pid;
const started = (team) => { const g = espn.lineupGame(team); return !!g && g.state !== 'pre'; };
// Sleeper still projects a player whose game was called off.
const calledOff = (team) => !espn.lineupGame(team) && !!espn.gameForTeam(team);

// The simulation's own words name every roster by number; this is all they say.
const said = (e) => (/^fewer than two booked weeks/.test(e || '') ? 'the season needs two finished weeks before the odds can be worked out' : e);

let memo = null;

// The games as the last answer saw them; moved() is asked after every
// scoreboard poll, so a kickoff shows within the minute.
let slateSeen = null;
const slate = () => {
  const games = [...state.games.values()];
  // With games on, the lineups count too: a starter swapped in just before his
  // kickoff arrives with the next matchup poll.
  const s = state.sleeper;
  const on = games.some((g) => g.state && g.state !== 'pre') && games.some((g) => g.state === 'pre')
    && String(s.matchupsKey).endsWith(`:${state.week}`);
  return `${state.week}|${games.map((g) => `${g.id}${g.state}${g.calledOff ? 'x' : ''}`).join()}|${on ? (s.matchups || []).map((r) => r.starters).join(';') : ''}`;
};
export const moved = () => slateSeen != null && !!state.sleeper.leagueId && state.sleeper.myRosterId != null && slateSeen !== slate();

// { ok: true, res, ... } or { ok: false, why }. `why` is ready to print.
export function result({ fetch: go = true } = {}) {
  slateSeen = slate();
  const s = state.sleeper;
  if (!s.leagueId || !s.league || !s.rosters) return { ok: false, why: 'Connect a Sleeper league to compare every free player with your roster and with the teams you may face.' };
  if (s.myRosterId == null) return { ok: false, why: 'This Sleeper account has no team in the league, so there is nothing to compare.' };
  if (!s.players) return { ok: false, why: 'Waiting for the player list…' };
  if (rosUi.leagueOver()) return { ok: false, why: 'The league’s season is over.' };
  const wk = rosUi.weekly({ fetch: go });
  if (wk.status === 'loading') return { ok: false, why: 'Loading Sleeper’s projections for every week left…' };
  if (wk.status !== 'ready') return { ok: false, why: `No comparison: ${esc(wk.reason)}.` };

  /* the weeks: the one under way, if the page shows it, then those to come */
  const pr = state.projections;
  const shown = Number(state.week) || null;
  const live = wk.from - 1;
  const games = [...state.games.values()];
  const underWay = live <= wk.champ && shown === live && games.some((g) => g.state && g.state !== 'pre') && games.some((g) => g.state === 'pre');
  const read = underWay && pr.week === live && !!pr.rows;
  const list = wk.weeks.map((w) => (w.week === pr.week && pr.rows ? { ...w, rows: pr.rows, at: pr.at, error: null } : w));
  if (read) list.unshift({ week: live, rows: pr.rows, at: pr.at, live: true });
  const got = list.filter((w) => w.rows);
  const failed = list.filter((w) => !w.rows);
  if (!got.length) {
    return { ok: false, why: wk.weeks.length ? `Sleeper has no projections for ${span(wk.weeks.map((w) => w.week))}.<br><span class="pl-sub">${esc(failed[0]?.error)}</span>`
      : underWay ? 'Loading this week’s projections…'
        : 'The last week that counts is under way or over: no add can change it from here.' };
  }

  /* who you may face */
  const odds = seasonNow();
  const start = Number(s.league.settings?.playoff_week_start) || Infinity;
  const booked = odds.cur?.season.remaining.map((r) => r.week) || [];
  const need = got.map((w) => w.week).filter((w) => w < start && !booked.includes(w));
  const back = need.length && !odds.pending ? schedulePairs(need) : null;
  const rows = new Map(back?.rows || []);
  // The header's own copy is a minute old, the pairings up to an hour.
  if (s.matchups && String(s.matchupsKey).endsWith(`:${shown}`)) rows.set(shown, s.matchups);
  const settled = !odds.pending && (!back || back.done);

  const liveKey = read ? `${s.matchupsAt}:${games.map((g) => `${g.id}${g.state}`).join()}` : games.filter((g) => g.calledOff).map((g) => g.id).join();
  const drawn = [...rows].map(([w, l]) => {
    const mine = l.find((r) => r.roster_id === s.myRosterId);
    return `${w}:${l.filter((r) => r.matchup_id != null && r.matchup_id === mine?.matchup_id).map((r) => r.roster_id)}`;
  }).join();
  const key = [drawn, s.leagueId, s.myRosterId, s.rostersAt, season.rulesTag(), got.map((w) => `${w.week}@${w.at}`).join(),
    failed.map((w) => w.week).join(), wk.schedule ? 1 : 0, odds.cur?.at, odds.error, back?.bad.join(), back?.error, settled, liveKey, shown].join('|');
  if (memo?.key === key) return memo.value;

  const scoring = season.settings();
  const values = rosValues({ weeks: got, scoring, playoff: wk.playoff, schedule: wk.schedule });
  const slots = (s.league.roster_positions || []).filter((p) => p !== 'BN' && p !== 'IR' && p !== 'TAXI');
  const size = (s.league.roster_positions || []).filter((p) => p !== 'IR' && p !== 'TAXI').length;
  const weeks = got.map((w, i) => {
    const o = { week: w.week };
    const off = w.week === shown ? (pid) => calledOff(teamOf(w.rows, pid)) : () => false;
    // A tag is about the next game. Sleeper drops a longer absence from the
    // later weeks itself.
    if (i === 0) o.out = (pid) => isOut(w.rows.get(pid)?.injury) || off(pid);
    if (w.live) {
      o.locked = (pid) => started(teamOf(w.rows, pid));
      o.lineups = new Map((rows.get(w.week) || []).map((r) => [r.roster_id, r.starters]));
    }
    return o;
  });
  const title = odds.cur?.title;
  const when = schedule({
    weeks: got.map((w) => w.week), me: s.myRosterId, remaining: odds.cur?.season.remaining || null,
    path: title?.path || null, sims: po.DEFAULTS.sims,
    weeksOf: roundWeeks(s.league, odds.cur?.bracket?.finalRound), playoffStart: start, rows,
  });
  const res = compare({
    slots, size, me: s.myRosterId, rosters: s.rosters, values, weeks, meet: when.meet, play: when.play,
    posOf: (pid) => sleeper.playerPos(pid) || (season.isTeamId(pid) ? 'DEF' : ''),
  });
  if (!res) return { ok: false, why: 'Your roster is not in Sleeper’s answer for this league.' };
  const value = {
    ok: true, res, values, when, settled, failed, liveLeftOut: !read && live <= wk.champ && Number(state.season.nflWeek) === live ? live : null,
    // Why an opponent is not known: the pairings for the regular season, the
    // odds for the playoffs. And odds kept past a failed refresh.
    start, pairsError: back?.error || null,
    oddsError: said((!odds.cur && odds.error) || (odds.cur && !title ? odds.cur.titleError : null)),
    oddsKept: odds.cur && odds.error ? odds.cur.at : null, oldest: Math.min(...got.map((w) => w.at)),
    left: waiverMode(s.league) === 'faab' ? new Map((budgets(s.league, s.rosters) || []).map((b) => [b.roster, b.left])) : new Map(),
  };
  memo = { key, value };
  return value;
}

/* ---------- words ---------- */

const nameOf = (c, pid) => state.sleeper.players?.[pid]?.[0] || c.values.get(pid)?.name || String(pid);
const subOf = (c, pid) => {
  const v = c.values.get(pid);
  const pos = v?.pos || sleeper.playerPos(pid) || (season.isTeamId(pid) ? 'DEF' : '');
  return [pos, v?.team || sleeper.playerTeam(pid)].filter((x, i, a) => x && a.indexOf(x) === i).join(' ');
};
const tagOf = (c, pid) => { const t = c.values.get(pid)?.injury; return t ? ` <span class="st-tag">${esc(t)}</span>` : ''; };
const rival = (id) => esc(sleeper.rosterLabel(id));
const oppOf = (c, pid, week) => c.values.get(pid)?.weeks.find((w) => w.week === week)?.opp;

// "+6.9 in week 17, 4.3 of it from no other free player (28% to meet)"
function helps(r, { short = false } = {}) {
  return r.weeks.map((w) => {
    const share = w.only >= w.gain - 0.05 ? (short ? 'nobody else free does' : 'which no other free player gives them')
      : w.only >= 0.05 ? (short ? `${n1(w.only)} from nobody else free` : `${n1(w.only)} of it from no other free player`)
        : (short ? 'others free do as much' : 'though others free give them as much');
    const met = w.meet >= 0.995 ? (short ? '' : 'you play them') : `${po.pct(w.meet)} to meet`;
    return short ? `${plus(w.gain)} in week ${w.week} (${[share, met].filter(Boolean).join(', ')})`
      : `${plus(w.gain)} in week ${w.week}, ${share} (${met})`;
  }).join('; ');
}

function dropWords(c, pid) {
  if (!pid) return 'You have an open roster spot.';
  const d = c.res.drops.find((x) => x.pid === pid);
  const lost = c.res.weeks.map((w, i) => ({ w, x: d.loss[i] })).filter((x) => x.x >= 0.05);
  const cost = lost.length ? `without him your lineup loses ${lost.map((x) => `${n1(x.x)} in week ${x.w}`).join(', ')}` : 'your lineup loses nothing';
  const to = d.rivals.map((r) => ({ r, w: r.weeks.filter((w) => w.meet >= ADDS_RULE.minMeet && w.gain >= 0.05) })).filter((x) => x.w.length)[0];
  const then = to ? ` He would then start for ${rival(to.r.id)} in ${span(to.w.map((w) => w.week))} (${plus(Math.max(...to.w.map((w) => w.gain)))}).` : '';
  return `Drop ${esc(nameOf(c, pid))}: ${cost}${d.locked ? ', once his week is over' : ''}.${then}`;
}

function card(c, k) {
  const lines = [];
  if (k.you) {
    lines.push(`<p><b class="ad-you">For you</b> ${k.you.weeks.map((w) => {
      const opp = oppOf(c, k.pid, w.week);
      return `${plus(w.net)} in week ${w.week}${opp ? ` against ${esc(opp)}` : ''}${w.play < 0.995 ? ` (${po.pct(w.play)} to play it)` : ''}`;
    }).join(', ')}${k.you.cost.length ? `, but ${k.you.cost.map((w) => `−${n1(-w.net)} in week ${w.week}`).join(', ')}` : ''} after the drop. ${dropWords(c, k.you.drop)}</p>`);
  }
  for (const r of k.rivals.slice(0, 2)) {
    lines.push(`<p><b class="ad-them">${k.kind === 'yours' ? 'If dropped' : 'If left free'}</b> ${rival(r.id)} ${helps(r)}.</p>`);
  }
  return `<li class="ad-card ${k.kind === 'yours' ? 'ad-hold' : k.you ? 'ad-add' : 'ad-block'}">
    <div class="ad-head"><span class="ad-what">${k.kind === 'yours' ? 'Yours, think before dropping' : k.you && k.rivals.length ? 'Free, helps you and them' : k.you ? 'Free, helps you' : 'Free, helps them'}</span>
      <span class="cm-name">${esc(nameOf(c, k.pid))}${tagOf(c, k.pid)}</span><span class="cm-sub">${esc(subOf(c, k.pid))}</span></div>
    ${lines.join('')}</li>`;
}

/* ---------- the strip and the badge ---------- */

// The headline players' ids, for the badge; empty while anything is loading.
export function flagged() {
  const c = result();
  return c.ok && c.settled ? c.res.key.slice(0, ADDS_RULE.shown).map((k) => String(k.pid)) : [];
}

export function renderStrip(host = $('#pl-adds')) {
  if (!host) return;
  const c = state.players.mode === 'adds' ? null : result();
  const key = c?.ok && c.settled ? c.res.key.slice(0, ADDS_RULE.shown) : [];
  host.hidden = !key.length;
  if (!key.length) { host.innerHTML = ''; return; }
  const line = (k) => {
    const bits = [];
    if (k.you) bits.push(`${plus(Math.max(...k.you.weeks.map((w) => w.net)))} for you in ${span(k.you.weeks.map((w) => w.week))}`);
    if (k.rivals.length) {
      const w = k.rivals[0].weeks.reduce((a, b) => (b.gain > a.gain ? b : a));
      bits.push(`${k.kind === 'yours' ? 'if dropped, ' : k.you ? 'if left, ' : ''}${plus(w.gain)} for ${rival(k.rivals[0].id)} in week ${w.week}`);
    }
    return `<li><button type="button" class="wa-item" data-adds-open title="Open Adds & drops">
      <span class="wa-who"><span class="cm-name">${esc(nameOf(c, k.pid))}</span>
        <span class="cm-sub">${esc(subOf(c, k.pid))} · ${k.kind === 'yours' ? 'yours' : 'free'} · ${bits.join(' · ')}</span></span></button></li>`;
  };
  host.innerHTML = `<div class="wa-head"><strong>Adds &amp; drops</strong>
      <span>${key.length} to weigh through ${`week ${Math.min(c.res.weeks[0] + ADDS_RULE.weeksAhead, c.res.weeks.at(-1))}`}, for you and for the teams you may face${key.length > 3 ? ` · ${key.length - 3} more inside` : ''}</span></div>
    <ol class="wa-list">${key.slice(0, 3).map(line).join('')}</ol>`;
}

/* ---------- the view ---------- */

const POSF = { QB: ['QB'], RB: ['RB'], WR: ['WR'], TE: ['TE'], FLEX: ['RB', 'WR', 'TE'], K: ['K'], DEF: ['DEF'] };
const cellPts = (p) => (p.locked ? '<span class="pl-sub" title="His game has started">started</span>'
  : p.out ? '<span class="pl-sub">out</span>'
    : p.kind === 'game' ? n1(p.pts)
      : `<span class="pl-sub">${({ bye: 'bye', unprojected: 'no proj', missing: 'no row', conflict: '?', unconfirmed: 'bye?' })[p.kind] || p.kind}</span>`);

function who(c, list) {
  const some = list.map((r) => ({ ...r, weeks: r.weeks.filter((w) => w.gain >= 0.05) })).filter((r) => r.weeks.length);
  if (!some.length) return `<span class="pl-sub">${c.res.rivals.length ? 'nobody you may face' : 'not known who you face'}</span>`;
  return some.slice(0, 2).map((r) => `<span class="ad-help"><b>${rival(r.id)}</b> ${helps({ ...r, weeks: r.weeks.slice(0, 2) }, { short: true })}${r.weeks.length > 2 ? '; more later' : ''}</span>`).join('')
    + (some.length > 2 ? `<span class="pl-sub">and ${some.length - 2} more</span>` : '');
}

let drawn = null;

export function render(host = $('#pl-tool')) {
  if (!host || state.players.mode !== 'adds') return;
  const meta = $('#pl-meta');
  if (meta) meta.textContent = '';
  const c = result();
  if (!c.ok) { host.innerHTML = `<p class="pl-msg">${c.why}</p>`; return; }
  const { res, when } = c;
  const wks = res.weeks;
  const r = ADDS_RULE;
  const near = wks.filter((w) => w <= wks[0] + r.weeksAhead);
  const p = state.players;
  const shown = Number(state.week) || null, nfl = Number(state.season.nflWeek) || null;
  const q = (p.q || '').trim().toLowerCase();
  const posOk = (pid) => p.pos === 'all' || (POSF[p.pos] || []).includes(c.values.get(pid)?.pos || sleeper.playerPos(pid) || (season.isTeamId(pid) ? 'DEF' : ''));
  const fits = (pid) => posOk(pid) && (!q || nameOf(c, pid).toLowerCase().includes(q) || subOf(c, pid).toLowerCase().includes(q));
  const th = (w) => `<th class="pl-c-num">Wk ${w}</th>`;
  const scroll = (html) => `<div class="dvp-scroll">${html}</div>`;

  const out = when.play.size && [...when.play.values()].every((x) => !(x > 0));
  const key = res.key.slice(0, r.shown);
  const dark = near.filter((w) => when.unknown.includes(w));
  const seen = near.length > dark.length;
  const note = [
    dark.length && c.settled ? `Who you may face in ${span(dark)} is not known, so what they would gain is not looked at there.` : '',
    res.key.length > key.length ? `${res.key.length - key.length} more pass the same test: the tables below have everyone.` : '',
  ].filter(Boolean).map((x) => `<p class="dvp-key">${x}</p>`).join('');
  const top = out ? '<p class="pl-msg">You have no game left that counts in this league.</p>'
    : !c.settled ? '<p class="pl-msg">Working out who you may face…</p>'
      : key.length ? `<ol class="ad-cards">${key.map((k) => card(c, k)).join('')}</ol>${note}`
        : `<p class="pl-msg">Nothing stands out in ${span(near)}.<br><span class="pl-sub">No free player adds ${r.minPoints} point or more to your best lineup in one of these weeks and is worth his drop over all the weeks left${seen ? `, and none would give that much to a team you meet at least ${Math.round(r.minMeet * 100)}% of the time that another free player would not` : ''}. The tables below show every week.</span></p>${note}`;

  // Defences and kickers first: the two positions a season is streamed at.
  const early = (x) => (x === 'DEF' ? 0 : x === 'K' ? 1 : 2);
  const board = res.board.filter((b) => (p.pos === 'all' || (POSF[p.pos] || []).includes(b.pos)))
    .sort((a, b) => early(a.pos) - early(b.pos));
  const boardHtml = `<table class="pl-table ad-table ad-board"><thead><tr><th>Pos</th>${wks.map(th).join('')}</tr></thead>
    <tbody>${board.map((b) => `<tr><td class="pl-c-pos">${esc(b.pos)}</td>${b.weeks.map((w) => {
      const [a, z] = w.list;
      if (!a) return '<td><span class="pl-sub">nobody</span></td>';
      return `<td><span class="ad-n">${esc(nameOf(c, a.pid))}</span> <span class="num">${n1(a.pts)}</span>${a.opp ? ` <span class="pl-sub">v ${esc(a.opp)}</span>` : ''}
        <span class="ad-line">${a.gain >= 0.05 ? `<span class="ad-you">${plus(a.gain)} for you</span>` : '<span class="pl-sub">no gain for you</span>'}${z ? ` <span class="pl-sub">· then ${esc(nameOf(c, z.pid))} ${n1(z.pts)}</span>` : ''}</span></td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;

  const drops = res.drops.filter((d) => fits(d.pid));
  const dropsHtml = drops.length ? `<table class="pl-table ad-table"><thead><tr><th>Your player</th>
      <th class="pl-c-num" title="What your best lineup loses without him, summed over the weeks left">You lose</th>
      <th>Would help</th>${wks.map(th).join('')}</tr></thead>
    <tbody>${drops.map((d) => `<tr>
      <td class="pl-c-name">${esc(nameOf(c, d.pid))}${tagOf(c, d.pid)}<span class="cm-sub">${esc(subOf(c, d.pid))}${d.parked ? ' · on IR or taxi' : ''}${d.locked ? ' · game started' : ''}</span></td>
      <td class="pl-c-num">${d.lossTotal >= 0.05 ? n1(d.lossTotal) : '<span class="ad-you">0</span>'}</td>
      <td class="ad-who">${who(c, d.rivals)}</td>
      ${d.points.map((x) => `<td class="pl-c-num">${cellPts(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : '<p class="pl-msg">None of your players matches these filters.</p>';

  const adds = res.adds.filter((a) => fits(a.pid));
  const addsHtml = adds.length ? `<table class="pl-table ad-table"><thead><tr><th>Free player</th>
      <th class="pl-c-num" title="What your best lineup gains with him, after the drop, summed over the weeks left">You gain</th>
      <th>Would help</th>${wks.map(th).join('')}</tr></thead>
    <tbody>${adds.slice(0, LIST).map((a) => {
      const net = a.net.reduce((x, y) => x + y, 0);
      return `<tr>
      <td class="pl-c-name">${esc(nameOf(c, a.pid))}${tagOf(c, a.pid)}<span class="cm-sub">${esc(subOf(c, a.pid))}</span></td>
      <td class="pl-c-num${net >= 0.05 ? ' st-up' : ''}">${net >= 0.05 ? plus(net) : net <= -0.05 ? `−${n1(-net)}` : '0'}${Math.abs(net) >= 0.05 && a.drop ? `<span class="cm-sub ad-for">drop ${esc(nameOf(c, a.drop))}</span>` : ''}</td>
      <td class="ad-who">${who(c, a.rivals)}</td>
      ${a.points.map((x) => `<td class="pl-c-num">${cellPts(x)}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table>${adds.length > LIST ? `<p class="dvp-key">The first ${LIST} of ${adds.length}. Search a name, or pick a position, for the rest.</p>` : ''}`
    : '<p class="pl-msg">No free player matches these filters.</p>';

  const faced = wks.map((w) => {
    const list = res.rivals.map((x) => ({ id: x.id, ...x.weeks.find((y) => y.week === w) })).filter((x) => x.week)
      .sort((a, b) => b.meet - a.meet);
    const play = when.play.get(w) ?? 1;
    const head = `<h4>Week ${w}${play < 0.995 && !when.unknown.includes(w) ? ` <span class="pl-sub">${po.pct(play)} to play it</span>` : ''}</h4>`;
    if (!list.length) return `<div class="ad-week">${head}<p class="pl-sub">${when.unknown.includes(w) ? 'Who you would face is not known yet.' : 'You have no game.'}</p></div>`;
    return `<div class="ad-week">${head}${list.map((x) => {
      const left = c.left.get(x.id);
      return `<p><b class="ad-them">${rival(x.id)}</b> <span class="pl-sub">${x.meet >= 0.995 ? 'your opponent' : `${po.pct(x.meet)} to meet`}${x.read ? ` · best lineup ${n1(x.base)}` : ''}${left != null ? ` · $${left} left to bid` : ''}</span><br>
        ${!x.read ? 'Their lineup for this week could not be read.' : x.best.length ? x.best.slice(0, 3).filter((b) => b.gain >= 0.05).map((b) => `${esc(nameOf(c, b.pid))} ${plus(b.gain)}`).join(', ') || 'No free player would start for them.' : 'No free player would start for them.'}</p>`;
    }).join('')}</div>`;
  }).join('');

  const zeros = res.drops.filter((d) => d.points.some((x) => ['missing', 'unprojected', 'conflict', 'unconfirmed'].includes(x.kind)));
  const gaps = [
    ...c.failed.map((w) => `Week ${w.week} is not compared: ${esc(w.error || 'no projections')}.`),
    c.liveLeftOut ? `Week ${c.liveLeftOut} is under way and is not compared${Number(state.week) === c.liveLeftOut ? ': no game is left to play in it, or its projections have not loaded' : ' while the page shows another week'}.` : null,
    ...res.unread.map((w) => `Week ${w} is not compared: your lineup in it could not be read, so which slots are still open is not known.`),
    ...[[when.unknown.filter((w) => w < c.start), c.pairsError], [when.unknown.filter((w) => w >= c.start), c.oddsError]]
      .map(([ws, why]) => (ws.length && c.settled ? `Who you may face in ${span(ws)} is not known${why ? ` (${esc(why)})` : ''}, so what they would gain is not looked at there.` : null)),
    c.oddsKept ? `The odds could not be read again. The chances of meeting a team are from ${clock(c.oddsKept)}.` : null,
    shown !== nfl && wks.includes(nfl) ? `The page shows week ${shown}, so games already under way in week ${nfl} are not seen: it is compared as if none had started.` : null,
    zeros.length ? `No projection in some week, counted as 0: ${zeros.slice(0, 6).map((d) => esc(nameOf(c, d.pid))).join(', ')}${zeros.length > 6 ? ` and ${zeros.length - 6} more` : ''}.` : null,
    'Bids and waivers: whether a player is on waivers, who else will claim him and for how much is not known here.',
    'Each add is weighed alone, with one drop to make room. What a rival would drop to make room is not counted.',
    'A player on IR or taxi counts in a best lineup in any week Sleeper projects him to play.',
    `A player tagged out counts as 0 in week ${wks[0]} only. After that, Sleeper’s projection stands.`,
    'A projection is a guess: an injury or a lost job after today moves these numbers, and a player worth nothing now can start for someone later.',
  ].filter(Boolean);

  const html = `<div class="ad">
    <section><h3 class="dvp-h">What matters most, ${span(near)}</h3>${top}</section>
    <section><h3 class="dvp-h">Best free player by week</h3>
      <p class="dvp-key">By projected points, with what he adds to your best lineup that week before any drop.</p>${scroll(boardHtml)}</section>
    <section><h3 class="dvp-h">Your players, cheapest to drop first</h3>
      <p class="dvp-key">What your best lineup loses without him, and who among the teams you may face would start him.</p>${scroll(dropsHtml)}</section>
    <section><h3 class="dvp-h">Free players</h3>
      <p class="dvp-key">What you gain after the cheapest drop, and what a team you may face would.</p>${scroll(addsHtml)}</section>
    <section><h3 class="dvp-h">Who you may face, and who they would want</h3><div class="ad-weeks">${faced}</div></section>
    <section><h3 class="dvp-h">What this could not check</h3><ul class="ad-gaps">${gaps.map((g) => `<li>${g}</li>`).join('')}</ul></section>
  </div>`;
  // The same page again would only throw a table back to its first week.
  if (html !== drawn || !host.querySelector?.('.ad')) host.innerHTML = html;
  drawn = html;

  if (meta) {
    meta.textContent = [
      warning(['tags', 'slate', 'rosters']),
      `W${span(wks).slice(1)}: Sleeper's projections under ${season.usingLeagueRules() ? 'your league’s rules' : 'full-PPR defaults'}, oldest read ${clock(c.oldest)}`,
      `${res.adds.length} free players`,
      `listed first: ${r.minPoints} point or more in a week, for you or kept from a team you meet at least ${Math.round(r.minMeet * 100)}% of the time, this week and the next ${r.weeksAhead}`,
      'chances of meeting: the Playoffs tab’s simulation',
    ].filter(Boolean).join(' · ');
  }
}
