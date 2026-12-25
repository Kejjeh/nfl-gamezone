// How old is what the lineup advice was built from? Pure: times in, words out.
//
// The header, the start/sit popover and the pickup views join four reads that
// arrive separately: Sleeper's projections with each player's injury tag,
// Sleeper's lineups and scores, ESPN's scoreboard (who has kicked off) and
// the league's rosters. When one stops arriving the last good copy stays on
// screen, because advice from 20 minutes ago beats none in the last minutes
// before a kickoff - but only with its age said, and never under "Ready".
//
// Tested offline by tools/freshness-test.mjs.

const MIN = 60000;

// Inactives are announced about 90 minutes before a kickoff, so from here on
// a tag is worth asking for more often.
export const SOON_MS = 100 * MIN;

// How long a copy of the projections is used before it is asked for again
// (projections.js). ~236 KB gzipped a fetch: 0.4 KB/s at ten minutes, 2 KB/s
// at two.
const TAGS_EVERY = 10 * MIN;
const TAGS_EVERY_SOON = 2 * MIN;

// Old means at least two reads in a row were missed, so one slow answer never
// raises it. Each limit follows its own poll: lineups and the scoreboard at
// most every minute, rosters every ten.
export const OLD_AFTER = {
  tags: 21 * MIN, tagsSoon: 6 * MIN, lineup: 4 * MIN, slate: 4 * MIN, rosters: 25 * MIN,
};

const LONG = {
  tags: 'Injury tags and projections',
  lineup: 'Lineups and scores',
  slate: 'Game clocks and kickoffs',
  rosters: 'League rosters',
};
const SHORT = { tags: 'injury tags', lineup: 'scores', slate: 'game clocks', rosters: 'rosters' };

const kickoffWithin = (ms, kickoffs, now) => (kickoffs || []).some((t) => t > now && t - now <= ms);

// `kickoffs`: epoch ms of the games not known to have started.
export function tagsMaxAge(kickoffs, now) {
  return kickoffWithin(SOON_MS, kickoffs, now) ? TAGS_EVERY_SOON : TAGS_EVERY;
}

// at: { tags, lineup, slate, rosters } - epoch ms of each last good read, or
// 0/null for one that never arrived (the page says "loading" or why not
// itself, so it is not called old here).
// Returns { sources: [{ key, at, old }], old: [the old ones], passed } where
// `passed` counts the games whose kickoff time went by after the last good
// scoreboard: they may have started, and the page cannot know.
export function freshness({ at, kickoffs = [], now }) {
  // The short limit for tags waits until the faster asking has run that long.
  // At 100 minutes out the last copy may be ten minutes old by the slow rule.
  const soon = kickoffWithin(SOON_MS - OLD_AFTER.tagsSoon, kickoffs, now);
  const sources = Object.keys(LONG).filter((k) => at[k] > 0).map((key) => {
    const limit = key === 'tags' && soon ? OLD_AFTER.tagsSoon : OLD_AFTER[key];
    return { key, at: at[key], old: now - at[key] > limit };
  });
  const old = sources.filter((s) => s.old);
  const slate = old.find((s) => s.key === 'slate');
  const passed = slate ? kickoffs.filter((t) => t > slate.at && t <= now).length : 0;
  return { sources, old, passed };
}

// One full sentence per old source. `clock` turns epoch ms into a local time.
export function oldLines(fresh, clock) {
  const lines = fresh.old.map((s) => `${LONG[s.key]} are from ${clock(s.at)}`);
  if (fresh.passed) {
    lines.push(`${fresh.passed} game${fresh.passed === 1 ? ' has' : 's have'} reached kickoff since: Sleeper may have locked those players`);
  }
  return lines;
}

// The header's few words, or '' when nothing is old.
export function oldBrief(fresh, clock) {
  return fresh.old.length ? `Old data: ${fresh.old.map((s) => `${SHORT[s.key]} ${clock(s.at)}`).join(', ')}` : '';
}

// The popover's plain statement of when each part was read, old or not.
export function readAt(fresh, clock) {
  const parts = fresh.sources.map((s) => `${SHORT[s.key]} ${clock(s.at)}`);
  // Sleeper serves projections, tags included, from a copy it renews every
  // ten minutes (s-maxage=600, measured 2026-12-25), and a page cannot read
  // how old that copy was.
  const lag = fresh.sources.some((s) => s.key === 'tags') ? ' Sleeper\'s tags can run 10 minutes behind.' : '';
  return parts.length ? `Read at: ${parts.join(', ')}.${lag}` : '';
}
