// GENERATED FILE - do not edit. Regenerate with:
//
//   node tools/bundle-worker.mjs
//
// js/bets-core.js + js/config.js + js/winprob-consts.js + js/season.js (scoreWith) + js/winprob.js + js/streamers.js + js/recapweek.js + worker/src/vapid.js + worker/src/swing.js + worker/src/lineup.js + worker/src/fix.js + worker/src/calendar.js + worker/src/gridiron.js + worker/src/gridiron-alerts.js + worker/src/index.js,
// flattened into one module so it can be pasted into the Cloudflare dashboard
// editor, which takes a single file. Deploying with wrangler does NOT need
// this - wrangler bundles the modules itself. Edit the sources, never this.

/* --------------------------------------------------- js/bets-core.js */

// Bet markets, progress and settlement. Pure functions, no browser APIs.
//
// This module is imported by the site AND bundled into the Cloudflare Worker
// that sends push notifications, so the phone and the browser can never
// disagree about whether a leg has hit. Nothing in here may touch the DOM,
// localStorage, fetch or state.js.
//
// Where the numbers come from: ESPN's box score, already flattened per player
// by boxscore.js into `cats` - a map of category name to that player's stat
// line, e.g. { receiving: { receptions: '7', receivingYards: '155', ... } }.
//
// One field is deliberately never read. Across 718 box-score rows measured on
// a full slate, 17 had a `passing` category with 8 keys but only 7 values, so
// the trailing adjQBR/QBRating pair is silently shifted. The first six keys -
// which is every passing market anyone bets - always align.

/* -------------------------------------------------------- games called off */

// ESPN files a canceled or postponed game under `post` with `completed` false,
// so its state alone reads as finished. Taken from an event's `status`:
//   noResult   canceled or postponed, before kickoff or after: no bet settles
//   calledOff  the same, before kickoff: for a lineup it is no game at all
// Here because this is the module the page and the Worker both load. The name
// decides, not the state: a canceled game was read live (Buffalo at
// Cincinnati, week 17 of 2022: `post`, period 1), a postponed one was not.
function offStatus(status) {
  const noResult = /POSTPONED|CANCELL?ED/.test(status?.type?.name || '');
  return { noResult, calledOff: noResult && !(status.period > 0) };
}

// Only a replay listed alongside the stopped game can supersede a tie.
// Look on this one scoreboard, before the page adds it to its game cache.
function linkReplays(games) {
  for (const off of games) {
    if (!off.noResult || off.home.abbr === '??' || off.away.abbr === '??') continue;
    const replay = games.find((g) => !g.noResult && g.home.abbr === off.home.abbr && g.away.abbr === off.away.abbr);
    if (replay) {
      off.replayId = replay.id;
      replay.replayOf = off.id;
    }
  }
}

// A summary can arrive before the replay's box does. Both pollers retry a
// failed read, but a successful final read with no player line counts as 0.
function requireReplayBox(game, summary) {
  if (game?.replayOf && !summary?.boxscore?.players?.length) throw new Error('missing replay box score');
}

/* ------------------------------------------------------------------ atoms */

