// Boot and wiring.
import { INTERVALS } from './config.js';
import { state, emit, subscribe, shownWeek } from './state.js';
import * as store from './store.js';
import * as espn from './espn.js';
import * as sleeper from './sleeper.js';
import * as projections from './projections.js';
import * as bridge from './bridge.js';
import * as feed from './feed.js';
import * as rail from './rail.js';
import * as matchup from './matchup.js';
import * as alerts from './alerts.js';
import * as boxscore from './boxscore.js';
import * as panel from './panel.js';
import * as players from './players.js';
import * as season from './season.js';
import * as bets from './bets.js';
import * as betsUI from './bets-ui.js';
import * as push from './push.js';
import * as gridironFeed from './gridiron-feed-ui.js';
import * as injuryWatch from './injurywatch-ui.js';
import * as nextUp from './nextup-ui.js';
import * as projRecord from './projrecord-ui.js';
import { redZoneStarters, redZoneLine } from './redzone.js';
import * as corrections from './corrections-ui.js';
import { createPoller } from './poller.js';

const $ = (sel) => document.querySelector(sel);

/* ---------- helpers ---------- */

const liveGames = () => [...state.games.values()].filter((g) => g.state === 'in');
const anyLive = () => liveGames().length > 0;
// Before the first scoreboard nothing is known to be live: keep the quick pace.
const pace = (key) => (anyLive() || !state.status.scoreboardAt ? INTERVALS[key] : INTERVALS.idle);

