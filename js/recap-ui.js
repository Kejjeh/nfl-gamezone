// The Recap mode of the Players view: one completed week of the connected
// league, as a commissioner would post it. The items are js/recap.js; this
// file gathers the inputs other views already load, draws, and copies.
//
// Nothing here fetches on its own account:
//  - the week's matchups are the Bench and Luck tools' (season.loadMatchups),
//  - the week's points are the season table's (state.season.weeks),
//  - projections come through projacc-view's cache,
//  - past seasons through the History tab's walk,
//  - playoff odds through the Playoffs tab's load.
// Each piece that is still loading or failed leaves its item out and says
// so; the score items never wait for them.
import { state } from './state.js';
import { SEASON } from './config.js';
import * as season from './season.js';
import * as sleeper from './sleeper.js';
import * as rc from './recap.js';
import { managerKey } from './history.js';
import { DEFAULTS as PO_DEFAULTS } from './playoffs.js';
import * as projView from './projacc-view.js';
import * as histUi from './history-ui.js';
import * as poUi from './playoffs-ui.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f2 = (v) => v.toFixed(2);

// week -> { key, proj | null, error } - projections scored under `key`'s rules.
const proj = new Map();
let hostEl = null;
let poll = null;
let copied = null;           // 'text' | 'link' | 'fail', shown on the button briefly

function draw() { if (hostEl && state.players.mode === 'recap') render(hostEl); }

function wantProjections(week) {
  const key = `${season.rulesTag()}:${week}`;
  const have = proj.get(week);
  if (have?.key === key) return have;
  const rec = { key, proj: null, error: null, loading: true };
  proj.set(week, rec);
  projView.projectionsFor(week)
    .then((p) => { rec.proj = p.proj; })
    .catch((e) => { console.warn('[recap] projections', e); rec.error = e.message || String(e); })
    .finally(() => { rec.loading = false; draw(); });
  return rec;
}

// The finished weeks the Bench and Luck tools read, newest last.
function weeksAvailable() {
  return [...state.season.matchups.weeks.keys()].sort((a, b) => a - b);
}

function chosenWeek(weeks) {
  const want = state.players.recapWeek;
  if (want != null && weeks.includes(want)) return { week: want, asked: null };
  return { week: weeks.at(-1), asked: want != null ? want : null };
}

const slotsOf = () => (state.sleeper.league?.roster_positions || [])
  .filter((p) => p !== 'BN' && p !== 'IR' && p !== 'TAXI');

function posOf(id) {
  return season.isTeamId(id) ? 'DEF' : sleeper.playerPos(id);
}

function playerName(id) {
  return season.isTeamId(id) ? season.teamDefName(id) : sleeper.playerName(id);
}

// Every game this season before `week`, and every finished season's, as
// history.js game records keyed by manager. This season's ownership is
// today's rosters: a team that changed hands mid-season reads as its
// current manager's.
function historyGames(seasons, week) {
  const lid = state.sleeper.leagueId;
  const rosters = new Map((state.sleeper.rosters || []).map((r) => [r.roster_id, r]));
  const keyOf = (rid) => (rosters.has(rid) ? managerKey(rosters.get(rid), lid) : null);
  const games = seasons.flatMap((s) => s.games.map((g) => ({ ...g, season: s.season })));
  // Once the connected league is itself `complete` (January until renewal)
  // the History walk starts at it, so this season's games are already in
  // `seasons`; adding them again from the matchups would count every
  // meeting twice and inflate streaks.
  if (seasons.some((s) => String(s.season) === String(SEASON))) return { games, keyOf };
  const pws = Number(state.sleeper.league?.settings?.playoff_week_start) || 0;
  for (const [w, rows] of state.season.matchups.weeks) {
    // Regular-season weeks only: a playoff week's matchup ids include the
    // consolation bracket, which history.js leaves out of head-to-head.
    if (w >= week || (pws && w >= pws)) continue;
    const by = new Map();
    for (const e of rows) {
      if (e.matchup_id == null || typeof e.points !== 'number') continue;
      if (!by.has(e.matchup_id)) by.set(e.matchup_id, []);
      by.get(e.matchup_id).push(e);
    }
    for (const pair of by.values()) {
      if (pair.length !== 2) continue;
      const [a, b] = pair;
      const ka = keyOf(a.roster_id), kb = keyOf(b.roster_id);
      if (ka && kb) games.push({ season: String(SEASON), week: w, kind: 'reg', a: ka, b: kb, pa: a.points, pb: b.points });
    }
  }
  return { games, keyOf };
}

