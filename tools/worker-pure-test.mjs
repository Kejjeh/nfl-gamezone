// The Worker's lineup fix (worker/src/fix.js), IR-slot check
// (worker/src/lineup.js) and calendar feed (worker/src/calendar.js): offline
// and deterministic.
//
// Rows are shaped like Sleeper's /projections/nfl/<season>/<week> and
// /league/<id>/rosters replies; games like index.js normalizeGames(). Every
// projection here is worked out by hand: scoring is 0.1 a rushing or
// receiving yard and 3 a field goal.
//
// The ICS checks use a validator written here from RFC 5545, not the
// builder's own folding, so a folding bug cannot pass by agreeing with itself.
import {
  slotLabels, projectionPool, leagueRosters, hasFixable, bestFixes, fixText,
} from '../worker/src/fix.js';
import {
  calendarParams, startersByGame, buildICS, foldLine, escapeText, icsTime,
} from '../worker/src/calendar.js';
import {
  checkLineup, lineupRows, lockMessage, reserveAllowed, irTraps, irText,
} from '../worker/src/lineup.js';

let passed = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failures.push(`${name}${detail ? ` :: ${detail}` : ''}`);
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (name, fn, re) => {
  try { fn(); failures.push(`${name} :: did not throw`); } catch (e) { ok(name, re.test(String(e.message)), String(e.message)); }
};

/* ------------------------------------------------------------ fixtures */

const scoring = { rush_yd: 0.1, rec_yd: 0.1, fgm: 3 };

const game = (id, home, away, iso, state = 'pre') => ({
  id, date: iso, state, period: 0, clock: '0:00', home: { abbr: home, score: 0 }, away: { abbr: away, score: 0 },
});
const GAMES = [
  game('g1', 'KC', 'BUF', '2026-12-06T18:00:00Z'),
  game('g2', 'SF', 'SEA', '2026-12-06T21:05:00Z'),
  game('g3', 'WSH', 'NYG', '2026-12-06T18:00:00Z', 'in'),   // under way: locked
  game('g4', 'MIA', 'NE', '2026-12-08T01:15:00Z'),
];

const row = (pid, first, last, pos, team, stats, injury = null, extra = {}) => ({
  player_id: pid, team, opponent: extra.opp === undefined ? 'OPP' : extra.opp,
  game_id: extra.gameId === undefined ? `gm-${team}` : extra.gameId, stats,
  player: { first_name: first, last_name: last, position: pos, team, injury_status: injury },
});
const PROJ = [
  // my starters
  row('qb1', 'Kay', 'Cee', 'QB', 'KC', { pass_yd: 250 }),
  row('rb1', 'Ruth', 'Out', 'RB', 'KC', { rush_yd: 60 }, 'Out'),
  row('wr1', 'Bea', 'Bye', 'WR', 'BAL', { adp_dd_ppr: 1 }, null, { gameId: null, opp: null }),
  // my bench
  row('rb2', 'Kay', 'Moore', 'RB', 'SF', { rush_yd: 42 }),        // 4.2
  row('rb3', 'Big', 'Bench', 'RB', 'MIA', { rush_yd: 90 }, 'Doubtful'),  // out
  row('rb4', 'Sun', 'Day', 'RB', 'WSH', { rush_yd: 99 }),         // game under way
  row('wr2', 'Wes', 'Two', 'WR', 'NE', { rec_yd: 30 }),           // 3.0
  row('ir1', 'Ira', 'Reserve', 'RB', 'SEA', { rush_yd: 120 }),    // on my IR slot
  row('tx1', 'Tex', 'Taxi', 'WR', 'SF', { rec_yd: 110 }),         // on my taxi
  // free agents
  row('fa1', 'Lou', 'Lutz', 'RB', 'BUF', { rush_yd: 60 }),        // 6.0
  row('fa2', 'Al', 'Most', 'RB', 'SEA', { rush_yd: 55 }),         // 5.5
  row('fa3', 'Ozzie', 'Hurt', 'RB', 'KC', { rush_yd: 200 }, 'Out'),
  row('fa4', 'Kip', 'Kick', 'K', 'NYG', { fgm: 3 }),              // locked (g3 in)
  row('fa5', 'Kim', 'Leg', 'K', 'MIA', { fgm: 2 }),               // 6.0
  row('fa6', 'Wil', 'Fill', 'K', 'SF', { fgm: 0 }, null, { opp: null }),  // filler
  row('fa7', 'Wade', 'Wide', 'WR', 'SEA', { rec_yd: 45 }),        // 4.5
  // rostered elsewhere
  row('own1', 'Star', 'Elsewhere', 'RB', 'SEA', { rush_yd: 300 }),
];
const ROSTERS = [
  { roster_id: 1, players: ['qb1', 'rb1', 'wr1', 'rb2', 'rb3', 'rb4', 'wr2', 'ir1', 'tx1'],
    starters: ['qb1', 'rb1', 'wr1', '0'], reserve: ['ir1'], taxi: ['tx1'] },
  { roster_id: 2, players: ['own1'], starters: ['own1'], reserve: null, taxi: null },
];
const POSITIONS = ['QB', 'RB', 'WR', 'K', 'BN', 'BN', 'BN', 'IR', 'TAXI'];
const STARTERS = ['qb1', 'rb1', 'wr1', '0'];

