// The right-hand stats panel: league leaders across the whole slate, or the
// box score for whichever game is selected.
import { state, emit } from './state.js';
import * as store from './store.js';
import * as box from './boxscore.js';
import * as espn from './espn.js';
import * as scoring from './scoring.js';
import * as sleeper from './sleeper.js';
import * as bridge from './bridge.js';
import * as feed from './feed.js';
import * as betsUI from './bets-ui.js';
import * as bets from './bets.js';
import * as mu from './matchup.js';
import * as historyUI from './history-ui.js';
import * as playoffsUI from './playoffs-ui.js';
import { handcuffs, ownerIndex } from './handcuffs.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const num = (v) => {
  const x = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(x) ? x : 0;
};

/* ---------- box score for one game ---------- */

// Columns per category: [label, key or deriver]. Kept tight on purpose; the
// full ESPN box score has far more than is worth reading at this width.
const VIEWS = {
  passing: {
    title: 'Passing',
    cols: [
      ['C/ATT', (s) => s['completions/passingAttempts'] || '0/0'],
      ['YDS', (s) => num(s.passingYards)],
      ['TD', (s) => num(s.passingTouchdowns)],
      ['INT', (s) => num(s.interceptions)],
    ],
  },
  rushing: {
    title: 'Rushing',
    cols: [
      ['CAR', (s) => num(s.rushingAttempts)],
      ['YDS', (s) => num(s.rushingYards)],
      ['TD', (s) => num(s.rushingTouchdowns)],
      ['LNG', (s) => num(s.longRushing)],
    ],
  },
  receiving: {
    title: 'Receiving',
    cols: [
      ['REC', (s) => num(s.receptions)],
      ['TGT', (s) => num(s.receivingTargets)],
      ['YDS', (s) => num(s.receivingYards)],
      ['TD', (s) => num(s.receivingTouchdowns)],
    ],
  },
  kicking: {
    title: 'Kicking',
    cols: [
      ['FG', (s) => s['fieldGoalsMade/fieldGoalAttempts'] || '0/0'],
      ['XP', (s) => s['extraPointsMade/extraPointAttempts'] || '0/0'],
      ['LNG', (s) => num(s.longFieldGoalMade)],
      ['PTS', (s) => num(s.totalKickingPoints)],
    ],
  },
};

function fptsFor(athleteId) {
  const rec = state.playerStats?.get(String(athleteId));
  return rec ? rec.fpts : null;
}

// How the game actually went, in 25 lines rather than 197. ESPN writes the
// "8 plays, 56 yards, 3:33" description itself, so it is printed rather than
// rebuilt from parts that could disagree with it. Newest first, matching the
// feed - the drive you want is almost always the last one.
function driveStrip(eventId) {
  const drives = state.drives.get(String(eventId));
  if (!drives?.length) return '';
  const rows = drives.slice().reverse().map((d) => {
    const colour = espn.colorForAbbr(d.team) || 'var(--fg-3)';
    return `<li class="dv-row${d.isScore ? ' is-score' : ''}" style="--team:${colour}">
        <span class="dv-bar"></span>
        <span class="dv-team">${esc(d.team)}</span>
        <span class="dv-desc">${esc(d.description)}</span>
        <span class="dv-res">${esc(d.result)}</span>
      </li>`;
  }).join('');
  return `<section class="dv">
      <div class="dv-head"><h3>Drives</h3><span class="dv-n num">${drives.length}</span></div>
      <ol class="dv-list">${rows}</ol>
    </section>`;
}

