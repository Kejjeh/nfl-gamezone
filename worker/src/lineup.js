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
import { isOut } from '../../js/winprob.js';
import { sameTeam, teamGame } from './swing.js';

/* ------------------------------------------------------------ config */

// How long before a window's first kickoff the reminder goes. A judgement
// call, and the owner's: set LOCK_LEAD_MIN in wrangler.toml [vars]. 60 is
// after most inactive lists land (about 90 minutes before kickoff) and still
// leaves time to swap a player. "off" switches reminders off. Anything else
// unreadable also switches them off, and /health names it - a typo must not
// quietly become a different lead time.
export const LOCK_DEFAULT_LEAD_MIN = 60;

export function lockConfig(env = {}) {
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
export const WINDOW_GAP_MIN = 90;

// The scoreboard's games grouped into kickoff windows, earliest first:
//   [{ key, start, games: [id] }]   start in ms; key = the first kickoff, ISO
// A game with no readable kickoff time is left out of every window rather
// than guessed at; it still counts as a game for the bye check. One called
// off will not kick off, so it is in no window either.
export function kickoffWindows(games) {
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
export function dueWindow(windows, now, leadMin) {
  return windows.find((w) => now >= w.start - leadMin * 60000 && now < w.start) || null;
}

// The next window that has not kicked off, for the test route.
export const nextWindow = (windows, now) => windows.find((w) => w.start > now) || null;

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
export function lineupRows(list, wanted) {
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
export function checkLineup({ starters, rows, games, window }) {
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
export function lockMessage(issues, minsToKick, fix = '', traps = [], irNote = '') {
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
export function reserveAllowed(settings) {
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
export function irTraps({ reserve, rows, allowed, games }) {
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
export function irText(traps) {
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