/* ------------------------------------------------------------- fix.js */

eq('slotLabels: bench, IR and taxi are not lineup slots', slotLabels(POSITIONS), ['QB', 'RB', 'WR', 'K']);
eq('slotLabels: no list is null, never an empty lineup', slotLabels(undefined), null);

const pool = projectionPool(PROJ);
eq('projectionPool: keeps the page\'s row shape',
  pool.get('fa1'), { stats: { rush_yd: 60 }, injury: null, pos: 'RB', name: 'Lou Lutz', team: 'BUF', opp: 'OPP', gameId: 'gm-BUF' });
ok('projectionPool: a bye row is kept', pool.get('wr1')?.team === 'BAL');
throws('projectionPool: an empty list is an error', () => projectionPool([]), /empty/);
throws('projectionPool: a reply that is not a list is an error', () => projectionPool({ error: 1 }), /not a list/);

const rosters = leagueRosters(ROSTERS, 1);
ok('leagueRosters: owned covers every roster, IR and taxi included',
  ['own1', 'ir1', 'tx1', 'rb2'].every((p) => rosters.owned.has(p)) && !rosters.owned.has('fa1'));
eq('leagueRosters: finds my roster', rosters.mine.roster_id, 1);
throws('leagueRosters: an empty reply is an error, not "nobody owns anyone"', () => leagueRosters([], 1), /empty/);
throws('leagueRosters: my roster missing is an error', () => leagueRosters(ROSTERS, 9), /roster 9/);

const rows = lineupRows(PROJ, new Set(STARTERS));
const { issues } = checkLineup({ starters: STARTERS, rows, games: GAMES, window: null });
eq('checkLineup: issues carry their lineup slot', issues.map((i) => [i.index, i.kind]),
  [[1, 'out'], [2, 'bye'], [3, 'empty']]);
ok('hasFixable: out, bye and empty are fixable', hasFixable(issues));
ok('hasFixable: an unreadable starter alone is not', !hasFixable([{ kind: 'unknown' }]));

const args = { issues, starters: STARTERS, slots: slotLabels(POSITIONS), scoring, pool, rosters, games: GAMES };
const res = bestFixes(args);
eq('bestFixes: no reason when every input is there', res.reason, null);
const byIdx = Object.fromEntries(res.fixes.map((f) => [f.index, f]));
// RB slot (Ruth Out): bench Moore 4.2 is the best legal bench RB - Big Bench
// is Doubtful, Sun Day's game is under way, Ira is on IR. FA Lutz 6.0 beats
// him, so both are offered.
eq('bestFixes: the out RB gets the best legal bench RB and a better FA',
  [byIdx[1]?.bench?.pid, byIdx[1]?.fa?.pid], ['rb2', 'fa1']);
ok('bestFixes: the projection is under the league\'s rules', Math.abs(byIdx[1].bench.proj - 4.2) < 1e-9
  && Math.abs(byIdx[1].fa.proj - 6) < 1e-9, JSON.stringify(byIdx[1]));
