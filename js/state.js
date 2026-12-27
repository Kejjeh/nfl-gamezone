// Single mutable app state plus the dumbest possible pub/sub.
export const state = {
  week: null,              // the regular week on ESPN's board; null in the playoffs
  seasonType: 2,           // what a pinned week is asked for as (?seasontype=)
  playoffs: false,         // the board on screen is past the regular season: no fantasy week
  games: new Map(),        // eventId -> normalized game
  plays: new Map(),        // playId  -> normalized play
  playsMeta: new Map(),    // eventId -> { pageCount, count }
  teamsById: new Map(),    // espn team id -> { abbr, name, logo }
  redZone: new Map(),      // eventId -> bool (previous poll, for transitions)

  sleeper: {
    username: null, userId: null, league: null, leagueId: null,
    rosters: null, matchups: null, players: null, teamless: null, depth: null, spots: null,
    myRosterId: null, oppRosterId: null,
    myPoints: null, oppPoints: null,
    myStarters: new Set(), oppStarters: new Set(),
    // Sets answer "is this player mine"; the arrays keep Sleeper's own lineup
    // order, which is what the My Team tab lists by.
    myLineup: [], oppLineup: [], slotLabels: [],
    pointsByPlayer: new Map(),
    error: null,
    connecting: false,        // a remembered league is being opened (main.js initSleeper)
    // When the lineups and the rosters last arrived, and which league and
    // week the lineups are for (sleeper.js, freshness.js).
    matchupsAt: 0, matchupsKey: null, rostersAt: 0,
  },

  // Sleeper's weekly projections for the live win probability (projections.js).
  // `rows` is sleeperPlayerId -> { stats, injury }, kept raw and scored at
  // render time under the league's rules. null until loaded; `error` is the last
  // failed read: with no rows it is why the header has no forecast, and with
  // rows the page shows them with their age (freshness.js).
  projections: { key: null, week: null, rows: null, at: 0, error: null },

  // How much each window between two Sleeper polls moved the matchup's win
  // chance (playswing.js). matchup.js appends one entry per live poll in
  // which a starter's points moved; feed.js puts them on the plays. Kept per
  // league, roster and week under `wpSwing:...`; `version` bumps on change.
  playSwing: { key: null, swings: [], version: 0 },

  bridge: { athleteToSleeper: new Map(), ready: false, unresolved: [] },

  // Tracked bets, loaded from localStorage by bets.js. Legs hold an ESPN
  // athlete id, so progress is a box-score lookup rather than text matching.
  bets: [],

  boxscores: new Map(),     // eventId -> normalized box score
  playerStats: new Map(),   // espn athleteId -> aggregated line + fantasy points

  // Flattened out of the box scores so the feed can ask about one play
  // without knowing which game it came from.
  winProb: new Map(),       // playId  -> { home, swing }  (0..1)
  drives: new Map(),        // eventId -> drive[] in order

  // "What did I miss." awayAt is the newest play the feed had rendered when
  // the tab was last hidden; everything newer than it is marked unread until
  // the divider is dismissed. null means there is nothing to catch up on.
  away: { at: null, count: 0 },

  panel: { open: true, tab: 'leaders', leaderCat: 'fpts', leaderPos: 'all', userPicked: false },

  // Season-long fantasy numbers, summed from Sleeper's weekly stat files.
  // `weeks` is week number -> { sleeperPlayerId: leaguePoints }; `through` is
  // the last week it holds. Loaded on first open of the Players view, or in
  // the background once a league is connected (the waiver badge needs it) -
  // not at boot otherwise: the live feed does not need it and it is ~600 KB.
  // `rulesTag` records which scoring settings these points were computed
  // under, so a league connecting mid-session can tell that what is already
  // loaded is now wrong.
  season: {
    weeks: new Map(), through: 0, loaded: false, loading: false,
    error: null, rulesTag: null,
    // Week -> { pid: usage entry } (usage.js extractUsage), from the same
    // weekly files as `weeks`. A week missing here is a week the Usage mode
    // could not read; its points are unaffected.
    usage: new Map(),
    // Sleeper's transaction week: weeks before it are finished (season.js
    // completedWeeks). The bench and luck tools read only those.
    nflWeek: 0,
    // From the last load, which ended `at` (season.js loadSeason): weeks that
    // did not load, weeks shown from an earlier read because the new one
    // failed, and which of those were read before the week was over.
    missing: [], kept: [], partial: new Set(), at: 0,
    // Every completed week's league matchups, for the bench and luck tools.
    // `key` is league:weeks, so a new league or a new week refetches.
    matchups: { key: null, loadingKey: null, weeks: new Map(), loading: false, error: null },
  },

  // The Players view: a full-window sortable table of every fantasy-relevant
  // player, with ownership from the connected league. `week` null = season.
  // `mode` is 'table' (everyone, sortable) or 'compare' (your lineup beside
  // the free agents who could fill each slot). `slot` is the index of the
  // selected lineup row in compare mode. `minGames` is the sample a free agent
  // needs before counting as an upgrade - a visible control, not a constant,
  // because how much of a sample is enough is the manager's call.
  players: {
    mode: 'table', week: null, pos: 'all', own: 'all', q: '',
    sort: 'pts', dir: 'desc', slot: 0, minGames: 3,
    // 'bench', 'luck' and 'trade' are the other three modes. `benchWeek` is
    // the week whose best lineup is shown; `trade` holds Sleeper ids per side.
    benchWeek: null, trade: { give: [], get: [] },
    // The week the Recap mode shows; null = the newest finished week.
    // ?recap=<week> sets it and opens the view.
    recapWeek: null,
    // Sleeper's trending adds (season.parseTrending): Map(id -> { rank,
    // count }), context for the waiver alerts and the table. null until
    // loaded; `trendingError` says why it is missing rather than reading as
    // "nobody is trending".
    trending: null, trendingError: null,
  },

  // 'feed' (the live three-column dashboard) or 'players'.
  view: 'feed',

  // mode = significance; types = play-type chips (empty set means no type filter)
  // athleteId follows one player across every game; athleteName is kept only
  // so the chip can name them without a lookup.
  filters: { mode: 'all', gameId: null, types: new Set(), athleteId: null, athleteName: null },
  // classic: the pre-2026-11-30 look. Off means the new look (app-v2.css);
  // index.html reads it before first paint so the page never flashes.
  // recapPush: the opt-in weekly recap push (push.syncRecap); off until chosen.
  // gridironPush: gridiron's alerts as phone pushes (push.syncGridironAlerts); off until chosen.
  // gridiron: the opt-in count from gridiron's public feed on its header button
  // (gridiron-feed-ui.js); off until chosen.
  settings: { sound: true, visual: true, notify: false, classic: false, recapPush: false, gridiron: false, gridironPush: false },

  primed: false,           // suppress alerts until the backlog is ingested
  status: { scoreboard: null, plays: null, sleeper: null, lastUpdate: 0, errors: 0 },
};

// The fantasy week on screen. A playoff round's number is not one.
export const shownWeek = () => (state.playoffs ? null : state.weekOverride || state.week || null);

const subs = new Set();
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function emit(what) { for (const fn of subs) { try { fn(what); } catch (e) { console.error(e); } } }
