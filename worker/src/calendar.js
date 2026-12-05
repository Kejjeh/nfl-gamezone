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
import { sameTeam } from './swing.js';

const DEF_ID = /^[A-Z]{2,3}$/;

// Kickoff to an assumed final whistle. Only the start matters (the lineup
// locks then); the length is so the event looks like a game in a calendar.
export const GAME_MINUTES = 210;

// How long a calendar app, and Cloudflare's edge, may keep a copy. Lineups
// change until kickoff; a calendar app polls on its own schedule anyway
// (hours, not minutes), so a shorter value would buy nothing.
export const CALENDAR_MAX_AGE_S = 1800;

// The query string, checked as strictly as POST /matchup checks its body.
export function calendarParams(search) {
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
// A starter whose team is on no game is a bye (or a free agent) and gets no
// event; one with no projection row who is not a defence cannot be placed at
// all. Both are returned, never dropped silently.
export function startersByGame({ starters, pool, games }) {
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
    const game = row.team
      ? games.find((g) => sameTeam(g.home.abbr, row.team) || sameTeam(g.away.abbr, row.team))
      : null;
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
export function icsTime(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

// TEXT values escape backslash, semicolon, comma and newlines (3.3.11).
export function escapeText(s) {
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
export function foldLine(line) {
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
export function buildICS({ events, now, leadMin, leagueId, rosterId, week, noGame = [], unplaced = [] }) {
  const stamp = icsTime(now);
  const notes = [
    week ? `Your starters' kickoffs, ${week.type === 'post' ? 'playoff ' : ''}week ${week.week} of ${week.season}.` : 'No NFL week on the scoreboard.',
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
