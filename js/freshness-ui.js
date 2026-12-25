// The age of the data on screen, from the page's own state. The rules and the
// words are js/freshness.js; this only says where each time is kept.
import { state } from './state.js';
import { freshness, oldLines } from './freshness.js';

// Kickoff times of the games the last scoreboard had not started.
export function kickoffs() {
  return [...state.games.values()].filter((g) => g.state === 'pre')
    .map((g) => Date.parse(g.date)).filter(Number.isFinite);
}

// `only`: the sources that matter to the caller.
export function current(only = ['tags', 'lineup', 'slate', 'rosters'], now = Date.now()) {
  const s = state.sleeper;
  const all = {
    tags: state.projections.rows ? state.projections.at : 0,
    lineup: s.matchupsAt,
    slate: state.status.scoreboardAt,
    rosters: s.rosters ? s.rostersAt : 0,
  };
  return freshness({ at: Object.fromEntries(only.map((k) => [k, all[k]])), kickoffs: kickoffs(), now });
}

// "12:41 PM", with the day once it is not today's.
export function clock(t) {
  const d = new Date(t);
  const today = d.toDateString() === new Date(Date.now()).toDateString();
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(today ? {} : { weekday: 'short' }) });
}

// For a pickup view's caption: what is old, or nothing.
export function warning(only) {
  const lines = oldLines(current(only), clock);
  return lines.length ? `⚠ ${lines.join('. ')}. Check Sleeper before you act` : null;
}
