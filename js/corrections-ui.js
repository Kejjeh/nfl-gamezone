// Stat corrections: the glue. At most once an hour (from the league poll),
// re-read the matchups of the newest booked week and the one before it,
// compare Sleeper's points with the last read (corrections.js), log what
// moved, and notify when your team moved or a result flipped. The log is
// shown in the Playoffs tab.
import { state } from './state.js';
import * as store from './store.js';
import * as sleeper from './sleeper.js';
import { notify } from './alerts.js';
import { SEASON } from './config.js';
import { snapshot, diffSnapshots, weeksToWatch } from './corrections.js';

const EVERY = 60 * 60 * 1000;
const KEEP = 30 * 864e5;
const LOG_MAX = 40;
let running = false;

const logKey = (lid) => `muFix:${SEASON}:${lid}`;

export async function check() {
  const lid = state.sleeper.leagueId;
  if (!lid || running) return;
  const stamp = `muFixAt:${SEASON}:${lid}`;
  if (Date.now() - (store.get(stamp) || 0) < EVERY) return;
  running = true;
  try {
    const league = await sleeper.getLeague(lid);
    const first = Number(league?.settings?.start_week) || 1;
    const found = [];
    for (const week of weeksToWatch(league?.settings?.last_scored_leg, first)) {
      const snap = snapshot(await sleeper.getMatchups(lid, week));
      const key = `muSnap:${SEASON}:${lid}:${week}`;
      const prev = store.get(key);
      for (const d of diffSnapshots(prev, snap)) found.push({ week, ...d });
      if (Object.keys(snap).length) store.set(key, snap, KEEP);
    }
    store.set(stamp, Date.now(), KEEP);
    if (!found.length) return;
    const at = Date.now();
    store.set(logKey(lid), [...found.map((d) => ({ ...d, at })), ...(store.get(logKey(lid)) || [])].slice(0, LOG_MAX), KEEP);
    const me = state.sleeper.myRosterId;
    for (const d of found) {
      if (d.roster !== me && d.opp !== me && !d.flipped) continue;
      notify(d.flipped ? 'Stat correction flipped a result' : 'Stat correction', describe(d));
    }
  } catch (e) {
    console.warn('[corrections] check failed', e);   // retried at the next league poll after the hour
  } finally {
    running = false;
  }
}

export function describe(d) {
  const who = sleeper.rosterLabel(d.roster);
  const vs = d.opp == null ? '' : ` vs ${sleeper.rosterLabel(d.opp)}`;
  return `Week ${d.week}: ${who} ${d.from.toFixed(2)} → ${d.to.toFixed(2)}${vs}${d.flipped ? ' - the result changed' : ''}`;
}

// The log, newest first, for the Playoffs tab.
export function recent() {
  const lid = state.sleeper.leagueId;
  return lid ? store.get(logKey(lid)) || [] : [];
}
