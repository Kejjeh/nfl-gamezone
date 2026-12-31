// Upstream drift check: do the live endpoints still carry the fields this
// site was built on, in the shapes CLAUDE.md records as measured?
//
//   node tools/upstream-check.mjs              expect: "0 failed"
//   node tools/upstream-check.mjs --no-players skip the 14.6 MB player dictionary
//
// Calls LIVE ESPN and Sleeper (free, unauthenticated), so it is not in
// tests.yml. `.github/workflows/upstream-drift.yml` runs it daily and opens one
// issue when it fails. Every failure names the endpoint and the field:
//
//   FAIL espn summary :: winprobability[].playId - 0 of 180 entries carry one
//
// What it does NOT do is re-measure the numbers (that is defence-audit.mjs and
// worker-live.mjs). It checks that each field the code reads is still there,
// with the type the code expects, on the rows the code reads it from. A missing
// field here would not throw in the page - espn.js and friends degrade every
// missing field to a default on purpose - so it would read as a plausible
// zero. This is where that becomes loud.
//
// Set GZ_LEAGUE_ID to also check the league endpoints (league, rosters,
// matchups). The id is never printed. Unset, those checks are reported as
// skipped, not passed.
import { fetchSummary } from '../js/espn.js';
import { parseTrending, TRENDING_PATH } from '../js/season.js';
import { SEASON, ESPN_SITE, ESPN_CORE, SLEEPER } from '../js/config.js';
import { hasPointsAllowed } from './live-sample.mjs';
import { readFileSync } from 'node:fs';
import { compareToSource } from './pwin-source.mjs';
import { pickIssue, issuesRequest, commentsRequest, alertTitles, ALERT_BOT, ALERT_MARKER } from '../worker/src/gridiron-alerts.js';
import { readFeed as readGridironFeed, FEED_URL as GRIDIRON_FEED_URL, SCHEMA as GRIDIRON_SCHEMA } from '../js/gridiron-feed.js';

const SL = 'https://api.sleeper.app';
const args = new Set(process.argv.slice(2));
const WITH_PLAYERS = !args.has('--no-players');
const LEAGUE = process.env.GZ_LEAGUE_ID || '';

let checks = 0;
const failures = [];
const skipped = [];
const timings = [];
const cacheHeaders = [];                 // how old an answer says it is: projections and the player list

// One assertion. `endpoint` and `field` together must be enough for someone
// reading only the issue to know what moved.
function need(endpoint, field, cond, detail = '') {
  checks += 1;
  if (!cond) failures.push(`${endpoint} :: ${field}${detail ? ` - ${detail}` : ''}`);
  return !!cond;
}

// Share of rows passing `pred`, asserted against a floor. Each floor is the
// measured coverage (mostly "every row"), so a drop below it is drift.
function coverage(endpoint, field, rows, pred, floor = 1) {
  const n = rows.length;
  const k = rows.filter(pred).length;
  return need(endpoint, field, n > 0 && k / n >= floor,
    `${k} of ${n} rows${floor < 1 ? ` (expected at least ${Math.round(floor * 100)}%)` : ''}`);
}

async function get(endpoint, url) {
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    need(endpoint, 'reachable', false, e.message);
    return null;
  }
  const text = await res.text();
  if (/projections|players\/nfl$/.test(url)) {
    cacheHeaders.push(`${endpoint}: ${['date', 'age', 'cache-control', 'cf-cache-status', 'last-modified'].map((h) => `${h}=${res.headers.get(h) ?? '-'}`).join(' ')}`);
  }
  timings.push({ endpoint, ms: Date.now() - t0, bytes: text.length });
  // GitHub allows 60 anonymous reads an hour for each address, and a workflow
  // runner shares its address with strangers. That refusal says nothing about
  // the page's data, so it is a named skip; any other 403 still fails.
  if ([403, 429].includes(res.status) && new URL(url).host === 'api.github.com' && res.headers.get('x-ratelimit-remaining') === '0') {
    skipped.push(`${endpoint} (GitHub's hourly limit for this runner's address is used up)`);
    return null;
  }
  if (!need(endpoint, `HTTP 200`, res.ok, `got HTTP ${res.status}`)) return null;
  try {
    return JSON.parse(text);
  } catch {
    need(endpoint, 'JSON body', false, `not JSON: ${text.slice(0, 60)}`);
    return null;
  }
}

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const isStr = (x) => typeof x === 'string' && x.length > 0;
const finite = (x) => Number.isFinite(Number(x)) && x !== '' && x != null;

/* ------------------------------------------------------------ Sleeper state */

// Everything week-shaped below follows Sleeper's own clock, the same way the
// page does: `week` is the transaction week, `display_week` the one with
// results.
const state = await get('sleeper /v1/state/nfl', `${SLEEPER}/state/nfl`);
if (state) {
  need('sleeper /v1/state/nfl', 'week (number)', Number.isInteger(state.week));
  need('sleeper /v1/state/nfl', 'display_week (number)', Number.isInteger(state.display_week));
  need('sleeper /v1/state/nfl', 'season', isStr(state.season));
  need('sleeper /v1/state/nfl', 'season_type', ['pre', 'regular', 'post', 'off'].includes(state.season_type),
    `got ${JSON.stringify(state.season_type)}`);
}
// A week whose games are all over: the one before the transaction week in
// season, the last regular week once the season has moved past it.
const inSeason = state && state.season === String(SEASON) && state.season_type === 'regular';
const doneWeek = inSeason ? Math.max(1, Math.min(state.week - 1, state.display_week)) : 18;
const liveWeek = inSeason ? state.week : 18;
console.log(`season ${SEASON}: finished week ${doneWeek}, current week ${liveWeek}`
  + (state ? ` (Sleeper: ${state.season_type} ${state.season}, week ${state.week}, display ${state.display_week})` : ''));