const num = (v) => {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ESPN packs some stats as "made/attempts" or "sacks-yards".
const part = (v, i, sep = '/') => {
  if (v == null) return null;
  return num(String(v).split(sep)[i]);
};

// Sum that stays null when nothing is known, so "no data yet" and "zero" do
// not get confused - a 0 renders as real progress, a null renders as waiting.
const sum = (...vals) => {
  const known = vals.filter((v) => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

/* ---------------------------------------------------------------- markets */

// read(cats) -> number | null.  binary markets resolve on >= 1 rather than a line.
const MARKETS = {
  // passing
  pass_yds:    { label: 'passing yards',     unit: 'yds',    read: (c) => num(c.passing?.passingYards) },
  pass_tds:    { label: 'passing TDs',       unit: 'TD',     read: (c) => num(c.passing?.passingTouchdowns) },
  pass_comp:   { label: 'completions',       unit: 'comp',   read: (c) => part(c.passing?.['completions/passingAttempts'], 0) },
  pass_att:    { label: 'pass attempts',     unit: 'att',    read: (c) => part(c.passing?.['completions/passingAttempts'], 1) },
  pass_int:    { label: 'interceptions',     unit: 'INT',    read: (c) => num(c.passing?.interceptions) },
  sacks_taken: { label: 'sacks taken',       unit: 'sack',   read: (c) => part(c.passing?.['sacks-sackYardsLost'], 0, '-') },

  // rushing
  rush_yds:    { label: 'rushing yards',     unit: 'yds',    read: (c) => num(c.rushing?.rushingYards) },
  rush_att:    { label: 'carries',           unit: 'car',    read: (c) => num(c.rushing?.rushingAttempts) },
  rush_tds:    { label: 'rushing TDs',       unit: 'TD',     read: (c) => num(c.rushing?.rushingTouchdowns) },
  rush_long:   { label: 'longest rush',      unit: 'yds',    read: (c) => num(c.rushing?.longRushing) },

  // receiving
  rec:         { label: 'receptions',        unit: 'rec',    read: (c) => num(c.receiving?.receptions) },
  rec_yds:     { label: 'receiving yards',   unit: 'yds',    read: (c) => num(c.receiving?.receivingYards) },
  rec_tds:     { label: 'receiving TDs',     unit: 'TD',     read: (c) => num(c.receiving?.receivingTouchdowns) },
  rec_long:    { label: 'longest reception', unit: 'yds',    read: (c) => num(c.receiving?.longReception) },
  targets:     { label: 'targets',           unit: 'tgt',    read: (c) => num(c.receiving?.receivingTargets) },

  // the combined markets both books offer
  rush_rec_yds: {
    label: 'rush + rec yards', unit: 'yds',
    read: (c) => sum(num(c.rushing?.rushingYards), num(c.receiving?.receivingYards)),
  },
  pass_rush_yds: {
    label: 'pass + rush yards', unit: 'yds',
    read: (c) => sum(num(c.passing?.passingYards), num(c.rushing?.rushingYards)),
  },

  // A thrown touchdown is not a scored one, so passingTouchdowns is excluded.
  anytime_td: {
    label: 'anytime TD', unit: 'TD', binary: true,
    read: (c) => sum(
      num(c.rushing?.rushingTouchdowns),
      num(c.receiving?.receivingTouchdowns),
      num(c.kickReturns?.kickReturnTouchdowns),
      num(c.puntReturns?.puntReturnTouchdowns),
      num(c.defensive?.defensiveTouchdowns),
      num(c.interceptions?.interceptionTouchdowns),
    ),
  },

  // defence
  tackles:      { label: 'tackles',         unit: 'tkl',  read: (c) => num(c.defensive?.totalTackles) },
  solo_tackles: { label: 'solo tackles',    unit: 'tkl',  read: (c) => num(c.defensive?.soloTackles) },
  sacks:        { label: 'sacks',           unit: 'sack', read: (c) => num(c.defensive?.sacks) },
  tfl:          { label: 'tackles for loss', unit: 'TFL', read: (c) => num(c.defensive?.tacklesForLoss) },
  pass_def:     { label: 'passes defended', unit: 'PD',   read: (c) => num(c.defensive?.passesDefended) },
  def_int:      { label: 'interceptions',   unit: 'INT',  read: (c) => num(c.interceptions?.interceptions) },

  // kicking
  kick_pts:  { label: 'kicking points',  unit: 'pts', read: (c) => num(c.kicking?.totalKickingPoints) },
  fg_made:   { label: 'field goals made', unit: 'FG', read: (c) => part(c.kicking?.['fieldGoalsMade/fieldGoalAttempts'], 0) },
  fg_long:   { label: 'longest FG',      unit: 'yds', read: (c) => num(c.kicking?.longFieldGoalMade) },

  // returns
  return_yds: {
    label: 'return yards', unit: 'yds',
    read: (c) => sum(num(c.kickReturns?.kickReturnYards), num(c.puntReturns?.puntReturnYards)),
  },
};

// Markets keyed on a game rather than a player.
const GAME_MARKETS = {
  game_total: { label: 'game total', unit: 'pts' },
  team_total: { label: 'team total', unit: 'pts' },
  spread:     { label: 'spread',     unit: 'pts' },
  moneyline:  { label: 'moneyline',  unit: '' },
};

const isGameMarket = (market) => Object.prototype.hasOwnProperty.call(GAME_MARKETS, market);

function marketLabel(market) {
  return MARKETS[market]?.label || GAME_MARKETS[market]?.label || market;
}

function marketUnit(market) {
  return MARKETS[market]?.unit ?? GAME_MARKETS[market]?.unit ?? '';
}

/* ------------------------------------------------------------- comparison */

// Books write the same leg two ways: "40+ Receiving Yards" means at least 40,
// "Over 39.5" means more than 39.5. Identical for integers, different for a
// whole-number line, so which comparison was meant is stored on the leg.
function clears(current, line, cmp) {
  return cmp === 'gte' ? current >= line : current > line;
}

// How much more is needed to clear the line. "Over 39.5" from 26 needs 14, not
// 13.5, so this rounds the way a bettor counts.
function shortfall(current, line, cmp) {
  if (clears(current, line, cmp)) return 0;
  const target = cmp === 'gte' ? line
    : Number.isInteger(line) ? line + 1
    : Math.ceil(line);
  return Math.max(0, target - current);
}

/* -------------------------------------------------------------- progress */

// States, in the order a bettor cares about:
//   won / lost / push   - the game is final, this is settled
//   hit                 - past the line, game still going (books settle later)
//   busted              - an under that has already been exceeded
//   open                - live and undecided
//   pending             - the game has not kicked off, or was called off
//   unknown             - no player or game matched; nothing can be said
//
// ctx.boxFor(game), when the caller has one, says how the game's box score was
// read: 'final' (after the game ended), 'live' (before), or null (not read).
// It matters twice. A player with no stats is on 0 only if the box score was
// read; and a finished game settles a leg only on a box score read after the
// whistle, because the last live one can be a drive old. Without boxFor the
// stats are taken to be as current as the game.
function legProgress(leg, ctx) {
  if (isGameMarket(leg.market)) return gameLegProgress(leg, ctx);

  const game = ctx.gameFor(leg);
  const def = MARKETS[leg.market];

  if (!def) return bare('unknown', 'unsupported market');
  // Before the game: a slip's team hint can find a game for a name that matched
  // nobody, and that player's 0 would settle the bet.
  if (!leg.athleteId) return bare('unknown', 'player not matched');
  if (!game) return bare('unknown', 'no game found');
  if (game.noResult) return offLeg(leg, game);

  if (game.state === 'pre') {
    return { ...bare('pending', kickoffLabel(game)), line: leg.line, current: null, game };
  }
  const cats = ctx.statsFor(leg.athleteId, game);
  const box = ctx.boxFor ? ctx.boxFor(game) : (game.state === 'post' ? 'final' : 'live');
  if (!cats && !box) {
    // No box score, so no number: `current` stays null and diffLegs() keeps
    // the last one seen instead of reading a missing fetch as a fall to 0.
    return { ...bare('open', 'waiting for the box score'), line: leg.line, game };
  }
  const final = game.state === 'post' && box === 'final';
  if (!cats) {
    // The game is on but this player has no line yet - they have not touched
    // the ball. That is 0, not "unknown".
    return resolve(leg, 0, game, def, final);
  }
  const current = def.read(cats);
  return resolve(leg, current == null ? 0 : current, game, def, final);
}

function resolve(leg, current, game, def, final = game.state === 'post') {
  const binary = !!def.binary;
  const line = binary ? 1 : Number(leg.line);
  const cmp = binary ? 'gte' : (leg.cmp || 'gt');
  const side = leg.side || 'over';

  // A push needs an exact landing on a whole-number line. Books price almost
  // everything at .5 precisely so this cannot happen, but alt lines are whole.
  const exact = !binary && current === line && Number.isInteger(line);

  let state;
  if (side === 'under' || side === 'no') {
    if (clears(current, line, cmp)) state = final ? 'lost' : 'busted';
    else if (final) state = exact ? 'push' : 'won';
    else state = 'open';
  } else {
    if (clears(current, line, cmp)) state = final ? 'won' : 'hit';
    else if (final) state = exact ? 'push' : 'lost';
    else state = 'open';
  }

  const need = shortfall(current, line, cmp);
  const unit = def.unit;

  return {
    state, current, line, side, final, game, unit,
    needed: need,
    pct: line > 0 ? Math.min(1, current / line) : (current > 0 ? 1 : 0),
    label: binary ? `${current} ${unit}` : `${fmt(current)} / ${fmt(line)} ${unit}`.trim(),
    detail: detailFor(state, need, current, line, unit, side, binary),
  };
}

function detailFor(state, need, current, line, unit, side, binary) {
  if (state === 'push') return 'landed exactly on the line';
  if (side === 'under' || side === 'no') {
    // An under loses by going over, so "finished 0 short" said nothing, and a
    // "no touchdown" leg wins when he does not score.
    if (state === 'busted') return binary ? 'already scored' : 'already over the line';
    if (state === 'lost') return binary ? 'scored' : 'finished over the line';
    if (state === 'won') return binary ? 'did not score' : 'stayed under the line';
    const room = Math.max(0, line - current);
    return binary ? 'no score yet' : `${fmt(room)} ${unit} of room left`;
  }
  if (state === 'hit' || state === 'won') return binary ? 'scored' : 'cleared';
  if (state === 'lost') return binary ? 'did not score' : `finished ${fmt(need)} short`;
  return binary ? 'no score yet' : `${fmt(need)} ${unit} to go`;
}

function gameLegProgress(leg, ctx) {
  const game = ctx.gameFor(leg);
  if (!game) return bare('unknown', 'no game found');
  if (game.noResult) return offLeg(leg, game);
  if (game.state === 'pre') return { ...bare('pending', kickoffLabel(game)), game, line: leg.line, current: null };

  const final = game.state === 'post';
  const home = Number(game.home?.score) || 0;
  const away = Number(game.away?.score) || 0;
  const line = Number(leg.line);
  const cmp = leg.cmp || 'gt';
  const side = leg.side || 'over';

  // Which side of the game this leg is about, when it names a team.
  const mine = leg.teamAbbr && sameAbbr(game.home?.abbr, leg.teamAbbr) ? home
    : leg.teamAbbr && sameAbbr(game.away?.abbr, leg.teamAbbr) ? away
    : null;
  const theirs = mine == null ? null : (mine === home ? away : home);

  if (leg.market === 'game_total' || leg.market === 'team_total') {
    const current = leg.market === 'game_total' ? home + away : (mine ?? 0);
    return resolve({ ...leg, side, cmp }, current, game,
      { unit: 'pts', read: () => current });
  }

  if (leg.market === 'moneyline') {
    if (mine == null) return bare('unknown', 'team not matched');
    const state = !final ? 'open'
      : mine > theirs ? 'won' : mine === theirs ? 'push' : 'lost';
    return {
      state, current: mine, line: theirs, side: 'yes', final, game, unit: 'pts',
      needed: final ? 0 : Math.max(0, theirs - mine + 1),
      pct: mine + theirs > 0 ? mine / (mine + theirs) : 0,
      label: `${fmt(mine)} - ${fmt(theirs)}`,
      detail: final ? (mine > theirs ? 'won outright' : mine === theirs ? 'tied' : 'lost')
        : mine > theirs ? `leading by ${fmt(mine - theirs)}` : mine === theirs ? 'tied' : `trailing by ${fmt(theirs - mine)}`,
    };
  }

  // spread: the team covers when its score plus the line beats the opponent.
  if (mine == null) return bare('unknown', 'team not matched');
  const margin = mine + line - theirs;
  const state = !final ? 'open' : margin > 0 ? 'won' : margin === 0 ? 'push' : 'lost';
  return {
    state, current: margin, line: 0, side: 'over', final, game, unit: 'pts',
    // Points are whole, so a margin of -0.5 needs one point, not 1.5.
    needed: margin > 0 ? 0 : Math.floor(-margin) + 1,
    pct: margin > 0 ? 1 : 0,
    label: `${margin > 0 ? '+' : ''}${fmt(margin)} vs the line`,
    detail: final
      ? (margin > 0 ? 'covered' : margin === 0 ? 'pushed' : 'did not cover')
      : margin > 0 ? `covering by ${fmt(margin)}`
        : `${fmt(Math.floor(-margin) + 1)} ${Math.floor(-margin) + 1 === 1 ? 'point' : 'points'} from covering`,
  };
}

const bare = (state, detail) => ({
  state, current: null, line: null, side: null, final: false, game: null,
  unit: '', needed: null, pct: 0, label: '—', detail,
});

// Books differ on a game called off (void at once, or stand if it is replayed
// within days), so the leg is never settled here.
const offLeg = (leg, game) => ({ ...bare('pending', 'game called off'), game, line: leg.line, current: null });

// Tie an open leg to the game called off, or its confirmed replay. Without
// the event id, next week's slate would settle it on that team's next game.
function pinCalledOff(betList, ctx) {
  let pinned = 0;
  for (const bet of betList || []) {
    if (bet.settled) continue;
    for (const leg of bet.legs || []) {
      const game = ctx.gameFor(leg);
      if ((game?.noResult || game?.replayOf) && game.id !== leg.eventId) {
        leg.eventId = game.id;
        pinned += 1;
      }
    }
  }
  return pinned;
}

function kickoffLabel(game) {
  if (!game?.date) return 'not started';
  const d = new Date(game.date);
  return Number.isNaN(d.getTime()) ? 'not started'
    : `kicks off ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

const sameAbbr = (a, b) => !!a && !!b && String(a).toUpperCase() === String(b).toUpperCase();

const fmt = (n) => {
  if (n == null) return '—';
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

/* ----------------------------------------------------------- bet rollups */

// 'busted' is an under that has already been exceeded. It is not official
// until the game ends, but yards never go down, so for the purpose of "is this
// bet alive" it counts as dead - showing "at risk" there would be optimism the
// bettor does not share. The leg itself still reads "busted" rather than
// "lost", so the distinction stays visible where it belongs.
const DEAD = new Set(['lost', 'busted']);
const DONE = new Set(['won', 'push']);

// A parlay is only alive while every leg is. One dead leg kills it, however
// well the others are doing - which is the whole reason a parlay tracker is
// worth having.
function betStatus(bet, ctx) {
  if (bet?.settled) return thawed(bet);

  const legs = (bet.legs || []).map((leg) => ({ leg, prog: legProgress(leg, ctx) }));
  const states = legs.map((l) => l.prog.state);

  const dead = states.some((s) => DEAD.has(s));
  const settled = states.every((s) => DONE.has(s));
  const hit = states.filter((s) => s === 'hit' || DONE.has(s)).length;

  let state;
  if (dead) state = 'lost';
  else if (settled) state = states.every((s) => s === 'push') ? 'push' : 'won';
  else if (hit === legs.length && legs.length) state = 'all hit';
  else state = 'open';

  return {
    state,
    legs,
    legsHit: hit,
    legsTotal: legs.length,
    // What is still actually in question, for the one-line summary.
    outstanding: legs.filter((l) => !DONE.has(l.prog.state) && l.prog.state !== 'lost'),
    toWin: profit(bet.stake, bet.odds),
    returned: state === 'won' ? (Number(bet.stake) || 0) + profit(bet.stake, bet.odds)
      : state === 'push' ? (Number(bet.stake) || 0) : 0,
  };
}

/* ------------------------------------------------------ frozen settlement */

// A decided bet has to stop being recomputed.
//
// legProgress resolves every leg against the CURRENT scoreboard. Once the week
// rolls over, ctx.gameFor can no longer find the event, so the leg takes the
// `!game` branch and reads 'unknown' - a state neither DEAD nor DONE contains.
// betStatus then falls through to 'open', and a bet you won in week 8 reads as
// still running in week 10, forever. The money summary is wrong with it: the
// stake goes back to counting as live exposure instead of a settled return.
//
// So the moment a bet is decided and the games it depends on are over, the
// settlement is written onto the record and read back from there. It is a
// snapshot of the progress the UI renders, not a second source of truth: the
// legs themselves are untouched.

const TERMINAL = new Set(['won', 'lost', 'push']);

// Everything legRow() draws, and nothing that holds a live game object.
const snapLeg = ({ leg, prog }) => ({
  id: leg.id,
  state: prog.state,
  label: prog.label || '',
  detail: prog.detail || '',
  current: prog.current ?? null,
  line: prog.line ?? null,
  side: prog.side || '',
  unit: prog.unit || '',
  pct: prog.pct ?? 0,
});

// `final`, not the game's state: a player leg is final only once its box score
// was read after the whistle (legProgress).
const gameOver = (l) => l.prog.final === true;

// Final means final. An under that is already busted is arithmetically decided
// and the books would settle it, but ESPN revises stat lines during a game and
// a wrong freeze is permanent - so waiting for the whistle costs nothing.
function freezable(bet, status) {
  if (bet?.settled) return false;
  if (!TERMINAL.has(status.state)) return false;
  if (!status.legs.length) return false;
  // One dead leg in a finished game decides the whole bet whatever the others
  // say, because a parlay cannot recover. A win needs all of them home.
  if (status.state === 'lost') {
    return status.legs.some((l) => DEAD.has(l.prog.state) && gameOver(l));
  }
  return status.legs.every(gameOver);
}

function snapshot(bet, status, now = Date.now()) {
  return {
    state: status.state,
    returned: status.returned,
    legsHit: status.legsHit,
    legsTotal: status.legsTotal,
    at: now,
    legs: status.legs.map(snapLeg),
  };
}

// The snapshot read back out, in the exact shape betStatus returns, so nothing
// downstream needs to know a bet is frozen.
function thawed(bet) {
  const s = bet.settled;
  const byId = new Map((s.legs || []).map((l) => [l.id, l]));
  const legs = (bet.legs || []).map((leg) => {
    const f = byId.get(leg.id);
    return {
      leg,
      prog: f
        ? { ...f, final: true, game: null }
        : { ...bare('unknown', 'not recorded'), line: null, current: null, game: null },
    };
  });

  return {
    state: s.state,
    legs,
    legsHit: s.legsHit ?? legs.filter((l) => DONE.has(l.prog.state)).length,
    legsTotal: s.legsTotal ?? legs.length,
    outstanding: [],
    toWin: profit(bet.stake, bet.odds),
    returned: s.returned ?? 0,
    frozen: true,
    settledAt: s.at || null,
  };
}

/* ----------------------------------------------- live stats from a summary */

// ESPN's summary payload, flattened to athleteId -> { cats, eventId }.
//
// The site has a richer normaliser in espn.js that also keeps team splits and
// field-goal distances for fantasy scoring. This is the minimum the bet engine
// needs, and it lives here so the push Worker - which has none of the app -
// reads stats exactly the way the page does.
function statsFromSummary(summary, eventId) {
  const out = {};
  for (const group of summary?.boxscore?.players || []) {
    for (const cat of group.statistics || []) {
      const keys = cat.keys || [];
      for (const a of cat.athletes || []) {
        const id = String(a.athlete?.id ?? '');
        if (!id) continue;
        const stats = a.stats || [];
        const byKey = {};
        // keys and stats can differ in length - 17 of 718 passing rows on a
        // measured slate had 8 keys and 7 values - so zip only what lines up.
        const n = Math.min(keys.length, stats.length);
        for (let i = 0; i < n; i += 1) byKey[keys[i]] = stats[i];
        if (!out[id]) out[id] = { cats: {}, eventId: String(eventId) };
        out[id].cats[cat.name] = byKey;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------ leg diffing */

// How close to the line counts as "nearly there", as a fraction of it.
const NEAR = 0.9;

// Compare every leg against the last values seen and report what changed.
//
// Pure, and the state is passed in and handed back, so the page can keep it in
// a module variable while the Worker keeps it in KV - and both produce the
// same alerts from the same numbers.
function diffLegs(betList, ctx, lastSeen = {}) {
  const events = [];
  const next = { ...lastSeen };

  for (const bet of betList || []) {
    const status = betStatus(bet, ctx);
    for (const { leg, prog } of status.legs) {
      const key = `${bet.id}:${leg.id}`;
      if (prog.current == null) continue;

      const prev = next[key];
      next[key] = prog.current;

      // No previous reading means this bet was only just added. Announcing the
      // yards it already had would be announcing history.
      if (prev == null || prog.current === prev) continue;

      const delta = Math.round((prog.current - prev) * 10) / 10;
      let kind = 'move';
      let priority = 0;

      if (prog.state === 'hit' || prog.state === 'won') { kind = 'hit'; priority = 2; }
      else if (prog.state === 'busted' || prog.state === 'lost') { kind = 'bust'; priority = 2; }
      else if (delta > 0 && prog.pct >= NEAR && !next[`near:${key}`]) {
        next[`near:${key}`] = 1;         // once per leg, not every carry
        kind = 'near';
        priority = 1;
      }

      events.push({ kind, priority, betId: bet.id, legId: leg.id, leg, prog, delta });
    }
  }
  return { events, next };
}

// "Ja'Marr Chase +13 - 26 / 40 receiving yards - 14 yds to go"
function describeEvent(ev) {
  const who = ev.leg.playerName || ev.leg.teamAbbr || 'leg';
  const sign = ev.delta > 0 ? `+${fmt(ev.delta)}` : fmt(ev.delta);
  if (ev.kind === 'hit') return `${who} hit \u00b7 ${ev.prog.label}`;
  if (ev.kind === 'bust') return `${who} busted \u00b7 ${ev.prog.label}`;
  return `${who} ${sign} \u00b7 ${ev.prog.label} \u00b7 ${ev.prog.detail}`;
}

function eventTitle(ev) {
  if (ev.kind === 'hit') return 'Bet leg hit';
  if (ev.kind === 'bust') return 'Bet leg busted';
  if (ev.kind === 'near') return 'Close to hitting';
  return 'Bet update';
}

/* ------------------------------------------------------------------ odds */

// American odds to profit on a winning stake.
function profit(stake, odds) {
  const s = Number(stake), o = Number(odds);
  if (!Number.isFinite(s) || !Number.isFinite(o) || o === 0) return 0;
  const p = o > 0 ? s * (o / 100) : s * (100 / Math.abs(o));
  return Math.round(p * 100) / 100;
}

const decimalOdds = (american) => {
  const o = Number(american);
  if (!Number.isFinite(o) || o === 0) return 1;
  return o > 0 ? 1 + o / 100 : 1 + 100 / Math.abs(o);
};

// Combined odds for a parlay built from leg prices, for when a slip gives the
// legs but not the total. Books round their own way, so this is an estimate
// and is only ever offered as a default the user can overwrite.
function parlayOdds(legOdds) {
  const dec = legOdds.map(decimalOdds).reduce((a, b) => a * b, 1);
  if (dec <= 1) return 0;
  return dec >= 2 ? Math.round((dec - 1) * 100) : -Math.round(100 / (dec - 1));
}

const formatOdds = (o) => {
  const n = Number(o);
  if (!Number.isFinite(n) || n === 0) return '';
  return n > 0 ? `+${n}` : String(n);
};

/* ------------------------------------------------------- leg description */

function describeLeg(leg) {
  if (isGameMarket(leg.market)) {
    if (leg.market === 'moneyline') return `${leg.teamAbbr} moneyline`;
    if (leg.market === 'spread') {
      const l = Number(leg.line);
      return `${leg.teamAbbr} ${l > 0 ? '+' : ''}${fmt(l)}`;
    }
    const who = leg.market === 'team_total' ? `${leg.teamAbbr} total` : 'game total';
    return `${who} ${leg.side === 'under' ? 'under' : 'over'} ${fmt(leg.line)}`;
  }
  const def = MARKETS[leg.market];
  const who = leg.playerName || leg.athleteId || 'player';
  if (def?.binary) return `${who} ${leg.side === 'no' ? 'no' : 'anytime'} TD`;
  const side = leg.side === 'under' ? 'under' : leg.cmp === 'gte' ? '' : 'over';
  const line = leg.cmp === 'gte' ? `${fmt(leg.line)}+` : fmt(leg.line);
  return `${who} ${side} ${line} ${def?.label || leg.market}`.replace(/\s+/g, ' ').trim();
}

/* --------------------------------------------------------- slip parsing */

// Both books write yards as "Yards" or "YDS", so every yardage pattern takes
// either. Learned from real slips, not guessed.
const YD = '(?:y(?:ar)?ds?)';

// Market phrases, most specific first: "rushing + receiving yards" has to be
// tested before "receiving yards", and "tackles for loss" before "tackles".
const MARKET_PATTERNS = [
  [new RegExp(`rush(?:ing)?\\s*(?:\\+|&|and)\\s*rec(?:eiving)?\\s*${YD}`, 'i'), 'rush_rec_yds'],
  [new RegExp(`pass(?:ing)?\\s*(?:\\+|&|and)\\s*rush(?:ing)?\\s*${YD}`, 'i'), 'pass_rush_yds'],
  [/(?:any\s*time|anytime)\s*(?:touchdown|td)|(?:td|touchdown)\s*scorer|to\s*score\s*a?\s*touchdown/i, 'anytime_td'],
  [/longest\s*reception/i, 'rec_long'],
  [/longest\s*rush/i, 'rush_long'],
  [/longest\s*field\s*goal/i, 'fg_long'],
  [/tackles?\s*for\s*loss/i, 'tfl'],
  [/passes?\s*defended/i, 'pass_def'],
  [/kicking\s*points?/i, 'kick_pts'],
  [/field\s*goals?\s*made/i, 'fg_made'],
  [new RegExp(`rec(?:eiving)?\\s*${YD}`, 'i'), 'rec_yds'],
  [new RegExp(`rush(?:ing)?\\s*${YD}`, 'i'), 'rush_yds'],
  [new RegExp(`pass(?:ing)?\\s*${YD}`, 'i'), 'pass_yds'],
  [new RegExp(`return\\s*${YD}`, 'i'), 'return_yds'],
  [/pass(?:ing)?\s*(?:touchdowns?|tds?)/i, 'pass_tds'],
  [/rush(?:ing)?\s*(?:touchdowns?|tds?)/i, 'rush_tds'],
  [/rec(?:eiving)?\s*(?:touchdowns?|tds?)/i, 'rec_tds'],
  [/pass(?:ing)?\s*attempts?/i, 'pass_att'],
  [/completions?/i, 'pass_comp'],
  [/receptions?/i, 'rec'],
  [/targets?/i, 'targets'],
  [/tackles?(?:\s*(?:\+|&|and)\s*assists?)?/i, 'tackles'],
  [/sacks?/i, 'sacks'],
  [/interceptions?/i, 'pass_int'],
  [/(?:total\s*points?|game\s*total|o\/u)/i, 'game_total'],
  [/money\s*line|to\s*win\s*(?:the\s*)?game/i, 'moneyline'],
  [/spread|handicap|point\s*spread/i, 'spread'],
];

// "1st Touchdown Scorer" is NOT "Anytime Touchdown Scorer". Settling one as
// the other turns a losing bet into a winner on screen, so it is refused out
// loud rather than approximated. Checked before any market match.
const FIRST_TD = /\b(?:1st|first)\s*(?:touchdown|td)\s*scorer/i;

// Whole lines carrying no bet information. Every one of these was observed in
// a real DraftKings or FanDuel page, not imagined.
const NOISE = new RegExp('^(?:cash\\s*out(?:\\s*unavailable)?|bet\\s*slip|betslip\\s*empty'
  + '|same\\s*game\\s*parlay|parlay|single|straight|open|settled|today|tomorrow|live|final'
  + '|finished|boost|profit\\s*boost|\\+?\\d+%\\s*(?:parlay\\s*)?boost'
  + '|\\d+\\s*(?:leg|pick)s?(?:\\s*sgp)?|sgpx?|share|copy|reuse|verify|hide\\s*picks'
  + '|box\\s*score|play-?by-?play|go\\s*to\\s*event|total\\s*wager|total\\s*payout'
  + '|to\\s*pay|wager|payout|returned?|won|bet\\s*id:.*|placed:.*|q1\\s*q2\\s*q3\\s*q4'
  + '|\\d+(?:st|nd|rd|th)\\s*(?:&|and)\\s*\\d+.*'
  + '|\\d{2}:\\d{2}\\s*\\d*(?:st|nd|rd|th)?\\s*quarter.*)$', 'i');

// A leading word decorating the market rather than naming anything.
const LEAD_NOISE = /^(?:live|alt|alternate|boosted)\s+/i;

// Money as a label and an amount on one line, either order:
// "Wager: $10.00 To Pay: $290.40", "TOTAL WAGER $25.00".
const MONEY_PAIR = /(wager|stake|risk|to\s*pay|payout|to\s*win|total\s*return|returned?|won|collect)\s*:?\s*\$\s*([\d,]+(?:\.\d{1,2})?)/gi;
const PAYOUT_WORD = /pay|win|return|won|collect/i;

// A bet-level price, alone or after a label: "+3958", "Same Game Parlay +104",
// "PARLAY +2156 +2804" (the second is the boosted price actually paid).
const PRICE_LINE = /^(?:(?:same\s*game\s*parlay|parlay|sgpx?|single|straight|total\s*odds|odds|\d+\s*(?:pick|leg)s?(?:\s*sgp)?)\s*[™®]?\s*)?((?:[+-]\d{3,5}\s*)+)$/i;

// "40+", "250+ Yards", "Ja'Marr Chase 50+ Yards" - a threshold, optionally
// carrying the player's name. DraftKings puts this on the line BEFORE the
// market; FanDuel does too, with the name attached.
const PLUS_LINE = /^(.*?)\b(\d+(?:\.\d+)?)\s*\+\s*(?:yards?|yds?|points?|pts?|receptions?|tackles?)?\s*$/i;

const NAME_SHAPE = /^[A-Za-z][A-Za-z.'’‐-― ]{2,40}$/;

function looksLikeName(s) {
  if (!NAME_SHAPE.test(s)) return false;
  const words = s.trim().split(/\s+/);
  return words.length >= 2 && words.length <= 4;
}

// "Bengals -3.5", "CIN +6.5 -110", "Bengals -140".
//
// A signed number is a spread or a price depending on its size: spreads live
// under about 30 and are usually a half point, American prices start at 100.
function bareTeamLeg(line, resolveTeam) {
  const m = /^([A-Za-z .'&]+?)\s*([+-]\d+(?:\.\d+)?)(?:\s+([+-]\d{3,5}))?\s*$/.exec(line.trim());
  if (!m) return null;
  const abbr = resolveTeam(m[1]);
  if (!abbr || typeof abbr !== 'string') return null;

  const first = Number(m[2]);
  const second = m[3] ? Number(m[3]) : 0;
  const isPrice = Number.isInteger(first) && Math.abs(first) >= 100;

  if (isPrice && !m[3]) return { market: 'moneyline', teamAbbr: abbr, odds: first };
  return {
    market: 'spread', teamAbbr: abbr, line: first,
    cmp: 'gt', side: 'over', odds: second,
  };
}

function matchMarket(line) {
  for (const [re, market] of MARKET_PATTERNS) {
    const m = re.exec(line);
    if (m) return { market, at: m.index, len: m[0].length };
  }
  return null;
}

// A parlay's summary line lists every leg, comma separated. Split it only when
// it really is a list of legs, so an ordinary name with a comma survives.
function splitSummary(line) {
  if (!line.includes(',')) return [line];
  const parts = line.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return [line];
  return parts.filter((p) => matchMarket(p)).length >= 2 ? parts : [line];
}

// Parse a pasted bet slip. Deliberately tolerant and deliberately not trusted:
// the caller shows every leg for review before anything is saved. The exact
// clipboard format differs by book and by app version, and guessing wrong
// silently would be worse than asking.
function parseSlip(text, resolvers = {}) {
  const resolvePlayer = resolvers.player
    || (() => ({ athleteId: null, candidates: [], reason: 'no resolver' }));
  const resolveTeam = resolvers.team || (() => null);

  const raw = String(text || '')
    .split(/\r?\n/)
    .map((s) => s.replace(/ /g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean);

  const lines = [];
  for (const l of raw) for (const p of splitSummary(l)) lines.push(p);

  const warnings = [];
  const legs = [];
  let stake = 0;
  let odds = 0;
  let toWin = 0;
  let teamHint = null;

  // Carried between lines, because both books split one leg across two.
  let pendingValue = null;
  let pendingName = null;
  let pendingMoney = 0;

  const book = /fanduel|us-[a-z]{2}:|total\s*wager/i.test(text) ? 'fanduel'
    : /draft\s*kings|draftkings|to\s*pay:|\bDK\d{6,}/i.test(text) ? 'draftkings'
    : 'manual';

  for (const original of lines) {
    const line = original.replace(LEAD_NOISE, '').trim();
    if (!line) continue;

    // --- money, labelled inline ------------------------------------------
    MONEY_PAIR.lastIndex = 0;
    let pair;
    let tookMoney = false;
    while ((pair = MONEY_PAIR.exec(line))) {
      const amt = Number(pair[2].replace(/,/g, ''));
      if (PAYOUT_WORD.test(pair[1])) toWin = amt; else stake = amt;
      tookMoney = true;
    }
    if (tookMoney) { pendingMoney = 0; continue; }

    // --- money, amount on one line and its label on the next -------------
    const lone = /^\$\s*([\d,]+(?:\.\d{1,2})?)$/.exec(line);
    if (lone) {
      if (pendingMoney && !stake) stake = pendingMoney;
      pendingMoney = Number(lone[1].replace(/,/g, ''));
      continue;
    }
    if (pendingMoney) {
      if (/payout|to\s*pay|return|won|collect|to\s*win/i.test(line)) {
        toWin = pendingMoney; pendingMoney = 0; continue;
      }
      if (/wager|stake|risk/i.test(line)) { stake = pendingMoney; pendingMoney = 0; continue; }
      if (!stake) stake = pendingMoney;
      pendingMoney = 0;
    }

    // --- a bet-level price -----------------------------------------------
    const price = PRICE_LINE.exec(line);
    if (price) {
      const all = price[1].trim().split(/\s+/).map(Number).filter(Boolean);
      // Where a book prints the original and the boosted price, the boosted
      // one is what actually pays.
      if (all.length) odds = all[all.length - 1];
      continue;
    }

    if (FIRST_TD.test(line)) {
      warnings.push(`"${original}" is a first-touchdown bet, which this cannot `
        + 'settle. Add it by hand, or leave it off.');
      continue;
    }

    if (NOISE.test(line)) continue;

    // --- "CIN @ BAL" - context, and a hint for the names that follow -----
    // "@" may be written tight; "at" and "vs" must be surrounded by spaces,
    // or the AT inside JONATHAN makes the name look like a fixture.
    const matchup = /^([A-Za-z .']+?)(?:\s*@\s*|\s+(?:vs\.?|at)\s+)([A-Za-z .']+)$/i.exec(line);
    if (matchup && !matchMarket(line)) {
      const hint = resolveTeam(matchup[1]) || resolveTeam(matchup[2]);
      if (typeof hint === 'string') teamHint = hint;
      continue;
    }

    const hit = matchMarket(line);

    if (!hit) {
      // A threshold waiting for the market line that follows it.
      const plus = PLUS_LINE.exec(line);
      if (plus) {
        pendingValue = { value: Number(plus[2]), cmp: 'gte' };
        const who = plus[1].replace(/[‐-―|]/g, ' ').replace(/\s{2,}/g, ' ').trim();
        if (who && looksLikeName(who)) pendingName = who;
        continue;
      }
      // A name waiting for the market line that follows it.
      if (looksLikeName(line)) { pendingName = line; continue; }

      const bare = bareTeamLeg(line, resolveTeam);
      if (bare) { legs.push(bare); continue; }

      if (line.length > 3 && /\d/.test(line)) warnings.push(`Not understood: "${original}"`);
      continue;
    }

    const leg = parseLeg(line, {
      teamHint, resolvePlayer, resolveTeam, pendingValue, pendingName,
    });
    if (leg) {
      legs.push(leg);
      pendingValue = null;
      pendingName = null;
    } else if (line.length > 3) {
      warnings.push(`Not understood: "${original}"`);
    }
  }

  // The same leg appears twice when a parlay's summary line and its detail are
  // both copied. Keep the better-resolved one.
  const byKey = new Map();
  for (const l of legs) {
    const key = `${l.market}|${String(l.playerName || l.teamAbbr || '').toLowerCase()}|${l.line ?? ''}`;
    const prev = byKey.get(key);
    if (!prev || (!prev.athleteId && l.athleteId)) byKey.set(key, l);
  }
  const unique = [...byKey.values()];

  // Stake and payout are printed by the book and are exact, so they beat a
  // price scraped off a header.
  if (stake && toWin && toWin > stake) {
    const ratio = toWin / stake;
    odds = ratio >= 2 ? Math.round((ratio - 1) * 100) : -Math.round(100 / (ratio - 1));
  } else if (!odds && unique.length === 1 && unique[0].odds) {
    odds = unique[0].odds;
  } else if (!odds && unique.length > 1) {
    const prices = unique.map((l) => l.odds).filter(Boolean);
    if (prices.length === unique.length) odds = parlayOdds(prices);
  }

  if (!unique.length) warnings.unshift('No legs recognised. Add them by hand below.');

  return { book, stake, odds, toWin, legs: unique, warnings };
}

function parseLeg(line, ctx) {
  const { teamHint, resolvePlayer, resolveTeam, pendingValue, pendingName } = ctx;
  const hit = matchMarket(line);
  if (!hit) return bareTeamLeg(line, resolveTeam);

  const market = hit.market;
  const inlineOdds = /([+-]\d{3,5})/.exec(line);

  // The line value, written as "Over 39.5", "40+", "40 or more", or carried
  // over from the line before.
  let side = 'over';
  let cmp = 'gt';
  let value = null;

  const plus = /(\d+(?:\.\d+)?)\s*\+/.exec(line);
  const ou = /\b(over|under|o|u)\s*(\d+(?:\.\d+)?)/i.exec(line);
  const alt = /\b(\d+(?:\.\d+)?)\s*(?:or\s*more)\b/i.exec(line);

  if (ou) {
    side = /^u/i.test(ou[1]) ? 'under' : 'over';
    value = Number(ou[2]);
    cmp = 'gt';
  } else if (plus) {
    value = Number(plus[1]);
    cmp = 'gte';
  } else if (alt) {
    value = Number(alt[1]);
    cmp = 'gte';
  } else if (pendingValue) {
    value = pendingValue.value;
    cmp = pendingValue.cmp;
  }

  if (isGameMarket(market)) {
    if (market === 'spread') {
      const sp = /([A-Za-z .']+?)\s*([+-]\d+(?:\.\d+)?)/.exec(line);
      const abbr = sp ? resolveTeam(sp[1]) : null;
      if (!abbr || typeof abbr !== 'string') return null;
      return {
        market, teamAbbr: abbr, line: Number(sp[2]),
        cmp: 'gt', side: 'over', odds: oddsFrom(inlineOdds),
      };
    }
    if (market === 'moneyline') {
      const abbr = resolveTeam(line.replace(/money\s*line|to\s*win\s*(?:the\s*)?game|[+-]\d{3,5}/gi, '').trim());
      if (!abbr || typeof abbr !== 'string') return null;
      return { market, teamAbbr: abbr, odds: oddsFrom(inlineOdds) };
    }
    const abbr = resolveTeam(line.replace(MARKET_PATTERNS.find(([, m]) => m === 'game_total')[0], '')
      .replace(/\b(over|under|o|u)\s*\d+(?:\.\d+)?/i, '').replace(/[+-]\d{3,5}/, '').trim());
    if (value == null) return null;
    return typeof abbr === 'string' && abbr
      ? { market: 'team_total', teamAbbr: abbr, line: value, side, cmp, odds: oddsFrom(inlineOdds) }
      : { market: 'game_total', line: value, side, cmp, odds: oddsFrom(inlineOdds) };
  }

  const binary = !!MARKETS[market]?.binary;
  if (!binary && value == null) return null;

  // Whatever is left once the market phrase, the line and the price are gone
  // is the player's name - or, when the book put the name on its own line,
  // nothing at all, and the name carried over from there.
  let name = line
    .slice(0, hit.at)
    .concat(' ', line.slice(hit.at + hit.len))
    .replace(/\b(over|under)\b/gi, '')
    .replace(/\d+(?:\.\d+)?\s*\+?/g, '')
    .replace(/[+-]\d{3,5}/g, '')
    .replace(/\b(or\s*more|scorer|alt|alternate|player|yards?|yds?)\b/gi, '')
    .replace(/[|–—]/g, ' ')
    .replace(/[-•]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!name && pendingName) name = pendingName;
  if (!name) return null;

  const r = resolvePlayer(name, teamHint);
  return {
    market,
    playerName: r.candidates[0]?.name || name,
    rawName: name,
    athleteId: r.athleteId,
    team: r.candidates[0]?.team || teamHint || null,
    line: binary ? 1 : value,
    side: binary ? 'yes' : side,
    cmp,
    odds: oddsFrom(inlineOdds),
    unresolved: r.athleteId ? null : r.reason,
    candidates: r.athleteId ? undefined : r.candidates,
  };
}

// A matched price like "+600" or "-110" from a regex result.
const oddsFrom = (m) => (m ? Number(m[1] ?? m[0]) || 0 : 0);

// The namespace core was imported as.
const core = { offStatus, linkReplays, requireReplayBox, MARKETS, GAME_MARKETS, isGameMarket, marketLabel, marketUnit, legProgress, pinCalledOff, fmt, betStatus, freezable, snapshot, statsFromSummary, diffLegs, describeEvent, eventTitle, profit, decimalOdds, parlayOdds, formatOdds, describeLeg, parseSlip };

/* ------------------------------------------------------ js/config.js */

// Endpoints and tuning constants. No keys, no secrets — every host below
// serves Access-Control-Allow-Origin: * so the browser calls it directly.

const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const ESPN_CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';
const SLEEPER   = 'https://api.sleeper.app/v1';

const SEASON = 2026;

// Poll intervals (ms). Scoreboard beats its own max-age=4 cache.
const INTERVALS = {
  scoreboard: 6000,
  plays:     10000,
  matchups:  25000,
  // 49-59 KB gzipped per game, mean 55, measured across five finished Week 8
  // summaries - not the ~19 KB this comment used to claim. The payload also
  // carries per-play win probability and the drive list, which the feed tiers
  // and the panel both read, and it grows all afternoon as drives accumulate.
  // It is three quarters of the whole network budget, so change this interval
  // before any other.
  boxscores: 30000,
  league:   600000,
  idle:      60000,   // used for every poller when nothing is live
};

// How many plays to pull per tail page. Far more than can appear in one
// poll interval, so the newest page always contains every new play.
const PLAYS_PAGE_SIZE = 25;

// Cache lifetimes (ms)
const TTL = {
  espnTeams:    7 * 864e5,
  espnRosters:  1 * 864e5,
  sleeperPlayers: 1 * 864e5,
};

const LS_PREFIX = 'gamezone:';

// Max play cards kept in the DOM. Phones get a smaller ceiling: same markup,
// far less hardware, and nobody scrolls 400 cards on a 6-inch screen.
const FEED_CAP = 400;
const FEED_CAP_SMALL = 150;

// ESPN uses a few team abbreviations that differ from Sleeper's.
const TEAM_ALIASES = {
  WSH: 'WAS', WAS: 'WSH',
  LAR: 'LAR', LAC: 'LAC',
  JAX: 'JAC', JAC: 'JAX',
  LV: 'LVR',  LVR: 'LV',
};

/* ---------------------------------------------- js/winprob-consts.js */

// Fitted constants for the live fantasy win probability (live_pwin_v1).
//
// Copied from Kejjeh/gridiron, where they were fitted and tested:
// `data/reference/live_pwin_v1.json`, study in `docs/research/LIVE_PWIN.md`,
// handoff in `docs/handoff/GAMEZONE_LIVE_PWIN.md`. The unmodified source file
// is kept at `docs/live_pwin_v1.json` in this repo so the numbers below can be
// checked against it without leaving the repo; this module carries only what
// the model needs, because everything in `js/` ships to the browser.
//
// A JS module rather than the JSON it came from, for two reasons: the browser
// would otherwise have to fetch it (this app has no build step), and
// `node --check js/*.js` - the repo's CI syntax gate - reads .js only.
//
// Fitted on this league's 2023-2024 seasons, tested on 2025-2026, which the
// fit never saw: 1,884 held-out matchup x checkpoint states.
//
//   log loss        live 0.424   pre-game frozen 0.680   points-share bar 1.153
//   (coin flip 0.693; lower is better)
//
//   by share of projected points still to come:
//     late (<25%)    0.215      early (60-90%)  0.573
//     mid (25-60%)   0.455      pre (>90%)      0.663
//
// The last row is the one to say out loud in the UI: before kickoff this is
// barely better than a coin flip, because Sleeper's pre-game projections are
// weak in this league. It sharpens as games are played.
const CONSTS = {
  version: 'live_pwin_v1',

  // sd_i = f^(g/2) * (a[pos] + b[pos] * proj)
  // The near-zero values are the fit's floor, not a missing number: an RB's
  // spread is essentially all proportional to his projection, a kicker's
  // essentially all fixed.
  a: {
    QB: 4.02143864447464,
    RB: 0.006737946999085467,
    WR: 0.006737946999085467,
    TE: 4.493370419661157,
    K: 4.929100969863983,
    DEF: 3.468049151057294,
  },
  b: {
    QB: 0.18479214510602693,
    RB: 0.5867645840366357,
    WR: 0.6067590743163365,
    TE: 0.1490236362681573,
    K: 0.006737946999085467,
    DEF: 0.39386201311013036,
  },

  // The spread shrinks as f^(g/2) = f^0.39. The study's prose says this is
  // "faster early in a game than sqrt(f) would" - that is backwards, and the
  // arithmetic is not ambiguous: an exponent below 0.5 keeps MORE spread at
  // every f < 1 (at half a game, 0.762 of it against a square root's 0.707).
  // The fitted value is what matters and it is used as fitted; only the
  // sentence describing it is wrong.
  g: 0.7828429400781572,

  // Scale on the combined spread. The 2023-24 argmin was 0.85, but across
  // 0.85-1.10 the training log loss moves by under 0.003 - noise. 1.0 wins on
  // the held-out seasons and is what gridiron's pre-game board already uses,
  // so the two agree at kickoff. Do not "optimise" this back to 0.85 without
  // beating v1 on held-out seasons.
  k: 1.0,
};

// Overtime: regulation is over, so almost nothing is left to project. The
// study did not fit overtime separately (it is rare and the history has no
// clean marker for it), so this is a small fixed stub rather than a fitted
// value.
const OT_FRACTION = 0.02;

// A defence in a live game: how many more points its opponent will score.
// Sleeper's live DEF total already carries the points-allowed band for the
// score so far, so the rest of the game can only move that band, mostly down.
// The model adds the band's expected change rather than proj * f, which would
// count the band a second time. Measured on every 2025 and 2026 regular-season
// game in nflverse play-by-play (452 games, 2026-12-06): with a share f of
// the game left, the opponent scores N(rate * f, sd * sqrt(f)) more, sd 9.9-10.1
// at f = 0.5-0.9. `rate` is Sleeper's own projected `pts_allow` for that
// defence; the fallback is the league-wide 23-24 points a game.
const PA_LIVE = { sd: 10, rate: 23.5 };

// Sleeper tags that mean a starter will score nothing more this week. Compared
// case-insensitively; anything else (Questionable, Probable, null) is ignored,
// because those players usually do play.
const OUT_TAGS = ['out', 'ir', 'doubtful', 'inactive', 'sus', 'pup', 'dnr', 'na'];

/* ------------------------------------- js/season.js (scoreWith only) */

function scoreWith(stats, set) {
  if (!stats || !set) return 0;
  let pts = 0;
  for (const key in set) {
    const v = stats[key];
    if (typeof v === 'number') pts += v * set[key];
  }
  return Math.round(pts * 100) / 100;
}

/* ----------------------------------------------------- js/winprob.js */

// Live fantasy win probability.
//
// Pure functions: no DOM, no fetch, no state. Everything here takes its inputs
// as arguments so `tools/winprob-test.mjs` can run the whole model offline
// against the held-out fixtures that came with the calibration.
//
// The model, fitted and tested in Kejjeh/gridiron (see `js/winprob-consts.js`
// for the numbers and what they are worth):
//
//   for each starter i on each side
//     f    = share of his game still to play
//     mu   = proj * f                     points still to come (a live
//                                         defence: liveDefenceMu)
//     sd   = f^(g/2) * (a[pos] + b[pos] * proj)
//
//   P(A wins) = Phi( (nowA - nowB + sum muA - sum muB) / (k * sqrt(sum sd^2)) )
//
// `now` is Sleeper's own live total and is never recomputed here - the same
// rule the matchup strip already follows. This module only ever adds what is
// still to come.




const QUARTER_SECONDS = 900;
const REGULATION_SECONDS = 3600;

/* ------------------------------------------------------------ the clock */

// ESPN's displayClock is usually "M:SS", but under a minute some feeds send
// tenths ("43.2"). Anything else is a missing clock, not a zero one - see
// remainingFraction.
function clockSeconds(display) {
  if (display == null) return null;
  const s = String(display).trim();
  if (!s) return null;
  if (s.includes(':')) {
    const [m, sec] = s.split(':');
    const mm = Number(m), ss = Number(sec);
    if (!Number.isFinite(mm) || !Number.isFinite(ss)) return null;
    return mm * 60 + ss;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// How much of a starter's game is still to play, 0..1.
//
// No game at all is 0, not 1: a player on a bye, an empty lineup slot, or
// anyone the scoreboard does not carry will score nothing this week, and
// treating him as a full game still to come would invent points on his side.
function remainingFraction(game) {
  if (!game) return 0;
  if (game.state === 'pre') return 1;
  if (game.state !== 'in') return 0;           // post, or anything unexpected

  const period = Number(game.period);
  // Live with no period yet means the kickoff has just happened.
  if (!Number.isFinite(period) || period < 1) return 1;
  // Overtime: regulation is spent, so only a stub is left.
  if (period > 4) return OT_FRACTION;

  // A live game with an unreadable clock still has at least the rest of its
  // own quarter to run, so assume the quarter just started rather than
  // dropping the player to zero. Degrade, never throw - ESPN has sent
  // isRedZone with a null downDistanceText before now.
  const secs = clockSeconds(game.clock) ?? QUARTER_SECONDS;
  const left = (4 - period) * QUARTER_SECONDS + secs;
  return Math.min(1, Math.max(0, left / REGULATION_SECONDS));
}

/* ------------------------------------------------- projections -> points */

// Keys a league scores that Sleeper's *projection* rows do not carry, and
// what to build them from. Both were measured against the live endpoint on
// 2026-11-15 (week 9, 3,305 rows):
//
//   fgmiss      projections split misses by distance (fgmiss_30_39, ...) and
//               carry no plain fgmiss; the weekly stats files carry both.
//   fgm_50_59   projections carry one 50-plus band, fgm_50p, and no
//               fgm_50_59 or fgm_60p; the stats files carry both.
//
// The second one is not in the handoff and is the larger of the two. Scoring
// the 30 real week-9 kicker projections against Sleeper's own pts_std:
// without this mapping the mean error is 1.43 points and the worst 2.32; with
// it, 0.016 and 0.050, which is Sleeper's own two-decimal rounding. A plain
// dot product silently under-projects every kicker by about a point and a
// half, and a kicker is a tenth of a lineup.
//
// Each alias applies only if the league actually scores the target key and
// the row does not already carry it, so a league that scores none of these is
// untouched.
const ALIASES = [
  { target: 'fgmiss', from: /^fgmiss_/ },
  // 60-plus field goals are a rounding error against 50-59 (and the two bands
  // are worth 5 and 6 in every preset), so the whole 50-plus band is credited
  // to fgm_50_59 rather than split on a guess.
  { target: 'fgm_50_59', from: /^fgm_50p$/ },
];

// Sum every projection key the alias matches. Exported so the test can assert
// the derivation directly rather than only through a score.
function derivedKeys(stats, scoring) {
  const out = {};
  if (!stats || !scoring) return out;
  for (const { target, from } of ALIASES) {
    if (!(target in scoring)) continue;        // this league does not score it
    if (typeof stats[target] === 'number') continue;   // already supplied
    let sum = 0, found = false;
    for (const key in stats) {
      if (!from.test(key)) continue;
      const v = stats[key];
      if (typeof v !== 'number') continue;
      sum += v;
      found = true;
    }
    if (found) out[target] = sum;
  }
  return out;
}

// A projection row scored under the league's own settings. Same dot product
// as the season table (`season.scoreWith`), so there is one scoring
// implementation in this repo, not two - plus the derived keys above.
function projectedPoints(stats, scoring) {
  if (!stats || !scoring) return 0;
  const derived = derivedKeys(stats, scoring);
  return scoreWith(Object.keys(derived).length ? { ...stats, ...derived } : stats, scoring);
}

// Sleeper's injury_status, if it says this player is done for the week.
// Questionable and Probable are deliberately not here: those players mostly
// play, and zeroing them would be a bigger error than leaving them alone.
function isOut(tag) {
  if (!tag) return false;
  return OUT_TAGS.includes(String(tag).trim().toLowerCase());
}

/* ------------------------------------------------------------ the model */

// Abramowitz & Stegun 7.1.26. Maximum error 1.5e-7, which is four orders
// below the +/-0.0005 the fixtures are checked to, and it costs no dependency.
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * z);
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-z * z));
}

const phi = (z) => 0.5 * (1 + erf(z / Math.SQRT2));

// One starter's contribution: the points still to come and their spread.
// An unknown position contributes mean but no spread rather than throwing -
// if Sleeper ever adds a slot this does not know, the number degrades instead
// of the panel disappearing.
function starterTerms(starter, consts = CONSTS) {
  const f = Math.min(1, Math.max(0, Number(starter?.f) || 0));
  const proj = Number(starter?.proj) || 0;
  const a = consts.a[starter?.pos] ?? 0;
  const b = consts.b[starter?.pos] ?? 0;
  const sd = Math.pow(f, consts.g / 2) * (a + b * Math.max(proj, 0));
  // A live defence carries its own `mu` (buildSide, liveDefenceMu): proj * f
  // would count its points-allowed band twice.
  const mu = f > 0 && Number.isFinite(starter?.mu) ? starter.mu : proj * f;
  return { mu, sd };
}

// A side's totals. `now` is passed in, never summed from the starters:
// Sleeper's matchup `points` is the truth this app has always used, and it
// includes anything a starter-by-starter sum would miss.
function sideTerms(side, consts = CONSTS) {
  let mu = 0, variance = 0;
  for (const s of side?.starters || []) {
    const t = starterTerms(s, consts);
    mu += t.mu;
    variance += t.sd * t.sd;
  }
  return { now: Number(side?.now) || 0, mu, variance };
}

// P(side A wins), plus the pieces the UI wants to show.
//
// With nothing left to play the spread is zero and the normal CDF is
// undefined, so the result is the settled one: whoever is ahead has won. A
// finished week must read 0 or 1, never 50%.
function pWin(sideA, sideB, consts = CONSTS) {
  const A = sideTerms(sideA, consts);
  const B = sideTerms(sideB, consts);
  const margin = (A.now - B.now) + (A.mu - B.mu);
  const sd = consts.k * Math.sqrt(A.variance + B.variance);
  const p = sd > 0 ? phi(margin / sd) : (margin > 0 ? 1 : margin < 0 ? 0 : 0.5);
  return {
    p,
    margin,
    sd,
    muA: A.mu,
    muB: B.mu,
    projA: A.now + A.mu,
    projB: B.now + B.mu,
    settled: sd === 0,
  };
}

/* ---------------------------------------------------------- matters most */

// How much one starter still swings the matchup: P(win) if he delivers his
// whole remaining projection, minus P(win) if he delivers nothing.
//
// The handoff writes this as P(win | +10 for him) - P(win), and that does not
// work in this model. P depends on the two side totals and on the spread; a
// flat +10 on the side total is the same number whoever scored it, so every
// starter would tie. The model only tells starters apart through what each
// still has to come, so the question it can actually answer is "how much is
// still riding on this man" - his own best case against his own worst case.
//
// Both branches take his spread off the board, because either way his game is
// decided; what is left is the gap his points make. A starter with nothing
// left to play swings nothing, which is why a finished lineup has no marker.
//
// Always >= 0, and on the same scale for either side, so the opponent's
// starters can be ranked the same way.
function swing(side, other, index, consts = CONSTS) {
  const starters = side?.starters || [];
  const s = starters[index];
  if (!s || !(Number(s.f) > 0)) return 0;

  const now = Number(side.now) || 0;
  const settled = starters.map((x, i) => (i === index ? { ...x, f: 0 } : x));
  const { mu } = starterTerms(s, consts);

  const hit = pWin({ now: now + mu, starters: settled }, other, consts).p;
  const bust = pWin({ now, starters: settled }, other, consts).p;
  return hit - bust;
}

// Kept as the handoff's name for the same quantity.
const leverage = swing;

// Every starter's swing, biggest first, carrying the index back so the caller
// can mark the right row.
function leaderboard(side, other, consts = CONSTS) {
  return (side?.starters || [])
    .map((s, i) => ({ index: i, pos: s.pos, swing: swing(side, other, i, consts) }))
    .sort((x, y) => y.swing - x.swing);
}

/* ------------------------------------------ a defence in a live game */

const PA_BANDS = [
  [0, 'pts_allow_0'], [6, 'pts_allow_1_6'], [13, 'pts_allow_7_13'], [20, 'pts_allow_14_20'],
  [27, 'pts_allow_21_27'], [34, 'pts_allow_28_34'], [Infinity, 'pts_allow_35p'],
];

// What the league pays a defence that has allowed `pa` points.
function allowedBand(pa, scoring) {
  const n = Math.max(0, Math.round(Number(pa) || 0));
  for (const [hi, key] of PA_BANDS) if (n <= hi) return Number(scoring?.[key]) || 0;
  return 0;
}

const isTeam = (a, b) => {
  const x = String(a || '').toUpperCase(), y = String(b || '').toUpperCase();
  return !!x && (x === y || TEAM_ALIASES[x] === y || TEAM_ALIASES[y] === x);
};

// The score of the team a defence is playing, or null when the game does not
// name the defence on either side (then nothing is assumed).
function opponentScore(game, team) {
  if (!game?.home || !game?.away) return null;
  if (isTeam(game.home.abbr, team)) return Number(game.away.score) || 0;
  if (isTeam(game.away.abbr, team)) return Number(game.home.score) || 0;
  return null;
}

// Points still to come for a defence in a live game. Sleeper's live total
// already holds allowedBand(points allowed so far), so what is left is the
// rest of the non-band projection plus the expected CHANGE of the band:
//
//   mu = projOther * f + E[band(paNow + X)] - band(paNow),  X ~ N(rate f, sd sqrt(f))
//
// The opponent's raw score stands in for points allowed (Sleeper takes off
// the opponent's defensive and return touchdowns): the same approximation the
// gridiron fit made. Graded on 2025-26: a live defence's points still to come
// were 3.5 too high mid-game and 7.1 too high early with proj * f; this reads
// 0.0 and 1.2 (README, "Live win probability").
function liveDefenceMu({ stats, scoring, f, paNow, pa = PA_LIVE }) {
  const other = {};
  for (const k in stats || {}) if (!k.startsWith('pts_allow')) other[k] = stats[k];
  const projOther = projectedPoints(other, scoring);
  const rate = Number(stats?.pts_allow) > 0 ? Number(stats.pts_allow) : pa.rate;
  const m = rate * f, sdv = pa.sd * Math.sqrt(f);
  const now = Math.max(0, Math.round(Number(paNow) || 0));
  // Discretised normal over whole points more, the left tail folded onto 0.
  let e = 0, total = 0;
  for (let x = 0; x <= 100; x++) {
    const w = x === 0 ? phi((0.5 - m) / sdv) : phi((x + 0.5 - m) / sdv) - phi((x - 0.5 - m) / sdv);
    e += w * allowedBand(now + x, scoring);
    total += w;
  }
  return projOther * f + e / total - allowedBand(now, scoring);
}

/* ------------------------------------------------- assembling a side */

// One side of a matchup, from Sleeper's lineup ids, ready for pWin(). Every
// lookup is passed in, so the test runs it offline:
//
//   rowFor(pid)  -> { stats, injury } | null   (projections.js)
//   posFor(pid)  -> 'QB' | 'RB' | ... | ''     (Sleeper player cache)
//   gameFor(pid) -> normalized ESPN game | null
//
// `now` is Sleeper's own matchup total and is passed through untouched.
//
// What could not be filled is returned rather than quietly zeroed, so the
// header can say the forecast is missing something:
//   unprojected  starters with game still to play and no projection row
//   unknownPos   starters with game still to play whose position the model
//                has no constants for (they add mean but no spread)
//   noOpponent   live defences whose game names neither side as theirs, so
//                their points allowed so far are unknown (they keep proj * f)
function buildSide({ ids, now, scoring, rowFor, posFor, gameFor, consts = CONSTS }) {
  const starters = [], unprojected = [], unknownPos = [], noOpponent = [];
  for (const raw of ids || []) {
    const pid = raw == null ? '' : String(raw);
    // Sleeper writes an empty lineup slot as "0". It scores nothing.
    if (!pid || pid === '0') {
      starters.push({ pid, pos: '', proj: 0, f: 0, out: false, started: false, tag: null, noGame: true,
        projected: false, gameState: null, kickoff: null });
      continue;
    }
    const row = rowFor(pid);
    const pos = posFor(pid) || '';
    const tag = row?.injury ?? null;
    const out = !!row && isOut(tag);
    const game = gameFor(pid);
    const f = out ? 0 : remainingFraction(game);
    const proj = row ? projectedPoints(row.stats, scoring) : 0;
    // Sleeper locks a player at his own kickoff, so `started` is what decides
    // whether he can still be moved in or out of the lineup. No game at all
    // is not started: a bye can still be benched.
    const started = !!game && game.state !== 'pre';
    if (f > 0 && !row) unprojected.push(pid);
    if (f > 0 && !(pos in consts.a)) unknownPos.push(pid);
    let mu;
    if (pos === 'DEF' && row && f > 0 && game?.state === 'in') {
      const paNow = opponentScore(game, pid);
      if (paNow == null) noOpponent.push(pid);
      else mu = liveDefenceMu({ stats: row.stats, scoring, f, paNow });
    }
    // `projected` keeps "no projection row" apart from "projected at zero",
    // and gameState/kickoff are what the matchup preview says about his game.
    starters.push({ pid, pos, proj, f, out, started, tag, noGame: !game,
      projected: !!row, gameState: game ? game.state : null, kickoff: game?.date ?? null,
      ...(mu === undefined ? {} : { mu }) });
  }
  return { now: Number(now) || 0, starters, unprojected, unknownPos, noOpponent };
}

/* --------------------------------------------- holes and start/sit swaps */

// Which positions each of Sleeper's flex slots (league.roster_positions)
// accepts. Any other slot - QB, RB, WR, TE, K, DEF, DL, LB, DB - takes only
// its own position. A slot this table has never seen is matched exactly
// rather than guessed at, because suggesting an illegal swap is worse than
// suggesting none.
const FLEX_SLOTS = {
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
  IDP_FLEX: ['DL', 'LB', 'DB'],
};
const NOT_A_LINEUP_SLOT = new Set(['BN', 'IR', 'TAXI']);

function eligible(slot, pos) {
  if (!slot || !pos || NOT_A_LINEUP_SLOT.has(slot)) return false;
  const list = FLEX_SLOTS[slot];
  return list ? list.includes(pos) : slot === pos;
}

// Starters who will score nothing this week while there is still time to do
// something about it: an empty slot, a player with no game (bye, or a team the
// scoreboard does not carry), or one tagged out (isOut: Out, IR, Doubtful,
// Inactive). Once his game has kicked off he is locked in Sleeper, so he is no
// longer a hole worth shouting about. `side` is a buildSide() result.
function lineupHoles(side, slots = []) {
  const out = [];
  (side?.starters || []).forEach((s, index) => {
    if (s.started) return;
    const why = !s.pid || s.pid === '0' ? 'empty'
      : s.out ? 'out'
      : s.noGame ? 'no-game'
      : null;
    if (why) out.push({ index, pid: s.pid, slot: slots[index] || '', why, tag: s.tag ?? null });
  });
  return out;
}

// Every legal single swap of a bench player into a lineup slot, with what it
// does to P(win), biggest gain first.
//
// A swap is legal when the bench player's game has not kicked off (and he is
// not out, and has a game at all - f > 0), the starter he replaces is not yet
// locked, and the slot accepts his position. Both players are pre-game, so
// neither has anything in Sleeper's `now`: swapping them is replacing one
// starter's terms with the other's and nothing else.
//
// `slots` must line up one-to-one with `mine.starters`. If it does not the
// labels are someone else's lineup, and every eligibility answer would be
// wrong while looking right, so it refuses instead.
function startSit({ mine, theirs, slots, bench, consts = CONSTS }) {
  const starters = mine?.starters || [];
  if (!Array.isArray(slots) || slots.length !== starters.length) {
    return {
      base: null, swaps: [],
      error: `${slots?.length ?? 0} lineup slots for ${starters.length} starters`,
    };
  }
  const base = pWin(mine, theirs, consts).p;
  const swaps = [];
  for (const b of bench || []) {
    if (b.started || b.out || !(Number(b.f) > 0)) continue;
    starters.forEach((cur, index) => {
      if (cur.started || !eligible(slots[index], b.pos)) return;
      const next = starters.map((x, i) => (i === index ? b : x));
      const p = pWin({ ...mine, starters: next }, theirs, consts).p;
      swaps.push({ pid: b.pid, index, slot: slots[index], replaces: cur.pid, p, delta: p - base });
    });
  }
  swaps.sort((x, y) => y.delta - x.delta);
  return { base, swaps, error: null };
}

// What a swap's change says. Pre-game the forecast is barely better than a
// coin flip, so a swap gets a direction and its place in the list, never a
// number; live it is whole percentage points of win chance.
const NO_CHANGE = 0.0005;
function describeSwap(swap, phase) {
  const d = Number(swap?.delta) || 0;
  if (phase === 'pre') {
    if (Math.abs(d) < NO_CHANGE) return 'no change';
    return d > 0 ? 'helps' : 'hurts';
  }
  const pts = Math.round(Math.abs(d) * 100);
  if (pts < 1) return 'under 1 pt';
  return `${d > 0 ? '+' : '−'}${pts} pt${pts === 1 ? '' : 's'}`;
}

// Share of both lineups' projected points still to come, 0..1. This is the
// axis the study bucketed its log loss on, so it is also what decides when
// the forecast is still a pre-game one.
//
// A starter with no game, or tagged out before his kickoff, is left out of
// both sums: his projection is neither played nor still to come. Counted in
// the total alone, two Out starters before any kickoff read as a game under
// way and the header showed a percentage. One tagged out after he has played
// (hurt Thursday, tagged Friday) stays in: his game was played.
function shareToCome(...sides) {
  let left = 0, all = 0;
  for (const side of sides) {
    for (const s of side?.starters || []) {
      if ((s.out && !s.started) || s.noGame) continue;
      const proj = Math.max(Number(s.proj) || 0, 0);
      all += proj;
      left += proj * Math.min(1, Math.max(0, Number(s.f) || 0));
    }
  }
  return all > 0 ? left / all : 0;
}

// The study's "pre" bucket: more than 90% of projected points still to come.
// Held-out log loss there is 0.663 against a coin flip's 0.693.
const PRE_GAME_SHARE = 0.9;

function phaseOf(result, share) {
  if (result?.settled) return 'settled';
  return share > PRE_GAME_SHARE ? 'pre' : 'live';
}

// What the header says. Pre-game it is words only, no number at all: the
// forecast is barely better than a coin flip there and a percentage would
// claim a precision it does not have. Live it is a whole percent, kept off 0
// and 100 while anything is still to play - "100%" with a game running is a
// promise the model cannot make.
function describe(result, phase, names = {}) {
  const me = names.me || 'You';
  const them = names.them || 'Opponent';
  const p = Number(result?.p);
  if (!Number.isFinite(p)) return { text: '', title: '' };

  if (phase === 'settled') {
    const m = Number(result.margin) || 0;
    return {
      text: m > 0 ? 'Won' : m < 0 ? 'Lost' : 'Tied',
      title: 'Every starter on both sides is finished. Sleeper can still correct a stat for a few days.',
    };
  }
  if (phase === 'pre') {
    const close = Math.abs(p - 0.5) < 0.05;
    return {
      text: close ? 'Pre-game: a coin flip'
        : `Pre-game: near a coin flip, leaning ${p > 0.5 ? me : them}`,
      title: 'Before kickoff this forecast is barely better than a coin flip: '
        + "Sleeper's pre-game projections are weak in this league. "
        + 'It sharpens as games are played.',
    };
  }
  const pct = Math.min(99, Math.max(1, Math.round(p * 100)));
  return {
    text: `${pct}% to win`,
    title: `${me}'s chance to win, from Sleeper's live totals plus the share `
      + "of each starter's projection still to come.",
  };
}

// The namespace wp was imported as.
const wp = { clockSeconds, remainingFraction, derivedKeys, projectedPoints, isOut, phi, starterTerms, sideTerms, pWin, swing, leverage, leaderboard, allowedBand, opponentScore, liveDefenceMu, buildSide, eligible, lineupHoles, startSit, describeSwap, shareToCome, PRE_GAME_SHARE, phaseOf, describe };

/* --------------------------------------------------- js/streamers.js */

// Streamers: which free agents would help THIS week, by Sleeper's own
// projection scored under the league's rules.
//
// Compare mode answers "is anyone better for the rest of the season" on
// season points per game. That is the wrong question for a kicker or a
// defence picked up for one week, or for a hole an injury opened on a Friday:
// the answer there is "who is projected to score the most on Sunday, among
// the players I can still add and start". Sleeper already projects every
// player each week (projections.js fetches it for the header's forecast), so
// this ranks that number rather than inventing one.
//
// Pure: no state, no DOM, no fetch. The view is in players.js.
//
// What it does NOT do:
// - It never adds its own matchup adjustment. Sleeper's projection already
//   prices the opponent in; the opponent's points-allowed rank is shown as
//   context only, never mixed into the order.
// - It never ranks a player who cannot help this week: rostered anywhere in
//   the league, tagged out (winprob.isOut, the header's own rule), no game
//   this week, or his game already kicked off (Sleeper locks him). Each is
//   counted, so the view can say how many were left out and why.


// The chips the player view already has. FLEX means the RB/WR/TE pool.
const POS_FILTER = {
  QB: ['QB'], RB: ['RB'], WR: ['WR'], TE: ['TE'], K: ['K'], DEF: ['DEF'],
  FLEX: ['RB', 'WR', 'TE'],
};

// What each of my lineup slots is worth this week, as the comparison a
// pickup has to beat. `mine` is a winprob.buildSide() result for my lineup,
// `slots` the roster_positions labels in the same order.
//
// A slot whose player's game has started is locked and cannot be swapped, so
// it is no target. An empty slot, a player tagged out or one with no game is
// worth 0 - the same rule as waiver alerts' "empty slot = 0".
// Returns null when the labels do not line up with the lineup: then which slot
// a free agent could go into is unknown, and a guess could suggest an illegal
// move (startSit refuses on the same condition).
function slotValues(mine, slots) {
  const list = mine?.starters || [];
  if (!Array.isArray(slots) || slots.length !== list.length || !list.length) return null;
  return list.map((st, i) => {
    const empty = !st.pid || st.pid === '0';
    const zero = empty || st.out || st.noGame;
    return {
      index: i,
      slot: slots[i],
      pid: empty ? null : st.pid,
      proj: zero ? 0 : st.proj,
      locked: !empty && st.started,
      why: empty ? 'empty' : st.out ? 'out' : st.noGame ? 'no game' : null,
    };
  });
}

// The weakest open slot that takes this position: the one a pickup would
// replace. null if no open slot accepts the position at all.
function targetFor(pos, values) {
  let best = null;
  for (const v of values || []) {
    if (v.locked || !eligible(v.slot, pos)) continue;
    if (!best || v.proj < best.proj) best = v;
  }
  return best;
}

// rows:     Map pid -> { stats, injury, pos, team, opp, gameId, name }
//           (projections.js keeps these off Sleeper's projection rows)
// owned:    Set of every rostered player id in the league
// values:   slotValues() result
// scoring:  the league's scoring settings, unmerged (season.settings())
// pos:      'all' or a key of POS_FILTER
// started:  (team) => true once that team's game has kicked off
// calledOff: (team) => true when that team's game was called off
// q:        optional search text, matched on name or team
function streamers({ rows, owned, values, scoring, pos = 'all', started = () => false, calledOff = () => false, q = '', limit = 30 }) {
  const counts = { considered: 0, out: 0, noGame: 0, started: 0, noSlot: 0 };
  if (!rows || !values) return { list: [], counts };

  const allowed = pos === 'all' ? null : POS_FILTER[pos];
  const needle = String(q || '').trim().toLowerCase();
  const list = [];

  for (const [pid, r] of rows) {
    if (owned?.has(pid)) continue;
    if (!r?.pos || (allowed && !allowed.includes(r.pos))) continue;
    if (needle && !`${r.name || ''} ${r.team || ''}`.toLowerCase().includes(needle)) continue;

    // A row with no game id is bye filler; a row with a game but no opponent
    // is filler too (six kickers in week 14 of 2026, every one projected 0).
    if (!r.gameId || !r.opp || calledOff(r.team)) { counts.noGame += 1; continue; }
    if (isOut(r.injury)) { counts.out += 1; continue; }
    if (started(r.team)) { counts.started += 1; continue; }
    const target = targetFor(r.pos, values);
    if (!target) { counts.noSlot += 1; continue; }

    counts.considered += 1;
    const proj = projectedPoints(r.stats, scoring);
    list.push({
      pid, name: r.name || pid, pos: r.pos, team: r.team, opp: r.opp,
      injury: r.injury || null, proj,
      gain: proj - target.proj,
      target,
    });
  }

  // Biggest gain over the slot first. Within one position every candidate
  // faces the same slot, so this is projection order; across positions it
  // stops a 16-point QB who would lose to your 20-point QB from topping an
  // 8-point kicker who fills an empty slot (seen on "All", 2026-12-04).
  // Ties: projection, then id, so the order never jitters between renders.
  list.sort((a, b) => (b.gain - a.gain) || (b.proj - a.proj)
    || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0));
  return { list: list.slice(0, limit), total: list.length, counts };
}

/* --------------------------------------------------- js/recapweek.js */

// Which week a recap is about, and when the weekly recap push may go: one
// definition, read by the page (js/push.js, the Recap view's ?recap link) and
// by the push Worker (worker/src/index.js), so the phone never announces a
// week the page would not open. Pure: no state, no fetch, no imports - it is
// flattened into the Worker bundle (tools/bundle-worker.mjs, MODULES).
//
// A week is BOOKED once Sleeper's `settings.last_scored_leg` reaches it.
// Sleeper books on Tuesday, when the roster W/L moves too; points that exist
// before then can still change (the same rule as playoffs.js and the recap's
// playoff line). So the recap of week W is announced only once W is booked.
//
// The push is checked on Tuesday and Wednesday, Eastern time, and nowhere
// else: booking lands on Tuesday, and a recap that turns up on a Friday is
// about a week nobody is thinking about any more. Within those two days the
// Worker looks every RECAP_EVERY_MIN minutes - each look costs one KV read and
// one Sleeper fetch per opted-in league, and the cron fires every minute.

const RECAP_DAYS = ['Tue', 'Wed'];
const RECAP_TZ = 'America/New_York';
const RECAP_EVERY_MIN = 30;

// The newest booked week of a Sleeper league object, or 0 for none.
function bookedWeek(league) {
  const w = Number(league?.settings?.last_scored_leg);
  return Number.isInteger(w) && w > 0 ? w : 0;
}

// True on a minute the Worker should look: Tuesday or Wednesday in Eastern
// time, on a multiple of RECAP_EVERY_MIN. Decided from the clock alone, so
// every other minute of the week costs nothing.
function recapSlot(now) {
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) return false;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: RECAP_TZ, weekday: 'short' }).format(d);
  return RECAP_DAYS.includes(day) && d.getUTCMinutes() % RECAP_EVERY_MIN === 0;
}

