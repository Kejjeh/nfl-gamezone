// gridiron's board on its header button: fetch, keep, paint. The decisions
// are in gridiron-feed.js (pure); this file only loads the feed and writes
// the button's badge and tooltip.
//
// Opt-in (state.settings.gridiron, Settings -> "gridiron's board"): off, it
// fetches nothing and the button is the plain link it always was. On, it
// fetches the feed at start and every 15 minutes (~4 KB each), and repaints
// every minute so the age in the tooltip and the stale colour keep up.
import { state, shownWeek } from './state.js';
import { readFeed, buttonState, FEED_URL } from './gridiron-feed.js';

const FETCH_EVERY_MS = 15 * 60000;
const PAINT_EVERY_MS = 60000;
const DEFAULT_TITLE = "This week's moves (gridiron)";

let raw = null;          // the last feed that read cleanly
let lastErr = null;      // the last fetch or read failure, kept beside it
let fetchTimer = null;
let paintTimer = null;

async function load() {
  try {
    const res = await fetch(FEED_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    readFeed(json, Date.now());          // throws on a feed it cannot read
    raw = json;
    lastErr = null;
  } catch (err) {
    lastErr = err;                       // the last good feed stays, with its age
  }
  paint();
}

export function paint() {
  const btn = document.getElementById('lnk-gridiron');
  const badge = document.getElementById('lnk-gridiron-badge');
  if (!btn || !badge) return;
  if (!state.settings.gridiron || state.playoffs) {   // its moves are for a fantasy week
    badge.hidden = true;
    badge.textContent = '';
    btn.title = DEFAULT_TITLE;
    return;
  }
  let feed = null;
  let err = lastErr;
  if (raw) {
    try { feed = readFeed(raw, Date.now()); } catch (e) { err = e; }
  }
  const s = buttonState(feed, shownWeek(), feed ? null : err);
  badge.hidden = !s.badge;
  badge.textContent = s.badge;
  badge.dataset.level = s.level;
  btn.title = s.title + (feed && lastErr ? `\n(Last refresh failed: ${lastErr.message || lastErr}; showing the copy above.)` : '');
}

// Start or stop with the setting. Safe to call any number of times.
export function apply() {
  if (state.settings.gridiron) {
    if (!fetchTimer) {
      load();
      fetchTimer = setInterval(load, FETCH_EVERY_MS);
      paintTimer = setInterval(paint, PAINT_EVERY_MS);
    }
  } else {
    clearInterval(fetchTimer); clearInterval(paintTimer);
    fetchTimer = paintTimer = null;
    raw = null; lastErr = null;
  }
  paint();
}