function build(week) {
  const lg = state.sleeper.league;
  const pending = [];
  const entries = state.season.matchups.weeks.get(week);
  const weekPts = state.season.weeks.get(week) || null;
  const rulesOk = state.season.rulesTag === season.rulesTag();

  const bench = weekPts && rulesOk && state.sleeper.players
    ? { slots: slotsOf(), weekPts, posOf } : null;
  if (!bench) pending.push(!state.sleeper.players ? 'Worst bench call: waiting for the player list.' : 'Worst bench call: waiting for the week’s stats.');

  let projections = null;
  if (weekPts && rulesOk) {
    const p = wantProjections(week);
    if (p.proj) projections = { proj: p.proj, actual: weekPts };
    else pending.push(p.error ? `Projection items left out: ${p.error}.` : 'Projection items: loading Sleeper’s projections…');
  } else pending.push('Projection items: waiting for the week’s stats.');

  let history = null;
  const h = histUi.seasonsFor(draw);
  if (h.seasons) history = historyGames(h.seasons, week);
  else pending.push(h.error ? `History notes left out: ${h.error}.` : 'History notes: loading past seasons…');

  let playoffs = null;
  const o = poUi.oddsFor(draw);
  if (o.odds && o.fmt) playoffs = { fmt: o.fmt, odds: o.odds, sims: PO_DEFAULTS.sims };
  else if (o.loading) pending.push('Playoff picture: loading the schedule…');
  else if (o.error) pending.push(`No playoff picture: ${o.error}`);

  const r = rc.buildRecap({
    week, season: String(SEASON), entries,
    // Sleeper plays the median game in the regular season only.
    median: Number(lg?.settings?.league_average_match) === 1
      && !(Number(lg?.settings?.playoff_week_start) > 0 && week >= Number(lg.settings.playoff_week_start)),
    nameOf: sleeper.rosterLabel, bench, projections, history, playoffs,
  });
  return { r, pending, loading: pending.some((p) => /…$/.test(p)) };
}

const recapUrl = (week) => {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('recap', String(week));
  return u.toString();
};

/* ------------------------------------------------------------------ draw */

function item(label, body) {
  return `<div class="rc-item"><dt>${esc(label)}</dt><dd>${body}</dd></div>`;
}