function renderGame(eventId) {
  const game = state.games.get(eventId);
  const bs = state.boxscores.get(eventId);
  if (!game) return '<div class="panel-empty">Game not found.</div>';
  if (!bs) return '<div class="panel-empty">Loading box score&hellip;</div>';

  const colour = (abbr) => espn.colorForAbbr(abbr) || 'var(--fg-3)';

  let html = `<div class="bx-score">
      ${[game.away, game.home].map((t) => `
        <div class="bx-team">
          <span class="bx-bar" style="--team:${colour(t.abbr)}"></span>
          <span class="bx-abbr">${esc(t.abbr)}</span>
          <span class="bx-pts num">${t.score}</span>
        </div>`).join('')}
      <div class="bx-state">${esc(game.state === 'in'
        ? `Q${game.period || ''} ${game.clock || ''}`
        : game.detail || '')}</div>
    </div>`;

  html += driveStrip(eventId);

  for (const [catName, view] of Object.entries(VIEWS)) {
    const blocks = [];
    for (const team of bs.teams) {
      const cat = team.categories[catName];
      if (!cat || !cat.rows.length) continue;

      // ESPN includes a totals row with no athlete id; drop it.
      const rows = cat.rows.filter((r) => r.id && r.name);
      if (!rows.length) continue;

      blocks.push(`
        <div class="bx-sub" style="--team:${colour(team.abbr)}">${esc(team.abbr)}</div>
        <table class="bx-table">
          <thead><tr>
            <th class="nm"></th>
            ${view.cols.map(([l]) => `<th>${l}</th>`).join('')}
            <th class="fp">FPTS</th>
          </tr></thead>
          <tbody>
            ${rows.map((r) => {
              const fp = fptsFor(r.id);
              const following = state.filters.athleteId === String(r.id);
              return `<tr class="${following ? 'following' : ''}"
                data-follow="${esc(r.id)}" data-follow-name="${esc(r.name)}"
                tabindex="0" role="button">
                <td class="nm" title="${esc(r.name)}">${esc(r.short || r.name)}</td>
                ${view.cols.map(([, f]) => `<td class="num">${esc(f(r.stats))}</td>`).join('')}
                <td class="fp num">${fp == null ? '—' : fp.toFixed(1)}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>`);
    }
    if (blocks.length) {
      html += `<section class="bx-cat"><h3>${view.title}</h3>${blocks.join('')}</section>`;
    }
  }

  // FPTS is the player's whole-game total, so a player who both ran and caught
  // shows the same number in two tables. Say so, rather than leave a reader to
  // conclude that two rushing yards were worth five points.
  html += `<p class="bx-note">FPTS is each player&rsquo;s total for the game
    under ${state.sleeper.leagueId ? 'your league&rsquo;s' : 'full-PPR'} scoring,
    not that category&rsquo;s share.</p>`;

  return html;
}


/* ---------- my team ---------- */

// What a lineup row needs to answer: has this player played, are they playing
// now, or have they not kicked off yet - and what are they worth so far.
function lineupRow(pid, slot) {
  const s = state.sleeper;
  const name = sleeper.playerName(pid);
  const pos = sleeper.playerPos(pid) || slot || '';
  const nfl = sleeper.playerTeam(pid) || (/^[A-Z]{2,3}$/.test(pid) ? pid : '');
  const pts = s.pointsByPlayer?.get(pid);
  const game = espn.lineupGame(nfl) || espn.gameForTeam(nfl);

  let status, cls;
  if (!game) { status = 'Bye'; cls = 'bye'; }
  else if (game.calledOff) { status = game.detail || 'Called off'; cls = 'bye'; }
  else if (game.state === 'in') {
    status = `Q${game.period || ''} ${game.clock || ''}`.trim();
    cls = 'live';
  } else if (game.state === 'pre') {
    status = game.date
      ? new Date(game.date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : 'Upcoming';
    cls = 'pre';
  } else { status = 'Final'; cls = 'done'; }

  const opp = game
    ? (espn.sameTeam(game.home.abbr, nfl) ? `vs ${game.away.abbr}` : `@ ${game.home.abbr}`)
    : '';

  const aid = bridge.toAthleteId(pid);
  const colour = espn.colorForAbbr(nfl) || 'var(--fg-3)';

  return `<li class="lu-row lu--${cls}"${aid ? ` data-follow="${esc(aid)}" data-follow-name="${esc(name)}" tabindex="0" role="button"` : ''}>
      <span class="lu-slot">${esc(slot || pos)}</span>
      <span class="lu-bar" style="--team:${colour}"></span>
      <span class="lu-main">
        <span class="lu-name">${esc(name)}</span>
        <span class="lu-meta">${esc(nfl)}${opp ? ' ' + esc(opp) : ''} · <span class="lu-status">${esc(status)}</span></span>
      </span>
      <span class="lu-pts num">${pts == null ? '—' : Number(pts).toFixed(1)}</span>
    </li>`;
}

function lineupBlock(title, ids, slots, total) {
  if (!ids.length) return '';
  // Same breakdown the header strip shows, from the same helper, so the two can
  // never disagree about how many of your starters are still to come.
  const states = mu.statesLabel(mu.lineupStates(ids));
  return `<section class="lu-block">
      <div class="lu-head">
        <h3>${esc(title)}</h3>
        <span class="lu-total num">${total == null ? '—' : Number(total).toFixed(1)}</span>
      </div>
      <div class="lu-sub">${states || 'no players'}</div>
      <ol class="lu">${ids.map((pid, i) => lineupRow(pid, slots[i])).join('')}</ol>
    </section>`;
}

function renderTeam() {
  const s = state.sleeper;
  if (!s.leagueId) {
    return `<div class="panel-empty">Connect Sleeper to see your lineup here.</div>`;
  }
  if (state.playoffs) {
    return `<div class="panel-empty">The fantasy season is over. Pick a week in the header to see its lineups.</div>`;
  }
  if (!s.matchupsKey && !s.error) return '<div class="panel-empty">Loading your lineup…</div>';
  if (!s.myLineup?.length) {
    return `<div class="panel-empty">No lineup for week ${state.week ?? '?'}.</div>`;
  }
  const slots = s.slotLabels || [];
  return lineupBlock(s.myName || 'Your lineup', s.myLineup, slots, s.myPoints)
       + lineupBlock(s.oppName || 'Opponent', s.oppLineup, slots, s.oppPoints)
       + handcuffBlock();
}

// Your running backs' next man down on Sleeper's depth chart (handcuffs.js).
function handcuffBlock() {
  const s = state.sleeper;
  const mine = (s.rosters || []).find((r) => r.roster_id === s.myRosterId);
  if (!mine || !s.players) return '';
  if (!s.depth) return `<section class="lu-block hc"><div class="lu-head"><h3>Handcuffs</h3></div>
    <div class="lu-sub">Waiting for Sleeper's depth chart (it comes with the player list).</div></section>`;
  const rows = handcuffs({ mine: mine.players, players: s.players, depth: s.depth, ownerOf: ownerIndex(s.rosters) });
  if (!rows.length) return '';
  const nm = (pid) => sleeper.playerName(pid);
  const who = (r) => (r.owner == null ? '<b class="hc-fa">free agent</b>'
    : r.owner === s.myRosterId ? 'yours' : esc(sleeper.rosterLabel(r.owner)));
  const li = rows.map((r) => {
    const head = `<span class="hc-rb">${esc(nm(r.pid))}</span> <span class="hc-meta">${esc(r.team || '')}${r.order ? ` RB${r.order}` : ''}</span>`;
    const tail = r.why === 'no-depth' ? '<span class="hc-meta">not on the depth chart</span>'
      : r.why === 'none-below' ? '<span class="hc-meta">nobody listed below him</span>'
        : `→ ${esc(nm(r.cuff))} <span class="hc-meta">RB${r.cuffOrder}</span> · ${who(r)}`;
    return `<li>${head}<br>${tail}</li>`;
  }).join('');
  return `<section class="lu-block hc"><div class="lu-head"><h3>Handcuffs</h3></div>
    <div class="lu-sub">Next back down on Sleeper's depth chart, and who has him</div>
    <ul class="hc-list">${li}</ul></section>`;
}

/* ---------- leaders ---------- */

function renderLeaders() {
  const key = state.panel.leaderCat;
  const pos = state.panel.leaderPos || 'all';
  const cat = box.CATEGORIES[key];
  const rows = box.leaders(key, 15, pos);

  const chips = Object.entries(box.CATEGORIES).map(([k, c]) =>
    `<button type="button" class="chip" data-leadercat="${k}"
       aria-pressed="${k === key}">${esc(c.label)}</button>`).join('');

  const posChips = Object.entries(box.POSITIONS).map(([k, g]) =>
    `<button type="button" class="chip chip-pos" data-leaderpos="${k}"
       aria-pressed="${k === pos}">${esc(g.label)}</button>`).join('');

  let list;
  if (!rows.length) {
    // Positions come from the ESPN rosters, which load in the background. A
    // filtered board that is empty only because they have not arrived yet is
    // a different thing from a slate with no stats, and must say so rather
    // than look like an empty week.
    // DEF rows are synthesised per team and carry their own position, so they
    // never wait on the rosters.
    list = pos !== 'all' && pos !== 'DEF' && !espn.rostersReady()
      ? `<div class="panel-empty">Positions are still loading.<br>They arrive with the player rosters.</div>`
      : pos !== 'all'
        ? `<div class="panel-empty">No ${esc(box.POSITIONS[pos]?.label || pos)} stats yet.</div>`
        : `<div class="panel-empty">No stats yet.<br>They appear once games are under way.</div>`;
  } else {
    list = `<ol class="ld">` + rows.map(({ row, v }, i) => {
      const colour = espn.colorForAbbr(row.team) || 'var(--fg-3)';
      const following = state.filters.athleteId === String(row.id);
      return `<li class="ld-row${following ? ' following' : ''}"
          data-follow="${esc(row.id)}" data-follow-name="${esc(row.name)}"
          tabindex="0" role="button">
          <span class="ld-rank num">${i + 1}</span>
          <span class="ld-bar" style="--team:${colour}"></span>
          <span class="ld-main">
            <span class="ld-name">${esc(row.short || row.name)}</span>
            <span class="ld-meta">${esc(row.team)}${row.opp ? ` vs ${esc(row.opp)}` : ''} · ${esc(cat.detail(row))}</span>
          </span>
          <span class="ld-val num">${esc(cat.fmt(v))}</span>
        </li>`;
    }).join('') + `</ol>`;
  }

  // Say where a DEF total is known to differ from Sleeper rather than quietly
  // reading off. Empty for a league that scores neither of the affected keys.
  // The wording comes from scoring.defenseGaps(), because one gap reads low and
  // the other reads high.
  const gaps = pos === 'DEF' ? scoring.defenseGaps() : [];
  const note = gaps.length
    ? `<p class="ld-note">Known gaps against Sleeper: ${esc(gaps.join('; '))}.
       Every other count matches.</p>`
    : '';

  return `<div class="ld-chips">${chips}</div>
          <div class="ld-chips ld-pos">${posChips}</div>${list}${note}`;
}

/* ---------- shell ---------- */

export function render() {
  const el = document.getElementById('panel');
  if (!el) return;

  const gameId = state.filters.gameId;
  const game = gameId ? state.games.get(gameId) : null;

  // Selecting a game switches the panel to it; deselecting falls back. The
  // team tab only exists once a league is connected.
  const hasTeam = !!state.sleeper.leagueId;
  let tab = state.panel.tab;
  if (tab === 'game' && !game) tab = 'leaders';
  if ((tab === 'team' || tab === 'playoffs' || tab === 'history') && !hasTeam) tab = 'leaders';

  const tabs = `
    <div class="panel-tabs" role="group" aria-label="Panel view">
      ${hasTeam ? `<button type="button" data-tab="team" aria-pressed="${tab === 'team'}">My Team</button>` : ''}
      <button type="button" data-tab="leaders" aria-pressed="${tab === 'leaders'}">Leaders</button>
      ${hasTeam ? `<button type="button" data-tab="playoffs" aria-pressed="${tab === 'playoffs'}">Playoffs</button>` : ''}
      <button type="button" data-tab="bets" aria-pressed="${tab === 'bets'}">Bets${state.bets.length ? ` <i>${state.bets.length}</i>` : ''}</button>
      ${hasTeam ? `<button type="button" data-tab="history" aria-pressed="${tab === 'history'}">History</button>` : ''}
      ${game ? `<button type="button" data-tab="game" aria-pressed="${tab === 'game'}">${esc(game.away.abbr)} @ ${esc(game.home.abbr)}</button>` : ''}
    </div>`;

  const body = tab === 'game' ? renderGame(gameId)
             : tab === 'team' ? renderTeam()
             : tab === 'bets' ? betsUI.render()
             : tab === 'playoffs' ? playoffsUI.render(render)
             : tab === 'history' ? historyUI.render(render)
             : renderLeaders();

  el.innerHTML = `<div class="panel-head">${tabs}</div>
    <div class="panel-body">${body}</div>`;
}

export function wire() {
  const el = document.getElementById('panel');
  playoffsUI.wire(el, render);

  el.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) {
      state.panel.tab = tabBtn.dataset.tab;
      state.panel.userPicked = true;
      render();
      return;
    }
    const histBtn = e.target.closest('[data-histsub]');
    if (histBtn) {
      historyUI.setSub(histBtn.dataset.histsub);
      render();
      return;
    }
    if (e.target.closest('[data-histretry]')) {
      historyUI.retry();
      render();
      return;
    }
    const catBtn = e.target.closest('[data-leadercat]');
    if (catBtn) {
      state.panel.leaderCat = catBtn.dataset.leadercat;
      render();
      el.querySelector('.panel-body')?.scrollTo(0, 0);
      return;
    }
    const posBtn = e.target.closest('[data-leaderpos]');
    if (posBtn) {
      state.panel.leaderPos = posBtn.dataset.leaderpos;
      render();
      el.querySelector('.panel-body')?.scrollTo(0, 0);
      return;
    }

    if (e.target.closest('#bt-add')) { betsUI.openDialog(); return; }

    const del = e.target.closest('[data-del]');
    if (del) {
      bets.remove(del.dataset.del);
      render();
      return;
    }

    if (e.target.closest('#bt-clear-settled')) {
      for (const { bet, status } of bets.allStatuses()) {
        if (['won', 'lost', 'push'].includes(status.state)) bets.remove(bet.id);
      }
      render();
      return;
    }

    const follow = e.target.closest('[data-follow]');
    if (follow) {
      feed.setFollow(follow.dataset.follow, follow.dataset.followName || '');
      render();
    }
  });

  // Lineup and leader rows are focusable, so they have to answer the keyboard
  // the way the button they behave like would.
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const follow = e.target.closest('[data-follow]');
    if (!follow) return;
    e.preventDefault();
    feed.setFollow(follow.dataset.follow, follow.dataset.followName || '');
    render();
  });

  document.getElementById('btn-panel')?.addEventListener('click', () => {
    setOpen(!state.panel.open);
  });

  // Below 1180px the panel is an overlay sitting on top of the feed, and the
  // header button is the only thing that dismisses it. Escape is what anyone
  // reaches for first, so it closes it too - but only while it is overlaying
  // something, never in the three-column layout where nothing is covered.
  // Capture phase on purpose. main.js also listens for Escape on `document`
  // to dismiss its dialogs, and whichever bubble handler was registered first
  // wins - measured: one Escape closed the settings dialog AND the panel,
  // because the dialog was already hidden by the time this ran. In capture
  // this runs first, so the "is a dialog open?" question gets a true answer.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !state.panel.open) return;
    if (document.body.dataset.mview) return;              // phone: no overlay
    if (window.innerWidth >= 1180) return;                // three columns fit
    if (document.querySelector('.overlay:not([hidden])')) return;  // a dialog owns Escape
    setOpen(false);
  }, true);
}

// The one place the panel's open state changes. It persists the choice,
// because a panel that reopened itself on every reload was the whole
// complaint, and it keeps the button's pressed state honest.
function setOpen(open) {
  state.panel.open = open;
  store.set('panelOpen', open);
  document.body.classList.toggle('panel-closed', !open);
  syncToggle();
  emit('panel');
}

// The button is a toggle, so it has to say which way it is set. Without this
// a closed panel below 1180px is indistinguishable from there being no stats
// panel at all, which is exactly how it read.
export function syncToggle() {
  document.getElementById('btn-panel')
    ?.setAttribute('aria-pressed', String(!!state.panel.open));
}