async function pool(items, limit, fn) {
  const queue = items.slice();
  const workers = Array.from({ length: Math.min(limit, queue.length || 1) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(workers);
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/* ---------- polling ---------- */

// Settles on the first scoreboard: the week, the games and their kickoffs, which
// everything else on the page is asked for by.
let boardIn;
const firstBoard = new Promise((r) => { boardIn = r; });
// Settles when the plays and box scores there were at opening have been read.
let feedIn = null;

// The starters of yours and theirs on a red-zone drive (redzone.js), for the
// alert's body. null without a league.
function redZoneFantasy(g) {
  const s = state.sleeper;
  if (!s.leagueId) return null;
  const pid = g.possessionTeamId;
  const driving = pid === g.home.id ? g.home.abbr : pid === g.away.id ? g.away.abbr : null;
  const r = redZoneStarters({
    driving, home: g.home.abbr, away: g.away.abbr,
    lineups: { mine: s.myLineup || [], theirs: s.oppLineup || [] },
    teamOf: (p) => sleeper.playerTeam(p) || (/^[A-Z]{2,3}$/.test(p) ? p : ''),
    same: espn.sameTeam,
    nameOf: sleeper.playerName,
  });
  return { line: redZoneLine(r), mine: r.mine.length > 0 };
}

// The playoffs as last seen, as { week, seasonType } to ask ESPN for: the live
// board (no week), or the round the address named. null until they are seen.
let playoffsView = null;
let boardOf = null;                        // season type and week of the games on screen
let loads = 0;                             // only the newest week's load turns alerts on again

// Everything keyed by game id. A different week is a different set of games:
// left in place, two weeks merge into one feed, and a team's old game answers
// for its new one (a bet on a team is settled by the first game found).
function clearGames() {
  for (const m of [state.games, state.plays, state.playsMeta, state.boxscores,
    state.playerStats, state.winProb, state.drives, state.redZone]) m.clear();
  fullyLoaded.clear();
  state.filters.gameId = null;
  feed.clearAway();
}

async function pollScoreboard() {
  const asked = { week: state.weekOverride, seasonType: state.seasonType };
  const { games, week, seasonType } = await espn.fetchScoreboard(asked);
  // Another week was picked while this one was on its way.
  if (asked.week !== state.weekOverride || asked.seasonType !== state.seasonType) return;

  const were = state.playoffs;
  if (seasonType) state.playoffs = seasonType > 2;     // not said: as it was
  if (state.playoffs) {
    playoffsView = asked;
    state.week = state.sleeperWeek = null;
    if (!were) pollMatchups();             // before the alerts below read a lineup
  } else if (week) state.week = week;

  // The live board moved on under an open tab. As on opening the page: what has
  // been played already comes in without alerts.
  const board = `${state.playoffs}:${week}`;
  const turned = state.games.size > 0 && week != null && board !== boardOf;
  if (week != null) boardOf = board;
  if (turned) {
    state.primed = false;
    if (!asked.week) bets.allStatuses();   // saves what these games decided, seen on the Bets tab or not
    clearGames();
    sleeper.dropMatchup();                 // last week's lineup has no game on this board
    state.sleeperWeek = shownWeek();
  }

  for (const g of games) {
    state.games.set(g.id, g);

    // Red-zone entry: rising edge only.
    const prev = state.redZone.get(g.id);
    const now = g.state === 'in' && g.isRedZone;
    if (now && prev === false) alerts.onRedZoneEntry(g, redZoneFantasy(g));
    state.redZone.set(g.id, now);
  }

  // Wait for the whole slate in case it also lists a replay. initPush sends
  // the first board's bets, then only newly discovered ties need a sync.
  if (bets.pinCalledOff() && state.status.scoreboardAt) push.syncBets();
  state.status.lastUpdate = Date.now();
  state.status.scoreboardAt = Date.now();
  boardIn();
  rail.render();
  renderStatus();
  renderWeekNav();
  players.onSlate();                        // a kickoff ends some adds and drops
  if (turned) {
    matchup.render();
    panel.render();
    pollMatchups();
    loadBacklog();
  }
}

// Which games to pull plays for. Normally just the live ones. When a week is
// pinned via ?week=N the slate is usually finished, so completed games are
// pulled too - once each, since their plays will never change again.
// Games whose full play log has been pulled. Every game is fetched whole
// exactly once and tailed thereafter.
//
// The tail alone is not enough. It is a rolling window, so a game that
// kicked off before the page loaded contributes only its last few plays:
// scrolling back through the day finds nothing, and anything derived from
// play text silently loses its history - which is how field-goal distances
// went missing and a kicker scored 4 instead of 13. One full pull is ~37 KB
// gzipped, paid once per game.
const fullyLoaded = new Set();

function playTargets() {
  const seen = new Set();
  const out = [];
  for (const g of liveGames()) { out.push(g); seen.add(g.id); }

  // Finished games are worth one pull each so the morning slate is still in
  // the feed when you open the page in the evening.
  for (const g of state.games.values()) {
    if (g.state === 'post' && !fullyLoaded.has(g.id) && !seen.has(g.id)) out.push(g);
  }
  return out;
}

async function pollPlays() {
  const games = playTargets();
  if (!games.length) return;

  // Each game goes into the feed as it arrives: one that is slow to answer must
  // not hold back the others.
  await pool(games, 4, async (g) => {
    try {
      const whole = !fullyLoaded.has(g.id);
      const plays = whole
        ? await espn.fetchAllPlays(g.id)
        : await espn.fetchPlaysTail(g.id);
      if (whole && plays.length) fullyLoaded.add(g.id);
      if (plays.length && state.games.has(g.id)) feed.ingest(plays);   // not after a change of week
    } catch (err) {
      console.warn('[plays] failed', g.shortName, err);
    }
  });

  state.status.lastUpdate = Date.now();
  renderStatus();
}

async function pollMatchups() {
  if (!state.sleeper.leagueId) return;
  if (state.playoffs) {
    const had = sleeper.dropMatchup();
    matchup.render();
    rail.render();
    panel.render();
    if (had && state.bridge.ready) feed.rebuild();
    return;
  }
  const week = state.sleeperWeek || state.week;
  // Projections for the win probability. Refetched every ten minutes, or two
  // near a kickoff (projections.js). A failure never takes the matchup totals
  // down with it: the header keeps the last copy and says how old it is, or
  // says why there is no forecast.
  const forecast = projections.ensure(week, state.seasonType);
  forecast.catch(() => {});                 // said below, once the matchup is in
  await sleeper.pollMatchups(week);
  if (!state.projections.rows) matchup.render();   // the scores need not wait for it
  try {
    await forecast;
    // Tag changes on your roster and their starters since the last look.
    injuryWatch.check(week);
    // Starters around the league newly down, with a free backup (nextup-ui.js).
    nextUp.check();
  } catch (err) {
    console.warn('[projections] failed', err);
  }
  matchup.render();
  rail.render();                            // starter counts per game
  panel.render();                           // My Team points and game states
  if (state.bridge.ready) feed.rebuild();   // points and lineups changed
}

async function pollLeague() {
  if (!state.sleeper.leagueId) return;
  try {
    if (await sleeper.refreshRosters()) players.onRostersChange();
  } catch (err) {
    console.warn('[sleeper] roster refresh failed', err);
  }
  // Stat corrections on the booked weeks, at most hourly (corrections-ui.js).
  corrections.check();
}

// Box scores are ~19 KB gzipped per game. Live games refresh on a slower
// cadence than plays; a finished game is pulled until one read that started
// after the whistle has succeeded (`box.final`, boxscore.js), then left alone.
// It used to be marked done before the fetch, so one failure left the last
// live box score standing as the final one.
async function pollBoxscores() {
  const live = liveGames().map((g) => g.id);
  const finishedOnce = [...state.games.values()]
    .filter((g) => g.state === 'post' && !state.boxscores.get(g.id)?.final)
    .map((g) => g.id);

  const targets = [...live, ...finishedOnce];
  if (!targets.length) return;

  await boxscore.refresh(targets);
  panel.render();
  announceBets();
}

// Bets move when the box score does, so this is the only place that needs to
// look. Alerts stay suppressed until the backlog has been ingested, otherwise
// opening the page mid-afternoon replays every leg that already hit.
function announceBets() {
  const events = bets.pollAlerts();
  if (!state.primed || !events.length) return;

  // Loudest first, and only one notification per poll - a parlay whose six
  // legs all tick at once should be one buzz, not six.
  events.sort((a, b) => b.priority - a.priority);
  const top = events[0];

  if (top.priority >= 1) {
    if (state.settings.sound) {
      if (top.kind === 'hit') alerts.chimeTD();
      else if (top.kind === 'bust') alerts.chimeRedZone();
      else alerts.chimeMine();
    }
    const more = events.length > 1 ? ` (+${events.length - 1} more)` : '';
    alerts.notify(bets.eventTitle(top), bets.describeEvent(top) + more);
  }

  for (const ev of events) console.log('[bets]', bets.describeEvent(ev));
}


const pollers = {
  scoreboard: createPoller('scoreboard', pollScoreboard, () => pace('scoreboard')),
  boxscores: createPoller('boxscores', pollBoxscores, () => pace('boxscores')),
  plays: createPoller('plays', pollPlays, () => pace('plays')),
  matchups: createPoller('matchups', pollMatchups, () => pace('matchups')),
  league: createPoller('league', pollLeague, () => INTERVALS.league),
};

/* ---------- status ---------- */

function renderStatus() {
  const el = $('#conn');
  const dot = $('#brand-dot');
  if (!el) return;

  const failing = pollers.scoreboard.failures + pollers.plays.failures;
  const live = anyLive();
  dot?.classList.toggle('live', live && !failing);

  if (failing) {
    el.className = 'num bad';
    el.textContent = 'reconnecting';
    return;
  }
  const age = Math.round((Date.now() - state.status.lastUpdate) / 1000);
  el.className = 'num';
  el.textContent = live ? `${age}s` : 'idle';
}
setInterval(renderStatus, 1000);

// The header is redrawn after a poll. When the polls stop, nothing redraws it
// and "Ready" would stand on data that is going old.
setInterval(matchup.renderIfAged, 15000);

// Coming back to the page (from the Sleeper app, or a locked phone) or back
// online: ask again now. Timers stop in the background and a failing poll backs
// off to minutes, so the first look back used to show the old lineup.
function refreshNow() {
  if (document.hidden || switching) return;
  pollers.scoreboard.kick();
  findPlayoffs();
  if (!state.sleeper.leagueId) return;
  pollers.matchups.kick();
  pollers.league.kick();
}
document.addEventListener('visibilitychange', refreshNow);
window.addEventListener('online', refreshNow);

/* ---------- views and week navigation ---------- */

// 'feed' is the three-column live dashboard; 'players' is the full-window
// season table, which needs the whole width and so replaces it rather than
// living inside the panel column.
function setView(view) {
  state.view = view;
  document.body.dataset.view = view;
  $('#btn-view')?.setAttribute('aria-pressed', String(view === 'players'));
  if (view !== 'players') return;
  players.render();
  players.ensureLoaded();
}

// The regular season is 18 weeks. Pre-season and the playoffs are a different
// seasontype rather than a week past 18, and are reached with ?seasontype=.
const WEEK_MIN = 1;
const WEEK_MAX = 18;

// A week switch tears down and refetches everything, so the arrows are dead
// until it lands. Two overlapping switches would interleave two weeks' plays.
let switching = false;

function renderWeekNav() {
  const w = shownWeek();
  const live = playoffsView ? null : state.week || null;
  const sel = $('#wk-select');
  if (sel) {
    // Rebuilt only when the selected or live week changes, so an open list is
    // not swapped out from under the pointer by an unrelated re-render.
    const key = `${w}|${live}|${!!playoffsView}`;
    if (sel.dataset.key !== key) {
      sel.dataset.key = key;
      const opts = [];
      if (playoffsView) opts.push(`<option value="playoffs"${w ? '' : ' selected'}>Playoffs</option>`);
      else if (!w) opts.push('<option value="" selected>\u00a0</option>');
      for (let i = WEEK_MIN; i <= WEEK_MAX; i++) {
        const now = i === live ? ' \u00b7 now' : '';
        opts.push(`<option value="${i}"${i === w ? ' selected' : ''}>Wk ${i}${now}</option>`);
      }
      sel.innerHTML = opts.join('');
      gridironFeed.paint();                // its count goes by the week shown
    }
    sel.disabled = !(w || state.playoffs) || switching;
  }

  const prev = $('#wk-prev');
  const next = $('#wk-next');
  if (prev) prev.disabled = !(state.playoffs || w > WEEK_MIN) || switching;
  if (next) next.disabled = !w || (w >= WEEK_MAX && !playoffsView) || switching;
}

// The playoffs come after week 18, for the arrows and the keyboard.
function step(d) {
  const w = shownWeek();
  if (state.playoffs) return d < 0 ? goToWeek(WEEK_MAX) : undefined;
  return d > 0 && w === WEEK_MAX && playoffsView ? goToPlayoffs() : goToWeek((w || 1) + d);
}

function goToWeek(week) {
  const w = Math.min(WEEK_MAX, Math.max(WEEK_MIN, week));
  if (switching || w === shownWeek()) return undefined;
  // The list holds the regular season's weeks, also when a playoff round is up.
  return switchTo({ week: w, seasonType: state.seasonType === 3 ? 2 : state.seasonType });
}

function goToPlayoffs() {
  if (switching || state.playoffs || !playoffsView) return undefined;
  return switchTo(playoffsView);
}

// A page opened on a week in its address cannot tell that the playoffs are on,
// and would have no way to them. Asked at opening and on coming back to the page.
async function findPlayoffs() {
  if (!state.weekOverride || playoffsView) return;
  try {
    const { seasonType } = await espn.fetchScoreboard();
    if (seasonType > 2) playoffsView ||= { week: null, seasonType: 2 };
    renderWeekNav();
  } catch (err) {
    console.warn('[week] could not see whether the playoffs are on', err);
  }
}

// Moving the dashboard to another week. Alerts stay suppressed across the
// reload for the same reason they are at boot - ingesting a week of finished
// plays would otherwise replay every touchdown in it.
async function switchTo(view) {
  const were = state.playoffs;
  const load = ++loads;
  switching = true;
  state.primed = false;
  state.weekOverride = view.week;
  state.seasonType = view.seasonType;
  state.playoffs = view === playoffsView;
  state.sleeperWeek = shownWeek();
  if (state.playoffs) { state.week = null; pollMatchups(); }
  else if (were) matchup.render();         // "Loading", not "season over", meanwhile
  renderWeekNav();

  clearGames();
  feed.showSkeleton();
  rail.render();
  panel.render();

  try {
    await pollScoreboard();
    await pollPlays();
    feed.rebuild();
    await pollBoxscores();
    if (state.sleeper.leagueId) await pollMatchups();
  } catch (err) {
    console.error('[week] switch failed', err);
  } finally {
    if (load === loads) {
      bets.resetAlertBaseline();
      state.primed = true;
    }
    switching = false;
    renderWeekNav();
    // The table's week scope follows the dashboard, so it has to re-render
    // even when the view it lives in is not the one on screen.
    players.render();
  }

  const url = new URL(location.href);
  const { week, seasonType } = view;
  for (const [k, v] of [['week', week], ['seasontype', seasonType === 2 ? null : seasonType]]) {
    if (v) url.searchParams.set(k, String(v)); else url.searchParams.delete(k);
  }
  history.replaceState(null, '', url);
}

function wireViews() {
  $('#btn-view')?.addEventListener('click', () => {
    setView(state.view === 'players' ? 'feed' : 'players');
  });
  $('#wk-prev')?.addEventListener('click', () => step(-1));
  $('#wk-next')?.addEventListener('click', () => step(1));
  $('#wk-select')?.addEventListener('change', (e) => {
    if (e.target.value === 'playoffs') { goToPlayoffs(); return; }
    const w = Number(e.target.value);
    if (w) goToWeek(w);
  });
  // "See week 17" in the header, once the fantasy season is over.
  document.addEventListener('click', (e) => {
    if (e.target.id === 'mu-last') goToWeek(Number(e.target.dataset.week));
  });
}

/* ---------- Sleeper ---------- */

async function connectSleeper(username, leagueId) {
  const league = await sleeper.connect(username, leagueId);
  await firstBoard;
  state.sleeper.connecting = false;
  store.set('sleeperUser', state.sleeper.username);
  store.set('sleeperLeague', state.sleeper.leagueId);

  // The matchup follows whatever week the dashboard is showing, which
  // pollMatchups already falls back to. It used to be set from Sleeper's own
  // /state/nfl `week`, which is the *transaction* week: from Tuesday it has
  // already rolled to a week with no results. That read as a 0.0-0.0 matchup
  // beside a finished slate, and made the scoring check compare this week's
  // box scores against next week's empty points - 0 of 146 "exact", with
  // nothing actually wrong. `display_week` is the one with results, but it
  // lags into a Thursday night game, so the week on screen is the honest
  // answer in both directions.
  state.sleeperWeek = shownWeek();

  // Once a league is connected, your own lineup is the most useful thing the
  // panel can show, so open on it - unless the tab was chosen by hand.
  if (!state.panel.userPicked) state.panel.tab = 'team';

  loadNames();
  await pollMatchups();
  pollers.matchups.start({ wait: true });
  // Its rosters just came with the league. The rest hangs off this poll - waiver
  // alerts, sixteen weeks of projections (~4 MB), stat corrections - and waits.
  Promise.resolve(feedIn).then(() => pollers.league.start());
  // Ownership and the scoring rules both come from the league, so the season
  // table's rows and its points are only right once this has landed. If the
  // weekly files were already scored under the full-PPR defaults, this throws
  // them away and rescores them.
  players.onSleeperChange(feedIn);
  // The box scores usually land before the league, so the leaders board and
  // Diagnostics were scored under the defaults. Rescore them under the
  // league's own rules (a half-PPR league read 3/11 exact until this).
  if (boxscore.rescoreIfRulesChanged()) panel.render();
  return league;
}

async function initSleeper() {
  const saved = store.get('sleeperUser');
  if (!saved) {
    if (!store.get('sleeperSkipped')) openSetup();
    matchup.render();
    return;
  }
  // A phone that opens the page on a bad line keeps trying: this used to stop at
  // the first failure and leave the lineup off the page until a reload.
  for (let wait = 5000; ; wait = Math.min(wait * 2, 60000)) {
    const s = state.sleeper;
    s.connecting = true;
    matchup.render();
    try {
      await connectSleeper(saved, store.get('sleeperLeague'));
      return;
    } catch (err) {
      console.warn('[sleeper] connect failed', err);
      if (s.leagueId) return;               // connected by hand in the meantime
      if (!err.superseded) s.error = err.message;
      if (err.final) return;
    } finally {
      s.connecting = false;
      matchup.render();
    }
    await sleep(wait);
    if (s.leagueId) return;
  }
}

// The header and the panel read names, positions and teams from the player
// list. On a day its cache has expired it lands well after they were first
// drawn, and with no game live the next matchup poll is slow, so the header said
// "Forecast waits for the player list" long after it had arrived. Draw them
// again when it lands. A failure is the bridge's to report: it asks again.
async function loadNames() {
  if (state.sleeper.players) return;
  // An older stored list does for now: initBridge() reads the day's.
  if (!sleeper.storedPlayers()) {
    try { await sleeper.loadPlayers(); } catch (err) { return; }
  }
  drawNames();
}

function drawNames() {
  matchup.render();
  panel.render();
  players.invalidate();       // its rows carry names, teams and positions
}

// The bridge needs ~950 KB of ESPN rosters and the Sleeper player dictionary.
// Both load in the background: the play feed is already running without them.
async function initBridge() {
  // The rosters are also the only source of player positions - the box-score
  // summaries carry none - so they load first and the player table is rebuilt
  // the moment they land. Doing this ahead of Sleeper means the leaders
  // board's position filter works even when no league is connected.
  try {
    await espn.loadRosters((done, total) => {
      state.bridge.progress = `${done}/${total}`;
    });
    boxscore.rebuildPlayerTable();
    panel.render();
  } catch (err) {
    console.warn('[bridge] rosters failed', err);
  }

  try {
    await sleeper.loadPlayers();
    drawNames();
    await bridge.build((done, total) => {
      state.bridge.progress = `${done}/${total}`;
    });
    feed.rebuild();
    renderDiag();
  } catch (err) {
    console.warn('[bridge] build failed', err);
    state.bridge.error = err.message;
  }
}

/* ---------- setup modal ---------- */

function openSetup() {
  const saved = store.get('sleeperUser');
  if (saved) $('#su-name').value = saved;
  $('#setup').hidden = false;
  $('#su-name').focus();
}

function wireSetup() {
  const err = $('#su-err');

  $('#su-go').addEventListener('click', async () => {
    const name = $('#su-name').value.trim();
    if (!name) { err.textContent = 'Enter your Sleeper username.'; return; }
    err.textContent = 'Connecting…';
    try {
      const league = await connectSleeper(name);
      err.textContent = '';
      $('#setup').hidden = true;
      store.del('sleeperSkipped');
      matchup.render();
      renderSleeperInfo();
      console.log('[sleeper] connected to', league.name);
    } catch (e) {
      err.textContent = e.message;
    }
  });

  $('#su-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#su-go').click();
  });

  $('#su-skip').addEventListener('click', () => {
    store.set('sleeperSkipped', true);
    $('#setup').hidden = true;
    matchup.render();
  });

  // Clicking "Connect Sleeper" in the header strip.
  document.addEventListener('click', (e) => {
    if (e.target.id === 'mu-connect') openSetup();
  });
}

/* ---------- settings ---------- */

function loadSettings() {
  const s = store.get('settings');
  if (s) Object.assign(state.settings, s);
  if (state.settings.notify && typeof Notification !== 'undefined'
      && Notification.permission !== 'granted') {
    state.settings.notify = false;   // permission was revoked since last visit
  }
}

function saveSettings() { store.set('settings', state.settings); }

function renderToggles() {
  for (const btn of document.querySelectorAll('[data-setting]')) {
    btn.setAttribute('aria-pressed', String(!!state.settings[btn.dataset.setting]));
  }
}

function renderSleeperInfo() {
  const el = $('#set-sleeper');
  if (!el) return;
  const s = state.sleeper;
  el.textContent = s.leagueId
    ? `${s.username} — ${s.league?.name}\nroster ${s.myRosterId} · ${state.playoffs ? 'season over' : `week ${state.sleeperWeek || state.week}`}`
    : 'not connected';
}

function renderDiag() {
  const el = $('#set-diag');
  if (!el) return;
  const b = state.bridge;
  const missing = bridge.coverageReport();
  const lines = [
    `games ${state.games.size} · plays ${state.plays.size}`,
    b.ready
      ? `bridge ${b.athleteToSleeper.size} athletes linked, ${b.unresolved.length} unresolved`
      : `bridge loading ${b.progress || ''}`,
  ];
  if (missing) {
    lines.push(missing.length
      ? `UNLINKED STARTERS (${missing.length}):\n  ` +
        missing.map((m) => `${m.name} (${[m.pos, m.team || 'no NFL team'].filter(Boolean).join(' ')})`).join('\n  ')
      : 'all league starters linked');
  }

  lines.push(`box scores ${state.boxscores.size} games · ${state.playerStats.size} stat lines`);

  // Fantasy points on the leaders board are computed here from box-score
  // totals, unlike the matchup strip which reads Sleeper's own numbers.
  // Cross-check the two so a scoring bug shows up as a number, not a guess.
  const v = boxscore.validate();
  if (!v) {
    lines.push('scoring check: needs Sleeper connected and box scores loaded');
  } else {
    const line = (label, b) => !b.n ? `  ${label}: none yet`
      : `  ${label}: ${b.exact}/${b.n} exact` +
        (b.off.length
          ? '\n' + b.off.map((r) => `    ${r.name} ours ${r.mine} vs Sleeper ${r.theirs} (${r.diff > 0 ? '+' : ''}${r.diff})`).join('\n')
          : '');
    lines.push(
      'scoring check vs Sleeper',
      line('final games', v.final),
      line('live games', v.live),
      '  (live gaps are sampling lag — ESPN’s box score runs ahead of Sleeper’s tally)',
    );
  }

  el.textContent = lines.join('\n');
}

/* ---------- phone layout ---------- */

// One pane at a time on a phone, switched from the bottom bar. The breakpoint
// matches the CSS so the two can never disagree about what "phone" means.
// Mirrors the phone query in app.css - a narrow screen, or a short one that is
// not a desktop. Changing one without the other splits the layout from the
// behaviour that drives it.
const PHONE = window.matchMedia('(max-width: 700px), (max-height: 500px) and (max-width: 900px)');

function setMobileView(view) {
  document.body.dataset.mview = view;
  for (const b of document.querySelectorAll('#mnav [data-mview]')) {
    b.setAttribute('aria-pressed', String(b.dataset.mview === view));
  }
  // Each pane keeps its own scroll position, so a switch starts at the top of
  // whatever was just opened rather than halfway down it.
  const pane = view === 'games' ? document.getElementById('rail')
             : view === 'stats' ? document.getElementById('panel')
             : document.getElementById('feed');
  pane?.scrollTo?.(0, 0);
}

// The segmented filter lives in the header on a desktop and in the chip row on
// a phone. Moving the element keeps one set of buttons and one handler.
function placeFilters() {
  const filters = document.getElementById('filters');
  const chips = document.getElementById('type-filters');
  const headerSlot = document.querySelector('.hdr-right');
  if (!filters || !chips || !headerSlot) return;

  // The new look keeps the filter beside the chips on a desktop too, over the
  // feed it filters, rather than in the header.
  if (PHONE.matches || isNewLook()) {
    if (filters.parentElement !== chips) chips.prepend(filters);
  } else if (filters.parentElement !== headerSlot) {
    headerSlot.prepend(filters);
  }
}

/* ---------- look: new (app-v2.css) or classic ---------- */

// The class goes on <html> so it is already set by the inline script in
// index.html before the first paint; this keeps it in step with the setting.
function isNewLook() {
  return document.documentElement.classList.contains('ui-v2');
}

// The new header is taller than --header-h and changes height as it wraps.
// The slide-over panel and the start/sit popover are placed from that
// variable, so in the new look it follows the header's real height.
let headerObserver = null;
function syncHeaderHeight() {
  const root = document.documentElement;
  const header = document.querySelector('header');
  if (!header) return;
  const set = () => {
    if (isNewLook()) root.style.setProperty('--header-h', `${header.offsetHeight}px`);
    else root.style.removeProperty('--header-h');
  };
  set();
  if (!headerObserver && typeof ResizeObserver !== 'undefined') {
    headerObserver = new ResizeObserver(set);
    headerObserver.observe(header);
  }
}

function applyLook() {
  document.documentElement.classList.toggle('ui-v2', !state.settings.classic);
  syncHeaderHeight();
}

let wasPhone = null;

function applyLayout() {
  placeFilters();

  // The feed keeps fewer cards on a phone, so crossing the breakpoint has to
  // rebuild it for the new ceiling to mean anything. Only on an actual
  // crossing: this runs on every resize tick.
  if (wasPhone !== null && wasPhone !== PHONE.matches) feed.rebuild();
  wasPhone = PHONE.matches;

  if (PHONE.matches) {
    if (!document.body.dataset.mview) setMobileView('feed');
    // The phone shows one pane at a time, so the desktop's "panel closed"
    // state is meaningless here and would hide the stats view outright.
    document.body.classList.remove('panel-closed');
  } else {
    delete document.body.dataset.mview;
    document.body.classList.toggle('panel-closed', !state.panel.open);
  }
  panel.syncToggle();
}

function wireMobile() {
  document.getElementById('mnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mview]');
    if (btn) setMobileView(btn.dataset.mview);
  });

  // Three signals for one event. matchMedia is the correct one, but iOS has a
  // long history of reporting stale dimensions through a rotation, and the
  // handler is idempotent, so the cheap belt-and-braces is worth more than the
  // tidiness of a single listener.
  let pending = null;
  const relayout = () => {
    clearTimeout(pending);
    pending = setTimeout(applyLayout, 80);
  };
  PHONE.addEventListener('change', relayout);
  window.addEventListener('resize', relayout);
  window.addEventListener('orientationchange', relayout);
}