/* ------------------------------------------------------------ ESPN */

// Scoreboard: the page's game list (espn.normalizeGame).
{
  const ep = 'espn scoreboard';
  const d = await get(ep, `${ESPN_SITE}/scoreboard?dates=${SEASON}&seasontype=2&week=${doneWeek}`);
  const events = Array.isArray(d?.events) ? d.events : [];
  need(ep, 'events[]', events.length >= 10, `${events.length} events for week ${doneWeek}`);
  // The page's second word on the playoffs, when the board's own type is missing.
  coverage(ep, 'events[].season.type', events, (e) => e.season?.type === 2);
  need(ep, 'week.number', d?.week?.number === doneWeek, `got ${JSON.stringify(d?.week?.number)}`);
  // The iPhone widget takes the season and week from the plain scoreboard when
  // Sleeper does not answer, New Year included.
  const now = await get(`${ep} (as it opens)`, `${ESPN_SITE}/scoreboard`);
  need(`${ep} (as it opens)`, 'season.year, season.type and week.number, agreeing with Sleeper on the season',
    now?.season?.year === Number(state?.season) && Number.isInteger(now.season.type) && Number.isInteger(now.week?.number)
      && (state.season_type !== 'regular' || now.season.type === 2),
    `got ${JSON.stringify({ season: now?.season, week: now?.week })}, Sleeper ${state?.season} ${state?.season_type}`);
  const comps = events.flatMap((e) => e.competitions?.[0]?.competitors || []);
  coverage(ep, 'competitions[0].competitors[] (2 per event)', events,
    (e) => (e.competitions?.[0]?.competitors || []).length === 2);
  coverage(ep, 'competitors[].homeAway', comps, (c) => c.homeAway === 'home' || c.homeAway === 'away');
  coverage(ep, 'competitors[].team.id', comps, (c) => finite(c.team?.id));
  coverage(ep, 'competitors[].team.abbreviation', comps, (c) => isStr(c.team?.abbreviation));
  coverage(ep, 'competitors[].score', comps, (c) => finite(c.score));
  coverage(ep, 'status.type.state', events, (e) => ['pre', 'in', 'post'].includes(e.status?.type?.state));
  coverage(ep, 'status.type.name (STATUS_...)', events, (e) => /^STATUS_/.test(e.status?.type?.name || ''));
  const finished = events.filter((e) => e.status?.type?.state === 'post' && e.status?.type?.completed);
  need(ep, 'finished games (status.type.completed)', finished.length > 0,
    `${finished.length} of ${events.length} in week ${doneWeek}`);

  // The week still to play: the betting line on games not yet kicked off
  // (vegas.js reads odds[0].details and overUnder). Only judged when that
  // week has games still to come; ESPN prices most of them by midweek.
  if (liveWeek && liveWeek !== doneWeek) {
    const up = await get(`${ep} (week to play)`, `${ESPN_SITE}/scoreboard?dates=${SEASON}&seasontype=2&week=${liveWeek}`);
    const pre = (Array.isArray(up?.events) ? up.events : []).filter((e) => e.status?.type?.state === 'pre');
    if (pre.length) {
      const priced = pre.filter((e) => {
        const o = e.competitions?.[0]?.odds?.[0];
        return o && isStr(o.details) && finite(o.overUnder);
      });
      need(`${ep} (week to play)`, 'odds[0].details and overUnder on most games to come', priced.length * 2 >= pre.length,
        `${priced.length} of ${pre.length} priced`);
      // weather.js: venue.indoor on every game, a forecast on some outdoor one.
      coverage(`${ep} (week to play)`, 'competitions[0].venue.indoor (boolean)', pre,
        (e) => typeof e.competitions?.[0]?.venue?.indoor === 'boolean');
      const outdoor = pre.filter((e) => e.competitions?.[0]?.venue?.indoor === false);
      if (outdoor.length) {
        need(`${ep} (week to play)`, 'weather.temperature or displayValue on an outdoor game',
          outdoor.some((e) => finite(e.weather?.temperature) || isStr(e.weather?.displayValue)), `${outdoor.length} outdoor, none with weather`);
      }
    }
  }

  // Summaries of a few finished games: box score, scoring plays, win
  // probability, drives. Stops once a game with a field goal has been seen,
  // since the field-goal distance is the one text parse the scoring leans on.
  const sums = [];
  for (const e of finished.slice(0, 4)) {
    const s = await get('espn summary', `${ESPN_SITE}/summary?event=${e.id}`);
    if (s) sums.push({ id: e.id, s });
    if (sums.some(({ s: x }) => (x.scoringPlays || []).some((p) => p?.type?.abbreviation === 'FG'))) break;
  }
  checkSummaries(sums);

  // The play feed of the first of those games.
  if (sums.length) await checkPlays(sums[0].id, sums[0].s);

  // Rosters: the bridge's source of ESPN athlete -> name/position.
  const r = await get('espn team roster', `${ESPN_SITE}/teams/kc/roster`);
  const groups = Array.isArray(r?.athletes) ? r.athletes : [];
  need('espn team roster', 'athletes[] grouped with items[]', groups.length > 0 && groups.every((g) => Array.isArray(g.items)),
    `${groups.length} groups`);
  const ath = groups.flatMap((g) => g.items || []);
  need('espn team roster', 'athletes (roster size)', ath.length >= 45, `${ath.length} athletes`);
  coverage('espn team roster', 'athletes[].items[].id', ath, (a) => finite(a.id));
  coverage('espn team roster', 'athletes[].items[].fullName', ath, (a) => isStr(a.fullName));
  coverage('espn team roster', 'athletes[].items[].position.abbreviation', ath, (a) => isStr(a.position?.abbreviation));
}