function itemsHtml(r) {
  const name = (rid) => esc(sleeper.rosterLabel(rid));
  const names = (rids) => rids.map(name).join(', ');
  const game = (i) => r.games[i];
  const beat = (g) => (g.tie
    ? `${name(g.a)} and ${name(g.b)} tied at ${f2(g.pa)}`
    : `${name(g.a)} <b>${f2(g.pa)}</b> beat ${name(g.b)} ${f2(g.pb)}`);
  const out = [];
  out.push(item('Top score', `${names(r.top.rids)} <b>${f2(r.top.pts)}</b>`));
  out.push(item('Low score', `${names(r.low.rids)} <b>${f2(r.low.pts)}</b>`));
  out.push(item('Biggest blowout', `${r.blowout.games.map((i) => beat(game(i))).join('<br>')} <span class="rc-sub">by ${f2(r.blowout.margin)}</span>`));
  out.push(item('Closest game', `${r.closest.games.map((i) => beat(game(i))).join('<br>')}${r.closest.margin ? ` <span class="rc-sub">by ${f2(r.closest.margin)}</span>` : ''}`));
  const med = r.median;
  const oneOne = med.league ? ' <span class="rc-sub">1-1 with the median game</span>' : '';
  out.push(item('Luckiest win', r.luckiest
    ? `${names(r.luckiest.games.map((i) => game(i).winner))} won on <b>${f2(r.luckiest.pts)}</b>, under the ${rc.medianText(med.value)} median${oneOne}`
    : `<span class="rc-sub">Nobody won while scoring under the ${rc.medianText(med.value)} median.</span>`));
  out.push(item('Unluckiest loss', r.unluckiest
    ? `${names(r.unluckiest.games.map((i) => game(i).loser))} lost on <b>${f2(r.unluckiest.pts)}</b>, over the ${rc.medianText(med.value)} median${oneOne}`
    : `<span class="rc-sub">Nobody lost while scoring over the ${rc.medianText(med.value)} median.</span>`));
  if (med.league) {
    out.push(item('Median game', `${rc.medianText(med.value)}: 2-0 ${names(med.twoOh) || 'nobody'}; 0-2 ${names(med.ohTwo) || 'nobody'}`));
  }
  if (r.bench) {
    out.push(item('Worst bench call', r.bench.worst.length
      ? r.bench.worst.map((b) => `${name(b.rid)} left <b>${f2(b.lost)}</b> on the bench
          <span class="rc-sub">${b.in.map((p) => `${esc(playerName(p.id))} ${f2(p.pts)}`).join(', ')} sat for
          ${b.out.map((p) => `${esc(playerName(p.id))} ${f2(p.pts)}`).join(', ')}</span>`).join('<br>')
      : '<span class="rc-sub">Every lineup counted was the best one available.</span>'));
  }
  if (r.proj) {
    const pl = (p) => `${esc(p.name || playerName(p.pid))} <span class="rc-sub">${esc(p.pos)}, ${name(p.rid)}</span>
      <b>${f2(p.actual)}</b> <span class="rc-sub">projected ${f2(p.proj)}, ${p.err > 0 ? '+' : '−'}${f2(Math.abs(p.err))}</span>`;
    out.push(item('Beat his projection', r.proj.beat.length ? r.proj.beat.map(pl).join('<br>') : '<span class="rc-sub">No starter beat his projection.</span>'));
    out.push(item('Missed his projection', r.proj.miss.length ? r.proj.miss.map(pl).join('<br>') : '<span class="rc-sub">No starter fell short.</span>'));
  }
  return `<dl class="rc-items">${out.join('')}</dl>`;
}

function resultsHtml(r) {
  const name = (rid) => esc(sleeper.rosterLabel(rid));
  const rows = r.games.map((g) => {
    const note = rc.historyText(g, sleeper.rosterLabel);
    const mine = g.a === state.sleeper.myRosterId || g.b === state.sleeper.myRosterId;
    return `<li class="${mine ? 'rc-mine' : ''}">
        <span class="rc-g"><span class="${g.tie ? '' : 'rc-w'}">${name(g.a)}</span> <b class="num">${f2(g.pa)}</b>
        <span class="rc-dash">–</span> <b class="num">${f2(g.pb)}</b> ${name(g.b)}</span>
        ${note ? `<span class="rc-note">${esc(note)}</span>` : ''}</li>`;
  }).join('');
  const byes = r.byes.length ? `<p class="rc-sub">Bye: ${r.byes.map(name).join(', ')}</p>` : '';
  return `<h4 class="rc-h">Results</h4><ul class="rc-games">${rows}</ul>${byes}`;
}

function playoffHtml(r) {
  const p = r.playoffs;
  if (!p) return '';
  const text = rc.recapText({ ...r, playoffs: p }, { nameOf: sleeper.rosterLabel })
    .split('\n').find((l) => l.startsWith('Playoff ')) || '';
  return `<p class="rc-po">${esc(text)}</p>
    <p class="rc-sub">From the Playoffs tab. &ldquo;Every one&rdquo; means every simulation, not a mathematical clinch.</p>`;
}