// Registering the service worker is what makes the app installable; it is
// worth doing whether or not push is ever switched on, because it is also what
// gives the app an offline shell.
async function initPush() {
  if (!window.isSecureContext) return;          // file:// has no service worker
  await push.registerWorker();
  await push.loadConfig();
  await paintPush();
  await firstBoard;
  push.syncBets();
}

async function paintPush() {
  const btn = document.getElementById('push-toggle');
  const msg = document.getElementById('push-msg');
  if (!btn || !msg) return;

  const st = await push.status();
  btn.setAttribute('aria-pressed', String(st.subscribed));
  btn.disabled = !st.supported || !st.configured;

  let text = '';
  if (!st.supported) text = 'This browser has no push support.';
  else if (!st.configured) {
    text = 'Not set up. Deploy the sender in worker/ and put its address in '
      + 'push-config.json. Until then, alerts only fire while this is open.';
  } else if (st.needsInstall) {
    text = 'On iPhone: Share → Add to Home Screen first. iOS will not '
      + 'deliver push to a Safari tab.';
  } else if (st.permission === 'denied') {
    text = 'Notifications are blocked for this site in your browser settings.';
  } else if (st.subscribed) text = 'On. Your phone will buzz when a leg hits or busts.';

  msg.textContent = text;
  msg.hidden = !text;

  // Only offer the test once there is somewhere to send it.
  const test = document.getElementById('push-test');
  if (test) test.hidden = !st.subscribed;
  paintRecap(st);
  paintCalendar();
}