// WR slot (bye): bench Wes 3.0; FA Wade 4.5 beats him. Taxi Tex (11.0) is
// never offered.
eq('bestFixes: a bye WR - taxi is never suggested', [byIdx[2]?.bench?.pid, byIdx[2]?.fa?.pid], ['wr2', 'fa7']);
// K slot (empty): no bench K; Kip is locked, Wil is filler, so Kim.
eq('bestFixes: an empty K - locked and filler kickers skipped', [byIdx[3]?.bench, byIdx[3]?.fa?.pid, byIdx[3]?.who],
  [null, 'fa5', 'empty K']);

// The same free agent is never offered for two holes.
{
  const two = ['qb1', 'rb1', '0', '0'];
  const r2 = bestFixes({
    ...args,
    starters: two,
    slots: ['QB', 'RB', 'RB', 'RB'],
    issues: checkLineup({ starters: two, rows, games: GAMES, window: null }).issues,
    // Here nobody holds Ira on IR, so he is a free agent like any other.
    rosters: leagueRosters([{ roster_id: 1, players: two, starters: two }, ROSTERS[1]], 1),
  });
  const picks = r2.fixes.map((f) => f.fa?.pid);
  eq('bestFixes: three RB holes, no bench - three different free agents, best first', picks, ['ir1', 'fa1', 'fa2']);
}

// A bench player who beats every free agent is offered alone; the free agent
// is not mentioned.
{
  const strong = new Map([...pool, ['rb2', { ...pool.get('rb2'), stats: { rush_yd: 80 } }]]);   // 8.0
  const r = bestFixes({ ...args, pool: strong });
  const f = r.fixes.find((x) => x.index === 1);
  eq('bestFixes: a bench player better than any free agent - no free agent offered', [f?.bench?.pid, f?.fa], ['rb2', null]);
}

// A player already starting in another slot (here the FLEX) is not "bench".
{
  const st = ['qb1', 'rb1', 'rb2', '0'];
  const r = bestFixes({
    ...args,
    starters: st,
    slots: ['QB', 'RB', 'FLEX', 'K'],
    issues: checkLineup({ starters: st, rows: lineupRows(PROJ, new Set(st)), games: GAMES, window: null }).issues,
  });
  const f = r.fixes.find((x) => x.index === 1);
  ok('bestFixes: a starter in the FLEX is never offered as the bench swap', f && f.bench?.pid !== 'rb2', JSON.stringify(f));
}

// A bench player who only fits through a slot he cannot take is not offered.
{
  const r3 = bestFixes({ ...args, slots: ['QB', 'TE', 'WR', 'K'] });
  ok('bestFixes: no RB is suggested for a TE slot', !r3.fixes.some((f) => f.index === 1));
}

// Missing inputs: no fix at all, and the reason says which.
for (const [why, patch, re] of [
  ['slot labels that do not line up', { slots: ['QB', 'RB'] }, /2 lineup slots for 4 starters/],
  ['no roster_positions', { slots: null }, /roster_positions/],
  ['no scoring rules', { scoring: {} }, /scoring/],
  ['no projections', { pool: new Map() }, /projections/],
  ['no rosters', { rosters: null }, /rosters/],
]) {
  const r = bestFixes({ ...args, ...patch });
  ok(`bestFixes: ${why} - no fix, and the reason is named`, r.fixes.length === 0 && re.test(r.reason || ''), JSON.stringify(r));
}
eq('bestFixes: nothing fixable is no fix and no reason', bestFixes({ ...args, issues: [] }), { fixes: [], reason: null });

// The words.
eq('fixText: one hole, both options',
  fixText([byIdx[1]]), 'Fix: start Kay Moore (+4.2), or add FA Lou Lutz (+6.0).');
eq('fixText: one hole, free agent only', fixText([byIdx[3]]), 'Fix: add FA Kim Leg (+6.0).');
eq('fixText: several holes name which is which', fixText(res.fixes),
  'Fix: start Kay Moore for Ruth Out (+4.2) or add FA Lou Lutz (+6.0); start Wes Two for Bea Bye (+3.0) or add FA Wade Wide (+4.5); add FA Kim Leg for empty K (+6.0).');
eq('fixText: nothing is the empty string', fixText([]), '');
eq('lockMessage: the fix rides between the names and the kickoff time',
  lockMessage([issues[0]], 50, 'Fix: start Kay Moore (+4.2).').body,
  'Ruth Out (Out). Fix: start Kay Moore (+4.2). Kickoff in 50 min.');

/* ------------------------------------------------------- the IR slot */