// The week to announce, or null. Only an opted-in device, only a booked week,
// and only a week newer than the last one announced to it - so one week is
// one push, and a season that has ended (last_scored_leg stops moving) sends
// nothing more.
function recapDue({ on, booked, sent }) {
  if (!on || !(booked > 0)) return null;
  const last = Number(sent) || 0;
  return booked > last ? booked : null;
}

// Where a tap goes: the page's Recap view on that week (main.js reads it).
const recapLink = (week) => `./?recap=${Number(week)}`;

const recapPts = (x) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(2) : null);

// The push text, from Sleeper's own matchup points for the week - nothing is
// computed but who had more. A team with no matchup_id had a bye that week; a
// game with a missing score says so rather than calling a winner.
//
//   matchups  Sleeper's /league/<id>/matchups/<week> list
//   names     roster_id -> team name
function recapMessage({ week, matchups, myRosterId, names = {} }) {
  const list = Array.isArray(matchups) ? matchups : [];
  const nameOf = (rid) => names[rid] || `Roster ${rid}`;
  const mine = list.find((m) => m.roster_id === myRosterId);
  let line;
  if (!mine || recapPts(mine.points) == null) {
    line = 'Your score is not in yet.';
  } else if (mine.matchup_id == null) {
    line = `You scored ${recapPts(mine.points)} on a bye week.`;
  } else {
    const opp = list.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== myRosterId);
    if (!opp || recapPts(opp.points) == null) {
      line = `You scored ${recapPts(mine.points)}.`;
    } else {
      const a = Math.round(mine.points * 100), b = Math.round(opp.points * 100);
      const verb = a > b ? 'beat' : a < b ? 'lost to' : 'tied';
      line = `You ${verb} ${nameOf(opp.roster_id)} ${recapPts(mine.points)}-${recapPts(opp.points)}.`;
    }
  }
  // Top score among teams in a game, every tie named.
  const played = list.filter((m) => m.matchup_id != null && recapPts(m.points) != null);
  let top = '';
  if (played.length) {
    const best = Math.max(...played.map((m) => Math.round(m.points * 100)));
    const who = played.filter((m) => Math.round(m.points * 100) === best).map((m) => nameOf(m.roster_id));
    top = ` Top score: ${who.join(' and ')}, ${(best / 100).toFixed(2)}.`;
  }
  return {
    title: `Week ${week} recap`,
    body: `${line}${top} Tap for the full recap.`,
    tag: `gz-recap-${week}`,
    url: recapLink(week),
  };
}

