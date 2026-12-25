// gridiron's board, read from its public feed: the pure half.
//
// Kejjeh/gridiron decides the week's moves (start/sit, pickups, the IR-slot
// trap) and publishes one small JSON file beside its pages,
// `gamezone.json` (gridiron `publication.feed_from_record`, schema
// `gridiron.gamezone/1`). It is a field allowlist of the board's own record:
// the Action Desk, the IR-slot traps and each input's as-of line - the
// board's words and numbers, never recomputed here.
//
// This page shows a count on its gridiron button and the titles in the
// button's tooltip. It never ranks, scores or edits anything gridiron says;
// a wrong number here could only come from gridiron. Two things it adds, and
// both only make it quieter:
//   - age: the feed says when it was built; past STALE_HOURS the count goes
//     grey and the tooltip says how old it is (gridiron builds on GitHub's
//     schedule plus the Worker's trigger, so a gap of hours is normal);
//   - week: a board for another week than the one on screen shows no count.
//
// The feed carries no league id (gridiron leaves it out on purpose), so this
// cannot check it is about the league connected here. That is why the
// feature is opt-in (Settings -> "gridiron's board"): it is the owner's own
// board, for the league gridiron is set up for.
//
// Tested offline by tools/gridiron-test.mjs; the live field shapes by
// tools/upstream-check.mjs.

export const FEED_URL = 'https://kejjeh.github.io/gridiron/gamezone.json';
export const BOARD_URL = 'https://kejjeh.github.io/gridiron/dashboard_latest.html';
export const SCHEMA = 'gridiron.gamezone/1';

// When the board counts as stale: the owner's call, not a fitted number.
export const STALE_HOURS = 12;

// Which actions are counted on the badge: ones gridiron itself marks
// ACTIONABLE with a real urgency. "INFO" is gridiron's word for an optional
// move (an edge inside the noise, a conditional claim); it stays in the
// tooltip and off the count. A move gridiron withheld (its inputs are stale)
// is never counted either, but it is said: with nothing else to count the
// badge is a grey "?", because "no moves" is not what gridiron found.
const COUNTED_URGENCY = new Set(['NOW', 'TODAY', 'THIS WEEK', 'UNKNOWN']);

const str = (x) => (typeof x === 'string' ? x : '');

// The feed, checked and reduced to what the button reads. Throws on anything
// that is not a gridiron.gamezone/1 feed with a build time, a week and an
// actions list: a feed that cannot say when and for which week it was built
// must not be shown as current, and a shape this code was not written for
// must not be read as "nothing to do".
export function readFeed(json, nowMs) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('gridiron feed: not an object');
  if (json.schema !== SCHEMA) throw new Error(`gridiron feed: schema ${JSON.stringify(json.schema)}, expected ${SCHEMA}`);
  const generatedMs = Date.parse(json.generated);
  if (!Number.isFinite(generatedMs)) throw new Error('gridiron feed: no readable build time');
  if (!Number.isInteger(json.week)) throw new Error('gridiron feed: no week');
  if (!Array.isArray(json.actions)) throw new Error('gridiron feed: no actions list');
  if (!Array.isArray(json.ir_traps)) throw new Error('gridiron feed: no ir_traps list');
  const ageH = Math.max(0, (nowMs - generatedMs) / 3600000);
  const actions = json.actions.map((a) => ({
    kind: str(a?.kind), status: str(a?.status), urgency: str(a?.urgency),
    title: str(a?.title), body: str(a?.body),
  }));
  return {
    week: json.week,
    phase: str(json.phase),
    degraded: json.degraded === true,
    generatedMs,
    ageH,
    stale: ageH > STALE_HOURS,
    actions,
    withheld: actions.filter((a) => a.status === 'WITHHELD'),
    counted: actions.filter((a) => a.status === 'ACTIONABLE' && COUNTED_URGENCY.has(a.urgency)),
    irTraps: json.ir_traps.map((t) => ({ name: str(t?.name), text: str(t?.text), locked: t?.locked === true })),
  };
}

const ago = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago`
  : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`);

// What the button shows for a readFeed() result, or for a failure:
//   { badge, level, title }
// badge  '' (none), a count, 'IR', or '?' (moves withheld, none to count)
// level  'ir' | 'moves' | 'stale' | 'off' - for the badge's colour
// title  the tooltip: when it was built, then the IR trap, then the moves
// `weekShown` is the week this page is showing; null when it is not known
// yet, which shows the count (gridiron's week is the only one there is).
export function buttonState(feed, weekShown, err = null) {
  if (err || !feed) {
    return { badge: '', level: 'off', title: `gridiron's board (could not read its feed: ${err?.message || err || 'not loaded'})` };
  }
  const lines = [`gridiron's board for week ${feed.week}, built ${ago(feed.ageH)}`
    + (feed.stale ? ' - may be out of date' : '') + (feed.degraded ? ' (gridiron says some inputs are degraded)' : '')];
  const otherWeek = weekShown != null && Number.isInteger(weekShown) && weekShown !== feed.week;
  if (otherWeek) lines.push(`This page is showing week ${weekShown}; the count is left off.`);
  for (const t of feed.irTraps) lines.push(`IR SLOT: ${t.text || t.name}`);
  for (const a of feed.counted) lines.push(`- ${a.title}`);
  const optional = feed.actions.filter((a) => !feed.counted.includes(a) && a.status !== 'WITHHELD');
  if (optional.length) lines.push(`${optional.length} more on the board (optional or conditional).`);
  if (feed.withheld.length) {
    lines.push(`gridiron is holding back ${feed.withheld.length} move${feed.withheld.length === 1 ? '' : 's'}: the data behind ${feed.withheld.length === 1 ? 'it' : 'them'} is too old. Check Sleeper.`);
  } else if (!feed.irTraps.length && !feed.counted.length) lines.push('No move it marks as needed.');

  let badge = '';
  let level = 'off';
  if (!otherWeek) {
    if (feed.irTraps.length) { badge = 'IR'; level = 'ir'; }
    else if (feed.counted.length) { badge = feed.counted.length > 9 ? '9+' : String(feed.counted.length); level = 'moves'; }
    else if (feed.withheld.length) { badge = '?'; level = 'stale'; }
    if (badge && feed.stale) level = 'stale';
  }
  return { badge, level, title: lines.join('\n') };
}