// The league settings block as gridiron read it off its own league (the
// reserve_* keys of a live /league/<id> reply, 2026-09): six switches on,
// plus reserve_slots, which is a count.
const LEAGUE_SETTINGS = {
  reserve_allow_na: 1, reserve_allow_doubtful: 1, reserve_allow_dnr: 1, reserve_allow_out: 1,
  reserve_allow_sus: 1, reserve_slots: 1, reserve_allow_cov: 1, waiver_budget: 100,
};
const ALLOWED = reserveAllowed(LEAGUE_SETTINGS);
eq('reserveAllowed: IR plus every switch that is on, never reserve_slots',
  [...ALLOWED].sort(), ['COV', 'DNR', 'DOUBTFUL', 'IR', 'NA', 'OUT', 'SUS']);
eq('reserveAllowed: a switch that is off is not allowed',
  reserveAllowed({ reserve_allow_out: 0, reserve_allow_doubtful: 1 }).sort(), ['DOUBTFUL', 'IR']);
eq('reserveAllowed: a league that allows nothing else still allows IR', reserveAllowed({}), ['IR']);
eq('reserveAllowed: no settings is null (unknown), never "IR only"', reserveAllowed(undefined), null);
eq('reserveAllowed: a list is not settings', reserveAllowed([]), null);

const irRows = (injury, team = 'SEA') => ({ ir1: { name: 'Ira Reserve', pos: 'RB', team, injury } });
const trapOf = (injury, extra = {}) => irTraps({
  reserve: ['ir1'], rows: irRows(injury, extra.team), allowed: 'allowed' in extra ? extra.allowed : ALLOWED, games: GAMES,
});
eq('irTraps: tagged IR is allowed there', trapOf('IR'), []);
eq('irTraps: tagged Out is allowed where the league allows Out', trapOf('Out'), []);
eq('irTraps: tags are compared case-blind and trimmed', trapOf(' doubtful '), []);
eq('irTraps: activated (no tag) is the week-10 trap',
  trapOf(null), [{ pid: 'ir1', name: 'Ira Reserve', tag: '', kind: 'ir trap', locked: false }]);
eq('irTraps: Questionable is a trap', trapOf('Questionable').map((t) => [t.kind, t.tag]), [['ir trap', 'Questionable']]);
eq('irTraps: Out is a trap in a league that does not allow Out',
  trapOf('Out', { allowed: ['IR'] }).map((t) => t.kind), ['ir trap']);
eq('irTraps: his game under way marks him locked', trapOf(null, { team: 'WSH' }).map((t) => t.locked), [true]);
eq('irTraps: a team with no game (bye) is not locked', trapOf(null, { team: 'BAL' }).map((t) => t.locked), [false]);
eq('irTraps: no projection row is named as unknown, never passed',
  irTraps({ reserve: ['ghost'], rows: {}, allowed: ALLOWED, games: GAMES }),
  [{ pid: 'ghost', name: 'ghost', tag: null, kind: 'ir unknown', locked: false }]);
eq('irTraps: unread league settings make every IR player unknown',
  trapOf('IR', { allowed: null }).map((t) => t.kind), ['ir unknown']);
eq('irTraps: an empty or missing slot is nothing to check',
  [irTraps({ reserve: null, rows: {}, allowed: ALLOWED, games: GAMES }),
    irTraps({ reserve: ['0'], rows: {}, allowed: ALLOWED, games: GAMES })], [[], []]);

eq('irText: the trap says what to do and by when',
  irText(trapOf(null)),
  'IR slot: move Ira Reserve (no injury tag) out before your first kickoff, or Sleeper blocks every lineup move, add and drop.');
eq('irText: a locked trap says it cannot be moved',
  irText(trapOf('Questionable', { team: 'WSH' })),
  'IR slot: Ira Reserve (tagged Questionable) is not allowed there and his game has started - Sleeper blocks every lineup move until it ends.');
eq('irText: unknown asks for a check, never says fine',
  irText(irTraps({ reserve: ['ghost'], rows: {}, allowed: ALLOWED, games: GAMES })),
  "IR slot: could not check ghost's tag - check he is still allowed there.");

const trap = trapOf(null);
eq('lockMessage: an IR trap alone is a reminder', lockMessage([], 50, '', trap),
  { title: 'Lineup: fix your IR slot', body: `${irText(trap)} Kickoff in 50 min.`, tag: 'gz-lock' });