function checkSummaries(sums) {
  const ep = 'espn summary';
  if (!need(ep, 'at least one finished game summary', sums.length > 0)) return;
  const all = sums.map((x) => x.s);

  // Box score (normalizeBoxscore + scoring.js keys).
  const CAT_KEYS = {
    passing: ['completions/passingAttempts', 'passingYards', 'passingTouchdowns', 'interceptions'],
    rushing: ['rushingAttempts', 'rushingYards', 'rushingTouchdowns'],
    receiving: ['receptions', 'receivingYards', 'receivingTouchdowns', 'receivingTargets'],
    fumbles: ['fumbles', 'fumblesLost'],
    kicking: ['fieldGoalsMade/fieldGoalAttempts', 'longFieldGoalMade', 'extraPointsMade/extraPointAttempts'],
    defensive: ['defensiveTouchdowns'],
    interceptions: ['interceptions'],
  };
  const groups = all.flatMap((s) => (Array.isArray(s.boxscore?.players) ? s.boxscore.players : []));
  need(ep, 'boxscore.players[] (2 per game)', groups.length === 2 * all.length, `${groups.length} for ${all.length} games`);
  coverage(ep, 'boxscore.players[].team.id', groups, (g) => finite(g.team?.id));
  coverage(ep, 'boxscore.players[].team.abbreviation', groups, (g) => isStr(g.team?.abbreviation));
  for (const [cat, keys] of Object.entries(CAT_KEYS)) {
    const cats = groups.map((g) => (g.statistics || []).find((c) => c.name === cat)).filter(Boolean);
    if (!need(ep, `boxscore.players[].statistics[name=${cat}]`, cats.length === groups.length,
      `${cats.length} of ${groups.length} teams`)) continue;
    for (const k of keys) {
      coverage(ep, `boxscore.players[].statistics[${cat}].keys has ${k}`, cats, (c) => (c.keys || []).includes(k));
    }
    const rows = cats.flatMap((c) => c.athletes || []);
    if (cat === 'passing' || cat === 'receiving') {
      coverage(ep, `statistics[${cat}].athletes[].athlete.id`, rows, (a) => finite(a.athlete?.id));
      coverage(ep, `statistics[${cat}].athletes[].stats[] lines up with keys`, rows,
        (a) => Array.isArray(a.stats) && a.stats.length === (cats[0].keys || []).length);
    }
  }

  // Team stat lines: sacks and yards allowed come from the opponent's line.
  const tstats = all.flatMap((s) => (Array.isArray(s.boxscore?.teams) ? s.boxscore.teams : []));
  for (const name of ['sacksYardsLost', 'totalYards']) {
    coverage(ep, `boxscore.teams[].statistics[name=${name}].displayValue`, tstats,
      (t) => (t.statistics || []).some((x) => x.name === name && x.displayValue != null));
  }
  coverage(ep, 'boxscore.teams[].statistics sacksYardsLost reads "N-YY"', tstats,
    (t) => /^\d+-\d+$/.test(String((t.statistics || []).find((x) => x.name === 'sacksYardsLost')?.displayValue)));

  // Header: final score and the team codes the fumble walk resolves.
  const hdr = all.flatMap((s) => s.header?.competitions?.[0]?.competitors || []);
  need(ep, 'header.competitions[0].competitors[] (2 per game)', hdr.length === 2 * all.length, `${hdr.length}`);
  coverage(ep, 'header...competitors[].team.id', hdr, (c) => finite(c.team?.id));
  coverage(ep, 'header...competitors[].team.abbreviation', hdr, (c) => isStr(c.team?.abbreviation));
  coverage(ep, 'header...competitors[].score', hdr, (c) => finite(c.score));

  // Scoring plays: field-goal distance, 2-pt conversions, defensive scores.
  const sp = all.flatMap((s) => (Array.isArray(s.scoringPlays) ? s.scoringPlays : []));
  need(ep, 'scoringPlays[]', sp.length > 0, `${sp.length} across ${all.length} games`);
  coverage(ep, 'scoringPlays[].text', sp, (p) => isStr(p.text));
  coverage(ep, 'scoringPlays[].type.text', sp, (p) => isStr(p.type?.text));
  // Absent on three plays in weeks 1-12, so a floor, not "every".
  coverage(ep, 'scoringPlays[].type.abbreviation', sp, (p) => isStr(p.type?.abbreviation), 0.9);
  coverage(ep, 'scoringPlays[].team.id', sp, (p) => finite(p.team?.id));
  coverage(ep, 'scoringPlays[].awayScore/homeScore', sp, (p) => finite(p.awayScore) && finite(p.homeScore));
  const fgs = sp.filter((p) => p.type?.abbreviation === 'FG');
  if (need(ep, 'scoringPlays[] with a field goal (type.abbreviation FG)', fgs.length > 0,
    `none in ${all.length} games`)) {
    // espn.js FG_TEXT: "Brandon Aubrey 45 Yd Field Goal".
    coverage(ep, 'scoringPlays[FG].text reads "<name> NN Yd Field Goal"', fgs,
      (p) => /^(.+?)\s+(\d+)\s*Yd\s+Field\s+Goal/i.test(p.text || ''));
  }

  // Win probability: joins on the play feed's own ids (checked in checkPlays).
  const wp = all.flatMap((s) => (Array.isArray(s.winprobability) ? s.winprobability : []));
  need(ep, 'winprobability[]', wp.length > 0, `${wp.length} entries`);
  coverage(ep, 'winprobability[].playId', wp, (w) => isStr(String(w.playId ?? '')) && w.playId != null);
  coverage(ep, 'winprobability[].homeWinPercentage in 0..1', wp,
    (w) => Number.isFinite(w.homeWinPercentage) && w.homeWinPercentage >= 0 && w.homeWinPercentage <= 1);

  // Drives: the drive strip, plus the play-by-play the fumble and blocked-kick
  // counts walk.
  const drives = all.flatMap((s) => (Array.isArray(s.drives?.previous) ? s.drives.previous : []));
  need(ep, 'drives.previous[]', drives.length > 0, `${drives.length} drives`);
  coverage(ep, 'drives.previous[].id', drives, (d) => finite(d.id));
  coverage(ep, 'drives.previous[].team.abbreviation', drives, (d) => isStr(d.team?.abbreviation));
  coverage(ep, 'drives.previous[].description', drives, (d) => isStr(d.description));
  const dplays = drives.flatMap((d) => (Array.isArray(d.plays) ? d.plays : []));
  need(ep, 'drives.previous[].plays[]', dplays.length > 50, `${dplays.length} plays`);
  coverage(ep, 'drives...plays[].text', dplays, (p) => typeof p.text === 'string');
  coverage(ep, 'drives...plays[].type.text', dplays, (p) => isStr(p.type?.text), 0.99);
  coverage(ep, 'drives...plays[].start.team.id', dplays, (p) => finite(p.start?.team?.id), 0.95);
}

