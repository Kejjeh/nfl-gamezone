// ESPN data access. All endpoints are undocumented and carry no SLA, so every
// field read here is treated as optional.
import { ESPN_SITE, ESPN_CORE, SEASON, PLAYS_PAGE_SIZE, TTL, TEAM_ALIASES } from './config.js';
import { TEAMS } from './teams.js';
import * as store from './store.js';
import { state } from './state.js';
import { timeLimit } from './net.js';
import { offStatus, linkReplays, requireReplayBox } from './bets-core.js';

async function fetchJSON(url) {
  const res = await fetch(url, { cache: 'no-store', signal: timeLimit() });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

const idFromRef = (ref) => {
  if (!ref) return null;
  const m = String(ref).match(/\/(\d+)(?:\?|$)/);
  return m ? m[1] : null;
};

/* ---------- teams (id -> abbreviation) ---------- */

// Baked in, not fetched. ESPN's site.api /teams list endpoint is the single
// path tested that omits Access-Control-Allow-Origin, so fetching it from a
// browser fails outright. See js/teams.js.
export function loadTeams() {
  if (!state.teamsById.size) {
    for (const [id, abbr, short, accent] of TEAMS) {
      state.teamsById.set(id, { id, abbr, short, name: short, accent });
    }
  }
  return [...state.teamsById.values()];
}

export const teamAbbr = (id) => state.teamsById.get(String(id))?.abbr || null;

export const teamColor = (id) => state.teamsById.get(String(id))?.accent || null;

// Which game a team is in this week, or null on a bye. Sleeper and ESPN
// disagree on a handful of abbreviations (WSH/WAS, JAX/JAC, LV/LVR), so the
// alias table gets a second try before giving up.
export function sameTeam(a, b) {
  if (!a || !b) return false;
  const x = String(a).toUpperCase(), y = String(b).toUpperCase();
  return x === y || TEAM_ALIASES[x] === y || TEAM_ALIASES[y] === x;
}

export function gameForTeam(abbr, skip = () => false) {
  if (!abbr) return null;
  for (const g of state.games.values()) {
    if (!skip(g) && (sameTeam(g.home?.abbr, abbr) || sameTeam(g.away?.abbr, abbr))) return g;
  }
  return null;
}

// The game a team plays this week, for lineups. One called off before kickoff
// is no game; if it was moved and both are on the scoreboard, the new one is.
export const lineupGame = (abbr) => gameForTeam(abbr, (g) => g.calledOff);

export function colorForAbbr(abbr) {
  for (const t of state.teamsById.values()) if (t.abbr === abbr) return t.accent;
  return null;
}

/* ---------- scoreboard ---------- */

export async function fetchScoreboard({ week, seasonType = 2 } = {}) {
  let url = `${ESPN_SITE}/scoreboard`;
  if (week) url += `?dates=${SEASON}&seasontype=${seasonType}&week=${week}`;
  const d = await fetchJSON(url);

  const games = (d.events || []).map(normalizeGame).filter(Boolean);
  linkReplays(games);
  return {
    games, week: d.week?.number ?? week ?? null,
    seasonType: seasonTypeOf(d, !week) || (week ? seasonType : null),
  };
}

// The type goes with the number: ESPN counts the playoffs (3) from week 1 again.
// The board says it once and each game says it too, so one of them missing or
// behind does not turn a playoff round into September. On the live board, weeks
// 1 to 5 in January or February are playoff rounds, whatever the type says.
// 0: not known.
export function seasonTypeOf(d, live, now = Date.now()) {
  const events = d.events || [];
  const types = [d.season?.type, ...events.map((e) => e.season?.type)].map(Number).filter((t) => t > 0);
  const type = Math.max(0, ...types);
  if (type > 2 || !live) return type;
  const days = events.map((e) => Date.parse(e.date)).filter(Number.isFinite);
  const winter = (days.length ? days : [now]).every((t) => new Date(t).getUTCMonth() < 2);
  return winter && d.week?.number <= 5 ? 3 : type;
}

function normalizeGame(e) {
  try {
    const c = e.competitions?.[0];
    if (!c) return null;
    const comps = c.competitors || [];
    const side = (ha) => {
      const t = comps.find((x) => x.homeAway === ha) || {};
      return {
        id: String(t.team?.id ?? ''),
        abbr: t.team?.abbreviation || '??',
        name: t.team?.shortDisplayName || t.team?.displayName || '',
        logo: t.team?.logo || null,
        score: t.score != null ? Number(t.score) : 0,
        record: t.records?.[0]?.summary || null,
      };
    };
    const st = e.status || {};
    const sit = c.situation || null;

    return {
      id: String(e.id),
      shortName: e.shortName || '',
      date: e.date || null,
      state: st.type?.state || 'pre',          // pre | in | post
      detail: st.type?.shortDetail || st.type?.detail || '',
      ...offStatus(st),                        // noResult, calledOff
      completed: !!st.type?.completed,
      period: st.period ?? null,
      clock: st.displayClock || null,
      home: side('home'),
      away: side('away'),
      isRedZone: !!sit?.isRedZone,
      downDistance: sit?.downDistanceText || null,
      possessionText: sit?.possessionText || null,
      possessionTeamId: sit?.possession ? String(sit.possession) : null,
      lastPlayId: sit?.lastPlay?.id ? String(sit.lastPlay.id) : null,
      lastPlayText: sit?.lastPlay?.text || null,
      // The forecast for an outdoor game and whether the venue is indoors,
      // raw; weather.js reads them.
      weather: e.weather ? { displayValue: e.weather.displayValue ?? null, temperature: e.weather.temperature ?? null } : null,
      indoor: typeof c.venue?.indoor === 'boolean' ? c.venue.indoor : null,
      // The betting line ESPN shows before kickoff, raw; vegas.js reads it.
      odds: c.odds?.[0] ? { details: c.odds[0].details ?? null, overUnder: c.odds[0].overUnder ?? null } : null,
    };
  } catch (err) {
    console.warn('[espn] bad game payload', err);
    return null;
  }
}

/* ---------- play-by-play ---------- */

// Fetch the newest page of plays for one game. `sort=desc` is ignored by the
// API, so we page to the end instead. pageCount is cached per game and the
// response self-corrects it when a page rolls over.
export async function fetchPlaysTail(eventId) {
  const meta = state.playsMeta.get(eventId) || { pageCount: 1 };
  const base = `${ESPN_CORE}/events/${eventId}/competitions/${eventId}/plays?limit=${PLAYS_PAGE_SIZE}`;

  let d = await fetchJSON(`${base}&page=${meta.pageCount}`);
  let plays = (d.items || []).map((p) => normalizePlay(p, eventId)).filter(Boolean);

  // Page rolled over since the last poll — grab the new last page too.
  if (d.pageCount && d.pageCount !== meta.pageCount) {
    const d2 = await fetchJSON(`${base}&page=${d.pageCount}`);
    plays = plays.concat((d2.items || []).map((p) => normalizePlay(p, eventId)).filter(Boolean));
    d = d2;
  }

  state.playsMeta.set(eventId, { pageCount: d.pageCount || 1, count: d.count || plays.length });
  return plays;
}

// Every play of one game in a single request (~37 KB gzipped for a finished
// game). Used to backfill completed games when replaying a past week.
export async function fetchAllPlays(eventId) {
  const d = await fetchJSON(
    `${ESPN_CORE}/events/${eventId}/competitions/${eventId}/plays?limit=400`
  );
  state.playsMeta.set(eventId, { pageCount: 1, count: d.count || 0 });
  return (d.items || []).map((p) => normalizePlay(p, eventId)).filter(Boolean);
}

function normalizePlay(p, eventId) {
  try {
    if (!p?.id) return null;
    // Roles matter: a field goal play lists kicker, snapper and holder, and
    // only the kicker should be credited with the points.
    const parts = (p.participants || [])
      .map((x) => ({ id: idFromRef(x.athlete?.$ref), role: x.type || null }))
      .filter((x) => x.id);
    const athleteIds = parts.map((x) => x.id);

    const typeText = p.type?.text || '';
    const isTD = !!p.scoringPlay && (Number(p.scoreValue) >= 6 || /touchdown/i.test(typeText));

    return {
      id: String(p.id),
      eventId: String(eventId),
      seq: Number(p.sequenceNumber) || 0,
      text: p.text || p.alternativeText || '',
      shortText: p.shortText || p.shortAlternativeText || '',
      type: typeText,
      scoringPlay: !!p.scoringPlay,
      scoreValue: Number(p.scoreValue) || 0,
      isTD,
      isTurnover: !!p.isTurnover,
      isPenalty: !!p.isPenalty,
      period: p.period?.number ?? null,
      clock: p.clock?.displayValue || null,
      awayScore: Number(p.awayScore) || 0,
      homeScore: Number(p.homeScore) || 0,
      teamId: idFromRef(p.team?.$ref),
      athleteIds,
      participants: parts,
      // Field position, present on every play observed. Drives the red-zone
      // filter without needing the game-level situation flag.
      startYTE: p.start?.yardsToEndzone ?? null,
      endYTE: p.end?.yardsToEndzone ?? null,
      downDistance: p.start?.shortDownDistanceText || null,
      yards: Number(p.statYardage) || 0,
      // wallclock is when the play happened; fall back to modified, then now.
      ts: Date.parse(p.wallclock || p.modified || '') || Date.now(),
    };
  } catch (err) {
    console.warn('[espn] bad play payload', err);
    return null;
  }
}

/* ---------- box score ---------- */

// The game summary carries a full, already-parsed box score: passing, rushing,
// receiving, kicking and the rest, keyed by ESPN athlete id. ~19 KB gzipped.
export async function fetchSummary(eventId) {
  const d = await fetchJSON(`${ESPN_SITE}/summary?event=${eventId}`);
  requireReplayBox(state.games.get(String(eventId)), d);
  return normalizeBoxscore(d, eventId);
}

// Made field goals, by team, with their distances.
//
// The stat line gives only made/attempts, and fantasy scoring buckets makes by
// distance, so the distance has to come from somewhere else. It cannot come
// from the play feed: that is a rolling tail, so a field goal kicked before the
// page loaded is simply not there. `summary.scoringPlays` covers the whole game
// and its text carries the distance ("Brandon Aubrey 45 Yd Field Goal"), which
// makes it the only complete source in a payload already being fetched.
//
// athletesInvolved is empty on field-goal entries, so there is no athlete ID to
// key on and the kicker's name has to be read out of the text.
const FG_TEXT = /^(.+?)\s+(\d+)\s*Yd\s+Field\s+Goal/i;

function madeFieldGoals(d) {
  const byTeam = new Map();
  for (const p of d?.scoringPlays || []) {
    if ((p.type?.abbreviation || '') !== 'FG') continue;
    const m = FG_TEXT.exec(p.text || '');
    if (!m) continue;
    const tid = String(p.team?.id ?? '');
    if (!byTeam.has(tid)) byTeam.set(tid, []);
    byTeam.get(tid).push({ name: m[1].trim(), distance: Number(m[2]) });
  }
  return byTeam;
}

// Team-defence counts for fantasy scoring.
//
// No single part of the payload has these, and for every count the obvious
// source is wrong. Measured against Sleeper's own weekly numbers on 64
// team-sides (weeks 8, 11 and 12), with the touchdown vocabulary surveyed
// across all of weeks 1-12. `tools/defence-audit.mjs` re-runs that measurement
// live; `tools/defence-test.mjs` freezes it.
//
//   Sacks        the OPPONENT's team-stat `sacksYardsLost`, whose first number
//                is the count ("3-37" -> 3). Summing the `defensive` group's
//                per-player `sacks` disagreed on 4 of 64 team-sides: T.J.
//                Watt's week-12 strip-sack leaves his own row reading 0 while
//                Denver's team line reads 3-37, which is what Sleeper credits.
//                The team line is also already whole where player rows carry
//                halves.
//   Fumble rec.  the OPPONENT's team-stat `fumblesLost`. Summing the team's own
//                players' `fumblesRecovered` disagreed on 3 of 10 team-sides
//                (GB 2 vs 1, TEN 3 vs 1, DAL 3 vs 1) because that field counts
//                a player falling on his own team's fumble, which is not a
//                takeaway and scores nothing. This source is STILL WRONG in the
//                other direction - see the open gaps below.
//   Defensive TD the INTERSECTION of two sources, because each is blind to
//                something the other sees, and neither is usable alone:
//                  - the scoring play's own type text says what KIND of
//                    touchdown it was. Only the three types in DEF_TD_TEXT are
//                    defensive; a kickoff, punt or blocked-punt return is
//                    special teams, which Sleeper scores as `st_td` /
//                    `def_st_td` and not as `def_td`.
//                  - the `defensive` group's per-player `defensiveTouchdowns`
//                    says a DEFENDER scored it. In week 8 Dallas recovered its
//                    own fumble in the end zone through a tight end, which ESPN
//                    types `Fumble Return Touchdown` - a text match counts it
//                    and Sleeper gives the defence nothing. This column reads 0
//                    there.
//                So the count is `min(text, column)`: the text vetoes a special
//                -teams return, the column vetoes an offensive recovery, and
//                each direction is independently evidenced. Do NOT use the
//                TEAM-level `defensiveTouchdowns` (LV reads 2 having scored
//                none, a kickoff return landing in it), and do not sum the
//                `interceptions` group's `interceptionTouchdowns` as well - a
//                pick-six appears in both groups and doing so double-counts it
//                (JAX read 26 against Sleeper's 20).
//                An earlier version subtracted special-teams returns from the
//                column instead. That is not a 1:1 pairing and it over
//                -subtracts: of the 7 return touchdowns in weeks 1-12, 3 were
//                scored by a pure returner who is in no defensive group at all
//                (MIN wk3, BAL wk11, NYG wk12), so the column never counted
//                them. A team with such a return AND a genuine defensive
//                touchdown in one game would have had the real one cancelled.
//   Safeties     `scoringPlays`, the same place field-goal distances come from.
//                They are in no stat group at all.
//   Points all.  the opponent's score, less 6 per defensive touchdown and 2 per
//                safety, and nothing else. The conversion kick after a
//                defensive score still counts against the defence (Denver read
//                15 against Pittsburgh's 27, not 13), and a special-teams
//                return touchdown is charged in FULL - the Jets ate all 38 of
//                Las Vegas's week-8 points, a 95-yard kickoff return among
//                them.
//
// Note that `type.abbreviation` is NOT a reliable "this was a touchdown" test
// and is deliberately not used as one: `Sack Opp Fumble Recovery` - a genuine
// defensive touchdown, 5 of them in weeks 1-12 - carries `SFOP`, and some
// scoring plays carry no abbreviation at all. The type TEXT is the gate.
//
// Known gaps, both measured and both named in the README. Neither has a source
// yet, so each is left out rather than guessed at:
//   - a blocked kick (`blk_kick`, worth 2) is in no stat group and is not a
//     scoring play unless it is returned for one (CHI wk8, HOU wk11, PHI wk12).
//   - the opponent's `fumblesLost` OVERCOUNTS recoveries, because it includes
//     ones made on special teams, which Sleeper books as the unscored
//     `def_st_fum_rec` (CAR wk8 2 against 1, ATL wk8 1 against 0, PIT wk11
//     1 against 0, CAR wk11 3 against 1).
//   - a fumble on a kick or punt recovered in the end zone is typed
//     `Fumble Return Touchdown` with no special-teams word in it, and the
//     recoverer is normally a defender, so it would count here as `def_td`
//     where Sleeper books `def_st_td`. None has occurred in weeks 1-12; it is
//     the same confusion as the gap above, one step further on.
// Two-point conversions.
//
// Nothing in the box score records one: a successful two-point pass shows up in
// no passing, rushing or receiving stat line, so a quarterback who runs one in
// scores two points that the stat sheet cannot see. Diagnostics caught it as
// two players reading exactly 2.00 low against Sleeper on a finished slate
// (Jordan Love 34.18 vs 36.18, Baker Mayfield 7.72 vs 9.72) - both had run a
// conversion.
//
// They are in the scoring-play text instead, in the parenthetical after the
// touchdown, which is the same complete whole-game source field-goal distances
// come from. Measured over 104 games (weeks 3-9) there are exactly four forms
// and no others:
//
//   "<Passer> Pass to <Receiver> for Two-Point Conversion"   22x  succeeded
//   "<Rusher> Run for Two-Point Conversion"                  10x  succeeded
//   "Two-Point Pass Conversion Failed"                       25x  failed
//   "Two-Point Run Conversion Failed"                         2x  failed
//
// A failure never carries a name and a success always does, so requiring the
// name is what separates them - no "Failed" test is needed, and a fifth form
// would be ignored rather than mis-scored.
//
// Like field goals, the entry gives names and no athlete ids, so these are
// matched back to box-score rows by name in boxscore.js.
const TWO_PT_PAREN = /\(([^()]*Two-Point[^()]*)\)/i;
const TWO_PT_RUN = /^([A-Za-z][A-Za-z.'’\s-]*?)\s+Run\s+for\s+Two-Point\s+Conversion$/i;
const TWO_PT_PASS = /^([A-Za-z][A-Za-z.'’\s-]*?)\s+Pass\s+to\s+([A-Za-z][A-Za-z.'’\s-]*?)\s+for\s+Two-Point\s+Conversion$/i;

function twoPointConversions(d) {
  const byTeam = new Map();
  for (const p of d?.scoringPlays || []) {
    const m = TWO_PT_PAREN.exec(p.text || '');
    if (!m) continue;
    const inner = m[1].trim();

    let rec = null;
    const run = TWO_PT_RUN.exec(inner);
    if (run) rec = { kind: 'run', rusher: run[1].trim() };
    else {
      const pass = TWO_PT_PASS.exec(inner);
      if (pass) rec = { kind: 'pass', passer: pass[1].trim(), receiver: pass[2].trim() };
    }
    if (!rec) continue;                      // a failed attempt, or a new form

    const tid = String(p.team?.id ?? '');
    if (!byTeam.has(tid)) byTeam.set(tid, []);
    byTeam.get(tid).push(rec);
  }
  return byTeam;
}

// Reading a scoring play takes BOTH of its descriptions, because ESPN
// mislabels each of them, and differently. Surveyed over every scoring play of
// weeks 1-12 of 2026:
//
//   `type.abbreviation` is not a touchdown test. A genuine defensive score can
//   be `SFOP` ("Sack Opp Fumble Recovery", 5 of them), and on three plays the
//   abbreviation is ABSENT entirely.
//
//   `type.text` is sometimes simply wrong. `Fumble Recovery (Own)` appeared
//   twice and meant two different things - in week 3 a plain passing touchdown
//   ("Eric Saubert 13 Yd pass from Sam Darnold") and in week 9 an interception
//   return touchdown ("Jaden Dugger 35 Yd Interception Return"). A week-2
//   safety was typed `Pass Incompletion`.
//
//   `text` - the play's own sentence - was right every time one of the other
//   two was wrong, so it is matched as well, never instead.
//
// So a play's point value comes from the running score (the only number that
// cannot be mislabelled), and what KIND of score it was comes from either
// description.
const DEF_TD_TYPE = /\b(?:interception\s+return\s+touchdown|fumble\s+return\s+touchdown|sack\s+opp\s+fumble\s+recovery)\b/i;
// A special-teams touchdown, Sleeper's `def_st_td`: a kick returned, or a
// blocked one carried in. ESPN types all of them plainly - 9 of 9 on weeks
// 1-15 of 2026, no false match (tools/forced-fumbles-test.mjs).
const ST_TD_TYPE = /^\s*(?:(?:kickoff|punt)\s+return|blocked\s+(?:punt|field\s*goal))\s+touchdown\s*$/i;
const DEF_TD_PLAY = /\b(?:interception|fumble)\s+return\b|\bfumble\s+recovery\s+in\s+end\s+zone\b/i;

// Deliberately NOT matched by either: a kickoff, punt or blocked-punt return
// (special teams - Sleeper scores those as `st_td` / `def_st_td`), and
// "N Yd Fumble Recovery" with no "in end zone", which is how the week-8 Dallas
// tight end recovering his own offence's fumble reads. The player column vetoes
// that one anyway.

// A safety. All four real wordings of the play text end with the word:
// "Team Safety", "Alex Singleton Safety", "Demetrius Knight Jr. Safety",
// "Bryce Young Sacked by Mike Green For 8 Yd Loss for Safety".
const SAFETY_TYPE = /^\s*safety\s*$/i;
const SAFETY_PLAY = /\bsafety\s*\.?\s*$/i;

// A defensive two-point conversion (`D2P`, "Zyon McCollum Defensive PAT
// Conversion") is none of the above: not a touchdown, not a safety. One
// occurred in weeks 1-12 and neither pattern above matches it, which is
// correct - Sleeper scores it as `def_2pt`, a key this league does not set.

// Fumble recoveries and blocked kicks come off the play-by-play, which rides in
// the same `summary` payload as everything else here - neither needs a fetch of
// its own. Both are measured in the block inside `teamDefence()` below.
//
// A play on special teams. Sleeper books a fumble recovered on a kick or punt
// as `def_st_fum_rec`, a key full-PPR defaults do not score at all, so these
// plays are excluded from the defensive count rather than added to it. Every
// `Blocked ...` type matches this too, which is what keeps a blocked punt from
// also reading as a fumble recovery.
const ST_PLAY_TEXT = /\b(?:kickoff|punt|field\s*goal|extra\s*point)\b/i;

// A blocked punt or field goal, by play type. The kicking team always has the
// ball, so the block belongs to the other side.
const BLOCKED_KICK_TEXT = /^\s*blocked\s/i;

// A blocked conversion kick, which ESPN gives no play of its own: it is written
// into the text of the touchdown play before it, under one of two wordings.
// Both forms measured across weeks 1-12; four blocks in all, no false matches.
const BLOCKED_CONVERSION = /\b(?:extra point is blocked|PAT blocked)\b/i;

// A penalty enforced as "No Play" wipes out everything the play's text
// describes, a recovery included. Sleeper credits none of them.
const NO_PLAY = /-\s*No Play/i;

// A play whose text opens with a kick is special teams whatever ESPN typed it:
// "B.Gillikin punts 54 yards to DET 17" is typed `Fumble Recovery (Own)` for
// what happened on the return.
const KICK_OPENS_PLAY = /^\s*\S+\s+(?:punts?\b|kicks\s+\d+\s+yards)/i;

// The gamebook writes six team codes ESPN's abbreviations do not use. Measured
// over every recovery in weeks 1-12: these are the only ones that differ.
const GAMEBOOK = { CLV: 'CLE', ARZ: 'ARI', BLT: 'BAL', HST: 'HOU', WAS: 'WSH', LA: 'LAR' };

// Text before "the play was REVERSED." describes a ruling that was overturned.
// Only what follows the marker happened, so the corrected narrative is what
// gets walked - and it must start at its own first word, or a reversed punt
// return stops looking like a punt.
export function liveText(x) {
  const m = [...String(x || '').matchAll(/was REVERSED\.?/gi)].pop();
  return m ? x.slice(m.index + m[0].length) : String(x || '');
}

// Every fumble in one play's text: `recovered`, the team ids of the
// recoveries that belong to a defence, and `forced`, one
// `{ by, turnover }` for each fumble whose text names the man who forced it.
//
// A play is a sequence of events and the ball can change hands several times
// within it, so neither the play's type nor its end possession can stand in for
// reading them in order. `holder` starts as the side that was on offence at the
// snap; a punt, a kickoff and an interception each hand it over, a FUMBLES or
// MUFFS records who dropped it, and a recovery credits the recovering side only
// when that side is not the side that fumbled.
//
// "FUMBLES (B.Okereke)" names who forced it; "FUMBLES, and recovers" and
// "FUMBLES (Aborted)" were forced by nobody. It is credited to the side not
// holding the ball. `turnover` marks a ball its new owner had only just taken
// away and then lost, so the man who forced it was on OFFENCE at the snap:
// Sleeper books that as `ff_misc` and the defence's `ff` does not move.
export function fumblesIn(live, startTeamId, ids, teamForCode) {
  const other = (id) => ids.find((x) => x !== id);
  const recovered = [];
  const forced = [];
  let holder = startTeamId;
  let fumbler = null;

  const EVENTS = /\b(punts?\b|kicks\s+\d+\s+yards|INTERCEPTED by|FUMBLES|MUFFS|RECOVERED by\s+([A-Za-z]{2,3})-|recovered by\s+([A-Za-z]{2,3})-|and recovers\b)/g;
  for (const m of String(live || '').matchAll(EVENTS)) {
    const tok = m[1];
    if (/^(?:punts?|kicks|INTERCEPTED)/i.test(tok)) { holder = other(holder) || holder; continue; }
    if (/^(?:FUMBLES|MUFFS)$/i.test(tok)) {
      fumbler = holder;
      const who = /^\s*\(([^)]+)\)/.exec(String(live).slice(m.index + tok.length))?.[1];
      const by = other(holder);
      if (/^FUMBLES$/i.test(tok) && who && !/^\s*aborted\s*$/i.test(who) && by) {
        forced.push({ by, turnover: holder !== startTeamId });
      }
      continue;
    }
    // `holder` is already the fumbler here - FUMBLES sets it from holder and
    // nothing between the two can change hands - so only the reset matters.
    if (/^and recovers/i.test(tok)) { fumbler = null; continue; }

    const by = teamForCode((m[2] || m[3] || '').toUpperCase());
    // An unknown code cannot be credited to anybody. It is left out rather
    // than guessed at, and the harnesses compare counts against Sleeper.
    if (!by) { fumbler = null; continue; }
    if (fumbler && by !== fumbler) recovered.push(by);
    holder = by;
    fumbler = null;
  }
  return { recovered, forced };
}

// The missing-play-by-play warning is worth seeing once, not once per game
// per poll. The counts themselves read `null`, which is the reliable signal.
let warnedNoPlays = false;
let warnedNoCodes = false;

export function teamDefence(d) {
  const num = (v) => {
    const x = parseFloat(String(v ?? '').replace(/,/g, ''));
    return Number.isFinite(x) ? x : 0;
  };

  // Team-level stat lines, by team id. Every list here is Array.isArray-tested
  // rather than truthy-tested: an object where a list was expected would throw
  // "not iterable", and that kills the whole box score for the game - every
  // player stat, the win probability and the drives - not the one row it came
  // from. ESPN is undocumented; a missing field degrades, it never throws.
  const teamStats = new Map();
  for (const t of Array.isArray(d?.boxscore?.teams) ? d.boxscore.teams : []) {
    const m = {};
    for (const st of Array.isArray(t?.statistics) ? t.statistics : []) m[st?.name] = st?.displayValue;
    teamStats.set(String(t?.team?.id ?? ''), m);
  }

  const scores = new Map();
  const competitors = d?.header?.competitions?.[0]?.competitors;
  for (const c of Array.isArray(competitors) ? competitors : []) {
    scores.set(String(c?.team?.id ?? ''), num(c?.score));
  }

  // Safeties, and the touchdowns the play list says a defender scored. Neither
  // is in any stat group, so this list is the only source for both.
  const safeties = new Map();
  const textDefTds = new Map();
  const stTds = new Map();
  let prevAway = 0, prevHome = 0;
  for (const p of Array.isArray(d?.scoringPlays) ? d.scoringPlays : []) {
    const tid = String(p?.team?.id ?? '');
    const type = p?.type?.text || '';
    const play = p?.text || '';

    // The play's point value, from the running score. Both labels have been
    // seen lying; this cannot. If the scores are missing, fall back to the
    // wording rather than dropping the play.
    const away = Number(p?.awayScore), home = Number(p?.homeScore);
    let value = null;
    if (Number.isFinite(away) && Number.isFinite(home)) {
      value = (away - prevAway) + (home - prevHome);
      prevAway = away;
      prevHome = home;
    }
    const isTouchdown = value == null
      ? /touchdown/i.test(type) || DEF_TD_PLAY.test(play)
      : value >= 6;

    if (p?.type?.abbreviation === 'SF' || SAFETY_TYPE.test(type) || SAFETY_PLAY.test(play)) {
      safeties.set(tid, (safeties.get(tid) || 0) + 1);
      continue;
    }
    if (isTouchdown && (DEF_TD_TYPE.test(type) || DEF_TD_PLAY.test(play))) {
      textDefTds.set(tid, (textDefTds.get(tid) || 0) + 1);
    } else if (isTouchdown && ST_TD_TYPE.test(type)) {
      stTds.set(tid, (stTds.get(tid) || 0) + 1);
    }
  }

  // Per-player interceptions, and the `defensiveTouchdowns` column that says a
  // DEFENDER scored - the half of the defensive-touchdown rule the type text
  // cannot supply. Only the `defensive` group is summed for it; adding the
  // `interceptions` group's `interceptionTouchdowns` would double-count a
  // pick-six, which appears in both.
  //
  // Sacks are NOT summed here. They are read from the opponent's team stat
  // below, for the same reason fumble recoveries are: T.J. Watt's strip-sack in
  // week 12 left his own row reading `sacks: 0` while Denver's team line read
  // `3-37`, and Sleeper credited Pittsburgh with 3.
  const tally = new Map();
  for (const group of Array.isArray(d?.boxscore?.players) ? d.boxscore.players : []) {
    const tid = String(group?.team?.id ?? '');
    const acc = { ints: 0, colDefTd: 0 };
    for (const cat of Array.isArray(group?.statistics) ? group.statistics : []) {
      const keys = Array.isArray(cat?.keys) ? cat.keys : [];
      const at = (stats, key) => {
        const i = keys.indexOf(key);
        return i < 0 ? 0 : num(Array.isArray(stats) ? stats[i] : undefined);
      };
      for (const a of Array.isArray(cat?.athletes) ? cat.athletes : []) {
        if (cat.name === 'defensive') acc.colDefTd += at(a?.stats, 'defensiveTouchdowns');
        if (cat.name === 'interceptions') acc.ints += at(a?.stats, 'interceptions');
      }
    }
    tally.set(tid, acc);
  }

  // A team's defensive touchdowns: the two sources' intersection. The text
  // vetoes a special-teams return (not in DEF_TD_TEXT), the column vetoes a
  // touchdown the offence scored (it reads 0 for Dallas's tight end). Taking
  // the smaller cannot invent one and cannot cancel a real one, which an
  // earlier subtraction of return touchdowns from the column did: 3 of the 7
  // returns in weeks 1-12 were scored by a man in no defensive group at all,
  // so the column had never counted them.
  const defTdOf = (id) => Math.min(textDefTds.get(id) || 0, tally.get(id)?.colDefTd || 0);

  const ids = [...tally.keys()];
  const otherOf = (id) => ids.find((x) => x !== id);

  // Fumble recoveries credited to the defence, and blocked kicks, from the
  // play-by-play this payload already carries.
  //
  // Measured against Sleeper on the 348 team-sides of weeks 1-12 of 2026 that
  // had settled at the time: fumble recoveries 347/348, blocked kicks 348/348.
  // Re-run 2026-12-03 over the 358 settled by then: the same one disagreement. The one disagreement is
  // upstream and named at the bottom of this comment.
  //
  // FUMBLE RECOVERIES. Walk the play's own text and track which side holds the
  // ball, crediting a recovery only when the recovering side is not the side
  // that fumbled. Nothing cheaper survives the season, and each cheaper source
  // is wrong in a way that reads perfectly fine on screen:
  //
  //   opponent team-stat `fumblesLost`  323/348 - what this replaces. It counts
  //       fumbles recovered on special teams, which Sleeper books as
  //       `def_st_fum_rec` and the defaults do not score.
  //   per-player `fumbles.fumblesRecovered` - counts a player falling on his
  //       own side's fumble, which is most fumbles.
  //   possession changed on a play whose text records a recovery  343/348 -
  //       possession also changes because of the punt or the interception the
  //       fumble happened on, so Detroit recovering its own punt-return fumble
  //       in week 5 read as a Detroit takeaway.
  //   the above, vetoing plays ESPN types `Fumble Recovery (Own)`  344/348 -
  //       too blunt, because of the next point.
  //   the play's own `type.text`  342/348 - A PLAY CAN CARRY MORE THAN ONE
  //       FUMBLE AND ESPN TYPES THE WHOLE PLAY FROM THE LAST OF THEM. Houston
  //       in week 3 took the ball off a sacked Daniel Jones and then fumbled it
  //       straight back to itself; the play is typed `Fumble Recovery (Own)`
  //       and the recovery Sleeper credits is the one in the middle of it.
  //   the recovering team code read out of the text - the gamebook writes six
  //       codes ESPN does not (CLV, ARZ, BLT, HST, WAS and LA), so this needs
  //       GAMEBOOK below; with it, it is what makes the walk work.
  //
  // Two things the walk has to honour or it counts plays that never happened:
  // text after "the play was REVERSED." replaces everything before it, and a
  // penalty enforced as "No Play" wipes the play out altogether. Ignoring
  // either one credited three defences a recovery Sleeper gave nobody.
  //
  // BLOCKED KICKS. The play type, credited to the side that did not have the
  // ball - plus the blocked conversion kick, which ESPN does NOT type as a play
  // at all. It writes it into the text of the touchdown play that preceded it
  // ("R.Fitzgerald extra point is Blocked (D.Odeyingbo)", and once as
  // "(Ryan Fitzgerald PAT blocked)"), typed `Passing Touchdown` or
  // `Rushing Touchdown`. Four of the 17 blocks in weeks 1-12 are these, so the
  // type alone reads 344/348 and is 2 points low on each of the four.
  //
  // THE ONE REMAINING DISAGREEMENT IS SLEEPER'S, not this code's. Chicago in
  // week 1 recovered exactly one fumble - a muffed punt - and Sleeper booked
  // that single event under BOTH `fum_rec` and `def_st_fum_rec`. Every other
  // team-side in weeks 1-12 keeps special-teams recoveries out of `fum_rec`,
  // so counting the muff here would cost more than it fixed. Left alone
  // deliberately; it reads 1 low for Chicago in week 1 and nowhere else.
  //
  // FORCED FUMBLES (`ff`), and the special-teams pair (`def_st_ff`,
  // `def_st_fum_rec`). Measured on the 448 settled team-sides of weeks 1-15 of
  // 2026: `ff` 439, `def_st_ff` 446, `def_st_fum_rec` 447. Every one of the
  // misses reads LOW and is a fumble Sleeper credits that ESPN's text gives no
  // forcer for (or no fumble at all) - there is nothing here to read it from.
  // tools/forced-fumbles-test.mjs holds all 448 and names each miss.
  const drives = d?.drives;
  const plays = [];
  for (const dr of Array.isArray(drives?.previous) ? drives.previous : []) {
    for (const p of Array.isArray(dr?.plays) ? dr.plays : []) plays.push(p);
  }
  for (const p of Array.isArray(drives?.current?.plays) ? drives.current.plays : []) plays.push(p);

  // Gamebook team code -> this game's ESPN team id, for reading a recovering
  // team out of the play text.
  const byCode = new Map();
  for (const t of Array.isArray(d?.header?.competitions?.[0]?.competitors)
    ? d.header.competitions[0].competitors : []) {
    const abbr = String(t?.team?.abbreviation ?? '').toUpperCase();
    if (abbr) byCode.set(abbr, String(t?.team?.id ?? ''));
  }
  const teamForCode = (code) => byCode.get(code) || byCode.get(GAMEBOOK[code] || '') || null;

  const fumRecBy = new Map();
  const blkKickBy = new Map();
  const ffBy = new Map();
  const stFfBy = new Map();
  const stFumRecBy = new Map();
  const bump = (map, id) => map.set(id, (map.get(id) || 0) + 1);
  for (const p of plays) {
    const tt = p?.type?.text || '';
    const from = String(p?.start?.team?.id ?? '');
    const live = liveText(String(p?.text || ''));

    if (BLOCKED_KICK_TEXT.test(tt) || BLOCKED_CONVERSION.test(live)) {
      const by = otherOf(from);
      if (by) blkKickBy.set(by, (blkKickBy.get(by) || 0) + 1);
    }

    if (NO_PLAY.test(live)) continue;             // a penalty wiped the play out
    // A kick, by its type or by a text that opens with one (ESPN types some
    // kicks by their result). Sleeper books these under its `def_st_` keys.
    const kick = ST_PLAY_TEXT.test(tt) || KICK_OPENS_PLAY.test(live);
    const { recovered, forced } = fumblesIn(live, from, ids, teamForCode);
    for (const by of recovered) bump(kick ? stFumRecBy : fumRecBy, by);
    for (const f of forced) {
      if (kick) bump(stFfBy, f.by);
      else if (!f.turnover) bump(ffBy, f.by);
    }
  }

  // Both counts live only in the play-by-play, so a payload without one cannot
  // be allowed to read as "no fumbles, no blocks" - that is a plausible number
  // and it would never look wrong. It reads `null` instead, which the audit and
  // the test both assert against.
  const havePlays = plays.length > 0;
  if (!havePlays && ids.length && !warnedNoPlays) {
    warnedNoPlays = true;                    // once a session: a full slate would log 16 of these
    console.warn('[espn] summary carries no play-by-play:'
      + ' fumbles and blocked kicks unknown for this game');
  }

  // A recovery is credited by the team code in the play text, so without both
  // sides' abbreviations no recovery can be attributed to anybody - and the
  // count would come out 0 for both teams, which is a perfectly ordinary
  // number. Say so and read `null` instead. Blocked kicks do not depend on the
  // codes, so they are unaffected.
  const codedIds = new Set(byCode.values());
  const haveCodes = ids.length > 0 && ids.every((id) => codedIds.has(id));
  if (havePlays && !haveCodes && !warnedNoCodes) {
    warnedNoCodes = true;
    console.warn('[espn] summary header carries no team abbreviations:'
      + ' fumbles unknown for this game', { ids, coded: [...byCode.keys()] });
  }

  const out = new Map();
  for (const tid of ids) {
    const oppId = otherOf(tid);
    const opp = teamStats.get(oppId) || {};
    const acc = tally.get(tid) || { ints: 0, colDefTd: 0 };

    // A defence is not charged for points its opponent's defence scored.
    // Measured on all 64 team-sides of weeks 8, 11 and 12, Sleeper takes off 6
    // per defensive touchdown and 2 per safety - and nothing else. The conversion
    // kick after a defensive touchdown still counts against the defence
    // (Denver read 15 against Pittsburgh's 27, not 13), and a special-teams
    // return touchdown is charged in full (the Jets ate all 38 of Las Vegas's
    // week 8 points, Dylan Laube's 95-yard kickoff return among them).
    const oppScore = scores.get(oppId);
    const deductions = 6 * defTdOf(oppId) + 2 * (safeties.get(oppId) || 0);
    let conceded = oppScore == null ? null : oppScore - deductions;

    // Going below zero is arithmetically impossible on sound inputs - the
    // deductions are points that were actually scored - so it means a count
    // above is wrong. Say so, and charge the raw score: clamping to 0 instead
    // would quietly award `pts_allow_0`, which is +10 and the largest single
    // item on the board, turning a parsing fault into a jackpot.
    if (conceded != null && conceded < 0) {
      console.warn('[gamezone] defence: deductions exceed the score',
        { team: tid, oppScore, deductions, defTd: defTdOf(oppId), safeties: safeties.get(oppId) || 0 });
      conceded = oppScore;
    }

    out.set(tid, {
      // parseFloat stops at the dash, so "3-37" reads as 3 sacks.
      sacks: num(opp.sacksYardsLost),
      ints: acc.ints,
      fumRec: havePlays && haveCodes ? (fumRecBy.get(tid) || 0) : null,
      // Who holds the ball is followed through the recovering team's code, so
      // these need the codes for the same reason `fumRec` does.
      ff: havePlays && haveCodes ? (ffBy.get(tid) || 0) : null,
      stFf: havePlays && haveCodes ? (stFfBy.get(tid) || 0) : null,
      stFumRec: havePlays && haveCodes ? (stFumRecBy.get(tid) || 0) : null,
      blkKick: havePlays ? (blkKickBy.get(tid) || 0) : null,
      defTd: defTdOf(tid),
      stTd: stTds.get(tid) || 0,
      safeties: safeties.get(tid) || 0,
      ptsAllowed: conceded,
      ydsAllowed: num(opp.totalYards),
    });
  }
  return out;
}

// Per-play win probability, as a swing rather than a level.
//
// The summary already carries this; it costs nothing extra to keep. The
// entries arrive in play order, so the swing is just the step from the
// previous entry. `playId` joins straight onto the play feed's own ids -
// measured 197 of 197 on a full game, so there is no bridge here and no
// fallback worth writing.
function winProbByPlay(d) {
  const out = new Map();
  let prev = null;
  for (const w of Array.isArray(d?.winprobability) ? d.winprobability : []) {
    const id = String(w?.playId ?? '');
    const home = Number(w?.homeWinPercentage);
    if (!id || !Number.isFinite(home)) continue;
    out.set(id, { home, swing: prev == null ? 0 : Math.abs(home - prev) });
    prev = home;
  }
  return out;
}

// Drive summaries: 25 lines where the play feed has 197. `previous` holds the
// finished drives and `current` the one in progress, and a game that has not
// kicked off has neither - all three are normal, so nothing here throws.
function normalizeDrives(d) {
  const src = d?.drives;
  if (!src) return [];
  const all = Array.isArray(src.previous) ? src.previous.slice() : [];
  if (src.current) all.push(src.current);
  const out = [];
  for (const x of all) {
    const id = String(x?.id ?? '');
    if (!id) continue;
    const plays = Array.isArray(x?.plays) ? x.plays : [];
    out.push({
      id,
      team: x?.team?.abbreviation || '',
      teamId: String(x?.team?.id ?? ''),
      // "8 plays, 56 yards, 3:33" - ESPN writes this line, so it is not
      // rebuilt here from parts that might disagree with it.
      description: x?.description || '',
      result: x?.displayResult || x?.shortDisplayResult || x?.result || '',
      isScore: !!x?.isScore,
      playCount: plays.length,
      yards: Number(x?.yards) || 0,
      period: x?.start?.period?.number ?? null,
      startText: x?.start?.text || '',
      firstPlayId: plays.length ? String(plays[0]?.id ?? '') : '',
      lastPlayId: plays.length ? String(plays[plays.length - 1]?.id ?? '') : '',
    });
  }
  return out;
}

function normalizeBoxscore(d, eventId) {
  const out = {
    eventId: String(eventId),
    teams: [],
    fetched: Date.now(),
    winProb: winProbByPlay(d),
    drives: normalizeDrives(d),
  };
  const fgByTeam = madeFieldGoals(d);
  const defByTeam = teamDefence(d);
  const twoPtByTeam = twoPointConversions(d);
  for (const group of d?.boxscore?.players || []) {
    const team = {
      id: String(group.team?.id ?? ''),
      abbr: group.team?.abbreviation || '??',
      categories: {},
      fgMade: fgByTeam.get(String(group.team?.id ?? '')) || [],
      defense: defByTeam.get(String(group.team?.id ?? '')) || null,
      twoPt: twoPtByTeam.get(String(group.team?.id ?? '')) || [],
    };
    for (const cat of group.statistics || []) {
      const keys = cat.keys || [];
      const labels = cat.labels || [];
      const rows = [];
      for (const a of cat.athletes || []) {
        const stats = a.stats || [];
        const byKey = {};
        keys.forEach((k, i) => { byKey[k] = stats[i]; });
        rows.push({
          id: String(a.athlete?.id ?? ''),
          name: a.athlete?.displayName || '',
          short: a.athlete?.shortName || '',
          pos: a.athlete?.position?.abbreviation || '',
          stats: byKey,
          raw: stats,
        });
      }
      team.categories[cat.name] = { keys, labels, rows };
    }
    out.teams.push(team);
  }
  return out;
}

/* ---------- team rosters: the athleteId -> name/team/pos bridge source ---------- */

// Sleeper's espn_id covers only ~26% of fantasy-relevant players, so the real
// link runs through ESPN's own rosters. 32 calls, cached for a day.
// Held in memory as well as in the store, so synchronous callers can ask a
// player's position without awaiting. `null` means "not loaded yet", which is
// a different answer from "this player has no position" - see positionOf.
let rosterMap = null;

function rosters() {
  if (!rosterMap) rosterMap = store.get('espnRosters') || null;
  return rosterMap;
}

export const rostersReady = () => !!rosters();

// ESPN's box-score summaries carry no athlete position at all: measured on a
// full Week 8 slate, 0 of 892 stat rows had one. The rosters do, so they are
// the position source. Returns '' when the rosters have not loaded, so a
// caller that cares about the difference must check rostersReady() first.
export function positionOf(athleteId) {
  return rosters()?.[String(athleteId)]?.[2] || '';
}

export async function loadRosters(onProgress) {
  const cached = store.get('espnRosters');
  if (cached) { rosterMap = cached; return cached; }

  const teams = loadTeams();
  const map = {};
  let done = 0;

  // Small concurrency pool — be polite to an API that owes us nothing.
  const queue = teams.slice();
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const t = queue.shift();
      try {
        const d = await fetchJSON(`${ESPN_SITE}/teams/${t.abbr.toLowerCase()}/roster`);
        for (const a of flattenAthletes(d)) {
          if (!a.id) continue;
          map[String(a.id)] = [a.fullName || '', t.abbr, a.position?.abbreviation || ''];
        }
      } catch (err) {
        console.warn('[espn] roster failed', t.abbr, err);
      }
      done++;
      onProgress?.(done, teams.length);
    }
  });
  await Promise.all(workers);

  store.set('espnRosters', map, TTL.espnRosters);
  rosterMap = map;
  return map;
}

function flattenAthletes(d) {
  const out = [];
  const src = d?.athletes;
  if (!Array.isArray(src)) return out;
  for (const entry of src) {
    if (entry?.items) out.push(...entry.items);   // grouped by offense/defense
    else if (entry?.id) out.push(entry);          // flat
  }
  return out;
}
