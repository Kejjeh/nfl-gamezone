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
    let failed = null;
    // Each week stands alone: what it found is logged in the same step that
    // moves its baseline. Saving the baseline first and logging after both
    // weeks lost a correction for good when the other week's read failed.
    for (const week of weeksToWatch(league?.settings?.last_scored_leg, first)) {
      try {
        const snap = snapshot(await sleeper.getMatchups(lid, week));
        const key = `muSnap:${SEASON}:${lid}:${week}`;
        const prev = store.get(key);
        // A team with no score in this read keeps the one it had. Its own
        // correction is still seen when its score comes back, and its
        // opponent's is judged against it now: read without it, a flipped
        // result was logged as a plain correction and never said again.
        const now = { ...prev, ...snap };
        record(lid, diffSnapshots(prev, now).map((d) => ({ week, ...d })));
        if (Object.keys(snap).length) store.set(key, now, KEEP);
      } catch (e) { failed = e; }
    }
    if (failed) throw failed;
    store.set(stamp, Date.now(), KEEP);
  } catch (e) {
    console.warn('[corrections] check failed', e);   // not stamped, so the next league poll tries again
  } finally {
    running = false;
  }
}

// Log what one week's re-read found, newest first, and notify for my team or a
// flipped result.
function record(lid, found) {
  if (!found.length) return;
  const at = Date.now();
  store.set(logKey(lid), [...found.map((d) => ({ ...d, at })), ...(store.get(logKey(lid)) || [])].slice(0, LOG_MAX), KEEP);
  if (state.sleeper.leagueId !== lid) return;      // the league was switched meanwhile: its names are gone
  const me = state.sleeper.myRosterId;
  for (const d of found) {
    if (d.roster !== me && d.opp !== me && !d.flipped) continue;
    notify(d.flipped ? 'Stat correction flipped a result' : 'Stat correction', describe(d));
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