eq('lockMessage: the IR slot goes first, then the starters',
  lockMessage([issues[0]], 50, 'Fix: start Kay Moore (+4.2).', trap),
  { title: 'Lineup: IR slot + 1 starter to fix',
    body: `${irText(trap)} Ruth Out (Out). Fix: start Kay Moore (+4.2). Kickoff in 50 min.`, tag: 'gz-lock' });
eq('lockMessage: no trap leaves the old message unchanged',
  lockMessage([issues[0]], 50, '', []), lockMessage([issues[0]], 50));
eq('lockMessage: nothing at all is still no message', lockMessage([], 50, '', []), null);

/* -------------------------------------------------------- calendar.js */

const qs = (s) => new URLSearchParams(s);
eq('calendarParams: league and roster', calendarParams(qs('league=123456789012&roster=3')), { leagueId: '123456789012', rosterId: 3 });
ok('calendarParams: a non-numeric league is refused', !!calendarParams(qs('league=abc&roster=3')).error);
ok('calendarParams: roster 0 is refused', !!calendarParams(qs('league=123456789012&roster=0')).error);
ok('calendarParams: a missing roster is refused', !!calendarParams(qs('league=123456789012')).error);

const calStarters = ['qb1', 'rb1', 'wr1', '0', 'KC', 'BAL', 'ghost'];
const grouped = startersByGame({ starters: calStarters, pool, games: GAMES });
eq('startersByGame: one event per game, names in lineup order',
  grouped.events.map((e) => [e.game.id, e.names]), [['g1', ['Kay Cee', 'Ruth Out', 'KC defence']]]);
eq('startersByGame: a bye and a bye defence are named, not dropped', grouped.noGame, ['Bea Bye', 'BAL defence']);
eq('startersByGame: a starter with no row is named as unplaced', grouped.unplaced, ['ghost']);