/* ----------------------------------------------- worker/src/vapid.js */

// VAPID: the signature that lets a push service accept a message from us.
//
// This sends pushes with NO payload. Encrypting a payload (RFC 8291) needs
// ECDH against the subscription key, then HKDF, then AES-GCM - a lot of
// crypto whose failure mode is a silently undelivered message. A push with no
// body needs only this signature, and the service worker fetches the text
// itself. One more round trip on the device, far less that can go wrong.

const b64url = (bytes) => {
  const bin = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const utf8 = (s) => new TextEncoder().encode(s);
const b64urlJSON = (obj) => b64url(utf8(JSON.stringify(obj)));

let cachedKey = null;
let cachedFrom = null;

async function signingKey(privateJwk) {
  if (cachedKey && cachedFrom === privateJwk) return cachedKey;
  cachedKey = await crypto.subtle.importKey(
    'jwk',
    typeof privateJwk === 'string' ? JSON.parse(privateJwk) : privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  cachedFrom = privateJwk;
  return cachedKey;
}

// One JWT per push service origin, valid for hours, so this is cached too.
const jwtCache = new Map();

async function authHeaders(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const now = Math.floor(Date.now() / 1000);

  const hit = jwtCache.get(aud);
  if (hit && hit.exp - now > 300) return headersFor(hit.jwt, env.VAPID_PUBLIC_KEY);

  const exp = now + 6 * 3600;                 // spec allows 24h; 6 is plenty
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = { aud, exp, sub: env.VAPID_SUBJECT || 'mailto:nobody@example.com' };
  const input = `${b64urlJSON(header)}.${b64urlJSON(payload)}`;

  const key = await signingKey(env.VAPID_PRIVATE_JWK);
  // WebCrypto returns ECDSA signatures as raw r||s, which is exactly what
  // JWS ES256 wants - no DER unwrapping needed.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(input));

  const jwt = `${input}.${b64url(sig)}`;
  jwtCache.set(aud, { jwt, exp });
  return headersFor(jwt, env.VAPID_PUBLIC_KEY);
}

const headersFor = (jwt, publicKey) => ({
  Authorization: `vapid t=${jwt}, k=${publicKey}`,
  TTL: '120',
  Urgency: 'high',
});

// Returns 'ok', 'gone' (the subscription is dead and should be dropped), or
// 'error'. Apple and Mozilla both answer 404/410 for a subscription that no
// longer exists, which is the only case worth acting on.
async function sendPush(endpoint, env) {
  let res;
  try {
    res = await fetch(endpoint, { method: 'POST', headers: await authHeaders(endpoint, env) });
  } catch (err) {
    return { state: 'error', detail: String(err) };
  }
  if (res.status === 404 || res.status === 410) return { state: 'gone', detail: res.status };
  if (res.ok) return { state: 'ok', detail: res.status };
  return { state: 'error', detail: `${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}` };
}

/* ----------------------------------------------- worker/src/swing.js */

// Matchup swing alerts: the pure half.
//
// Everything here takes its inputs as arguments - no fetch, no KV, no clock -
// so `tools/worker-test.mjs` can drive every branch offline. The Worker
// (index.js) does the fetching and the storing; this file decides.
//
// The win probability itself is NOT reimplemented. It is the page's own model,
// `js/winprob.js`, imported read-only, so the phone and the header can never
// disagree about the number. This file only assembles the two sides from what
// the Worker can fetch cheaply, and decides when a change is worth a push.



/* ------------------------------------------------------------ config */

// The defaults are a judgement call, not a measurement, and they are the
// owner's to change - set SWING_LOW / SWING_HIGH / SWING_MOVE /
// SWING_COOLDOWN_MIN in wrangler.toml [vars]. Whole percentages there, because
// that is what a person types; fractions here.
//
//   low / high   push when P(win) newly drops to `low` or below, or rises to
//                `high` or above
//   move         push when P(win) has moved this far since the last push
//                (or since the first live reading, before any push)
//   hysteresis   once in a zone, P(win) has to come back this far past the
//                line before it counts as having left - so 69% <-> 71% on
//                alternate polls is one push, not one a minute
//   cooldownMin  no two swing pushes closer together than this. A swing that
//                is still true when the cooldown ends is sent then.
const SWING_DEFAULTS = Object.freeze({
  low: 0.30, high: 0.70, move: 0.20, hysteresis: 0.05, cooldownMin: 3,
});

const VARS = {
  SWING_LOW: 'low', SWING_HIGH: 'high', SWING_MOVE: 'move', SWING_COOLDOWN_MIN: 'cooldownMin',
};

// Read the thresholds from the Worker's environment. A value that is set but
// unreadable switches swing alerts OFF and is named, rather than quietly
// falling back to a default: a typo in a threshold should be visible on
// /health, not discovered as a Sunday with no alerts - or with sixty.
function swingConfig(env = {}) {
  const cfg = { ...SWING_DEFAULTS };
  const invalid = [];
  for (const [name, key] of Object.entries(VARS)) {
    const raw = env[name];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) { invalid.push(`${name}=${raw} (not a number)`); continue; }
    cfg[key] = key === 'cooldownMin' ? n : n / 100;
  }
  if (!invalid.length) {
    if (!(cfg.low > 0 && cfg.low < 0.5)) invalid.push(`SWING_LOW must be between 0 and 50 (got ${cfg.low * 100})`);
    if (!(cfg.high > 0.5 && cfg.high < 1)) invalid.push(`SWING_HIGH must be between 50 and 100 (got ${cfg.high * 100})`);
    if (!(cfg.move > 0 && cfg.move <= 1)) invalid.push(`SWING_MOVE must be above 0 and at most 100 (got ${cfg.move * 100})`);
    if (!(cfg.cooldownMin >= 0)) invalid.push(`SWING_COOLDOWN_MIN must be 0 or more (got ${cfg.cooldownMin})`);
  }
  return { cfg: invalid.length ? null : cfg, invalid };
}

/* -------------------------------------------------------- the decision */

// Which side of the lines P(win) is on, remembering where it was.
function zoneOf(p, prevZone, cfg) {
  if (p >= cfg.high) return 'high';
  if (p <= cfg.low) return 'low';
  if (prevZone === 'high' && p > cfg.high - cfg.hysteresis) return 'high';
  if (prevZone === 'low' && p < cfg.low + cfg.hysteresis) return 'low';
  return 'mid';
}

// One reading in, one verdict out.
//
//   reading  { p, phase, week }   phase from winprob.phaseOf()
//   prev     what the last call returned as `next` (stored per subscription)
//   now      ms; passed in so the test controls the clock
//
// Returns { push, reason, next, from }. `next` is `prev` itself, unchanged,
// whenever nothing needs remembering - the caller writes KV only when the
// stored record actually changed, so a quiet minute must not produce a new
// object with the same contents.
//
// The baseline the move is measured from is the LAST PUSH, not the last poll.
// That is what makes one swing one push: after a push at 74%, readings of 75,
// 76 and 74 are measured against 74 and say nothing.
function decideSwing(reading, prev, cfg, now) {
  const p = Number(reading?.p);
  if (!Number.isFinite(p) || p < 0 || p > 1) {
    // A NaN here would compare false against every threshold and never push,
    // which looks exactly like a quiet afternoon. Say it instead.
    throw new Error(`decideSwing: P(win) is not a probability (${reading?.p})`);
  }
  const keep = (reason) => ({ push: false, reason, next: prev ?? null, from: prev?.p ?? null });

  // Pre-game the model is barely better than a coin flip (held-out log loss
  // 0.663 against 0.693), so it never alerts there, and a pre-game reading is
  // not even used as a baseline: the first live reading is.
  if (reading.phase === 'pre') return keep('pre-game');
  // Every starter is finished. The result is not a swing.
  if (reading.phase === 'settled') return keep('settled');
  if (reading.phase !== 'live') throw new Error(`decideSwing: unknown phase ${reading.phase}`);

  // First live reading of the week: remember it, say nothing. Switching alerts
  // on at 80% must not announce that you are at 80%.
  if (!prev || prev.week !== reading.week) {
    return {
      push: false,
      reason: 'baseline',
      next: { week: reading.week, p, zone: zoneOf(p, null, cfg), pushedAt: 0 },
      from: null,
    };
  }

  const zone = zoneOf(p, prev.zone, cfg);
  const crossed = zone !== prev.zone && zone !== 'mid';
  // A hair of tolerance so 50% -> 70% counts as the 20 points it is.
  const moved = Math.abs(p - prev.p) >= cfg.move - 1e-9;

  if (!crossed && !moved) {
    // Drifted back into the middle: remember the zone (so coming back out is
    // a fresh crossing) but not the number - the move is still measured from
    // the last push.
    if (zone !== prev.zone) return { push: false, reason: 'left zone', next: { ...prev, zone }, from: prev.p };
    return keep('quiet');
  }

  if (prev.pushedAt && now - prev.pushedAt < cfg.cooldownMin * 60000) {
    // Leave the baseline where it was, so a swing that holds is sent once
    // the cooldown is over rather than lost.
    return keep('cooldown');
  }

  return {
    push: true,
    reason: crossed ? `crossed ${zone}` : 'moved',
    next: { week: reading.week, p, zone, pushedAt: now },
    from: prev.p,
  };
}

// The words on the lock screen. Whole percentages kept off 0 and 100, as the
// header does: "100%" with a game still running is a promise the model
// cannot make.
const pct = (p) => Math.min(99, Math.max(1, Math.round(p * 100)));

//
// `from` is the last push (or the baseline), not the last reading. For a move
// that is exactly the comparison that fired, so "Up from 48%" is true. For a
// crossing it is not: push at 74%, drift to 60%, climb back to 72% - that is a
// fresh crossing, and "Down from 74%" would point the wrong way. A crossing
// names only the line, and the number in the title says the rest.
function swingMessage({ p, from, reason }, cfg) {
  const now = pct(p);
  const was = from == null || reason !== 'moved' ? null : pct(from);
  const dir = was == null ? '' : now > was ? `Up from ${was}%` : `Down from ${was}%`;
  const line = reason === 'crossed high' ? `Crossed ${Math.round(cfg.high * 100)}%.`
    : reason === 'crossed low' ? `Below ${Math.round(cfg.low * 100)}%.`
      : '';
  return {
    title: `${now}% to win`,
    body: [dir && `${dir}.`, line].filter(Boolean).join(' ') || 'Your matchup moved.',
    tag: 'gz-swing',
  };
}

/* ------------------------------------------------- assembling the sides */

// ESPN and Sleeper disagree on a few abbreviations (WSH/WAS, JAX/JAC, LV/LVR).
// Same rule as `sameTeam` in js/espn.js, from the same table in js/config.js;
// espn.js itself is not imported because it carries the page's state.
function sameTeam(a, b) {
  if (!a || !b) return false;
  const x = String(a).toUpperCase(), y = String(b).toUpperCase();
  return x === y || TEAM_ALIASES[x] === y || TEAM_ALIASES[y] === x;
}

// The game a team plays this week, or null. One called off before kickoff is
// no game (as lineupGame() in js/espn.js): ESPN keeps it on the scoreboard as
// `post`, which reads as played.
function teamGame(games, team) {
  if (!team) return null;
  return (games || []).find((g) => !g.calledOff && (sameTeam(g.home.abbr, team) || sameTeam(g.away.abbr, team))) || null;
}

// Sleeper's projection rows (api.sleeper.app/projections/...) carry the
// player's position, team and live injury tag alongside the stats - checked
// 2026-11-30 on 3,303 week-13 rows, position on every one. So the Worker
// needs neither the 14.6 MB player dictionary nor a second fetch for them.
// Only the rows for starters being tracked are kept.
function slimProjections(list, wanted) {
  if (!Array.isArray(list)) throw new Error('Sleeper projections: not a list');
  if (!list.length) throw new Error('Sleeper projections: empty - week not projected yet');
  const want = new Set([...wanted].map(String));
  const rows = {};
  for (const r of list) {
    const pid = r?.player_id == null ? '' : String(r.player_id);
    if (!want.has(pid) || !r.stats) continue;
    rows[pid] = {
      stats: r.stats,
      pos: r.player?.position || '',
      team: r.team || r.player?.team || '',
      injury: r.player?.injury_status ?? null,
    };
  }
  return rows;
}

// P(win) for one matchup, from:
//
//   mine / theirs  Sleeper matchup entries: { starters: [pid], points }
//   scoring        the league's own scoring_settings, unmerged (as the page)
//   rows           slimProjections() output
//   games          normalizeGames() output, carrying period and clock
//
// Returns { result, phase, share } or { reason } - never a made-up number.
// A starter who is in neither the projections nor an empty slot cannot be
// placed in a game, and would otherwise read as finished (f = 0): the
// forecast refuses rather than swinging on a hole.
function buildForecast({ mine, theirs, scoring, rows, games }) {
  if (!mine) return { reason: 'your roster is not in this week\'s matchups' };
  if (!theirs) return { reason: 'no opponent this week' };
  if (!scoring || !Object.keys(scoring).length) return { reason: 'league has no scoring settings' };

  const unplaced = [];
  const gameFor = (pid) => {
    const team = rows[pid]?.team || '';
    return teamGame(games, team);
  };
  const side = (m) => {
    for (const pid of m.starters || []) {
      const id = pid == null ? '' : String(pid);
      if (id && id !== '0' && !rows[id]) unplaced.push(id);
    }
    return wp.buildSide({
      ids: m.starters || [],
      now: m.points,
      scoring,
      rowFor: (pid) => (rows[pid] ? { stats: rows[pid].stats, injury: rows[pid].injury } : null),
      posFor: (pid) => rows[pid]?.pos || '',
      gameFor,
    });
  };
  const A = side(mine);
  const B = side(theirs);
  if (unplaced.length) return { reason: `no projection row for starter(s) ${unplaced.join(', ')}` };

  const result = wp.pWin(A, B);
  if (!Number.isFinite(result.p)) return { reason: 'model returned no number' };
  const share = wp.shareToCome(A, B);
  return { result, phase: wp.phaseOf(result, share), share, text: wp.describe(result, wp.phaseOf(result, share)).text };
}

// The two entries of one matchup, from Sleeper's /league/<id>/matchups/<week>.
function pairFor(list, rosterId) {
  if (!Array.isArray(list)) throw new Error('Sleeper matchups: not a list');
  const mine = list.find((m) => Number(m.roster_id) === Number(rosterId)) || null;
  const theirs = mine && mine.matchup_id != null
    ? list.find((m) => m.matchup_id === mine.matchup_id && Number(m.roster_id) !== Number(rosterId)) || null
    : null;
  return { mine, theirs };
}

/* ---------------------------------------------- worker/src/lineup.js */

// Lineup-lock reminders: the pure half.
//
// About an hour before each kickoff window, one push naming any starter who
// will score nothing as things stand: Out (or IR, Doubtful and the rest of
// the page's out list), on a bye, not on an NFL team, or an empty slot.
//
// Everything here takes its inputs as arguments - no fetch, no KV, no clock -
// so `tools/worker-test.mjs` can drive every branch offline. index.js fetches
// and stores; this file decides.
//
// "Out" is the page's own rule, `isOut()` in js/winprob.js, imported rather
// than copied, so the reminder and the header can never disagree about who is
// out.



/* ------------------------------------------------------------ config */

// How long before a window's first kickoff the reminder goes. A judgement
// call, and the owner's: set LOCK_LEAD_MIN in wrangler.toml [vars]. 60 is
// after most inactive lists land (about 90 minutes before kickoff) and still
// leaves time to swap a player. "off" switches reminders off. Anything else
// unreadable also switches them off, and /health names it - a typo must not
// quietly become a different lead time.
const LOCK_DEFAULT_LEAD_MIN = 60;

function lockConfig(env = {}) {
  const raw = env.LOCK_LEAD_MIN;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { cfg: { leadMin: LOCK_DEFAULT_LEAD_MIN }, invalid: [] };
  }
  const s = String(raw).trim();
  if (s.toLowerCase() === 'off') return { cfg: null, invalid: [] };
  const n = Number(s);
  if (!Number.isInteger(n) || n < 5 || n > 720) {
    return { cfg: null, invalid: [`LOCK_LEAD_MIN must be a whole number of minutes from 5 to 720, or "off" (got ${raw})`] };
  }
  return { cfg: { leadMin: n }, invalid: [] };
}

