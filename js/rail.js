// The game rail: one row per game, live first. Rebuilt on every scoreboard
// poll - 15 rows is far too cheap to bother diffing.
import { state, emit } from './state.js';
import * as espn from './espn.js';
import * as sleeper from './sleeper.js';
import { readLine, lineText } from './vegas.js';
import { conditions, weatherText } from './weather.js';

const ORDER = { in: 0, pre: 1, post: 2 };

export function sortedGames() {
  return [...state.games.values()].sort((a, b) => {
    const d = (ORDER[a.state] ?? 3) - (ORDER[b.state] ?? 3);
    if (d) return d;
    // Among live games, red zone floats to the top: that is where something
    // is about to happen.
    if (a.state === 'in' && a.isRedZone !== b.isRedZone) return a.isRedZone ? -1 : 1;
    return (a.date || '').localeCompare(b.date || '');
  });
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function kickoff(g) {
  if (!g.date) return g.detail || '';
  return new Date(g.date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function teamRow(g, t, mine, other, live) {
  const decided = g.state !== 'pre' && mine !== other;
  const trail = decided && mine < other;
  const poss = live && g.possessionTeamId === t.id;
  const colour = espn.colorForAbbr(t.abbr) || 'var(--fg-3)';
  return `<div class="g-team${trail ? ' trail' : ''}">
      <span class="g-bar" style="--team:${colour}"></span>
      <span class="g-abbr">${esc(t.abbr)}</span>
      <span class="g-poss${poss ? '' : ' hide'}"></span>
      <span class="g-score num">${g.state === 'pre' ? '' : mine}</span>
    </div>`;
}

// How many of your starters, and your opponent's, are playing in each game.
// Built once per render rather than per row: the rail is the surface you scan
// to decide where to look, and without this it says nothing about your team.
function starterCounts() {
  const s = state.sleeper;
  const counts = new Map();
  if (!s.leagueId) return counts;

  const tally = (ids, key) => {
    for (const pid of ids || []) {
      const g = espn.gameForTeam(sleeper.playerTeam(pid) || pid);
      if (!g) continue;
      const rec = counts.get(g.id) || { mine: 0, opp: 0 };
      rec[key] += 1;
      counts.set(g.id, rec);
    }
  };
  tally(s.myLineup, 'mine');
  tally(s.oppLineup, 'opp');
  return counts;
}

let counts = new Map();

function row(g) {
  const live = g.state === 'in';
  const sel = state.filters.gameId === g.id;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `g${g.state === 'post' ? ' final' : ''}`;
  btn.dataset.game = g.id;
  btn.setAttribute('aria-pressed', String(sel));

  const hs = g.home.score;
  const as = g.away.score;

  let foot;
  if (live) {
    foot = `<div class="g-foot">
        <span class="g-live${g.isRedZone ? ' rz' : ''}"></span>
        <span>Q${g.period || ''} ${esc(g.clock || '')}</span>
        ${g.downDistance ? `<span class="dd">${esc(g.downDistance)}</span>` : ''}
      </div>`;
  } else if (g.state === 'pre') {
    const line = lineText(readLine(g.odds, g.home.abbr, g.away.abbr));
    // Only weather worth a look is on the tile; the rest is in its tooltip.
    const wx = conditions(g.weather, g.indoor);
    const wxFlag = wx?.flag ? `<span class="g-wx" title="${esc(weatherText(wx))} (ESPN forecast)">${esc(wx.flag === 'cold' ? `${Math.round(wx.temp)}°` : wx.flag === 'snow' ? '❄' : '☂')}</span>` : '';
    foot = `<div class="g-foot"><span class="g-ko">${esc(kickoff(g))}</span>${line ? `<span class="g-line" title="Favourite and spread · over/under (ESPN)">${esc(line)}</span>` : ''}${wxFlag}</div>`;
    if (wx) btn.title = weatherText(wx);
  } else {
    foot = `<div class="g-foot"><span>${esc(g.detail || 'Final')}</span></div>`;
  }

  const c = counts.get(g.id);
  const fantasy = c && (c.mine || c.opp)
    ? `<span class="g-fan">
         ${c.mine ? `<span class="g-fan-mine" title="${c.mine} of your starters">★ ${c.mine}</span>` : ''}
         ${c.opp ? `<span class="g-fan-opp" title="${c.opp} opponent starters">◆ ${c.opp}</span>` : ''}
       </span>`
    : '';

  btn.innerHTML = teamRow(g, g.away, as, hs, live) + teamRow(g, g.home, hs, as, live)
    + foot.replace('</div>', `${fantasy}</div>`);

  const label = `${g.away.abbr} ${as}, ${g.home.abbr} ${hs}` +
    (live ? `, live, ${g.downDistance || ''}` : g.state === 'pre' ? ', not started' : ', final');
  btn.setAttribute('aria-label', label.trim());
  return btn;
}

export function render() {
  const el = document.getElementById('rail');
  if (!el) return;

  const games = sortedGames();
  counts = starterCounts();
  el.replaceChildren();

  if (!games.length) {
    el.innerHTML = Array.from({ length: 5 }, () =>
      `<div class="skel-row">
         <div class="skel skel-line" style="width:76%"></div>
         <div class="skel skel-line" style="width:58%"></div>
       </div>`).join('');
    return;
  }

  let last = null;
  const frag = document.createDocumentFragment();
  for (const g of games) {
    if (g.state !== last) {
      const lbl = document.createElement('div');
      lbl.className = 'sec-label';
      lbl.textContent = g.state === 'in' ? 'Live' : g.state === 'pre' ? 'Upcoming' : 'Final';
      frag.append(lbl);
      last = g.state;
    }
    frag.append(row(g));
  }
  el.append(frag);
}

// One path for selecting a game, so the keyboard and the mouse cannot drift
// apart. null means the whole slate.
export function select(id) {
  state.filters.gameId = id == null ? null : String(id);
  render();
  const feed = document.getElementById('feed');
  if (feed) feed.scrollTop = 0;
  emit('filters');
}

// Step through the rail in the order it is drawn. Stepping off either end
// lands on the whole slate rather than wrapping, so there is always a way
// back out without reaching for the mouse.
export function step(dir) {
  const games = sortedGames();
  if (!games.length) return;
  const i = games.findIndex((g) => String(g.id) === String(state.filters.gameId));
  if (i === -1) { select(games[dir > 0 ? 0 : games.length - 1].id); return; }
  const next = i + dir;
  select(next < 0 || next >= games.length ? null : games[next].id);
}

export function wire() {
  document.getElementById('rail').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-game]');
    if (!btn) return;
    const id = btn.dataset.game;
    select(state.filters.gameId === id ? null : id);
  });
}