// The production path too: espn.fetchSummary on the same game must produce a
// box score with players, kicks and a defence, not a plausible empty one.
async function checkPlays(id, summary) {
  const ep = 'espn core plays';
  const d = await get(ep, `${ESPN_CORE}/events/${id}/competitions/${id}/plays?limit=400`);
  const items = Array.isArray(d?.items) ? d.items : [];
  need(ep, 'items[] (whole game in one page)', items.length > 100 && d?.pageCount === 1,
    `${items.length} items, pageCount ${d?.pageCount}`);
  need(ep, 'count', d?.count === items.length, `count ${d?.count} vs ${items.length} items`);
  coverage(ep, 'items[].id', items, (p) => finite(p.id));
  coverage(ep, 'items[].sequenceNumber', items, (p) => finite(p.sequenceNumber));
  coverage(ep, 'items[].type.text', items, (p) => isStr(p.type?.text), 0.99);
  coverage(ep, 'items[].awayScore/homeScore', items, (p) => finite(p.awayScore) && finite(p.homeScore));
  coverage(ep, 'items[].start.yardsToEndzone', items, (p) => p.start?.yardsToEndzone !== undefined, 0.95);
  const parts = items.flatMap((p) => p.participants || []);
  need(ep, 'items[].participants[]', parts.length > items.length / 2, `${parts.length} on ${items.length} plays`);
  // espn.js idFromRef: the athlete id is the last path segment of the $ref.
  coverage(ep, 'participants[].athlete.$ref ends in an athlete id', parts,
    (x) => /\/(\d+)(?:\?|$)/.test(String(x.athlete?.$ref || '')));
  coverage(ep, 'participants[].type (role)', parts, (x) => isStr(x.type));

  // The win-probability join: measured 2,604 of 2,604 on a full slate.
  const ids = new Set(items.map((p) => String(p.id)));
  const wp = Array.isArray(summary.winprobability) ? summary.winprobability : [];
  coverage('espn summary x core plays', 'winprobability[].playId found in the play feed', wp,
    (w) => ids.has(String(w.playId)));

  // Tail paging, which the live feed depends on: limit and page must both be
  // honoured (sort is ignored upstream, which is why the feed pages to the end).
  const p1 = await get('espn core plays (paged)', `${ESPN_CORE}/events/${id}/competitions/${id}/plays?limit=25&page=1`);
  const p2 = await get('espn core plays (paged)', `${ESPN_CORE}/events/${id}/competitions/${id}/plays?limit=25&page=2`);
  if (p1 && p2) {
    need('espn core plays (paged)', 'limit=25 honoured', (p1.items || []).length === 25, `${(p1.items || []).length} items`);
    need('espn core plays (paged)', 'pageCount', p1.pageCount === Math.ceil(items.length / 25),
      `${p1.pageCount} for ${items.length} plays`);
    need('espn core plays (paged)', 'page=2 returns the next plays', (p2.items || [])[0]?.id === items[25]?.id,
      `page 2 starts at ${(p2.items || [])[0]?.id}, play 26 is ${items[25]?.id}`);
  }

  const box = await fetchSummary(id).catch((e) => { need('espn.fetchSummary', 'did not throw', false, e.message); return null; });
  if (box) {
    const ep2 = 'espn.fetchSummary (production path)';
    need(ep2, 'teams (2)', box.teams.length === 2, `${box.teams.length}`);
    need(ep2, 'winProb keyed by play', box.winProb.size > 100, `${box.winProb.size} plays`);
    need(ep2, 'drives', box.drives.length > 5, `${box.drives.length}`);
    for (const t of box.teams) {
      need(ep2, `${t.abbr} categories passing/rushing/receiving`, ['passing', 'rushing', 'receiving'].every((c) => t.categories[c]?.rows?.length));
      const def = t.defense;
      need(ep2, `${t.abbr} defence counts not null`, def && ['sacks', 'ints', 'fumRec', 'blkKick', 'defTd', 'safeties', 'ptsAllowed', 'ff', 'stFf', 'stFumRec', 'stTd']
        .every((k) => def[k] != null), def ? JSON.stringify(def) : 'no defence');
    }
    const kicks = summary.scoringPlays.filter((p) => p.type?.abbreviation === 'FG').length;
    need(ep2, 'field goals parsed from scoringPlays', box.teams.reduce((a, t) => a + t.fgMade.length, 0) === kicks,
      `${box.teams.reduce((a, t) => a + t.fgMade.length, 0)} parsed of ${kicks}`);
  }
}