/* ------------------------------------------------------- the windows */

// Kickoffs closer than this to the previous one share a window: Sunday's
// 4:05 and 4:25 games are one "late" window, not two reminders twenty minutes
// apart. Every real gap between windows is three hours or more (Sunday 1:00
// -> 4:05, a London 9:30 -> 1:00, Saturday's triple-header), so 90 minutes
// separates them with room on both sides.
const WINDOW_GAP_MIN = 90;

// The scoreboard's games grouped into kickoff windows, earliest first:
//   [{ key, start, games: [id] }]   start in ms; key = the first kickoff, ISO
// A game with no readable kickoff time is left out of every window rather
// than guessed at; it still counts as a game for the bye check. One called
// off will not kick off, so it is in no window either.
function kickoffWindows(games) {
  const timed = (games || []).filter((g) => !g.calledOff)
    .map((g) => ({ id: g.id, t: Date.parse(g.date) }))
    .filter((g) => Number.isFinite(g.t))
    .sort((a, b) => a.t - b.t);
  const out = [];
  let prev = null;
  for (const g of timed) {
    if (!out.length || g.t - prev > WINDOW_GAP_MIN * 60000) {
      out.push({ key: new Date(g.t).toISOString(), start: g.t, games: [] });
    }
    out[out.length - 1].games.push(g.id);
    prev = g.t;
  }
  return out;
}

// The window whose reminder is due now: its first kickoff is at most
// `leadMin` away and has not happened yet. Past the kickoff it is too late
// to be worth saying, so a Worker that was down for the whole lead time
// stays quiet rather than reminding about a lineup that has already locked.
function dueWindow(windows, now, leadMin) {
  return windows.find((w) => now >= w.start - leadMin * 60000 && now < w.start) || null;
}

// The next window that has not kicked off, for the test route.
const nextWindow = (windows, now) => windows.find((w) => w.start > now) || null;

/* --------------------------------------------------- the lineup check */

// A Sleeper defence's player id is its team abbreviation. Sleeper sends no
// projection row at all for a defence on a bye (measured 2026-11-30: 28 DEF
// rows in week 13, which had four teams on bye), so the id itself has to
// stand in for the row.
const TEAM_ID = /^[A-Z]{2,3}$/;

// Only what the check reads, for the starters asked about. Unlike the swing
// alert's slimProjections(), a row with no stats is kept: that is how a
// player on a bye arrives (measured: all 108 week-13 bye-team rows carried
// only `adp_dd_ppr`), and he is exactly who this check is for.
function lineupRows(list, wanted) {
  if (!Array.isArray(list)) throw new Error('Sleeper projections: not a list');
  if (!list.length) throw new Error('Sleeper projections: empty - week not projected yet');
  const want = new Set([...wanted].map(String));
  const rows = {};
  for (const r of list) {
    const pid = r?.player_id == null ? '' : String(r.player_id);
    if (!want.has(pid)) continue;
    const p = r.player || {};
    const name = [p.first_name, p.last_name].filter(Boolean).join(' ');
    rows[pid] = {
      name: name || pid,
      pos: p.position || '',
      team: r.team || p.team || '',
      injury: p.injury_status ?? null,
    };
  }
  return rows;
}

// Every starter who will score nothing as things stand, among those whose
// lineup spot is still open.
//
//   starters  Sleeper's matchup `starters` for my roster
//   rows      lineupRows() output
//   games     normalizeGames() output for the week the matchup is in
//   window    the window being reminded about, or null for "every game not
//             yet started" (the test route)
//
// Returns { issues: [{ index, pid, name, pos, team, kind, tag }], checked }
// (`index` = the lineup slot, for fix.js) with
// kind one of:
//   'empty'    the slot is "0"
//   'out'      isOut(injury) - the tag is carried, so the push says which
//   'bye'      his team is on no game this week
//   'called off'  his game was canceled or postponed before kickoff
//   'no team'  Sleeper has him on no NFL team
//   'unknown'  no projection row and not a defence: cannot be checked. Named,
//              never skipped - a starter this cannot see must not let the
//              lineup read as clean.
// A starter whose game has kicked off, or kicks off before this window, is
// locked already and left out: there is nothing left to do about him.
function checkLineup({ starters, rows, games, window }) {
  if (!Array.isArray(starters)) throw new Error('checkLineup: no starters list');
  const issues = [];
  let checked = 0;
  for (const [index, raw] of starters.entries()) {
    const pid = raw == null ? '' : String(raw);
    if (!pid || pid === '0') {
      issues.push({ index, pid: '0', name: 'Empty slot', pos: '', team: '', kind: 'empty', tag: null });
      continue;
    }
    let row = rows[pid];
    if (!row && TEAM_ID.test(pid)) row = { name: `${pid} defence`, pos: 'DEF', team: pid, injury: null };
    if (!row) {
      issues.push({ index, pid, name: pid, pos: '', team: '', kind: 'unknown', tag: null });
      continue;
    }
    const base = { index, pid, name: row.name, pos: row.pos, team: row.team };
    if (!row.team) { issues.push({ ...base, kind: 'no team', tag: null }); continue; }
    const game = teamGame(games, row.team);
    if (!game) {
      const off = games.some((g) => g.calledOff && (sameTeam(g.home.abbr, row.team) || sameTeam(g.away.abbr, row.team)));
      issues.push({ ...base, kind: off ? 'called off' : 'bye', tag: null });
      continue;
    }
    if (game.state !== 'pre') continue;                       // locked
    const t = Date.parse(game.date);
    if (window && Number.isFinite(t) && t < window.start) continue; // locked earlier
    checked += 1;
    if (isOut(row.injury)) issues.push({ ...base, kind: 'out', tag: String(row.injury) });
  }
  return { issues, checked };
}

/* ------------------------------------------------------- the words */

const KIND_LABEL = { out: null, bye: 'bye', 'called off': 'game called off', 'no team': 'no team', unknown: 'could not check' };

function describeIssue(i) {
  if (i.kind === 'empty') return null;
  const what = i.kind === 'out' ? i.tag : KIND_LABEL[i.kind];
  return `${i.name} (${what})`;
}

// The notification, or null when there is nothing to say. Only ever called
// with a successful check: a failed one sends nothing at all, so this can
// never be mistaken for an all-clear. `fix` is fix.js fixText(), or ''.
//
// `traps` is irTraps() output, `irNote` a sentence for an IR check that could
// not run (it rides along on a reminder that goes anyway; on its own it is
// not a reminder, see lockTick). An IR trap goes first and is a reason to
// send on its own: while it holds, nothing else in the lineup can be changed.
function lockMessage(issues, minsToKick, fix = '', traps = [], irNote = '') {
  const n = issues.length;
  const t = (traps || []).length;
  if (!n && !t) return null;
  const parts = [];
  if (t) parts.push(irText(traps));
  if (n) {
    const named = issues.map(describeIssue).filter(Boolean);
    const empty = issues.filter((i) => i.kind === 'empty').length;
    if (empty) named.push(empty === 1 ? '1 empty slot' : `${empty} empty slots`);
    parts.push(`${named.join(', ')}.${fix ? ` ${fix}` : ''}`);
  }
  if (irNote) parts.push(irNote);
  const when = Number.isFinite(minsToKick) && minsToKick >= 0
    ? ` Kickoff in ${Math.max(1, Math.round(minsToKick))} min.` : '';
  const title = t && !n ? 'Lineup: fix your IR slot'
    : t ? `Lineup: IR slot + ${n === 1 ? '1 starter' : `${n} starters`} to fix`
      : n === 1 ? 'Lineup: 1 starter to fix' : `Lineup: ${n} starters to fix`;
  return { title, body: `${parts.join(' ')}${when}`, tag: 'gz-lock' };
}

/* ------------------------------------------------------ the IR slot */

// The IR-slot lock, ported from Kejjeh/gridiron (`gridiron.irslot`, its
// ADR-0002). Sleeper lets a player sit in the IR slot only while he carries
// a tag the league allows there. When the tag clears - he is activated, or
// upgraded to Questionable - and he is still in the slot, Sleeper blocks
// EVERY lineup move, add and drop for the team until he is moved out, and he
// cannot be moved once his own game kicks off. 2026 week 10: an activated
// back still in the slot at a 9:30 ET kickoff froze the owner's lineup for
// the day, and nothing warned, because everything read "in the IR slot" as
// "IR-eligible".

// The tags this league allows in the IR slot, upper-cased, or null when the
// league's settings could not be read. "IR" is always allowed; every other
// tag is the suffix of a `reserve_allow_<tag>` setting that is 1. Read off
// the league rather than listed here, because leagues differ: gridiron's
// league (measured, live league settings) allows out, doubtful, sus, na, cov
// and dnr, and Sleeper offers more switches than that. `reserve_slots` is a
// count, not a switch, and is never read as one.
function reserveAllowed(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const tags = ['IR'];
  for (const [k, v] of Object.entries(settings)) {
    const m = /^reserve_allow_([a-z0-9]+)$/i.exec(k);
    if (m && Number(v) === 1) tags.push(m[1].toUpperCase());
  }
  return [...new Set(tags)];
}

// Every player in my IR slot whose tag does not allow him there.
//
//   reserve  my roster's `reserve` from /league/<id>/rosters (null = none)
//   rows     lineupRows() output, asked for these players too
//   allowed  reserveAllowed(league.settings)
//   games    normalizeGames() output for the week
//
// Returns [{ pid, name, tag, kind, locked }], kind one of:
//   'ir trap'     his tag ('' = none) is not one the league allows there
//   'ir unknown'  no projection row, or the league's settings unread: the tag
//                 cannot be checked. Named, never assumed allowed - the same
//                 rule as a starter this check cannot see.
// `locked`: his own game has kicked off, so he cannot be moved until it ends.
// A tag compared upper-cased and trimmed, as gridiron does.
function irTraps({ reserve, rows, allowed, games }) {
  const out = [];
  for (const raw of reserve || []) {
    const pid = raw == null ? '' : String(raw);
    if (!pid || pid === '0') continue;
    const row = rows?.[pid];
    const game = teamGame(games, row?.team);
    const locked = !!game && game.state !== 'pre';
    if (!row || !Array.isArray(allowed)) {
      out.push({ pid, name: row?.name || pid, tag: null, kind: 'ir unknown', locked });
      continue;
    }
    const tag = String(row.injury ?? '').trim();
    if (allowed.includes(tag.toUpperCase())) continue;
    out.push({ pid, name: row.name, tag, kind: 'ir trap', locked });
  }
  return out;
}

// The sentence for the IR slot, put before everything else in the reminder:
// while it holds, no other fix can be made.
function irText(traps) {
  const lines = [];
  for (const t of traps || []) {
    if (t.kind === 'ir unknown') {
      lines.push(`IR slot: could not check ${t.name}'s tag - check he is still allowed there.`);
      continue;
    }
    const tag = t.tag ? `tagged ${t.tag}` : 'no injury tag';
    lines.push(t.locked
      ? `IR slot: ${t.name} (${tag}) is not allowed there and his game has started - Sleeper blocks every lineup move until it ends.`
      : `IR slot: move ${t.name} (${tag}) out before your first kickoff, or Sleeper blocks every lineup move, add and drop.`);
  }
  return lines.join(' ');
}

/* ------------------------------------------------- worker/src/fix.js */

// The lineup-lock reminder's "best fix": the pure half.
//
// When the reminder has a starter who will score nothing, it also says what
// to do about it: the best legal bench swap, or - when no bench player helps,
// or a free agent helps more - the top free agent for that slot. Example:
//   "Ruth Out (Out). Fix: start Kay Moore (+4.2), or add FA Lou Lutz (+6.0)."
//
// Nothing here fetches, stores or reads a clock; index.js does that. The
// rules are the page's own, imported rather than copied:
//   eligible()        which positions a lineup slot takes   (js/winprob.js)
//   isOut()           who is out                           (js/winprob.js)
//   projectedPoints() a projection under the league's rules (js/winprob.js)
//   streamers()       free agents for an open slot          (js/streamers.js)
//
// Never a fix that is illegal or unchecked. Every input a suggestion depends
// on - the league's slot labels lined up with the lineup, its scoring rules,
// every roster in the league (who is owned, who is on IR or taxi), the
// projections - must be present, or no fix is suggested at all and `reason`
// says which was missing. A bench player or free agent is suggested only if
// his game is on the scoreboard and has not kicked off, he is not out, the
// slot takes his position, and his projection is above zero.




// Issue kinds (lineup.js checkLineup) that a player in the slot cannot score
// from. 'unknown' is not here: a starter the check could not see may be fine,
// and replacing him would be a guess.
const FIXABLE = new Set(['out', 'bye', 'called off', 'no team', 'empty']);

// Whether bestFixes() would have anything to look at - so the Worker fetches
// the league and its rosters only when a fix could be suggested.
const hasFixable = (issues) => (issues || []).some((i) => FIXABLE.has(i.kind));

const OFF_LINEUP = new Set(['BN', 'IR', 'TAXI']);

// league.roster_positions minus the bench, IR and taxi - the labels of the
// starters array, in order. Same filter as js/sleeper.js slotLabels.
function slotLabels(rosterPositions) {
  if (!Array.isArray(rosterPositions)) return null;
  return rosterPositions.filter((x) => !OFF_LINEUP.has(x));
}

// Every row of Sleeper's /projections/nfl/<season>/<week>, keyed by player
// id, in the shape js/projections.js keeps (and streamers() reads). A row
// with no stats is kept with empty stats: bye players arrive that way.
function projectionPool(list) {
  if (!Array.isArray(list)) throw new Error('Sleeper projections: not a list');
  if (!list.length) throw new Error('Sleeper projections: empty - week not projected yet');
  const pool = new Map();
  for (const r of list) {
    const pid = r?.player_id == null ? '' : String(r.player_id);
    if (!pid) continue;
    const pl = r.player || {};
    pool.set(pid, {
      stats: r.stats || {},
      injury: pl.injury_status ?? null,
      pos: pl.position || null,
      name: `${pl.first_name || ''} ${pl.last_name || ''}`.trim() || null,
      team: r.team || pl.team || null,
      opp: r.opponent || null,
      gameId: r.game_id || null,
    });
  }
  return pool;
}

// Who is owned anywhere in the league, and my own roster, from
// /league/<id>/rosters. An empty or malformed reply throws: read as "nobody
// owns anyone", it would offer every rostered star as a free agent.
function leagueRosters(list, rosterId) {
  if (!Array.isArray(list)) throw new Error('Sleeper rosters: not a list');
  if (!list.length) throw new Error('Sleeper rosters: empty');
  const owned = new Set();
  let mine = null;
  for (const r of list) {
    for (const k of ['players', 'starters', 'reserve', 'taxi']) {
      for (const pid of r?.[k] || []) if (pid && pid !== '0') owned.add(String(pid));
    }
    if (Number(r?.roster_id) === Number(rosterId)) mine = r;
  }
  if (!mine) throw new Error(`Sleeper rosters: roster ${rosterId} is not in the league`);
  return { owned, mine };
}

// The best fix for each fixable issue, in lineup order.
//
//   issues    checkLineup() issues (each carries its lineup `index`)
//   starters  Sleeper's matchup `starters` for my roster
//   slots     slotLabels(league.roster_positions)
//   scoring   the league's scoring_settings, unmerged
//   pool      projectionPool()
//   rosters   leagueRosters() result
//   games     normalizeGames() for the week
//
// Returns { fixes, reason }. `reason` is set, and `fixes` empty, when an
// input is missing - a fix that could not be checked is never suggested.
// fixes: [{ index, slot, who, bench, fa }] where bench / fa are
// { pid, name, pos, proj } or null, and at least one is set.
function bestFixes({ issues, starters, slots, scoring, pool, rosters, games }) {
  const holes = (issues || []).filter((i) => FIXABLE.has(i.kind));
  if (!holes.length) return { fixes: [], reason: null };
  if (!Array.isArray(starters)) return { fixes: [], reason: 'no lineup' };
  if (!Array.isArray(slots)) return { fixes: [], reason: 'league has no roster_positions' };
  if (slots.length !== starters.length) {
    return { fixes: [], reason: `${slots.length} lineup slots for ${starters.length} starters` };
  }
  if (!scoring || !Object.keys(scoring).length) return { fixes: [], reason: 'league has no scoring settings' };
  if (!(pool instanceof Map) || !pool.size) return { fixes: [], reason: 'no projections' };
  if (!rosters?.owned || !rosters?.mine) return { fixes: [], reason: 'no league rosters' };
  if (holes.some((h) => !Number.isInteger(h.index) || h.index < 0 || h.index >= starters.length)) {
    return { fixes: [], reason: 'issue without a lineup slot' };
  }

  // Movable = his game is on this week's scoreboard and has not kicked off.
  // A team the scoreboard does not carry counts as not movable, never as
  // "not started": that is a bye, or a game this check cannot see.
  const movable = (team) => teamGame(games, team)?.state === 'pre';

  const inLineup = new Set(starters.map(String));
  const parked = new Set([...(rosters.mine.reserve || []), ...(rosters.mine.taxi || [])].map(String));
  const bench = (rosters.mine.players || []).map(String)
    .filter((pid) => pid && pid !== '0' && !inLineup.has(pid) && !parked.has(pid));

  const used = new Set();
  const fixes = [];
  for (const h of holes) {
    const slot = slots[h.index];

    let best = null;
    for (const pid of bench) {
      if (used.has(pid)) continue;
      const r = pool.get(pid);
      if (!r?.pos || !r.gameId || !r.opp) continue;         // no game this week
      if (isOut(r.injury) || !movable(r.team) || !eligible(slot, r.pos)) continue;
      const proj = projectedPoints(r.stats, scoring);
      if (!(proj > 0)) continue;
      if (!best || proj > best.proj || (proj === best.proj && pid < best.pid)) {
        best = { pid, name: r.name || pid, pos: r.pos, proj };
      }
    }

    // The page's Streamers ranking, aimed at this one slot. The slot is worth
    // 0 (empty, out, bye or no team), so gain is the projection itself.
    const taken = new Set([...rosters.owned, ...used]);
    const top = streamers({
      rows: pool,
      owned: taken,
      values: [{ index: h.index, slot, pid: null, proj: 0, locked: false, why: h.kind }],
      scoring,
      started: (team) => !movable(team),
      limit: 1,
    }).list[0];
    const fa = top && top.gain > 0 ? { pid: top.pid, name: top.name, pos: top.pos, proj: top.proj } : null;

    // The bench swap is free, so it leads. The free agent is offered when no
    // bench player helps, or when he helps more.
    const showFa = fa && (!best || fa.proj > best.proj) ? fa : null;
    if (!best && !showFa) continue;
    if (best) used.add(best.pid);
    if (showFa) used.add(showFa.pid);
    fixes.push({
      index: h.index,
      slot,
      who: h.kind === 'empty' ? `empty ${slot}` : h.name,
      bench: best,
      fa: showFa,
    });
  }
  return { fixes, reason: null };
}

const pts = (x) => `+${(Math.round(x * 10) / 10).toFixed(1)}`;

// The words. One hole: "Fix: start A (+4.2), or add FA B (+6.0)."
// Several: "Fix: start A for Ruth Out (+4.2); add FA B for empty K (+8.0)."
function fixText(fixes) {
  if (!fixes?.length) return '';
  const one = fixes.length === 1;
  const part = (f) => {
    const forWho = one ? '' : ` for ${f.who}`;
    const s = f.bench ? `start ${f.bench.name}${forWho} (${pts(f.bench.proj)})` : null;
    const a = f.fa ? `add FA ${f.fa.name}${s ? '' : forWho} (${pts(f.fa.proj)})` : null;
    return [s, a].filter(Boolean).join(one ? ', or ' : ' or ');
  };
  return `Fix: ${fixes.map(part).join('; ')}.`;
}

/* -------------------------------------------- worker/src/calendar.js */

// A subscribable calendar of my starters' kickoffs: the pure half.
//
// GET /calendar.ics?league=<league_id>&roster=<roster_id> returns one event
// per game this week with at least one of my starters in it, titled with
// their names, with a reminder LOCK_LEAD_MIN before kickoff (the same lead
// as the lineup-lock push).
//
// Who it is for comes from the query string, not from a push subscription:
// the calendar then works on any device, with or without phone alerts, and
// a request needs no KV read. A league id and a roster id are not secrets -
// Sleeper serves every league's rosters and matchups to anyone who asks, with
// no key - so the URL exposes nothing Sleeper does not already publish.
//
// Nothing here fetches, stores or reads a clock; index.js does that.


const DEF_ID = /^[A-Z]{2,3}$/;

// Kickoff to an assumed final whistle. Only the start matters (the lineup
// locks then); the length is so the event looks like a game in a calendar.
const GAME_MINUTES = 210;

// How long a calendar app, and Cloudflare's edge, may keep a copy. Lineups
// change until kickoff; a calendar app polls on its own schedule anyway
// (hours, not minutes), so a shorter value would buy nothing.
const CALENDAR_MAX_AGE_S = 1800;

// The query string, checked as strictly as POST /matchup checks its body.
function calendarParams(search) {
  const leagueId = String(search.get('league') ?? '');
  const rosterId = Number(search.get('roster'));
  if (!/^\d{6,24}$/.test(leagueId)) return { error: 'league must be a Sleeper league id (digits)' };
  if (!Number.isInteger(rosterId) || rosterId < 1) return { error: 'roster must be a roster id (a whole number from 1)' };
  return { leagueId, rosterId };
}

// My starters grouped by the game they play in.
//
//   starters  Sleeper matchup `starters`
//   pool      fix.js projectionPool() - name and team per player id
//   games     index.js normalizeGames()
//
// Returns { events: [{ game, names }], noGame: [name], unplaced: [pid] }.
// A starter whose team is on no game is a bye, a free agent or in a game
// called off, and gets no event; one with no projection row who is not a defence cannot be placed at
// all. Both are returned, never dropped silently.
function startersByGame({ starters, pool, games }) {
  const byGame = new Map();
  const noGame = [];
  const unplaced = [];
  for (const raw of starters || []) {
    const pid = raw == null ? '' : String(raw);
    if (!pid || pid === '0') continue;                          // empty slot
    let row = pool.get(pid);
    if (!row && DEF_ID.test(pid)) row = { name: `${pid} defence`, team: pid };
    if (!row) { unplaced.push(pid); continue; }
    const name = row.name || pid;
    const game = teamGame(games, row.team);
    if (!game || !Number.isFinite(Date.parse(game.date))) { noGame.push(name); continue; }
    if (!byGame.has(game.id)) byGame.set(game.id, { game, names: [] });
    byGame.get(game.id).names.push(name);
  }
  const events = [...byGame.values()].sort((a, b) => Date.parse(a.game.date) - Date.parse(b.game.date)
    || (a.game.id < b.game.id ? -1 : 1));
  return { events, noGame, unplaced };
}

/* ------------------------------------------------------- RFC 5545 */