eq('icsTime: UTC basic format', icsTime(Date.parse('2026-12-06T18:00:00Z')), '20261206T180000Z');
eq('escapeText: comma, semicolon, backslash, newline', escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');

// An independent RFC 5545 check: CRLF only, every physical line at most 75
// octets, continuation lines start with one space, unfolding restores
// content lines, BEGIN/END balance, and each VEVENT has the required
// properties with UTC times.
function validateICS(text) {
  const errs = [];
  if (!text.endsWith('\r\n')) errs.push('does not end with CRLF');
  if (/\r(?!\n)|(?<!\r)\n/.test(text)) errs.push('bare CR or LF');
  const physical = text.slice(0, -2).split('\r\n');
  for (const [i, l] of physical.entries()) {
    const n = Buffer.byteLength(l, 'utf8');
    if (n > 75) errs.push(`line ${i + 1} is ${n} octets`);
    if (l.includes('�')) errs.push(`line ${i + 1} split a character`);
  }
  const unfolded = text.replace(/\r\n[ \t]/g, '').slice(0, -2).split('\r\n');
  const stack = [];
  let ev = null;
  const events = [];
  for (const l of unfolded) {
    if (!/^[A-Z][A-Z0-9-]*(;[^:]*)?:/.test(l)) errs.push(`not a content line: ${l}`);
    const [, name, value] = l.match(/^([A-Z0-9-]+)(?:;[^:]*)?:(.*)$/) || [];
    if (name === 'BEGIN') { stack.push(value); if (value === 'VEVENT') ev = {}; continue; }
    if (name === 'END') {
      if (stack.pop() !== value) errs.push(`END:${value} out of order`);
      if (value === 'VEVENT') { events.push(ev); ev = null; }
      continue;
    }
    if (ev && stack[stack.length - 1] === 'VEVENT') ev[name] = value;
  }
  if (stack.length) errs.push(`unclosed ${stack.join(',')}`);
  if (unfolded[0] !== 'BEGIN:VCALENDAR' || unfolded[unfolded.length - 1] !== 'END:VCALENDAR') errs.push('not one VCALENDAR');
  if (!unfolded.includes('VERSION:2.0') || !unfolded.some((l) => l.startsWith('PRODID:'))) errs.push('no VERSION/PRODID');
  const uids = new Set();
  for (const e of events) {
    for (const k of ['UID', 'DTSTAMP', 'DTSTART']) if (!e[k]) errs.push(`VEVENT without ${k}`);
    for (const k of ['DTSTAMP', 'DTSTART', 'DTEND']) if (e[k] && !/^\d{8}T\d{6}Z$/.test(e[k])) errs.push(`${k} not UTC: ${e[k]}`);
    if (uids.has(e.UID)) errs.push(`duplicate UID ${e.UID}`);
    uids.add(e.UID);
  }
  return { errs, events, unfolded };
}

const NOW = Date.parse('2026-12-04T12:00:00Z');
const WK = { week: 14, season: 2026, type: 'regular' };
const long = startersByGame({
  starters: ['qb1', 'rb1', 'rb2', 'wr2', 'fa5', 'fa1', 'fa2', 'fa7'],
  pool: new Map([...pool, ['fa7', { ...pool.get('fa7'), name: 'Zoë Ñúñez-Ångström, Jr.; the \\ Third' }]]),
  games: GAMES,
});
const ics = buildICS({ ...long, now: NOW, leadMin: 60, leagueId: '123456789012', rosterId: 3, week: WK });
const v = validateICS(ics);
eq('ICS: passes the RFC 5545 basics (CRLF, 75-octet folding, UID, DTSTAMP, UTC times)', v.errs, []);
ok('ICS: long lines really were folded', ics.split('\r\n').some((l) => l.startsWith(' ')));
eq('ICS: one event per game with a starter in it', v.events.length, 3);
const kc = v.events.find((e) => e.UID === 'g1-123456789012-3@gamezone-push');
eq('ICS: the title names the starters and the game', kc?.SUMMARY, 'Kay Cee\\, Ruth Out\\, Lou Lutz (BUF @ KC)');
ok('ICS: the description says the lineup locks at kickoff', /^Lineup locks at kickoff\./.test(kc?.DESCRIPTION || ''));
eq('ICS: start and end', [kc?.DTSTART, kc?.DTEND, kc?.DTSTAMP], ['20261206T180000Z', '20261206T213000Z', '20261204T120000Z']);
const buf = v.events.find((e) => e.UID.startsWith('g1-') === false && /Ñúñez/.test(e.SUMMARY));
ok('ICS: a name with commas, semicolons, a backslash and accents survives escaping and folding',
  buf?.SUMMARY.includes('Zoë Ñúñez-Ångström\\, Jr.\\; the \\\\ Third'), buf?.SUMMARY);
eq('ICS: a reminder LOCK_LEAD_MIN before kickoff, one per event',
  [v.unfolded.filter((l) => l === 'TRIGGER:-PT60M').length, v.unfolded.filter((l) => l === 'BEGIN:VALARM').length], [3, 3]);
const noAlarm = buildICS({ ...long, now: NOW, leadMin: null, leagueId: '123456789012', rosterId: 3, week: WK });
ok('ICS: lock reminders off means no alarm', !noAlarm.includes('VALARM') && validateICS(noAlarm).errs.length === 0);
const empty = buildICS({ events: [], noGame: ['Bea Bye'], unplaced: ['ghost'], now: NOW, leadMin: 60, leagueId: '1234567', rosterId: 1, week: null });
const ve = validateICS(empty);
ok('ICS: no week is a valid, empty calendar that says why', ve.errs.length === 0 && ve.events.length === 0
  && ve.unfolded.some((l) => /^X-WR-CALDESC:No regular-season week/.test(l)), JSON.stringify(ve.errs));
ok('ICS: byes and unplaced starters are in the calendar description',
  ve.unfolded.some((l) => /No game this week: Bea Bye\..*Could not place: ghost\./.test(l)));

// foldLine itself, at the octet boundary, with a 2-byte character straddling it.
{
  const line = `X:${'a'.repeat(72)}é${'b'.repeat(100)}`;
  const parts = foldLine(line).split('\r\n');
  ok('foldLine: never more than 75 octets, never splits a character',
    parts.every((p) => Buffer.byteLength(p) <= 75) && parts[0].endsWith('a') && parts[1].startsWith(' é'), JSON.stringify(parts.slice(0, 2)));
  eq('foldLine: unfolding gives the line back', parts.join('\r\n').replace(/\r\n /g, ''), line);
  eq('foldLine: a short line is untouched', foldLine('VERSION:2.0'), 'VERSION:2.0');
}

console.log(`${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