// The weekly recap switch: only once phone alerts are on and a league is
// connected, because the push is about that league's booked week.
function paintRecap(st) {
  const row = document.getElementById('recap-row');
  const btn = document.getElementById('recap-toggle');
  if (!row || !btn) return;
  row.hidden = !(st?.subscribed && state.sleeper.leagueId && state.sleeper.myRosterId);
  btn.setAttribute('aria-pressed', String(!!state.settings.recapPush));
  // gridiron's alerts are not about the connected league, so they need only
  // phone alerts.
  const grow = document.getElementById('gridiron-push-row');
  const gbtn = document.getElementById('gridiron-push-toggle');
  if (grow && gbtn) {
    grow.hidden = !st?.subscribed;
    gbtn.setAttribute('aria-pressed', String(!!state.settings.gridironPush));
  }
}

// The calendar link needs only the sender's address and a connected league,
// not phone alerts. Repainted whenever Settings opens, because the league
// connects some seconds after boot.
function paintCalendar() {
  const cal = document.getElementById('cal-link');
  if (!cal) return;
  const url = push.calendarURL();
  cal.hidden = !url;
  if (url) cal.href = url;
}

function wireSettings() {
  document.getElementById('push-test')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const msg = document.getElementById('push-msg');
    const say = (s) => { if (msg) { msg.textContent = s; msg.hidden = false; } };
    btn.disabled = true;
    say('Sending...');
    try {
      await push.sendTest();
      say('Sent. If nothing arrives, the phone is not receiving - check that '
        + 'you opened this from the Home Screen icon, not a Safari tab.');
    } catch (err) {
      say(String(err.message || err));
    }
    btn.disabled = false;
  });

  document.getElementById('recap-toggle')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const msg = document.getElementById('recap-msg');
    const next = !state.settings.recapPush;
    btn.disabled = true;
    try {
      await push.syncRecap(next);
      state.settings.recapPush = next;
      saveSettings();
      if (msg) {
        msg.textContent = next ? 'On. The next booked week arrives on Tuesday or Wednesday.' : '';
        msg.hidden = !next;
      }
    } catch (err) {
      if (msg) { msg.textContent = String(err.message || err); msg.hidden = false; }
    }
    btn.disabled = false;
    btn.setAttribute('aria-pressed', String(!!state.settings.recapPush));
  });

  document.getElementById('gridiron-push-toggle')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const msg = document.getElementById('gridiron-push-msg');
    const next = !state.settings.gridironPush;
    btn.disabled = true;
    try {
      await push.syncGridironAlerts(next);
      state.settings.gridironPush = next;
      saveSettings();
      if (msg) {
        msg.textContent = next ? 'On. The next alert gridiron logs reaches this phone within about five minutes.' : '';
        msg.hidden = !next;
      }
    } catch (err) {
      if (msg) { msg.textContent = String(err.message || err); msg.hidden = false; }
    }
    btn.disabled = false;
    btn.setAttribute('aria-pressed', String(!!state.settings.gridironPush));
  });

  document.getElementById('push-toggle')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const on = btn.getAttribute('aria-pressed') === 'true';
    btn.disabled = true;
    try {
      if (on) await push.disable();
      else await push.enable();
    } catch (err) {
      const msg = document.getElementById('push-msg');
      if (msg) { msg.textContent = String(err.message || err); msg.hidden = false; }
    }
    btn.disabled = false;
    paintPush();
  });

  $('#btn-settings').addEventListener('click', () => {
    renderToggles();
    renderSleeperInfo();
    renderDiag();
    paintCalendar();
    push.status().then(paintRecap).catch(() => {});
    $('#settings').hidden = false;
  });
  $('#set-close').addEventListener('click', () => { $('#settings').hidden = true; });

  $('#settings').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-setting]');
    if (!btn) return;
    const key = btn.dataset.setting;
    const next = !state.settings[key];

    const msg = $('#notify-msg');

    if (key === 'notify' && next) {
      const perm = await alerts.requestNotifyPermission();
      if (perm !== 'granted') {
        state.settings.notify = false;
        renderToggles();
        // Next to the switch that was just clicked. This used to write into
        // the diagnostics box, which sits in another section and is rebuilt
        // every time settings opens, so the explanation vanished.
        msg.textContent = perm === 'denied'
          ? 'Your browser is blocking notifications for this site. Allow them in the site settings, then try again.'
          : perm === 'unsupported'
            ? 'This browser does not support desktop notifications.'
            : 'Notification permission was not granted.';
        msg.hidden = false;
        return;
      }
    }
    if (msg) { msg.hidden = true; msg.textContent = ''; }
    if (key === 'sound' && next) alerts.unlockAudio();

    state.settings[key] = next;
    saveSettings();
    renderToggles();
    if (key === 'gridiron') gridironFeed.apply();
    if (key === 'classic') {
      applyLook();
      // Moves the filter between header and chip row. Not part of
      // applyLook(): at boot the chip row is rebuilt by feed.wire(), which
      // would delete a filter moved into it before then.
      applyLayout();
      matchup.render();
    }
  });

  $('#set-reset').addEventListener('click', () => {
    for (const k of ['espnTeams', 'espnRosters', 'sleeperPlayers', 'sleeperPlayersToday', 'sleeperTeamless', 'sleeperDepth', 'sleeperDepth:v2']) store.del(k);
    location.reload();
  });

  // Dismiss overlays on backdrop click / Escape.
  for (const id of ['settings', 'setup']) {
    $(`#${id}`).addEventListener('click', (e) => {
      if (e.target.id === id) e.target.hidden = true;
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    $('#settings').hidden = true;
    if (store.get('sleeperUser') || store.get('sleeperSkipped')) $('#setup').hidden = true;
  });

  wireKeys();

  // Any click is a user gesture: enough to let WebAudio start.
  document.addEventListener('click', () => { if (state.settings.sound) alerts.unlockAudio(); },
    { once: true });
}