// 20261206T180000Z - UTC, so no VTIMEZONE is needed.
function icsTime(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

// TEXT values escape backslash, semicolon, comma and newlines (3.3.11).
function escapeText(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// Lines longer than 75 octets are folded: CRLF then one space (3.1). Octets,
// not characters - and never inside a multi-byte UTF-8 character, which a
// calendar app would show as two broken glyphs.
const enc = new TextEncoder();
function foldLine(line) {
  const out = [];
  let cur = '';
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (curBytes + n > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
      limit = 74;                                // the leading space is an octet
    }
    cur += ch;
    curBytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// The whole feed.
//
//   events    startersByGame().events
//   now       ms, for DTSTAMP
//   leadMin   LOCK_LEAD_MIN in force, or null for no reminder (lock off)
//   leagueId, rosterId, week   for the UIDs and the calendar's description
//   noGame, unplaced           named in the calendar's description
function buildICS({ events, now, leadMin, leagueId, rosterId, week, noGame = [], unplaced = [] }) {
  const stamp = icsTime(now);
  const notes = [
    week ? `Your starters' kickoffs, week ${week.week} of ${week.season}.` : 'No regular-season week on the scoreboard.',
    noGame.length ? `No game this week: ${noGame.join(', ')}.` : '',
    unplaced.length ? `Could not place: ${unplaced.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NFL GameZone//gamezone-push//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:GameZone lineup',
    `X-WR-CALDESC:${escapeText(notes)}`,
    `REFRESH-INTERVAL;VALUE=DURATION:PT${CALENDAR_MAX_AGE_S / 60}M`,
    `X-PUBLISHED-TTL:PT${CALENDAR_MAX_AGE_S / 60}M`,
  ];
  for (const { game, names } of events) {
    const start = Date.parse(game.date);
    const who = names.join(', ');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${game.id}-${leagueId}-${rosterId}@gamezone-push`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsTime(start)}`,
      `DTEND:${icsTime(start + GAME_MINUTES * 60000)}`,
      `SUMMARY:${escapeText(`${who} (${game.away.abbr} @ ${game.home.abbr})`)}`,
      `DESCRIPTION:${escapeText(`Lineup locks at kickoff. Starting: ${who}.`)}`,
      'TRANSP:TRANSPARENT',
    );
    if (Number.isInteger(leadMin) && leadMin > 0) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `TRIGGER:-PT${leadMin}M`,
        `DESCRIPTION:${escapeText(`Lineup locks in ${leadMin} min: ${who}`)}`,
        'END:VALARM',
      );
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/* -------------------------------------------- worker/src/gridiron.js */

// gridiron's build trigger: the pure half.
//
// Kejjeh/gridiron rebuilds its decision pages from a GitHub Actions cron that
// is meant to run every 15 minutes. GitHub queues, delays and drops scheduled
// runs under load, and it ran 15 of them in the week to 2026-12-04, about two
// a day (gridiron issue #45, item 3). A build takes ~45 s, so the trigger is
// the bottleneck, not the build. This Worker already wakes every minute, so it
// calls the workflow's `workflow_dispatch` at the moments the advice changes.
//
// When (America/New_York, decided from the clock and the scoreboard alone, so
// a quiet minute costs no KV and no subrequest):
//   - Wednesday 03:20   waivers have processed
//   - Friday 16:30      the week's injury designations are out
//   - Sunday 11:30      inactives for the early window
//   - every 15 minutes on game days: from GAMEDAY_LEAD_MIN before a kickoff
//     until GAMEDAY_TAIL_MIN after it, so the last build sees the final
//
// The token is a fine-grained GitHub token limited to the one repository with
// Actions read/write, stored as the Worker secret GRIDIRON_TOKEN. Nothing here
// ever logs it, returns it, or puts it in a status: the request object built
// below is handed straight to fetch().

const GRIDIRON_TZ = 'America/New_York';
const GRIDIRON_SLOTS = [
  { day: 'Wed', at: '03:20', why: 'waivers' },
  { day: 'Fri', at: '16:30', why: 'injury designations' },
  { day: 'Sun', at: '11:30', why: 'inactives' },
];
const GAMEDAY_EVERY_MIN = 15;
// On the quarter-hour, which is off gridiron's own cron (7,22,37,52), so a
// dispatch does not land on top of a scheduled run that did start.
const GAMEDAY_OFFSET_MIN = 0;
const GAMEDAY_LEAD_MIN = 90;          // inactives come out ~90 min before kickoff
const GAMEDAY_TAIL_MIN = 4 * 60 + 30; // a long game plus Sleeper booking the stat line

const SPEC = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+\.ya?ml)@([A-Za-z0-9_./-]+)$/;

// { cfg } when the trigger is on; { off: true } when GRIDIRON_DISPATCH says
// "off"; { invalid } naming what is wrong otherwise. A missing token or an
// unreadable workflow switches the trigger off and /health says why - it never
// guesses a repository.
function gridironConfig(env) {
  const spec = String(env?.GRIDIRON_DISPATCH ?? '').trim();
  if (spec === 'off') return { off: true };
  const m = spec.match(SPEC);
  if (!m) return { invalid: `GRIDIRON_DISPATCH must be "owner/repo/workflow.yml@ref" or "off", got ${JSON.stringify(spec)}` };
  if (!env.GRIDIRON_TOKEN) return { invalid: 'GRIDIRON_TOKEN not set (npx wrangler secret put GRIDIRON_TOKEN)' };
  return {
    cfg: { owner: m[1], repo: m[2], workflow: m[3], ref: m[4], spec, token: String(env.GRIDIRON_TOKEN) },
  };
}

// Weekday and wall-clock time in Eastern time.
function etParts(now) {
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: GRIDIRON_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return { day: parts.weekday, hh: parts.hour, mm: parts.minute };
}

// Why this minute dispatches a build, or null. `games` is index.js
// normalizeGames() output, or null when the scoreboard would not load - the
// fixed slots still fire then, game-day builds do not.
function gridironDue(now, games) {
  const t = etParts(now);
  if (!t) return null;
  for (const s of GRIDIRON_SLOTS) {
    if (t.day === s.day && `${t.hh}:${t.mm}` === s.at) return s.why;
  }
  const minute = Number(t.mm);
  if (!Array.isArray(games) || minute % GAMEDAY_EVERY_MIN !== GAMEDAY_OFFSET_MIN) return null;
  for (const g of games) {
    if (g.state === 'in') return 'game day';
    const kick = Date.parse(g.date);
    if (!Number.isFinite(kick)) continue;
    if (now >= kick - GAMEDAY_LEAD_MIN * 60000 && now <= kick + GAMEDAY_TAIL_MIN * 60000) return 'game day';
  }
  return null;
}

// The dispatch call. GitHub asks for a User-Agent; this one names the Worker,
// not a person.
function dispatchRequest(cfg) {
  return {
    url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/actions/workflows/${cfg.workflow}/dispatches`,
    init: {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json',
        'user-agent': 'gamezone-push',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({ ref: cfg.ref }),
    },
  };
}

// What a reply means, for /health. 204 (or 200 with run details) is sent;
// anything else is a failure with GitHub's own words, cut short. The likely
// cause of the usual codes is named, because only the owner can fix them.
function dispatchOutcome(status, text = '') {
  if (status === 204 || status === 200) return { outcome: 'sent' };
  const hint = {
    401: 'token rejected or expired',
    403: 'token lacks Actions write on this repository',
    404: 'repository or workflow not visible to the token',
    422: 'workflow has no workflow_dispatch trigger, or the ref does not exist',
  }[status];
  const said = String(text || '').replace(/\s+/g, ' ').slice(0, 200);
  return { outcome: 'failed', detail: `HTTP ${status}${hint ? ` (${hint})` : ''}${said ? `: ${said}` : ''}` };
}

/* ------------------------------------- worker/src/gridiron-alerts.js */

// gridiron's alerts on this Worker's web push: the pure half.
//
// Kejjeh/gridiron already decides its alerts (a lead back's role at risk, a
// role opening, a workload collapse, a free handcuff, a trending free agent,
// injury news) and posts each new batch as ONE comment on its public
// "Gridiron alerts" issue. That issue is gridiron's ledger: every comment
// carries its alert keys in a hidden marker, and gridiron posts only keys no
// earlier comment carries, so a key is never announced twice (gridiron
// `alerts.py`, rule #8).
//
// This Worker reads that ledger, never gridiron's alerts.json, so what reaches
// the phone is exactly what was logged as sent. One push per new comment
// batch, to every device that switched "gridiron alerts" on. Nothing here
// decides an alert or re-ranks one.
//
// Guards, each tested in tools/gridiron-alerts-test.mjs:
//   - only comments by gridiron's own job identity (`github-actions[bot]`)
//     that carry the key marker count. The issue is public and anyone can
//     comment; nobody else's comment can reach the phone.
//   - a high-water mark (the newest comment id pushed) kept in KV. A comment
//     is pushed once: an edited old comment comes back from GitHub's `since`
//     filter and is dropped on its id.
//   - first run is a baseline: the mark is set to "now" and the history is
//     not replayed.
//   - a failed read moves nothing, so the next look picks the batch up; a
//     comment found late is still pushed, and says how late.
//   - the mark moves only after the messages were stored for the devices.

const ALERTS_EVERY_MIN = 5;
// Off the quarter-hour, where gridiron's build trigger fires, and off :00/:30,
// the recap slots, so one minute does not carry three GitHub calls.
const ALERTS_OFFSET_MIN = 2;
const ALERT_BOT = 'github-actions[bot]';
const ALERT_ISSUE_TITLE = 'Gridiron alerts';
const ALERT_MARKER = /<!--\s*gridiron-alert-keys:\s*(.*?)\s*-->/s;
const ALERT_PAGES = 3;               // 300 comments behind is far past any outage
const LATE_MIN = 60;                 // a comment older than this says how old
const TITLE_CHARS = 120;
const BODY_CHARS = 300;

const REPO = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

// { cfg } when on; { off: true } for "off" or unset; { invalid } otherwise.
// The token is optional: gridiron's issue is public. When GRIDIRON_TOKEN is
// set it is sent, which lifts GitHub's 60-an-hour anonymous limit (shared by
// every Worker on the same egress address); a token GitHub refuses for reading
// falls back to an anonymous read.
function alertsConfig(env) {
  const spec = String(env?.GRIDIRON_ALERTS ?? '').trim();
  if (!spec || spec === 'off') return { off: true };
  const m = spec.match(REPO);
  if (!m) return { invalid: `GRIDIRON_ALERTS must be "owner/repo" or "off", got ${JSON.stringify(spec)}` };
  return { cfg: { owner: m[1], repo: m[2], spec, token: env.GRIDIRON_TOKEN ? String(env.GRIDIRON_TOKEN) : '' } };
}

// A look every ALERTS_EVERY_MIN minutes, from the clock alone (no KV).
function alertsSlot(now) {
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) return false;
  return d.getUTCMinutes() % ALERTS_EVERY_MIN === ALERTS_OFFSET_MIN;
}

function headers(token) {
  const h = {
    accept: 'application/vnd.github+json',
    'user-agent': 'gamezone-push',
    'x-github-api-version': '2022-11-28',
  };
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

// The open issues gridiron's job opened, newest first.
function issuesRequest(cfg, token = cfg.token) {
  const q = new URLSearchParams({ state: 'open', creator: ALERT_BOT, per_page: '100' });
  return { url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/issues?${q}`, init: { headers: headers(token) } };
}

// Comments on the ledger updated at or after `since` (GitHub filters on
// updated_at, so an edit brings an old one back: newComments() drops it).
function commentsRequest(cfg, issue, since, page = 1, token = cfg.token) {
  const q = new URLSearchParams({ since, per_page: '100', page: String(page) });
  return {
    url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/issues/${issue}/comments?${q}`,
    init: { headers: headers(token) },
  };
}

const login = (r) => r?.user?.login;

// The ledger issue: open, the exact title, opened by gridiron's job, not a
// pull request. Never matched on its label, which a person can remove - the
// same rule as gridiron's own find_issue().
function pickIssue(rows) {
  if (!Array.isArray(rows)) throw new Error('issues: not a list');
  const hit = rows.find((r) => r && r.title === ALERT_ISSUE_TITLE && !r.pull_request && login(r) === ALERT_BOT);
  return hit ? hit.number : null;
}

// The comments to push: gridiron's own, carrying the marker, newer than the
// mark (by id, which GitHub assigns in order) and, on the first look after a
// baseline, created at or after it. Oldest first.
function newComments(rows, mark) {
  if (!Array.isArray(rows)) throw new Error('comments: not a list');
  const floor = Date.parse(mark?.floorAt || '') || 0;
  return rows
    .filter((r) => r && login(r) === ALERT_BOT && typeof r.body === 'string' && ALERT_MARKER.test(r.body))
    .filter((r) => Number(r.id) > Number(mark?.lastId || 0))
    .filter((r) => (Date.parse(r.created_at) || 0) >= floor)
    .sort((a, b) => Number(a.id) - Number(b.id));
}

// Undo gridiron's _md(): it escapes "<!--" and breaks "@" with a zero-width
// space so a feed cannot hide a marker or mention anyone. The phone shows
// plain text.
const plain = (s) => String(s).replace(/&lt;!--/g, '<!--').replace(/​/g, '').replace(/\*\*/g, '').trim();

// The alert titles in one comment: its top-level "- **title**" bullets.
// Detail lines are indented under them and are left for the issue.
function alertTitles(body) {
  const out = [];
  for (const line of String(body || '').split('\n')) {
    const m = line.match(/^- \*\*(.+?)\*\*\s*$/);
    if (m) out.push(plain(m[1]));
  }
  return out;
}

// How many alerts a comment says it holds ("**N new**"), which can be more
// than its bullets (gridiron caps a comment at 40 and summarises the rest).
function alertCount(body) {
  const m = String(body || '').match(/\*\*(\d+) new\*\*/);
  return m ? Number(m[1]) : null;
}

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// One push for every new comment found in one look. null when the comments
// name no alert (gridiron's first-run baseline says only "Alerts are live").
function alertMessage(comments, now) {
  const titles = [];
  let count = 0;
  let oldest = Infinity;
  for (const c of comments) {
    const t = alertTitles(c.body);
    titles.push(...t);
    count += Math.max(alertCount(c.body) ?? 0, t.length);
    const at = Date.parse(c.created_at);
    if (Number.isFinite(at)) oldest = Math.min(oldest, at);
  }
  if (!titles.length) return null;
  const lateMin = Number.isFinite(oldest) ? Math.floor((now - oldest) / 60000) : 0;
  const late = lateMin >= LATE_MIN ? ` (posted ${lateMin >= 120 ? `${Math.floor(lateMin / 60)} h` : `${lateMin} min`} ago)` : '';
  const title = count === 1 ? `gridiron: ${titles[0]}` : `gridiron: ${count} new alerts`;
  const shown = count === 1 ? [] : titles.slice();
  let body = shown.join(' · ');
  if (count > titles.length) body += `${body ? ' · ' : ''}…and ${count - titles.length} more on the Alerts issue`;
  body = `${body}${body ? '. ' : ''}Research, never a move: check the Sleeper card first.${late}`;
  return { title: cut(title, TITLE_CHARS), body: cut(body, BODY_CHARS), tag: 'gridiron-alerts', url: './' };
}

// The mark after a look: the newest id pushed, and the issue number so the
// next look skips the issue lookup. The very first look is a baseline that
// starts at `now`. A NEW ledger issue (gridiron opens one past 5,000
// comments) starts at the old mark's `since`, so nothing posted on it between
// two looks is lost.
function nextMark(mark, issue, pushed, now) {
  const base = mark && mark.issue === issue
    ? mark
    : { issue, lastId: 0, floorAt: mark?.since || new Date(now).toISOString() };
  const top = pushed.reduce((m, c) => Math.max(m, Number(c.id) || 0), Number(base.lastId) || 0);
  const newest = pushed.length ? pushed[pushed.length - 1] : null;
  return {
    issue,
    lastId: top,
    floorAt: base.floorAt,
    // `since` for the next look: the newest pushed comment's creation time
    // (ids and creation times rise together, so no comment not yet pushed is
    // older), or the floor.
    since: newest?.created_at || base.since || base.floorAt,
  };
}

// What a GitHub reply means, for /health.
function readOutcome(status) {
  return {
    401: 'token rejected or expired',
    403: 'rate limited or not allowed',
    404: 'repository or issue not visible',
  }[status] || '';
}

/* ----------------------------------------------- worker/src/index.js */

// gamezone-push: the part GitHub Pages cannot be.
//
// The site is static, and iOS gives an installed web app no way to wake itself
// (no Background Sync, no Periodic Background Sync). Web Push is
// server-initiated by definition, so something has to sit on a cron, watch the
// box scores, and send. This is that something, and it is deliberately the
// smallest thing that can do the job.
//
// It evaluates bets with the SAME js/bets-core.js the page uses, imported
// directly rather than reimplemented, so the phone and the browser can never
// disagree about whether a leg has hit.










const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const SLEEPER_API = 'https://api.sleeper.app/v1';
const SLEEPER_PROJ = 'https://api.sleeper.app/projections/nfl';

/* ------------------------------------------------------------------ http */

const cors = (env) => ({
  'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
});

const json = (body, env, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...cors(env) },
  });

// Subscription endpoints are long and contain a token, so they are hashed
// rather than used as identifiers directly.
async function idFor(endpoint) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Every subscription lives in ONE record, keyed by endpoint hash inside it.
//
// It used to be one KV key each, which meant a list() on every cron tick to
// find them. The free plan allows 1,000 list requests a day and the cron fires
// 1,440 times, so list operations ran out at 16:40 UTC every day and the
// Worker then did nothing at all until the quota reset. One key means one read
// per tick, no list, and a second phone that costs nothing.
const SUBS_KEY = 'subs:all';

async function loadSubs(env) {
  const all = await read(env, SUBS_KEY);
  if (all) return all;
  return migrateSubs(env);
}

// Deployments before 2026-11-09 stored one key per subscription. Fold them in,
// so nobody has to re-enable alerts on their phone. The list() below runs only
// while SUBS_KEY is absent, and the record is written even when it is empty, so
// the next tick reads it instead of listing again.
//
// A failure here throws on purpose. Writing an empty record because a list
// failed would silently discard a working subscription; the cron just tries
// again next minute.
async function migrateSubs(env) {
  const all = {};
  const legacy = [];
  let cursor;
  do {
    const page = await env.GZ.list({ prefix: 'sub:', cursor });
    for (const k of page.keys) {
      const rec = await read(env, k.name);
      if (rec?.subscription?.endpoint) {
        all[await idFor(rec.subscription.endpoint)] = rec;
        legacy.push(k.name);
      }
    }
    cursor = page.cursor;
    if (page.list_complete) break;
  } while (cursor);
  await env.GZ.put(SUBS_KEY, JSON.stringify(all));
  for (const k of legacy) await env.GZ.delete(k);
  return all;
}

/* ------------------------------------------------------------- sign-ups */

// Alerts are for the owner's own devices, and the address is public, so a
// device the Worker has not seen needs the code in the secret SIGNUP_CODE.
// With no usable code set, no new device can sign up; devices already signed
// up keep working and can renew without it.
const MIN_CODE = 12;

const signupCode = (env) => {
  const code = String(env.SIGNUP_CODE || '').trim();
  return code.length >= MIN_CODE ? code : null;
};

// Compare digests, so the time taken says nothing about how much matched.
async function codeMatches(given, env) {
  const want = signupCode(env);
  if (!want || typeof given !== 'string') return false;
  const digest = (s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [a, b] = await Promise.all([digest(given.trim()), digest(want)]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Always write, even when the record is empty: an absent key would send the
// next tick back into migrateSubs and its list().
const saveSubs = (env, all) => env.GZ.put(SUBS_KEY, JSON.stringify(all));

// The page owns the list, but may have been closed when a tick saw a game
// called off. Keep that tie only for the same bet and leg on this device.
function syncedBets(incoming, previous = []) {
  if (!Array.isArray(incoming)) return [];
  for (const bet of incoming) {
    if (!bet?.id || bet.settled || !Array.isArray(bet.legs)) continue;
    const old = previous.find((b) => b?.id === bet.id);
    if (!Array.isArray(old?.legs)) continue;
    for (const leg of bet.legs) {
      if (!leg?.id || leg.eventId) continue;
      const id = old.legs.find((l) => l?.id === leg.id)?.eventId;
      if (id) leg.eventId = id;
    }
  }
  return incoming;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });

    // A calendar app subscribes with GET, and has no endpoint to send.
    if (url.pathname === '/calendar.ics' && (request.method === 'GET' || request.method === 'HEAD')) {
      return calendarRoute(request, url, env, ctx);
    }

    if (url.pathname === '/health') {
      // Name what is missing. A half-configured Worker still answers every
      // route and still runs its cron; it just never gets a push accepted,
      // which is a miserable thing to debug from a phone.
      const missing = [
        !env.VAPID_PRIVATE_JWK && 'VAPID_PRIVATE_JWK',
        !env.VAPID_PUBLIC_KEY && 'VAPID_PUBLIC_KEY',
        !env.VAPID_SUBJECT && 'VAPID_SUBJECT',
        !env.GZ && 'GZ (KV namespace)',
        !signupCode(env) && `SIGNUP_CODE (${MIN_CODE} characters or more)`,
      ].filter(Boolean);
      // Matchup swing alerts have settings of their own. A threshold that is
      // set but unreadable turns them off, and is named here.
      const sw = swingConfig(env);
      // Lineup-lock reminders: the lead time in force, and what the last
      // check did. A check that could not load Sleeper or the scoreboard
      // pushed nothing - it says so here, so silence is never mistaken for a
      // clean lineup.
      const lk = lockConfig(env);
      const status = env.GZ ? await read(env, LOCK_STATUS_KEY) : null;
      const devices = env.GZ ? await read(env, SUBS_KEY) : null;
      const sbFail = env.GZ ? await read(env, SCOREBOARD_FAIL_KEY) : null;
      return json({
        ok: true,
        configured: missing.length === 0,
        missing,
        // New devices need the sign-up code; `code` says whether one is set.
        // `devices` is a count only, so a sign-up nobody expected shows.
        signups: { code: signupCode(env) !== null, devices: devices ? Object.keys(devices).length : 0 },
        swing: sw.cfg
          ? {
            on: true, lowPct: pctOf(sw.cfg.low), highPct: pctOf(sw.cfg.high),
            movePct: pctOf(sw.cfg.move), cooldownMin: sw.cfg.cooldownMin,
          }
          : { on: false, invalid: sw.invalid },
        lock: {
          ...(lk.cfg ? { on: true, leadMin: lk.cfg.leadMin } : { on: false, invalid: lk.invalid }),
          last: status,
          lastScoreboardFailure: sbFail,
        },
        // The weekly recap push: opt-in per device, checked only on these
        // days, every this many minutes (js/recapweek.js).
        recap: { days: RECAP_DAYS, tz: RECAP_TZ, everyMin: RECAP_EVERY_MIN },
        // gridiron's build trigger (src/gridiron.js): which workflow, when,
        // and what the last dispatch did. The token itself is never shown.
        gridiron: await gridironHealth(env),
        // gridiron's alerts on web push (src/gridiron-alerts.js): which
        // ledger, how often, and the last comment pushed or read failure.
        gridironAlerts: await alertsHealth(env),
      }, env);
    }

    if (request.method !== 'POST') return json({ error: 'POST only' }, env, 405);

    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'bad json' }, env, 400); }

    if (url.pathname === '/subscribe') {
      const sub = body.subscription;
      if (!sub?.endpoint) return json({ error: 'no subscription' }, env, 400);
      const invited = await codeMatches(body.code, env);
      const all = await loadSubs(env);
      const id = await idFor(sub.endpoint);
      if (!all[id] && !invited) return json({ error: 'sign-up code needed' }, env, 403);
      all[id] = {
        subscription: sub,
        bets: syncedBets(body.bets, all[id]?.bets),
        // Start from the current numbers, so switching alerts on does not
        // immediately announce everything that already happened today.
        lastSeen: {},
        primed: false,
        matchup: matchupRef(body.matchup),
        swing: null,
        lock: null,
        recap: { on: body.recap === true, sent: null },
        gridironAlerts: { on: body.gridironAlerts === true },
        updated: Date.now(),
      };
      await saveSubs(env, all);
      return json({ ok: true }, env);
    }

    // Which Sleeper matchup this device follows for swing alerts. The page
    // sends it whenever the connected league or roster changes; null unlinks.
    if (url.pathname === '/matchup') {
      const ref = matchupRef(body.matchup);
      if (body.matchup != null && !ref) return json({ error: 'bad matchup' }, env, 400);
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      const was = rec.matchup ? { leagueId: rec.matchup.leagueId, rosterId: rec.matchup.rosterId } : null;
      if (JSON.stringify(was) !== JSON.stringify(ref)) {
        rec.matchup = ref;
        rec.swing = null;                  // a new matchup starts a new baseline
        rec.lock = null;                   // and gets this window's reminder
        // and its own booked weeks: another league's last recap says nothing here
        if (rec.recap) rec.recap = { ...rec.recap, sent: null };
        rec.updated = Date.now();
        await saveSubs(env, all);
      }
      return json({ ok: true, linked: !!ref }, env);
    }

    // The weekly recap push is opt-in: the page's switch sends on/off here.
    // Turning it off keeps the last week sent, so switching it back on does
    // not repeat a recap already seen.
    if (url.pathname === '/recap') {
      if (typeof body.on !== 'boolean') return json({ error: 'on must be true or false' }, env, 400);
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      if (rec.recap?.on !== body.on) {
        rec.recap = { on: body.on, sent: rec.recap?.sent ?? null };
        rec.updated = Date.now();
        await saveSubs(env, all);
      }
      return json({ ok: true, on: body.on }, env);
    }

    // gridiron's alerts are opt-in too. Not tied to a league: the ledger is
    // gridiron's, and gridiron follows one league.
    if (url.pathname === '/gridiron-alerts') {
      if (typeof body.on !== 'boolean') return json({ error: 'on must be true or false' }, env, 400);
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      if (rec.gridironAlerts?.on !== body.on) {
        rec.gridironAlerts = { on: body.on };
        rec.updated = Date.now();
        await saveSubs(env, all);
      }
      return json({ ok: true, on: body.on }, env);
    }

    if (url.pathname === '/bets') {
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      rec.bets = syncedBets(body.bets, rec.bets);
      rec.updated = Date.now();
      await saveSubs(env, all);
      return json({ ok: true, bets: rec.bets.length }, env);
    }

    // Prove the whole chain - signature, push service, service worker,
    // notification - without waiting for a bet to move. It only ever sends to
    // an endpoint already in KV, so it cannot be pointed at a stranger.
    if (url.pathname === '/test') {
      const all = await loadSubs(env);
      const id = await idFor(body.endpoint || '');
      const rec = all[id];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      // With a matchup linked, the test also runs the swing chain for real -
      // Sleeper's live totals, the projections, the page's own model - and
      // puts the number it got on the lock screen, so one press proves the
      // whole path a swing alert takes. It never moves the swing baseline.
      const matchup = rec.matchup ? await testForecast(env, rec) : { linked: false };
      // And the lineup-lock check, run now against every starter whose game
      // has not started, whatever the clock says. It never marks a window as
      // reminded, so pressing the button cannot swallow a real reminder.
      const lineup = rec.matchup ? await testLineup(env, rec) : { linked: false };
      rec.pending = {
        title: 'GameZone test',
        body: 'Phone alerts are working. Real ones look like this.'
          + (matchup.text ? ` Matchup now: ${matchup.text}.` : '')
          + (matchup.reason ? ` Matchup alerts: ${matchup.reason}.` : '')
          + (lineup.text ? ` Lineup: ${lineup.text}` : ''),
        tag: 'gz-test',
      };
      await saveSubs(env, all);
      const out = await sendPush(rec.subscription.endpoint, env);
      if (out.state === 'gone') {
        delete all[id];
        await saveSubs(env, all);
      }
      return json({ ok: out.state === 'ok', state: out.state, detail: out.detail, matchup, lineup },
        env, out.state === 'ok' ? 200 : 502);
    }

    // The service worker asks for the message that belongs to this push.
    if (url.pathname === '/pending') {
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      const pending = rec.pending || null;
      if (pending) {
        rec.pending = null;
        await saveSubs(env, all);
      }
      return json(pending || { title: 'GameZone', body: 'Your bets moved.' }, env);
    }

    if (url.pathname === '/unsubscribe') {
      const all = await loadSubs(env);
      const id = await idFor(body.endpoint || '');
      // Write only for a device on record: a stranger must not cost a write.
      if (all[id]) {
        delete all[id];
        await saveSubs(env, all);
      }
      return json({ ok: true }, env);
    }

    return json({ error: 'no such route' }, env, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env));
  },
};