export function render(host) {
  hostEl = host;
  clearTimeout(poll);
  const weeks = weeksAvailable();
  if (!weeks.length) {
    host.innerHTML = `<p class="pl-msg">No completed weeks yet.
      <span class="pl-sub">A week appears here once all its games are over.</span></p>`;
    return;
  }
  const { week, asked } = chosenWeek(weeks);
  const { r, pending, loading } = build(week);
  const league = state.sleeper.league?.name || '';

  const picker = `<label class="rc-week">Week
      <select id="rc-week" aria-label="Recap week">
        ${weeks.map((w) => `<option value="${w}"${w === week ? ' selected' : ''}>${w}</option>`).join('')}
      </select></label>`;
  const btn = (kind, label) => `<button type="button" class="chip" data-rc-copy="${kind}">${
    copied?.kind === kind ? (copied.ok ? 'Copied' : 'Copy failed') : label}</button>`;
  const askedNote = asked != null
    ? `<p class="rc-warn">Week ${asked} is not finished yet, so this is week ${week}, the newest finished week.</p>` : '';

  const body = r.skipped
    ? `<p class="pl-msg">${esc(r.skipped)}</p>`
    : `${itemsHtml(r)}${resultsHtml(r)}${playoffHtml(r)}`;
  const notes = [...r.notes, ...pending];
  if (r.bench?.flagged.length) notes.push(`Bench left out for ${r.bench.flagged.map(sleeper.rosterLabel).join(', ')}: the week’s stats and Sleeper’s points disagree, or a player could not be placed.`);
  if (r.proj?.unprojected) notes.push(`${r.proj.unprojected} starter${r.proj.unprojected === 1 ? ' had' : 's had'} no projection, and ${r.proj.unprojected === 1 ? 'is' : 'are'} not judged.`);

  host.innerHTML = `<section class="rc">
      <div class="rc-head">
        <h3>Week ${week} recap${league ? ` <span class="rc-sub">${esc(league)}</span>` : ''}</h3>
        <div class="rc-actions">${picker}${btn('text', 'Copy as text')}${btn('link', 'Copy link')}</div>
      </div>
      ${askedNote}${body}
      ${notes.length ? `<p class="rc-notes">${notes.map(esc).join('<br>')}</p>` : ''}
      <p class="rc-sub">Scores are Sleeper’s. Bench and projections are scored under ${season.usingLeagueRules() ? 'your league’s rules' : 'full-PPR defaults'}.</p>
    </section>`;
  const meta = document.getElementById('pl-meta');
  if (meta) meta.textContent = `Week ${week} of ${weeks.length} finished · link: ?recap=${week}`;

  // Pieces loaded by other views do not always call back here; look again
  // shortly while any is in flight and this view is on screen.
  if (loading) poll = setTimeout(draw, 1500);
}

/* ------------------------------------------------------------ copy + wire */

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API refused (no focus, or an insecure origin): the old way.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export function textFor(week) {
  const { r } = build(week);
  return rc.recapText(r, { nameOf: sleeper.rosterLabel, playerName, league: state.sleeper.league?.name || '' });
}

// Returns true when it handled the click.
export function onClick(e) {
  const b = e.target.closest('[data-rc-copy]');
  if (!b) return false;
  const { week } = chosenWeek(weeksAvailable());
  const kind = b.dataset.rcCopy;
  const text = kind === 'link' ? recapUrl(week) : textFor(week);
  copy(text).then((ok) => {
    copied = { kind, ok };
    draw();
    setTimeout(() => { copied = null; draw(); }, 1800);
  });
  return true;
}

export function onChange(e) {
  if (e.target.id !== 'rc-week') return false;
  state.players.recapWeek = Number(e.target.value);
  draw();
  return true;
}