/* ---------- boot ---------- */

function parseUrl() {
  const q = new URLSearchParams(location.search);
  const w = parseInt(q.get('week'), 10);
  if (w >= 1 && w <= 22) state.weekOverride = w;
  const t = parseInt(q.get('seasontype'), 10);
  if (t >= 1 && t <= 3) state.seasonType = t;
  // ?recap=13 opens the Players view on that week's recap. A bare ?recap
  // opens the newest finished week. The recap itself says when the asked-for
  // week is not finished, rather than this guessing.
  if (q.has('recap')) {
    const r = parseInt(q.get('recap'), 10);
    state.players.mode = 'recap';
    state.players.recapWeek = r >= 1 && r <= 22 ? r : null;
    openRecap = true;
  }
}

let openRecap = false;

// The filter chips, left to right. Numbering them is the whole shortcut: the
// order on screen is the order on the keyboard, so there is nothing to learn.
const KEY_MODES = ['all', 'big', 'scoring', 'redzone', 'mine', 'turning'];

// A dashboard you glance at should not need the mouse. j/k walk the rail, g
// goes back to the whole slate, p swings the panel, and the number keys pick
// a filter. Nothing here fires while a field has focus or a dialog is open.
function wireKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLElement
      && (t.isContentEditable || /^(input|textarea|select|button)$/i.test(t.tagName))) return;
    if (document.querySelector('.overlay:not([hidden])')) return;

    // Week navigation and the view toggle work from either view.
    if (e.key === '[') { step(-1); e.preventDefault(); return; }
    if (e.key === ']') { step(1); e.preventDefault(); return; }
    if (e.key === 't') {
      setView(state.view === 'players' ? 'feed' : 'players');
      e.preventDefault();
      return;
    }

    // Everything below steers the feed, which the season table is not.
    if (state.view === 'players') return;

    const mode = KEY_MODES[Number(e.key) - 1];
    if (mode) { feed.setMode(mode); e.preventDefault(); return; }

    switch (e.key) {
      case 'j': rail.step(1); break;
      case 'k': rail.step(-1); break;
      case 'g': rail.select(null); break;
      // The panel is its own screen on a phone, reached from the bottom bar,
      // so there is nothing for this key to toggle there.
      case 'p': if (!PHONE.matches) document.getElementById('btn-panel')?.click(); break;
      default: return;
    }
    e.preventDefault();
  });
}

