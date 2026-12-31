// This week's mixed projections: load the file and hand the page one answer
// for the moment it draws. The rules are in mix.js (pure).
//
// Off before season 2027 and with Settings -> "Our projections" off: then it
// fetches nothing and every number is Sleeper's, as it always was.
//
// Cost: ~4 KB gzipped, asked for when the page's projections are (matchups
// poll) but at most every ten minutes, or two near a kickoff.
import { SEASON } from './config.js';
import { state } from './state.js';
import { timeLimit } from './net.js';
import { tagsMaxAge } from './freshness.js';
import { kickoffs } from './freshness-ui.js';
import { FEED_URL, FIRST_SEASON, describe, mixPickups, mixSide, mixSwaps, mixed, readFeed, whyNot } from './mix.js';

const mx = state.mix;
let inflight = null;

const season = () => mx.season ?? SEASON;
export const available = () => season() >= FIRST_SEASON;
const wanted = () => available() && !!state.settings.mix && state.seasonType === 2;

// Null when there is nothing to fetch. The promise never rejects: a file that
// does not load is said in words on the page.
export function ensure() {
  if (!wanted() || Date.now() - mx.at < tagsMaxAge(kickoffs(), Date.now())) return null;
  inflight ??= (async () => {
    try {
      const res = await fetch(FEED_URL, { cache: 'no-cache', signal: timeLimit() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      mx.feed = readFeed(await res.json());
      mx.error = null;
    } catch (err) {
      if (mx.error !== err.message) console.warn('[mix]', err.message);
      mx.error = err.message;              // the last good file stays, and its age decides
    } finally {
      mx.at = Date.now();
      inflight = null;
    }
  })();
  return inflight;
}

// null when the feature is off. Otherwise { on, why } plus, when on, the
// functions that turn Sleeper's number into the mix. `scoring` is the league's
// own settings, as the caller scores with.
export function current(scoring) {
  if (!wanted()) return null;
  const nowMs = Date.now();
  const why = whyNot(mx.feed, { season: season(), week: state.projections.week, scoring, nowMs, err: mx.error });
  if (why) return { on: false, why };
  const points = (pid, pos, sleeper) => mixed(mx.feed, { pid, pos, sleeper });
  return { on: true, why: null, feed: mx.feed, nowMs, points, side: (s) => mixSide(s, points) };
}

export const line = (ctx) => describe(ctx);
export const pickups = mixPickups;
export const swaps = mixSwaps;