/* ------------------------------------------------------------ calendar */

// GET /calendar.ics?league=<id>&roster=<n>. No KV at all - not a read, not a
// write - so a calendar app polling it costs the daily budget nothing. Three
// upstream fetches (scoreboard, matchups, projections) per miss; Cloudflare's
// edge cache and the Cache-Control header absorb the repeats.
//
// A failure answers 502 and is never cached: an empty calendar sent in its
// place would make the calendar app delete every game it already shows.
async function calendarRoute(request, url, env, ctx) {
  const p = calendarParams(url.searchParams);
  const text = (body, status) => new Response(body, {
    status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
  if (p.error) return text(`${p.error}\n`, 400);

  // Cache by the normalised query, so ?roster=1&league=.. and ?league=..&roster=1
  // share one copy.
  const key = new Request(`${url.origin}/calendar.ics?league=${p.leagueId}&roster=${p.rosterId}`);
  const edge = globalThis.caches?.default || null;
  if (edge) {
    const hit = await edge.match(key);
    if (hit) return hit;
  }

  let body;
  try {
    const sb = await fetchJSON(`${ESPN}/scoreboard`);
    const wk = weekOf(sb);
    let built = { events: [], noGame: [], unplaced: [] };
    if (wk) {
      const { mine } = pairFor(await fetchJSON(`${SLEEPER_API}/league/${p.leagueId}/matchups/${wk.week}`), p.rosterId);
      if (!mine) return text(`roster ${p.rosterId} is not in week ${wk.week}'s matchups for this league\n`, 404);
      const pool = projectionPool(await fetchJSON(projectionsURL(wk)));
      built = startersByGame({ starters: mine.starters || [], pool, games: normalizeGames(sb) });
    }
    const lk = lockConfig(env);
    body = buildICS({
      ...built, now: Date.now(), leadMin: lk.cfg ? lk.cfg.leadMin : null,
      leagueId: p.leagueId, rosterId: p.rosterId, week: wk,
    });
  } catch (err) {
    console.log('calendar failed', String(err));
    return text(`calendar unavailable: ${String(err.message || err).slice(0, 200)}\n`, 502);
  }

  const res = new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'cache-control': `public, max-age=${CALENDAR_MAX_AGE_S}`,
      'content-disposition': 'inline; filename="gamezone.ics"',
    },
  });
  if (edge && request.method === 'GET') {
    const put = edge.put(key, res.clone());
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return res;
}