// Ingest what has already been played with alerts suppressed, then go live.
async function loadBacklog() {
  const load = ++loads;
  const plays = pollPlays().then(() => feed.rebuild());
  await Promise.race([plays, sleep(5000)]);
  // Prime the bet baseline from the first box-score pull, so a leg that was
  // already at 26 yards when the page opened does not announce itself as a
  // 26-yard gain.
  await Promise.allSettled([plays, pollBoxscores()]);
  if (load === loads) {                     // else a newer week's load does this
    bets.resetAlertBaseline();
    state.primed = true;
  }
  pollers.plays.start({ wait: true });
  pollers.boxscores.start({ wait: true });
}

async function boot() {
  loadSettings();
  applyLook();
  parseUrl();
  gridironFeed.apply();
  feed.wire();
  rail.wire();
  wireSetup();
  wireSettings();
  // Selecting a game in the rail filters the feed and swings the panel to
  // that game's box score; deselecting sends it back to the leaders board.
  subscribe((what) => {
    if (what !== 'filters') return;
    if (state.filters.gameId) state.panel.tab = 'game';
    else if (state.panel.tab === 'game') state.panel.tab = 'leaders';
    feed.rebuild();
    panel.render();
    // On a phone the rail is its own screen, so selecting a game there should
    // move to the thing you selected it for rather than leave you in a list.
    if (PHONE.matches && state.filters.gameId) setMobileView('feed');
  });

  espn.loadTeams();
  bets.load();
  betsUI.wire(() => { panel.render(); if (state.status.scoreboardAt) push.syncBets(); });
  panel.wire();
  players.wire();
  // Records vs projection land after the season loads: redraw the header popover with them.
  projRecord.onLoaded(() => matchup.render());
  wireViews();
  setView(openRecap ? 'players' : 'feed');
  wireMobile();
  // Three columns need room; between the phone breakpoint and that, the panel
  // overlays the feed, so it starts closed - but only until you say otherwise.
  // Once you have opened or closed it yourself, that choice is what loads, at
  // any width: the panel re-closing itself on every reload read as the panel
  // disappearing. A phone ignores all of this - applyLayout() decides there.
  const savedPanel = store.get('panelOpen');
  if (typeof savedPanel === 'boolean') state.panel.open = savedPanel;
  else if (window.innerWidth < 1180) state.panel.open = false;
  applyLayout();
  feed.showSkeleton();
  rail.render();            // renders its own skeleton while empty
  panel.render();

  // The scoreboard first, then your lineup and the feed side by side. The lineup
  // used to wait for every live game's plays and box score: 5 to 18 seconds on a
  // phone line with ten games on, 34 with one game that did not answer.
  pollers.scoreboard.start();
  feedIn = firstBoard.then(loadBacklog);
  firstBoard.then(findPlayoffs);
  initSleeper();
  // The bridge only badges plays, and on a first visit it is a big download.
  Promise.race([feedIn, firstBoard.then(() => sleep(10000))]).then(initBridge);
  initPush();

  // console access, and the hook the layout is checked through
  window.gz = { state, pollers, feed, bridge, espn, sleeper, bets, betsUI,
    players, season, applyLayout, setMobileView, setView, goToWeek };
}

boot();
