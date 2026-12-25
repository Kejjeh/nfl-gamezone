// Loads every player's record against his projection (projrecord.js) and
// hands it to whatever draws a projection: the start/sit popover and preview
// (matchup.js), Streamers, Compare, the waiver alerts and Next up.
//
// It fetches nothing new. Finished weeks' projections come through the Proj
// mode's own loader and cache (projacc-view.projectionsFor: one request per
// week the first time, then localStorage for a week, scored under the
// league's rules); the actuals are the season table's weekly maps. Starts
// once the season is loaded, which a connected league does in the background.
import { state } from './state.js';
import * as season from './season.js';
import * as pa from './projacc.js';
import { projectionsFor } from './projacc-view.js';
import { records, describe, short, flagWord, explain, RECORD_RULE } from './projrecord.js';

const st = { key: null, loading: false, at: 0, map: null, weeks: [], withheld: [], failed: [] };
// A week whose projections did not load is asked for again after this long,
// at the next render. The weeks that did load are kept in `got`, so a retry
// costs one request per missing week even when localStorage is full.
const RETRY = 10 * 60 * 1000;
const got = new Map();          // `${rulesTag}:${week}` -> proj
const listeners = new Set();

export function onLoaded(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function finishedWeeks() {
  const s = state.season;
  return season.completedWeeks({ through: s.through, nflWeek: s.nflWeek, weeks: s.weeks });
}

// Safe to call on every render: it starts a load only when the season, the
// rules or the finished weeks have moved since the last one, or a week failed
// and its retry is due.
export function ensure() {
  const s = state.season;
  if (!s.loaded || s.rulesTag !== season.rulesTag()) return;
  const weeks = finishedWeeks();
  if (!weeks.length) return;
  const tag = season.rulesTag();
  const key = `${tag}:${weeks.join(',')}`;
  const retry = st.failed.length > 0 && Date.now() - st.at >= RETRY;
  if (st.key === key && (st.loading || !retry)) return;
  st.key = key;
  st.loading = true;
  load(key, tag, weeks).finally(() => {
    if (st.key !== key) return;
    st.loading = false;
    st.at = Date.now();
    for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } }
  });
}

async function load(key, tag, weeks) {
  const input = [];
  const failed = [];
  for (const w of weeks) {
    try {
      const id = `${tag}:${w}`;
      if (!got.has(id)) got.set(id, (await projectionsFor(w)).proj);
      const proj = got.get(id);
      input.push({ week: w, proj, actual: state.season.weeks.get(w) || null });
    } catch (e) {
      console.warn(`[projrecord] week ${w} projections failed`, e);
      failed.push(w);
    }
    if (st.key !== key) return;
  }
  // Same guard as the Proj mode: a week whose projections sit on the results
  // was revised after the games and would read as a perfect forecaster.
  const { kept, withheld } = pa.withholdRevised(input);
  const map = records(pa.pairs(kept).list);
  if (st.key !== key) return;
  st.map = map;
  st.weeks = kept.map((w) => w.week);
  st.withheld = withheld;
  st.failed = failed;
}

// The record for one Sleeper player id, or null (not loaded, or no projected
// game with a result this season).
export function recordFor(pid) {
  if (!st.map || pid == null) return null;
  return st.map.get(String(pid)) || null;
}

export function status() {
  return { loaded: !!st.map, loading: st.loading, weeks: st.weeks, withheld: st.withheld, failed: st.failed };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// One small inline badge: the record, highlighted when chronic. `compact`
// gives the table form ("−1.8 · 4/11"); otherwise the words. Empty string
// when there is no record, so callers can always concatenate it.
export function badge(pid, { compact = false, flaggedOnly = false } = {}) {
  const rec = recordFor(pid);
  if (!rec) return '';
  if (flaggedOnly && !rec.flag) return '';
  const text = compact ? short(rec) : describe(rec);
  const word = flagWord(rec.flag);
  return `<span class="pr-rec${rec.flag ? ` pr-${rec.flag}` : ''}" title="${esc(explain(rec))}">`
    + `${rec.flag ? `${rec.flag === 'over' ? '▼' : '▲'} ${esc(word)} ` : ''}${esc(text)}</span>`;
}

// The rule, in words, for a meta line or a legend.
export function ruleText() {
  const r = RECORD_RULE;
  return `record = season actual minus Sleeper's projection, and games beating it; flagged at ${r.minGames}+ games, `
    + `a miss of ${r.gap}+ a game and beating it under ${Math.round(r.beatBelow * 100)}% (or over ${Math.round(r.beatAbove * 100)}%) of the time`;
}
