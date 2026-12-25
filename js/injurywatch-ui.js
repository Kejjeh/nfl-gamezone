// Injury-tag changes: the glue. After each projections refresh (pollMatchups),
// compare the tags of your roster and your opponent's starters with the ones
// last seen this week, log what changed, and notify the ones that matter.
// The logic is js/injurywatch.js; the log is shown in the start/sit popover.
import { state } from './state.js';
import * as store from './store.js';
import * as sleeper from './sleeper.js';
import { gameForTeam } from './espn.js';
import { notify } from './alerts.js';
import { SEASON } from './config.js';
import * as iw from './injurywatch.js';

const TTL = 10 * 24 * 3600 * 1000;
const LOG_MAX = 30;

const keyOf = (week) => {
  const s = state.sleeper;
  return `${SEASON}:${state.seasonType}:${week}:${s.leagueId}:${s.myRosterId}`;
};

function watchList() {
  const s = state.sleeper;
  const watch = new Map();
  const mine = (s.rosters || []).find((r) => r.roster_id === s.myRosterId);
  const starters = new Set((s.myLineup || []).map(String));
  for (const pid of mine?.players || []) watch.set(String(pid), { side: 'mine', starter: starters.has(String(pid)) });
  for (const pid of starters) if (pid !== '0') watch.set(pid, { side: 'mine', starter: true });
  for (const pid of (s.oppLineup || []).map(String)) {
    if (pid !== '0' && !watch.has(pid)) watch.set(pid, { side: 'theirs', starter: true });
  }
  return watch;
}

// Called after projections.ensure(); does nothing until there are rows for
// the week the matchup shows and a roster to watch.
export function check(week) {
  const s = state.sleeper;
  const p = state.projections;
  if (!s.leagueId || s.myRosterId == null || !p.rows || p.week !== week) return [];
  const watch = watchList();
  if (!watch.size) return [];
  const k = keyOf(week);
  const { changes, next } = iw.diffTags(store.get(`injTags:${k}`), p.rows, watch);
  store.set(`injTags:${k}`, next, TTL);
  if (!changes.length) return [];
  const at = Date.now();
  const log = [...changes.map((c) => ({ ...c, at })), ...(store.get(`injLog:${k}`) || [])].slice(0, LOG_MAX);
  store.set(`injLog:${k}`, log, TTL);
  for (const c of [...changes].sort((a, b) => iw.weight(b) - iw.weight(a))) {
    if (iw.weight(c) < 1) continue;
    const tip = tipFor(c);
    notify('Injury tag changed', iw.describe(c, sleeper.playerName(c.pid)) + (tip ? ` - ${tip}` : ''));
  }
  return changes;
}

// The advice for one change as things stand now: a player ruled out during his
// game was told "swap him out before his kickoff".
export function tipFor(c) {
  const g = gameForTeam(sleeper.playerTeam(c.pid));
  return iw.advice(c, !!g && g.state !== 'pre');
}

// This week's changes, newest first, for the start/sit popover.
export function recent(week) {
  if (!state.sleeper.leagueId || state.sleeper.myRosterId == null) return [];
  return store.get(`injLog:${keyOf(week)}`) || [];
}