/* ------------------------------------------------------------ Sleeper */

// Projections: the win probability, the matchup preview, Streamers, the
// lineup-lock push. Only this (non-v1) form carries injury_status.
// For the tag comparison under the player list, below.
let projectionTags = null;               // player_id -> tag or null
let projectionRows = [];
let projectionsReadAt = 0;
{
  const ep = 'sleeper /projections/nfl';
  const qs = new URLSearchParams({ season_type: 'regular' });
  for (const p of ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']) qs.append('position[]', p);
  const d = await get(ep, `${SL}/projections/nfl/${SEASON}/${liveWeek}?${qs}`);
  if (need(ep, 'a list', Array.isArray(d), typeof d) && need(ep, 'rows', d.length > 500, `${d.length} rows for week ${liveWeek}`)) {
    coverage(ep, 'player_id', d, (r) => isStr(r.player_id));
    coverage(ep, 'stats (object)', d, (r) => isObj(r.stats));
    coverage(ep, 'player (object)', d, (r) => isObj(r.player));
    // The key must be present on every row; its value is null for a healthy player.
    coverage(ep, 'player.injury_status (key present)', d, (r) => isObj(r.player) && 'injury_status' in r.player);
    need(ep, 'player.injury_status (some tagged)', d.some((r) => isStr(r.player?.injury_status)), 'no row carries a tag');
    projectionTags = new Map(d.filter((r) => isObj(r.player)).map((r) => [String(r.player_id), r.player.injury_status || null]));
    projectionsReadAt = Date.now();
    projectionRows = d;
    // Next up (nextup.js) reads a concussion off the body part.
    need(ep, 'player.injury_body_part (some tagged rows)', d.some((r) => isStr(r.player?.injury_status) && isStr(r.player?.injury_body_part)), 'no tagged row names a body part');
    coverage(ep, 'player.position', d, (r) => isStr(r.player?.position));
    coverage(ep, 'player.first_name/last_name', d, (r) => r.player?.position === 'DEF' || isStr(r.player?.last_name));
    // Most rows are zero-projection filler (3,303 rows, 416 projected above 0,
    // week 13 measured 2026-12-04) and many of those carry no team, game or
    // opponent. Every row with points projected carries all three - that is
    // the row Streamers ranks and the lock reminder reads.
    const projected = d.filter((r) => Number(r.stats?.pts_ppr) > 0);
    need(ep, 'rows with stats.pts_ppr > 0', projected.length > 150, `${projected.length} of ${d.length}`);
    coverage(ep, 'team (rows projected > 0)', projected, (r) => isStr(r.team));
    coverage(ep, 'game_id (rows projected > 0)', projected, (r) => isStr(r.game_id));
    coverage(ep, 'opponent (rows projected > 0)', projected, (r) => isStr(r.opponent));
    const def = d.filter((r) => r.player?.position === 'DEF');
    need(ep, 'DEF rows keyed by team abbreviation', def.length >= 24 && def.every((r) => /^[A-Z]{2,3}$/.test(r.player_id)),
      `${def.length} DEF rows`);
    // winprob.ALIASES derives fgm_50_59/fgmiss from these.
    const k = d.filter((r) => r.player?.position === 'K' && r.stats);
    need(ep, 'kicker stats use fgm_50p', k.some((r) => 'fgm_50p' in r.stats), `${k.length} K rows`);
  }
}

// Weekly stats, v1: { pid: stats } - the season table and the defence audit.
{
  const ep = 'sleeper /v1/stats/nfl/regular';
  const d = await get(ep, `${SLEEPER}/stats/nfl/regular/${SEASON}/${doneWeek}`);
  if (need(ep, 'an object keyed by player id', isObj(d), Array.isArray(d) ? 'got a list' : typeof d)) {
    const rows = Object.values(d);
    need(ep, 'rows', rows.length > 1000, `${rows.length} for week ${doneWeek}`);
    // Scoring is a dot product with the league's settings, so the vocabulary
    // must stay the settings' vocabulary.
    for (const k of ['pass_yd', 'pass_td', 'rush_yd', 'rec', 'rec_yd', 'fum_lost', 'xpm', 'fgm_30_39', 'fgmiss']) {
      need(ep, `stat key ${k}`, rows.some((r) => isObj(r) && k in r), 'in no row');
    }
    const teams = Object.keys(d).filter((k) => /^[A-Z]{2,3}$/.test(k));
    need(ep, 'team defence rows keyed by abbreviation', teams.length >= 28, `${teams.length}`);
    const missing = teams.filter(t => !hasPointsAllowed(d[t]));
    need(ep, 'team defence key pts_allow or explicit shutout', !missing.length, missing.join(', '));
    for (const k of ['sack', 'int', 'yds_allow']) {
      need(ep, `team defence key ${k}`, teams.some((t) => isObj(d[t]) && k in d[t]), 'in no team row');
    }
  }
}

// Weekly stats, non-v1: one row per player-week with team and opponent - the
// Defences view (defvpos). Plus the schedule it is checked against.
{
  const ep = 'sleeper /stats/nfl (non-v1)';
  const qs = ['QB', 'RB', 'WR', 'TE', 'K'].map((p) => `position[]=${p}`).join('&');
  const d = await get(ep, `${SL}/stats/nfl/${SEASON}/${doneWeek}?season_type=regular&${qs}`);
  const sch = await get('sleeper /schedule/nfl/regular', `${SL}/schedule/nfl/regular/${SEASON}`);
  let games = null;
  if (need('sleeper /schedule/nfl/regular', 'a list', Array.isArray(sch))) {
    need('sleeper /schedule/nfl/regular', 'games (272 in a 17-game season)', sch.length === 272, `${sch.length}`);
    coverage('sleeper /schedule/nfl/regular', 'week/home/away/status', sch,
      (g) => Number.isInteger(g.week) && isStr(g.home) && isStr(g.away) && isStr(g.status));
    need('sleeper /schedule/nfl/regular', 'status "complete" on finished games',
      sch.some((g) => g.status === 'complete'), 'no game reads complete');
    games = new Set(sch.filter((g) => g.week === doneWeek).flatMap((g) => [`${g.home}|${g.away}`, `${g.away}|${g.home}`]));
  }
  if (need(ep, 'a list', Array.isArray(d)) && need(ep, 'rows', d.length > 300, `${d.length}`)) {
    coverage(ep, 'player.position', d, (r) => isStr(r.player?.position));
    coverage(ep, 'stats (object)', d, (r) => isObj(r.stats));
    const fantasy = d.filter((r) => ['QB', 'RB', 'WR', 'TE', 'K'].includes(r.player?.position));
    // Measured 8,280 of 8,280 QB/RB/WR/TE/K rows over weeks 1-12.
    coverage(ep, 'team and opponent', fantasy, (r) => isStr(r.team) && isStr(r.opponent));
    if (games) coverage(ep, '(team, opponent) is a game on the schedule', fantasy.filter((r) => r.team && r.opponent),
      (r) => games.has(`${r.team}|${r.opponent}`));
  }
}

// Trending adds: parsed by the page's own parser, which throws on any other shape.
{
  const ep = 'sleeper /v1/players/nfl/trending/add';
  const d = await get(ep, `${SLEEPER}${TRENDING_PATH}`);
  if (d) {
    let parsed = null;
    try { parsed = parseTrending(d); } catch (e) { need(ep, 'season.parseTrending accepts it', false, e.message); }
    if (parsed) {
      need(ep, 'season.parseTrending accepts it', true);
      need(ep, 'rows (limit 100)', parsed.size > 0 && d.length <= 100, `${d.length} rows`);
    }
  }
}

// The player dictionary: the bridge's input and every name on the page.
if (WITH_PLAYERS) {
  const ep = 'sleeper /v1/players/nfl';
  const d = await get(ep, `${SLEEPER}/players/nfl`);
  if (need(ep, 'an object keyed by player id', isObj(d))) {
    const rows = Object.values(d);
    const active = rows.filter((p) => p?.active && p?.team);
    need(ep, 'active players on a team', active.length > 1500, `${active.length}`);
    coverage(ep, 'full_name or first/last (active, on a team)', active,
      (p) => isStr(p.full_name) || isStr(p.last_name));
    coverage(ep, 'position (active, on a team)', active, (p) => isStr(p.position), 0.99);
    // espn_id is a fast path only (null for ~74%), but the key itself must stay.
    need(ep, 'espn_id key', active.some((p) => 'espn_id' in p && p.espn_id != null), 'no active player has one');
    // Handcuffs (handcuffs.js) read depth_chart_order on running backs; a
    // starter per team at the least.
    const rbOrder = active.filter((p) => p.position === 'RB' && Number.isFinite(Number(p.depth_chart_order)) && p.depth_chart_order != null);
    need(ep, 'depth_chart_order on active RBs (>= 32 with one)', rbOrder.length >= 32, `${rbOrder.length}`);
    // Next up (nextup.js) reads the order at QB, WR and TE too, and a
    // receiver's room is his depth_chart_position (LWR/RWR/SWR).
    for (const pos of ['QB', 'WR', 'TE']) {
      const n = active.filter((p) => p.position === pos && p.depth_chart_order != null && Number.isFinite(Number(p.depth_chart_order))).length;
      need(ep, `depth_chart_order on active ${pos}s (>= 32 with one)`, n >= 32, `${n}`);
    }
    const wrSpots = active.filter((p) => p.position === 'WR' && ['LWR', 'RWR', 'SWR'].includes(p.depth_chart_position)).length;
    need(ep, 'depth_chart_position LWR/RWR/SWR on active WRs (>= 64)', wrSpots >= 64, `${wrSpots}`);
    // The page and gridiron take a player's tag off his projection row, not
    // from here. Both were read within this minute, so they should agree. The
    // counts are printed; only a source gone blank or wild fails.
    if (projectionTags) {
      const FANTASY = ['QB', 'RB', 'WR', 'TE', 'K'];
      const pool = Object.entries(d).filter(([, p]) => p?.team && FANTASY.includes(p.position));
      const withRow = pool.filter(([id]) => projectionTags.has(id));
      const differ = withRow.filter(([id, p]) => (p.injury_status || null) !== projectionTags.get(id));
      const tagged = pool.filter(([, p]) => p.injury_status);
      const noRow = tagged.filter(([id]) => !projectionTags.has(id));
      const by = (list, key) => {
        const n = {};
        for (const x of list) n[key(x)] = (n[key(x)] || 0) + 1;
        return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
      };
      console.log(`tags, projection rows against the player list: ${pool.length} players on a team, ${withRow.length} with a row, ${differ.length} differ`);
      console.log(`  differ (list -> row): ${by(differ, ([id, p]) => `${p.injury_status || 'none'} -> ${projectionTags.get(id) || 'none'}`)}`);
      console.log(`  tagged in the list: ${tagged.length}; of them with no row: ${noRow.length} (${by(noRow, ([, p]) => p.injury_status)})`);
      console.log(`  no row, by position: ${by(pool.filter(([id]) => !projectionTags.has(id)), ([, p]) => p.position)}`);
      const RESERVE = ['Out', 'IR', 'PUP', 'Sus', 'Doubtful', 'Questionable'];
      const seen = [...new Set([...RESERVE, ...tagged.map(([, p]) => p.injury_status)])];
      console.log(`  with a row, by tag in the list: ${seen.map((t) => {
        const at = tagged.filter(([, p]) => p.injury_status === t);
        return `${t} ${at.filter(([id]) => projectionTags.has(id)).length}/${at.length}`;
      }).join(', ')}`);
      // Does a row say when its tag was set?
      const stamp = (get) => {
        const ts = projectionRows.map(get).map(Number).filter((t) => t > 1e12).sort((a, b) => a - b);
        const iso = (t) => new Date(t).toISOString().slice(0, 16);
        return ts.length ? `${ts.length} rows, ${iso(ts[0])} to ${iso(ts[ts.length - 1])}, median ${iso(ts[ts.length >> 1])}` : 'none';
      };
      const timeKeys = (o) => Object.keys(o || {}).filter((k) => /updat|modif|date|_at$/i.test(k));
      const keysOf = (pick) => [...new Set(projectionRows.flatMap((r) => timeKeys(pick(r))))];
      for (const k of keysOf((r) => r)) console.log(`  row.${k}: ${stamp((r) => r[k])}`);
      for (const k of keysOf((r) => r.player)) console.log(`  row.player.${k}: ${stamp((r) => r.player?.[k])}`);
      // Is the tag joined when the request is answered, or frozen with the
      // week's batch? A week finished long ago tells the two apart: its rows
      // must carry today's tags. Both repos rely on that.
      const oldWeek = Math.max(1, doneWeek - 5);
      const oldRows = oldWeek < doneWeek ? await get('sleeper /projections/nfl (finished week)',
        `${SL}/projections/nfl/${SEASON}/${oldWeek}?${new URLSearchParams([['season_type', 'regular'], ...FANTASY.map((x) => ['position[]', x])])}`) : null;
      if (Array.isArray(oldRows)) {
        const oldTags = new Map(oldRows.filter((r) => isObj(r.player)).map((r) => [String(r.player_id), r.player.injury_status || null]));
        const both = pool.filter(([id]) => oldTags.has(id));
        const same = both.filter(([id, p]) => (p.injury_status || null) === oldTags.get(id));
        const taggedBoth = both.filter(([, p]) => p.injury_status);
        const taggedSame = taggedBoth.filter(([id, p]) => p.injury_status === oldTags.get(id));
        const written = Math.max(0, ...oldRows.map((r) => Number(r.updated_at) || 0));
        console.log(`  week ${oldWeek} rows, last written ${written ? new Date(written).toISOString().slice(0, 16) : 'unknown'}: ${same.length} of ${both.length} tags equal today's; `
          + `of the ${taggedBoth.length} tagged today, ${taggedSame.length} are tagged the same`);
        need('sleeper /projections/nfl', "a finished week's rows carry today's injury tags (>= 90% of the tagged)",
          taggedBoth.length > 0 && taggedSame.length >= 0.9 * taggedBoth.length, `${taggedSame.length} of ${taggedBoth.length}`);
      }
      console.log(`  read ${Math.round((Date.now() - projectionsReadAt) / 1000)} s apart; ${cacheHeaders.join(' | ')}`);
      need('sleeper /projections/nfl', 'injury tags agree with the player list (>= 90%)',
        withRow.length > 0 && differ.length <= 0.1 * withRow.length, `${differ.length} of ${withRow.length} differ`);
    }
    const defs = rows.filter((p) => p?.position === 'DEF');
    need(ep, 'team defences (position DEF)', defs.length >= 32, `${defs.length}`);
  }
} else {
  skipped.push('sleeper /v1/players/nfl (--no-players)');
}

// League endpoints, only when an id is supplied. Never printed.
if (LEAGUE) {
  const ep = 'sleeper /v1/league/<id>';
  const lg = await get(ep, `${SLEEPER}/league/${encodeURIComponent(LEAGUE)}`);
  if (lg) {
    need(ep, 'scoring_settings (object)', isObj(lg.scoring_settings));
    need(ep, 'roster_positions[]', Array.isArray(lg.roster_positions) && lg.roster_positions.length > 0);
    need(ep, 'settings.playoff_week_start', 'playoff_week_start' in (lg.settings || {}));
    need(ep, 'previous_league_id (key)', 'previous_league_id' in lg);
  }
  const ro = await get(`${ep}/rosters`, `${SLEEPER}/league/${encodeURIComponent(LEAGUE)}/rosters`);
  if (need(`${ep}/rosters`, 'a list', Array.isArray(ro) && ro.length > 0)) {
    coverage(`${ep}/rosters`, 'roster_id, owner_id, settings.wins', ro,
      (r) => Number.isInteger(r.roster_id) && 'owner_id' in r && Number.isInteger(r.settings?.wins));
  }
  // Title odds (playoffs.js liveBracket / templateBracket): r, m, the two
  // slots or where they come from, and p on the final. Only checked when
  // Sleeper has a bracket for the league; an empty list is not drift.
  const wb = await get(`${ep}/winners_bracket`, `${SLEEPER}/league/${encodeURIComponent(LEAGUE)}/winners_bracket`);
  if (Array.isArray(wb) && wb.length) {
    coverage(`${ep}/winners_bracket`, 'r, m, t1/t1_from, t2/t2_from', wb,
      (g) => Number.isInteger(g.r) && Number.isInteger(g.m)
        && ('t1' in g || 't1_from' in g) && ('t2' in g || 't2_from' in g));
    need(`${ep}/winners_bracket`, 'one game with p 1 (the final)', wb.filter((g) => g.p === 1).length === 1);
  }
  const mu = await get(`${ep}/matchups/<week>`, `${SLEEPER}/league/${encodeURIComponent(LEAGUE)}/matchups/${doneWeek}`);
  if (need(`${ep}/matchups/<week>`, 'a list', Array.isArray(mu) && mu.length > 0)) {
    coverage(`${ep}/matchups/<week>`, 'roster_id, matchup_id, points, starters[], players_points', mu,
      (m) => Number.isInteger(m.roster_id) && 'matchup_id' in m && finite(m.points)
        && Array.isArray(m.starters) && isObj(m.players_points));
  }
} else {
  skipped.push('sleeper league/rosters/matchups (set GZ_LEAGUE_ID)');
}

/* ------------------------------------------------------------ gridiron */

// The win-probability constants were fitted in Kejjeh/gridiron and copied
// here (docs/live_pwin_v1.json, then js/winprob-consts.js, which
// tools/pwin-source-test.mjs pins to it offline). A refit on gridiron's main
// that never reached this repo would leave the header on the old model with
// nothing red; this is where it turns red.
const GRIDIRON_PWIN = 'https://raw.githubusercontent.com/Kejjeh/gridiron/main/data/reference/live_pwin_v1.json';
{
  const ep = 'gridiron live_pwin_v1.json';
  const live = await get(ep, GRIDIRON_PWIN);
  if (live) {
    const mine = JSON.parse(readFileSync(new URL('../docs/live_pwin_v1.json', import.meta.url), 'utf8'));
    const diff = compareToSource(live, mine);
    need(ep, 'version, a, b, g, k equal docs/live_pwin_v1.json', diff.length === 0, diff.join('; '));
  }
}

// gridiron's public feed (js/gridiron-feed.js), read by the header button
// when Settings -> "gridiron's board" is on. readFeed() refuses a shape it
// cannot read; this is where a schema change on gridiron's side turns red
// before a user sees the button go grey.
{
  const ep = 'gridiron gamezone.json';
  const live = await get(ep, GRIDIRON_FEED_URL);
  if (live) {
    let feed = null, err = '';
    try { feed = readGridironFeed(live, Date.now()); } catch (e) { err = e.message; }
    need(ep, `schema ${GRIDIRON_SCHEMA}, generated, week, actions[], ir_traps[]`, !!feed, err);
    const acts = Array.isArray(live.actions) ? live.actions : [];
    need(ep, 'actions[].status, urgency, title are strings',
      acts.every((a) => a && typeof a.status === 'string' && typeof a.urgency === 'string' && typeof a.title === 'string'));
    const traps = Array.isArray(live.ir_traps) ? live.ir_traps : [];
    need(ep, 'ir_traps[].name, text are strings',
      traps.every((t) => t && typeof t.name === 'string' && typeof t.text === 'string'));
  }
}

// gridiron's alert ledger, which the Worker pushes to phones
// (worker/src/gridiron-alerts.js): the bot's open "Gridiron alerts" issue, and
// its comments still in the shape alertTitles() reads. Anonymous, as the
// Worker falls back to.
{
  const ep = 'gridiron alerts issue';
  const cfg = { owner: 'Kejjeh', repo: 'gridiron', token: '' };
  const rows = await get(ep, issuesRequest(cfg).url);
  if (rows) {
    let n = null, err = '';
    try { n = pickIssue(rows); } catch (e) { err = e.message; }
    need(ep, `an open "Gridiron alerts" issue by ${ALERT_BOT}`, n != null, err);
    if (n != null) {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const cs = await get('gridiron alerts comments', commentsRequest(cfg, n, since).url);
      if (Array.isArray(cs)) {
        const marked = cs.filter((c) => c?.user?.login === ALERT_BOT && ALERT_MARKER.test(String(c.body || '')));
        const counted = marked.filter((c) => /\*\*\d+ new\*\*/.test(c.body));
        need('gridiron alerts comments', 'every "N new" comment has "- **title**" bullets',
          counted.every((c) => alertTitles(c.body).length > 0),
          `${counted.filter((c) => !alertTitles(c.body).length).length} of ${counted.length} read no title`);
      }
    }
  }
}

/* ------------------------------------------------------------ report */

const kb = (b) => `${(b / 1024).toFixed(0)} KB`;
const byEp = new Map();
for (const t of timings) {
  const e = byEp.get(t.endpoint) || { n: 0, ms: 0, bytes: 0 };
  e.n += 1; e.ms += t.ms; e.bytes += t.bytes;
  byEp.set(t.endpoint, e);
}
console.log('\nfetched (raw bytes, wall time):');
for (const [ep, e] of byEp) console.log(`  ${ep.padEnd(40)} ${String(e.n).padStart(2)} x  ${kb(e.bytes).padStart(8)}  ${e.ms} ms`);
for (const s of skipped) console.log(`  SKIPPED ${s}`);

console.log(`\n${checks - failures.length} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