async function read(env, key) {
  const raw = await env.GZ.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

/* ------------------------------------------------------------------ tick */

// `at` is for tests: a tick decided as if at that moment (the recap slot is a
// clock rule, so a quiet-tick test must not land on one by chance).
async function tick(env, at = null) {
  // The scoreboard comes FIRST, before any KV call. A tick on a Tuesday, or at
  // 3am on a Monday, has to cost nothing at all: the free plan allows 1,000
  // writes and 1,000 list requests a day, and this cron fires 1,440 times.
  const now = at ?? Date.now();
  let scoreboard;
  try {
    scoreboard = await fetchJSON(`${ESPN}/scoreboard`);
  } catch (err) {
    // No scoreboard means no lineup check either. Push nothing, and leave a
    // trace /health can show - written only when the error changes, so an
    // outage costs one write, not one a minute.
    await noteScoreboardFailure(env, err, Date.now());
    // gridiron's fixed slots (Wednesday waivers, Friday designations, Sunday
    // inactives) need no scoreboard, so an ESPN outage does not cost them.
    await gridironTick(env, null, now);
    throw err;
  }
  const games = normalizeGames(scoreboard);
  const week = weekOf(scoreboard);
  const live = games.filter((g) => g.state === 'in');

  // gridiron's build trigger. Clock and scoreboard decide; it needs no
  // subscription, so it runs before the early returns below.
  const gridiron = await gridironTick(env, games, now);

  // Is a lineup-lock reminder due? Decided from the scoreboard alone, so a
  // quiet minute still costs no KV.
  const lk = lockConfig(env);
  const lockWin = lk.cfg && !outOfSeason(scoreboard) ? dueWindow(kickoffWindows(games), now, lk.cfg.leadMin) : null;
  // Is this a minute to look for a newly booked week? Clock alone, no KV.
  const recapNow = recapSlot(now);
  // gridiron's alert ledger, every ALERTS_EVERY_MIN minutes (clock first, so
  // every other minute costs nothing). A look costs one KV read and two
  // GitHub reads; it writes only when the mark or the outcome changes.
  const look = await alertsLook(env, now);
  const alertsNew = look?.comments?.length ? look : null;
  const extra = { ...(gridiron ? { gridiron } : {}), ...(look ? { alerts: alertsSummary(look) } : {}) };

  // Nothing is moving, nothing is about to lock, no recap is to be looked
  // for and gridiron logged no new alert, so nothing can have changed.
  if (!live.length && !lockWin && !recapNow && !alertsNew) {
    if (look) await alertsFinish(env, look, now);
    return { skipped: 'no live games', ...extra };
  }

  const all = await loadSubs(env);
  const ids = Object.keys(all);
  if (!ids.length) {
    // Nobody to tell: the mark still moves, so a device that subscribes later
    // is not handed a backlog.
    if (look) await alertsFinish(env, look, now);
    return { skipped: 'no subscriptions', ...extra };
  }

  const before = JSON.stringify(all);
  const sending = [];
  const results = [];
  const swings = [];
  if (live.length) await liveTick(env, all, ids, games, live, week, now, sending, results, swings);

  // Lineup-lock reminder. Its own try, like the swing: a Sleeper outage at
  // 12:00 must not cost anyone a bet alert from the early window.
  let lock = null;
  if (lockWin) {
    try {
      lock = await lockTick(env, all, games, week, lockWin, now, new Set(sending));
      for (const s of lock.subs || []) if (s.push && !sending.includes(s.id)) sending.push(s.id);
    } catch (err) {
      console.log('lock failed', String(err));
      lock = {
        window: lockWin.key,
        status: { window: lockWin.key, outcome: 'failed', detail: String(err.message || err).slice(0, 300) },
      };
    }
    if (lock.status) await noteLockStatus(env, lock.status, now);
  }

  // Weekly recap. Its own try too: a Sleeper outage on a Tuesday sends
  // nothing and marks nothing, so the next slot tries again.
  let recap = null;
  if (recapNow) {
    try {
      recap = await recapTick(all, new Set(sending));
      for (const r of recap) if (r.push && !sending.includes(r.id)) sending.push(r.id);
    } catch (err) {
      console.log('recap failed', String(err));
      recap = [{ error: String(err.message || err).slice(0, 300) }];
    }
  }

  // gridiron's alerts: one message per opted-in device for every comment
  // logged since the last look, merged into anything already going.
  let alerts = look ? alertsSummary(look) : null;
  if (alertsNew) {
    const msg = alertMessage(alertsNew.comments, now);
    const to = [];
    if (msg) {
      for (const [id, rec] of Object.entries(all)) {
        if (!rec.gridironAlerts?.on) continue;
        rec.pending = sending.includes(id) && rec.pending
          ? { ...rec.pending, body: `${rec.pending.body} - ${msg.title}` }
          : msg;
        if (!sending.includes(id)) sending.push(id);
        to.push(id);
      }
    }
    alerts = { ...alerts, push: to.length, title: msg?.title ?? null };
  }

  // One write for every device, and only when a tracked number actually moved.
  // This used to be an unconditional put() per subscription per live minute,
  // which is what emptied the daily write quota.
  const wrote = JSON.stringify(all) !== before;
  if (wrote) await saveSubs(env, all);
  // The mark moves only now, with the messages stored: a failure before this
  // line leaves the comments to the next look.
  if (look) await alertsFinish(env, look, now);

  // The message has to be stored before the push goes out: the service worker
  // wakes and immediately asks for it.
  let dropped = false;
  for (const id of sending) {
    const out = await sendPush(all[id].subscription.endpoint, env);
    if (out.state === 'gone') {
      delete all[id];
      dropped = true;
    }
  }
  if (dropped) await saveSubs(env, all);

  return { live: live.length, subs: ids.length, wrote, results, swings, lock, recap, gridiron, alerts };
}

/* ------------------------------------------------- gridiron trigger */

const GRIDIRON_STATUS_KEY = 'gridiron:status';

// Dispatch gridiron's build when this minute is one of its moments. Returns
// null on every other minute, having touched neither KV nor the network. A
// dispatch writes one status for /health (at most ~50 a game day, against
// the free plan's 1,000 writes). Never throws: a GitHub failure must not cost
// anyone a bet alert, and the next moment simply tries again.
async function gridironTick(env, games, now) {
  const g = gridironConfig(env);
  if (!g.cfg) return null;
  const why = gridironDue(now, games);
  if (!why) return null;
  let status;
  try {
    const { url, init } = dispatchRequest(g.cfg);
    const res = await fetch(url, init);
    status = dispatchOutcome(res.status, res.ok ? '' : await res.text());
  } catch (err) {
    status = { outcome: 'failed', detail: String(err.message || err).slice(0, 300) };
  }
  status = { ...status, why, at: new Date(now).toISOString() };
  if (status.outcome !== 'sent') console.log('gridiron dispatch failed', status.detail);
  if (env.GZ) {
    try { await env.GZ.put(GRIDIRON_STATUS_KEY, JSON.stringify(status)); }
    catch (err) { console.log('could not record gridiron status', String(err)); }
  }
  return status;
}

async function gridironHealth(env) {
  const g = gridironConfig(env);
  const last = env.GZ ? await read(env, GRIDIRON_STATUS_KEY) : null;
  if (g.off) return { on: false, off: true, last };
  if (!g.cfg) return { on: false, invalid: g.invalid, last };
  return {
    on: true, workflow: g.cfg.spec, tz: GRIDIRON_TZ,
    slots: GRIDIRON_SLOTS.map((s) => `${s.day} ${s.at}`), gamedayEveryMin: GAMEDAY_EVERY_MIN, last,
  };
}

/* ------------------------------------------------- gridiron alerts */

const ALERTS_MARK_KEY = 'gridiron-alerts:mark';

// One GitHub read, with the token when there is one; a token GitHub refuses
// for reading falls back to an anonymous read (the issue is public).
async function ghRead(build, token) {
  let res = await fetch(...Object.values(build(token)));
  if (token && [401, 403, 404].includes(res.status)) res = await fetch(...Object.values(build('')));
  if (!res.ok) {
    const hint = readOutcome(res.status);
    throw new Error(`GitHub HTTP ${res.status}${hint ? ` (${hint})` : ''}`);
  }
  return res.json();
}

// Read the ledger. null when the feature is off or this is not a look
// minute. Never throws: a GitHub failure is recorded and moves nothing.
async function alertsLook(env, now) {
  const a = alertsConfig(env);
  if (!a.cfg || !env.GZ || !alertsSlot(now)) return null;
  const mark = await read(env, ALERTS_MARK_KEY);
  try {
    const issue = pickIssue(await ghRead((t) => issuesRequest(a.cfg, t), a.cfg.token));
    if (issue == null) return { mark, issue: null, comments: [], error: 'no open "Gridiron alerts" issue by github-actions[bot]' };
    // The very first look is a baseline: the history is not replayed.
    if (!mark?.since) return { mark, issue, comments: [], baseline: true };
    const from = mark.issue === issue ? mark : { lastId: 0, floorAt: mark.since };
    const rows = [];
    for (let page = 1; page <= ALERT_PAGES; page++) {
      const got = await ghRead((t) => commentsRequest(a.cfg, issue, from.since || from.floorAt, page, t), a.cfg.token);
      if (!Array.isArray(got)) throw new Error('comments: not a list');
      rows.push(...got);
      if (got.length < 100) break;
    }
    return { mark, issue, comments: newComments(rows, from) };
  } catch (err) {
    console.log('gridiron alerts read failed', String(err));
    return { mark, issue: null, comments: [], error: String(err.message || err).slice(0, 300) };
  }
}

function alertsSummary(look) {
  if (look.error) return { outcome: 'failed', detail: look.error };
  if (look.baseline) return { outcome: 'baseline', issue: look.issue };
  return { outcome: 'read', issue: look.issue, new: look.comments.length };
}

// Write the mark when it moved, or when the outcome changed (so a long outage
// costs one write, not one a look).
async function alertsFinish(env, look, now) {
  const prev = look.mark || null;
  let mark;
  if (look.error) {
    if (prev?.lastError === look.error) return;
    mark = { ...(prev || {}), lastError: look.error, lastErrorAt: new Date(now).toISOString() };
  } else {
    mark = { ...nextMark(prev, look.issue, look.comments, now), lastError: null };
    if (look.comments.length) mark.lastPushAt = new Date(now).toISOString();
    else if (prev?.lastPushAt) mark.lastPushAt = prev.lastPushAt;
    if (prev && JSON.stringify(prev) === JSON.stringify(mark)) return;
  }
  try { await env.GZ.put(ALERTS_MARK_KEY, JSON.stringify(mark)); }
  catch (err) { console.log('could not record gridiron alerts mark', String(err)); }
}

async function alertsHealth(env) {
  const a = alertsConfig(env);
  const mark = env.GZ ? await read(env, ALERTS_MARK_KEY) : null;
  if (a.off) return { on: false, off: true, mark };
  if (!a.cfg) return { on: false, invalid: a.invalid, mark };
  return { on: true, repo: a.cfg.spec, everyMin: ALERTS_EVERY_MIN, token: !!a.cfg.token, mark };
}

// Bet legs and matchup swings: everything that needs a game in progress.
async function liveTick(env, all, ids, games, live, week, now, sending, results, swings) {
  const stats = {};
  const eventOf = {};
  const box = {};       // event id -> 'live' | 'final', only for a box score read this tick
  const byId = Object.fromEntries(games.map((g) => [g.id, g]));
  const world = { stats, eventOf, box, byId, games };
  // Free plan allows 50 subrequests per invocation; a full slate is 16.
  for (const g of [...live, ...finalsDue(Object.values(all), world)].slice(0, 20)) {
    try {
      const summary = await fetchJSON(`${ESPN}/summary?event=${g.id}`);
      core.requireReplayBox(g, summary);
      const flat = core.statsFromSummary(summary, g.id);
      for (const [id, v] of Object.entries(flat)) {
        stats[id] = v.cats;
        eventOf[id] = g.id;
      }
      box[g.id] = g.state === 'post' ? 'final' : 'live';
    } catch (err) {
      // One bad game must not cost everyone their alerts.
      console.log('summary failed', g.id, String(err));
    }
  }

  for (const id of ids) {
    try {
      const out = evaluate(all[id], world);
      results.push(out);
      if (out.push) sending.push(id);
    } catch (err) {
      console.log('sub failed', id, String(err));
    }
  }

  // Matchup swing alerts. Their own try: a Sleeper outage must not cost
  // anyone the bet alerts decided above.
  try {
    for (const s of await swingTick(env, all, games, week, now, new Set(sending))) {
      swings.push(s);
      if (s.push && !sending.includes(s.id)) sending.push(s.id);
    }
  } catch (err) {
    console.log('swing failed', String(err));
    swings.push({ error: String(err) });
  }
}

/* --------------------------------------------------------- matchup swing */

const pctOf = (x) => Math.round(x * 1000) / 10;

// Only what the Worker needs to find one Sleeper matchup. League ids are
// digits; roster ids small integers. Anything else is refused, not stored.
function matchupRef(m) {
  if (!m || typeof m !== 'object') return null;
  const leagueId = String(m.leagueId ?? '');
  const rosterId = Number(m.rosterId);
  if (!/^\d{6,24}$/.test(leagueId) || !Number.isInteger(rosterId) || rosterId < 1) return null;
  return { leagueId, rosterId };
}

// The fantasy week the scoreboard is showing - the week whose games are live,
// which is the one a swing is about. Sleeper's own state.week is the
// transaction week and has already rolled over by Tuesday.
//
// Regular season only. ESPN numbers the postseason from 1 again, and Sleeper's
// /matchups/<n> counts the league's own weeks, so wild-card weekend read as
// "week 1" fetched September's lineups and warned about them.
function weekOf(sb) {
  const week = Number(sb?.week?.number);
  const season = Number(sb?.season?.year);
  return Number.isInteger(week) && Number.isInteger(season) && Number(sb?.season?.type) === 2
    ? { week, season, type: 'regular' } : null;
}
const NO_WEEK = 'no regular-season week on the scoreboard';

// ESPN says outright that this is the pre-, post- or off-season. Not the same
// as a scoreboard whose week cannot be read, which is a failed lineup check.
const outOfSeason = (sb) => [1, 3, 4].includes(Number(sb?.season?.type));

// Projections move slowly (inactives land about 90 minutes before kickoff),
// so they are refetched at most every ten minutes - the page's cadence - and
// only the tracked starters' rows are kept, in one KV record. That is at most
// six writes an hour, and only while games are live.
const PROJ_KEY = 'wp:proj';
const PROJ_MAX_AGE = 10 * 60 * 1000;

async function projectionsFor(env, wk, wanted, now, { allowWrite = true } = {}) {
  const key = `${wk.season}:${wk.type}:${wk.week}`;
  const cached = await read(env, PROJ_KEY);
  const fresh = !!cached && cached.key === key && now - cached.at < PROJ_MAX_AGE;
  // A starter swapped in since the last fetch is missing from the cache, so
  // fetch again for him. One already known to have no row stays in `none`
  // until the cache expires, so a starter Sleeper does not project cannot turn
  // this into a 236 KB fetch every minute.
  const known = new Set([...Object.keys(cached?.rows || {}), ...(cached?.none || [])]);
  if (fresh && [...wanted].every((pid) => known.has(pid))) return cached.rows;

  const list = await fetchJSON(projectionsURL(wk));
  const want = new Set([...wanted, ...(fresh ? Object.keys(cached.rows) : [])]);
  const rows = slimProjections(list, want);
  if (allowWrite) {
    const none = [...want].filter((pid) => !rows[pid]);
    await env.GZ.put(PROJ_KEY, JSON.stringify({ key, at: now, rows, none }));
  }
  return rows;
}

// One week of Sleeper projections - the same endpoint the page uses, and the
// only one carrying each player's live injury_status.
function projectionsURL(wk) {
  const qs = new URLSearchParams({ season_type: wk.type });
  for (const pos of ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']) qs.append('position[]', pos);
  return `${SLEEPER_PROJ}/${wk.season}/${wk.week}?${qs}`;
}

// Every starter id a matchup pair names, empty slots excluded.
const startersOf = (...ms) => ms.flatMap((m) => (m?.starters || []).map(String))
  .filter((pid) => pid && pid !== '0');

// What one league's matchup needs this tick: the live totals, every tick, and
// the league's scoring settings once a week - kept on the subscription record,
// so that is one write a week, not one a minute.
async function leagueWeek(rec, wk, cache) {
  const { leagueId } = rec.matchup;
  if (!cache.has(leagueId)) {
    cache.set(leagueId, fetchJSON(`${SLEEPER_API}/league/${leagueId}/matchups/${wk.week}`));
  }
  const list = await cache.get(leagueId);
  const scoringKey = `${wk.season}:${wk.type}:${wk.week}`;
  if (rec.matchup.scoringKey !== scoringKey || !rec.matchup.scoring) {
    const league = await fetchJSON(`${SLEEPER_API}/league/${leagueId}`);
    rec.matchup = {
      ...rec.matchup, scoring: league?.scoring_settings || {}, slots: slotLabels(league?.roster_positions),
      irAllow: reserveAllowed(league?.settings), scoringKey,
    };
  }
  return pairFor(list, rec.matchup.rosterId);
}

// At most this many leagues a tick, so the run stays inside the free plan's
// 50 subrequests: 1 scoreboard + up to 20 summaries + 2 per league + 1
// projections for the swing, and in a due lineup-lock window 1 per league +
// 1 projections more, plus - only for a lineup with a hole to fix - 1 rosters
// per league (the league itself is the swing's weekly copy, already fetched
// when a game is live) - 43 at the worst, before the pushes themselves.
const MAX_LEAGUES = 5;

async function swingTick(env, all, games, wk, now, betPushes = new Set()) {
  const linked = Object.entries(all).filter(([, rec]) => rec.matchup);
  if (!linked.length) return [];
  const sw = swingConfig(env);
  if (!sw.cfg) return [{ off: sw.invalid }];
  if (!wk) return [{ skipped: NO_WEEK }];

  const leagues = [...new Set(linked.map(([, r]) => r.matchup.leagueId))].slice(0, MAX_LEAGUES);
  const cache = new Map();
  const pairs = [];
  for (const [id, rec] of linked) {
    if (!leagues.includes(rec.matchup.leagueId)) continue;
    try {
      pairs.push({ id, rec, ...(await leagueWeek(rec, wk, cache)) });
    } catch (err) {
      pairs.push({ id, rec, error: String(err) });
    }
  }

  const ready = pairs.filter((x) => !x.error);
  const wanted = new Set(ready.flatMap((x) => startersOf(x.mine, x.theirs)));
  const rows = wanted.size ? await projectionsFor(env, wk, wanted, now) : {};

  const out = [];
  for (const x of pairs) {
    if (x.error) { out.push({ id: x.id, error: x.error }); continue; }
    const fc = buildForecast({
      mine: x.mine, theirs: x.theirs, scoring: x.rec.matchup.scoring, rows, games,
    });
    if (fc.reason) { out.push({ id: x.id, reason: fc.reason }); continue; }
    const d = decideSwing({ p: fc.result.p, phase: fc.phase, week: `${wk.season}:${wk.type}:${wk.week}` },
      x.rec.swing, sw.cfg, now);
    // `next` is the stored object itself when nothing changed, so a quiet
    // minute leaves the record - and the KV write decision in tick() - alone.
    if (d.next !== x.rec.swing) x.rec.swing = d.next;
    if (d.push) {
      const msg = swingMessage({ p: fc.result.p, from: d.from, reason: d.reason }, sw.cfg);
      // One push a tick per device. If a bet leg also moved this minute, the
      // swing rides along in the same notification instead of replacing it.
      x.rec.pending = betPushes.has(x.id) && x.rec.pending
        ? { ...x.rec.pending, body: `${x.rec.pending.body} - ${msg.title}` }
        : msg;
    }
    out.push({ id: x.id, push: d.push, reason: d.reason, p: fc.result.p, phase: fc.phase });
  }
  return out;
}

/* -------------------------------------------------------- weekly recap */

// One push per opted-in device per booked week: "Week 13 recap: you beat X
// 120.40-98.20. Top score: Y." Tapping it opens the page's Recap view on that
// week. Which week, and when to look, are js/recapweek.js, shared with the
// page.
//
// Cost, on a look (every RECAP_EVERY_MIN minutes, Tuesday and Wednesday
// only): the one KV read every tick already makes, then one Sleeper fetch per
// opted-in league (the league, for last_scored_leg). Only a league with a
// newly booked week costs three more (matchups, rosters, users), once. A
// device is marked sent only when its message was built, so a failed fetch is
// retried at the next look and never announces a week it could not read.
async function recapTick(all, betPushes = new Set()) {
  const opted = Object.entries(all).filter(([, rec]) => rec.matchup && rec.recap?.on);
  if (!opted.length) return [];
  const leagues = [...new Set(opted.map(([, r]) => r.matchup.leagueId))].slice(0, MAX_LEAGUES);
  const booked = new Map();
  for (const lid of leagues) {
    try { booked.set(lid, bookedWeek(await fetchJSON(`${SLEEPER_API}/league/${lid}`))); }
    catch (err) { booked.set(lid, { error: String(err) }); }
  }
  const weekData = new Map();     // `${league}:${week}` -> Promise<{ matchups, names }>
  const dataFor = (lid, week) => {
    const key = `${lid}:${week}`;
    if (!weekData.has(key)) {
      weekData.set(key, (async () => {
        const [matchups, rosters, users] = await Promise.all([
          fetchJSON(`${SLEEPER_API}/league/${lid}/matchups/${week}`),
          fetchJSON(`${SLEEPER_API}/league/${lid}/rosters`),
          fetchJSON(`${SLEEPER_API}/league/${lid}/users`),
        ]);
        if (!Array.isArray(matchups) || !matchups.length) throw new Error(`no matchups for week ${week}`);
        const byUser = new Map((users || []).map((u) => [u.user_id, u]));
        const names = {};
        for (const r of rosters || []) {
          const u = byUser.get(r.owner_id);
          names[r.roster_id] = r.metadata?.team_name || u?.metadata?.team_name || u?.display_name || `Roster ${r.roster_id}`;
        }
        return { matchups, names };
      })());
    }
    return weekData.get(key);
  };

  const out = [];
  for (const [id, rec] of opted) {
    const lid = rec.matchup.leagueId;
    if (!booked.has(lid)) continue;
    const b = booked.get(lid);
    if (typeof b !== 'number') { out.push({ id, error: b.error }); continue; }
    const week = recapDue({ on: true, booked: b, sent: rec.recap.sent });
    if (!week) { out.push({ id, push: false, booked: b }); continue; }
    try {
      const { matchups, names } = await dataFor(lid, week);
      const msg = recapMessage({ week, matchups, myRosterId: rec.matchup.rosterId, names });
      rec.pending = betPushes.has(id) && rec.pending
        ? { ...rec.pending, body: `${rec.pending.body} - ${msg.title}` }
        : msg;
      rec.recap = { ...rec.recap, sent: week };
      out.push({ id, push: true, week });
    } catch (err) {
      out.push({ id, error: String(err) });
    }
  }
  return out;
}

/* ------------------------------------------------------ lineup lock */

const LOCK_STATUS_KEY = 'lock:status';
const SCOREBOARD_FAIL_KEY = 'lock:scoreboard-failure';

// One reminder per device per kickoff window. A device is marked done for a
// window only once its check SUCCEEDED - pushed or clean. A failure marks
// nothing, so the next minute tries again, and pushes nothing, so a lineup
// that could not be read is never reported as fine.
//
// Cost: the check fetches each linked league's matchups (one subrequest per
// league, at most MAX_LEAGUES) and the week's projections once - FRESH, not
// the swing alert's ten-minute cache, because an inactive tag that landed five
// minutes ago is the whole point - and the league's rosters (once per league),
// for the IR slot (irCheck()) and the best fix. A lineup with a hole to fix,
// or a player in the IR slot, also costs the league itself, unless the swing
// alert already keeps this week's copy - see leagueRules(). Once every
// device is done the rest of the window costs one KV read a minute and no
// fetches.
async function lockTick(env, all, games, wk, win, now, betPushes = new Set()) {
  const due = Object.entries(all).filter(([, rec]) => rec.matchup && rec.lock?.window !== win.key);
  if (!due.length) return { window: win.key, skipped: 'every linked device already checked' };
  if (!wk) {
    return {
      window: win.key,
      status: { window: win.key, outcome: 'failed', detail: NO_WEEK },
    };
  }

  const leagues = [...new Set(due.map(([, r]) => r.matchup.leagueId))].slice(0, MAX_LEAGUES);
  const lists = new Map();
  for (const leagueId of leagues) {
    try {
      lists.set(leagueId, await fetchJSON(`${SLEEPER_API}/league/${leagueId}/matchups/${wk.week}`));
    } catch (err) {
      lists.set(leagueId, err);
    }
  }

  const mineOf = new Map();
  for (const [id, rec] of due) {
    const list = lists.get(rec.matchup.leagueId);
    if (!list) { mineOf.set(id, new Error('league over the per-tick cap; next minute')); continue; }
    if (list instanceof Error) { mineOf.set(id, list); continue; }
    try {
      const { mine } = pairFor(list, rec.matchup.rosterId);
      mineOf.set(id, mine || new Error('your roster is not in this week\'s matchups'));
    } catch (err) {
      mineOf.set(id, err);
    }
  }

  // The rosters, once per league: who is in my IR slot, and (for the best
  // fix) who is owned. Kept settled - an Error stands in for a failed fetch -
  // so a failure here costs the IR check and the fix, never the reminder.
  const rosterLists = new Map();
  for (const leagueId of leagues) {
    try {
      rosterLists.set(leagueId, await fetchJSON(`${SLEEPER_API}/league/${leagueId}/rosters`));
    } catch (err) {
      rosterLists.set(leagueId, err);
    }
  }
  const reserveOf = new Map();
  for (const [id, rec] of due) {
    try {
      reserveOf.set(id, myReserve(rosterLists.get(rec.matchup.leagueId), rec.matchup.rosterId));
    } catch (err) {
      reserveOf.set(id, err);
    }
  }

  const wanted = new Set();
  for (const m of mineOf.values()) {
    if (!(m instanceof Error)) for (const pid of m.starters || []) wanted.add(String(pid));
  }
  for (const r of reserveOf.values()) if (Array.isArray(r)) for (const pid of r) wanted.add(pid);

  let rows = null;
  let projList = null;
  let projErr = null;
  if (wanted.size) {
    try {
      projList = await fetchJSON(projectionsURL(wk));
      rows = lineupRows(projList, wanted);
    } catch (err) {
      projErr = err;
    }
  }

  // The best fix needs the whole league's rosters, fetched once per league
  // and only for a lineup that has a hole to fix.
  const fixCtx = {
    wk, games, list: projList, pool: null, rosters: new Map([...rosterLists].map(([k, v]) => [k, Promise.resolve(v)])),
    leagues: new Map(),
  };

  const subs = [];
  for (const [id, rec] of due) {
    const mine = mineOf.get(id);
    const fail = mine instanceof Error ? mine : projErr;
    if (fail) { subs.push({ id, error: String(fail.message || fail) }); continue; }
    const { issues, checked } = checkLineup({ starters: mine.starters || [], rows: rows || {}, games, window: win });
    // A fix that cannot be worked out costs the reminder nothing: it goes
    // without one, and the reason reaches /health.
    const fix = hasFixable(issues) ? await lineupFix(rec, mine, issues, fixCtx) : null;
    // So does an IR check that cannot run: /health names it.
    const ir = await irCheck(rec, reserveOf.get(id), rows || {}, games, wk, fixCtx.leagues);
    const msg = lockMessage(issues, (win.start - now) / 60000, fix?.text || '', ir.traps);
    rec.lock = { window: win.key, at: now, issues: issues.length + ir.traps.length };
    if (msg) {
      // One push a tick per device: anything already queued this minute
      // carries the reminder along instead of being replaced by it.
      rec.pending = betPushes.has(id) && rec.pending
        ? { ...rec.pending, body: `${rec.pending.body} - ${msg.title}: ${msg.body}` }
        : msg;
    }
    subs.push({
      id, push: !!msg, issues: issues.length, checked, ...(fix ? { fix: fix.note } : {}),
      ...(ir.traps.length ? { irTraps: ir.traps.length } : {}), ...(ir.note ? { ir: ir.note } : {}),
    });
  }

  const failed = subs.filter((s) => s.error);
  const pushed = subs.filter((s) => s.push).length;
  const fixNotes = [...new Set(subs.filter((s) => s.fix).map((s) => s.fix))];
  const irNotes = [...new Set(subs.filter((s) => s.ir).map((s) => s.ir))];
  const status = {
    ...(failed.length
      ? { window: win.key, outcome: 'failed', detail: [...new Set(failed.map((s) => s.error))].join('; ').slice(0, 300) }
      : { window: win.key, outcome: pushed ? 'sent' : 'clean', devices: subs.length, pushed }),
    // Kept on a mixed outcome too: one device failing must not hide why
    // another's reminder went without a fix.
    ...(fixNotes.length ? { fix: fixNotes.join('; ').slice(0, 300) } : {}),
    ...(irNotes.length ? { ir: irNotes.join('; ').slice(0, 300) } : {}),
  };
  return { window: win.key, subs, status };
}

// My roster's IR slot, from /league/<id>/rosters: a list of ids, [] for an
// empty slot. Throws on a list it cannot read, or a roster not in it - never
// read as "nobody in the slot".
function myReserve(rosterList, rosterId) {
  if (rosterList instanceof Error) throw rosterList;
  const { mine } = leagueRosters(rosterList, rosterId);
  return (mine.reserve || []).map(String).filter((pid) => pid && pid !== '0');
}

// The IR-slot check for one lineup: { traps, note }. `reserve` is
// myReserve()'s result or the Error it threw. The league is fetched only
// when someone is in the slot. `note` is what /health shows when the check
// could not run ("not checked: <why>"); the reminder still goes on what was
// checked, because a missing roster list must not cost the lineup reminder.
async function irCheck(rec, reserve, rows, games, wk, leagues) {
  try {
    if (reserve instanceof Error) throw reserve;
    if (!Array.isArray(reserve)) throw new Error('no roster read');
    if (!reserve.length) return { traps: [], note: '' };
    const { irAllow } = await leagueRules(rec, wk, leagues);
    return { traps: irTraps({ reserve, rows, allowed: irAllow, games }), note: '' };
  } catch (err) {
    return { traps: [], note: `not checked: ${String(err.message || err).slice(0, 200)}` };
  }
}

// The league's slot labels and scoring rules for this week. The swing alert
// keeps a weekly copy on the record (leagueWeek); reuse it when it is this
// week's and carries the slots, else fetch the league once and keep it there
// the same way. `rec` may be a scratch copy (the test route). `leagues` is
// the tick's per-league fetch cache, so several devices in one league cost
// one league fetch between them, not one each.
async function leagueRules(rec, wk, leagues) {
  const scoringKey = `${wk.season}:${wk.type}:${wk.week}`;
  const m = rec.matchup;
  if (m.scoringKey === scoringKey && m.scoring && Array.isArray(m.slots) && 'irAllow' in m) {
    return { scoring: m.scoring, slots: m.slots, irAllow: m.irAllow };
  }
  if (!leagues.has(m.leagueId)) leagues.set(m.leagueId, fetchJSON(`${SLEEPER_API}/league/${m.leagueId}`));
  const league = await leagues.get(m.leagueId);
  rec.matchup = {
    ...m, scoring: league?.scoring_settings || {}, slots: slotLabels(league?.roster_positions),
    irAllow: reserveAllowed(league?.settings), scoringKey,
  };
  return { scoring: rec.matchup.scoring, slots: rec.matchup.slots, irAllow: rec.matchup.irAllow };
}

// The best fix for one lineup, as { text, note, fixes }. `note` is what
// /health shows: "suggested", "none helps", or "not checked: <why>" - never
// a fix that could not be checked.
async function lineupFix(rec, mine, issues, ctx) {
  try {
    if (!ctx.list) throw new Error('no projections');
    ctx.pool ||= projectionPool(ctx.list);
    const { leagueId, rosterId } = rec.matchup;
    if (!ctx.rosters.has(leagueId)) {
      ctx.rosters.set(leagueId, fetchJSON(`${SLEEPER_API}/league/${leagueId}/rosters`));
    }
    const rosterList = await ctx.rosters.get(leagueId);
    if (rosterList instanceof Error) throw rosterList;
    const { scoring, slots } = await leagueRules(rec, ctx.wk, ctx.leagues);
    const { fixes, reason } = bestFixes({
      issues, starters: (mine.starters || []).map(String), slots, scoring,
      pool: ctx.pool, rosters: leagueRosters(rosterList, rosterId), games: ctx.games,
    });
    if (reason) return { text: '', note: `not checked: ${reason}`, fixes: [] };
    return { text: fixText(fixes), note: fixes.length ? 'suggested' : 'none helps', fixes };
  } catch (err) {
    return { text: '', note: `not checked: ${String(err.message || err).slice(0, 200)}`, fixes: [] };
  }
}

// The last lock check's outcome, for /health. Written only when it differs
// from what is stored (ignoring the time), so a failure that repeats every
// minute for an hour is one write.
async function noteLockStatus(env, status, now) {
  const stored = await read(env, LOCK_STATUS_KEY);
  const { since, ...prev } = stored || {};
  if (JSON.stringify(prev) === JSON.stringify(status)) return;
  await env.GZ.put(LOCK_STATUS_KEY, JSON.stringify({ ...status, since: new Date(now).toISOString() }));
}

// A scoreboard that would not load, for /health. Kept until a different
// failure replaces it - it is history with a time on it, not current state.
async function noteScoreboardFailure(env, err, now) {
  if (!env.GZ) return;
  try {
    const error = String(err?.message || err).slice(0, 300);
    const stored = await read(env, SCOREBOARD_FAIL_KEY);
    if (stored?.error === error) return;
    await env.GZ.put(SCOREBOARD_FAIL_KEY, JSON.stringify({ error, at: new Date(now).toISOString() }));
  } catch (e) {
    console.log('could not record scoreboard failure', String(e));
  }
}

// The lineup check for the test route: every starter whose game has not
// kicked off, now. It reads, never writes: no window is marked reminded.
// A failure says so in the notification instead of reading as clean.
async function testLineup(env, rec) {
  try {
    const sb = await fetchJSON(`${ESPN}/scoreboard`);
    const wk = weekOf(sb);
    if (!wk) return { linked: true, text: `check skipped, ${NO_WEEK}.` };
    const games = normalizeGames(sb);
    const list = await fetchJSON(`${SLEEPER_API}/league/${rec.matchup.leagueId}/matchups/${wk.week}`);
    const { mine } = pairFor(list, rec.matchup.rosterId);
    if (!mine) return { linked: true, text: 'check failed, your roster is not in this week\'s matchups.' };
    let rosterList;
    try {
      rosterList = await fetchJSON(`${SLEEPER_API}/league/${rec.matchup.leagueId}/rosters`);
    } catch (err) {
      rosterList = err;
    }
    let reserve;
    try { reserve = myReserve(rosterList, rec.matchup.rosterId); } catch (err) { reserve = err; }
    const projList = await fetchJSON(projectionsURL(wk));
    const rows = lineupRows(projList, new Set([
      ...(mine.starters || []).map(String), ...(Array.isArray(reserve) ? reserve : []),
    ]));
    const { issues, checked } = checkLineup({ starters: mine.starters || [], rows, games, window: null });
    const scratch = { ...rec, matchup: { ...rec.matchup } };
    const ir = await irCheck(scratch, reserve, rows, games, wk, new Map());
    const next = nextWindow(kickoffWindows(games), Date.now());
    // The same fix the cron would suggest, worked out on a scratch copy so the
    // test never writes the league's rules onto the stored record.
    const fix = hasFixable(issues)
      ? await lineupFix(scratch, mine, issues, {
        wk, games, list: projList, pool: null, leagues: new Map(),
        rosters: new Map([[rec.matchup.leagueId, Promise.resolve(rosterList)]]),
      })
      : null;
    const msg = lockMessage(issues, null, fix?.text || '', ir.traps);
    return {
      linked: true,
      week: wk.week,
      nextWindow: next?.key || null,
      checked,
      issues: issues.map(({ name, kind, tag }) => ({ name, kind, tag })),
      ...(fix ? { fix: fix.note, fixes: fix.fixes } : {}),
      irTraps: ir.traps.map(({ name, kind, tag, locked }) => ({ name, kind, tag, locked })),
      ...(ir.note ? { ir: ir.note } : {}),
      text: (msg
        ? `${msg.title}. ${msg.body}${fix && !fix.fixes.length ? ` (No fix: ${fix.note}.)` : ''}`
        : `nothing to fix (${checked} unlocked starters checked).`)
        + (ir.note ? ` (IR slot ${ir.note}.)` : ''),
    };
  } catch (err) {
    return { linked: true, text: `check failed, ${String(err.message || err)}.` };
  }
}

// The forecast for the test route: the cron's chain, on demand, whatever the
// scoreboard says. It works on a copy of the record and never writes the
// projections cache, so pressing the button cannot move the swing baseline.
async function testForecast(env, rec) {
  try {
    const sb = await fetchJSON(`${ESPN}/scoreboard`);
    const wk = weekOf(sb);
    if (!wk) return { linked: true, reason: NO_WEEK };
    const scratch = { ...rec, matchup: { ...rec.matchup } };
    const { mine, theirs } = await leagueWeek(scratch, wk, new Map());
    const rows = await projectionsFor(env, wk, new Set(startersOf(mine, theirs)), Date.now(),
      { allowWrite: false });
    const fc = buildForecast({
      mine, theirs, scoring: scratch.matchup.scoring, rows, games: normalizeGames(sb),
    });
    if (fc.reason) return { linked: true, week: wk.week, reason: fc.reason };
    return { linked: true, week: wk.week, phase: fc.phase, p: fc.result.p, text: fc.text };
  } catch (err) {
    return { linked: true, reason: `forecast failed: ${String(err.message || err)}` };
  }
}

// The game a leg is about: by event id, by the box score its player is in, or
// by his team.
function legGame(leg, world) {
  if (leg.eventId) {
    const game = world.byId[String(leg.eventId)];
    return game?.replayId ? world.byId[game.replayId] : game || null;
  }
  if (leg.athleteId) {
    const ev = world.eventOf[String(leg.athleteId)];
    if (ev) return world.byId[ev] || null;
  }
  const abbr = (leg.teamAbbr || leg.team || '').toUpperCase();
  if (!abbr) return null;
  // A game moved within the week can be a second event: follow that one.
  const his = world.games.filter((g) => g.home.abbr === abbr || g.away.abbr === abbr);
  return his.find((g) => !g.noResult) || his[0] || null;
}

// Finished games whose final box score some device's player leg still needs.
// Each is read once per device: evaluate() leaves `final:<event id>` beside
// the leg baselines, so a finished game costs one KV write, not a fetch every
// minute for the rest of the slate.
const finalMark = (id) => `final:${id}`;
function playerGames(rec, world) {
  return (rec.bets || []).filter((b) => !b.settled)
    .flatMap((b) => (b.legs || []).filter((l) => l.athleteId && !core.isGameMarket(l.market)))
    .map((l) => legGame(l, world)).filter(Boolean);
}
function finalsDue(recs, world) {
  const due = new Set();
  for (const rec of recs) {
    for (const g of playerGames(rec, world)) {
      if (g.state === 'post' && !g.noResult && !rec.lastSeen?.[finalMark(g.id)]) due.add(g);
    }
  }
  return [...due];
}

// Decides what this subscription should be told and moves its baseline on.
// Deliberately free of KV: every operation for the whole tick lives in tick(),
// so the per-day budget can be read off one function.
function evaluate(rec, world) {
  const ctx = {
    statsFor: (athleteId) => world.stats[String(athleteId)] || null,
    boxFor: (game) => world.box[game.id] || null,
    gameFor: (leg) => legGame(leg, world),
  };

  core.pinCalledOff(rec.bets, ctx);
  const { events, next } = core.diffLegs(rec.bets || [], ctx, rec.lastSeen || {});
  rec.lastSeen = next;
  for (const g of playerGames(rec, world)) if (world.box[g.id] === 'final') next[finalMark(g.id)] = 1;

  // The first run after subscribing only records where things stand.
  if (!rec.primed) {
    rec.primed = true;
    return { primed: true };
  }

  const worth = events.filter((e) => e.priority >= 1);
  if (!worth.length) return { events: events.length, sent: false };

  worth.sort((a, b) => b.priority - a.priority);
  const top = worth[0];
  const more = worth.length > 1 ? ` (+${worth.length - 1} more)` : '';

  rec.pending = {
    title: core.eventTitle(top),
    body: core.describeEvent(top) + more,
    tag: `gz-${top.betId}`,
  };
  return { push: true, body: rec.pending.body };
}

/* ------------------------------------------------------------------ espn */

async function fetchJSON(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// Only the fields the bet engine and the win probability read.
function normalizeGames(sb) {
  const out = [];
  for (const ev of sb?.events || []) {
    const comp = (ev.competitions || [])[0] || {};
    const cs = comp.competitors || [];
    const side = (ha) => {
      const t = cs.find((c) => c.homeAway === ha) || {};
      return { abbr: (t.team || {}).abbreviation || '??', score: Number(t.score) || 0 };
    };
    out.push({
      id: String(ev.id),
      state: (ev.status?.type || {}).state || 'pre',
      ...core.offStatus(ev.status),
      date: ev.date,
      // How much of each game is left, for the win probability.
      period: ev.status?.period ?? null,
      clock: ev.status?.displayClock ?? null,
      home: side('home'),
      away: side('away'),
    });
  }
  core.linkReplays(out);
  return out;
}

export { authHeaders, sendPush, SWING_DEFAULTS, swingConfig, zoneOf, decideSwing, swingMessage, sameTeam, teamGame, slimProjections, buildForecast, pairFor, LOCK_DEFAULT_LEAD_MIN, lockConfig, WINDOW_GAP_MIN, kickoffWindows, dueWindow, nextWindow, lineupRows, checkLineup, lockMessage, reserveAllowed, irTraps, irText, hasFixable, slotLabels, projectionPool, leagueRosters, bestFixes, fixText, GAME_MINUTES, CALENDAR_MAX_AGE_S, calendarParams, startersByGame, icsTime, escapeText, foldLine, buildICS, GRIDIRON_TZ, GRIDIRON_SLOTS, GAMEDAY_EVERY_MIN, GAMEDAY_OFFSET_MIN, GAMEDAY_LEAD_MIN, GAMEDAY_TAIL_MIN, gridironConfig, etParts, gridironDue, dispatchRequest, dispatchOutcome, ALERTS_EVERY_MIN, ALERTS_OFFSET_MIN, ALERT_BOT, ALERT_ISSUE_TITLE, ALERT_MARKER, ALERT_PAGES, LATE_MIN, alertsConfig, alertsSlot, issuesRequest, commentsRequest, pickIssue, newComments, alertTitles, alertCount, alertMessage, nextMark, readOutcome, signupCode, tick, weekOf, normalizeGames };
