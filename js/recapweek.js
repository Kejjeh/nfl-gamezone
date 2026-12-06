// Which week a recap is about, and when the weekly recap push may go: one
// definition, read by the page (js/push.js, the Recap view's ?recap link) and
// by the push Worker (worker/src/index.js), so the phone never announces a
// week the page would not open. Pure: no state, no fetch, no imports - it is
// flattened into the Worker bundle (tools/bundle-worker.mjs, MODULES).
//
// A week is BOOKED once Sleeper's `settings.last_scored_leg` reaches it.
// Sleeper books on Tuesday, when the roster W/L moves too; points that exist
// before then can still change (the same rule as playoffs.js and the recap's
// playoff line). So the recap of week W is announced only once W is booked.
//
// The push is checked on Tuesday and Wednesday, Eastern time, and nowhere
// else: booking lands on Tuesday, and a recap that turns up on a Friday is
// about a week nobody is thinking about any more. Within those two days the
// Worker looks every RECAP_EVERY_MIN minutes - each look costs one KV read and
// one Sleeper fetch per opted-in league, and the cron fires every minute.

export const RECAP_DAYS = ['Tue', 'Wed'];
export const RECAP_TZ = 'America/New_York';
export const RECAP_EVERY_MIN = 30;

// The newest booked week of a Sleeper league object, or 0 for none.
export function bookedWeek(league) {
  const w = Number(league?.settings?.last_scored_leg);
  return Number.isInteger(w) && w > 0 ? w : 0;
}

// True on a minute the Worker should look: Tuesday or Wednesday in Eastern
// time, on a multiple of RECAP_EVERY_MIN. Decided from the clock alone, so
// every other minute of the week costs nothing.
export function recapSlot(now) {
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) return false;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: RECAP_TZ, weekday: 'short' }).format(d);
  return RECAP_DAYS.includes(day) && d.getUTCMinutes() % RECAP_EVERY_MIN === 0;
}

// The week to announce, or null. Only an opted-in device, only a booked week,
// and only a week newer than the last one announced to it - so one week is
// one push, and a season that has ended (last_scored_leg stops moving) sends
// nothing more.
export function recapDue({ on, booked, sent }) {
  if (!on || !(booked > 0)) return null;
  const last = Number(sent) || 0;
  return booked > last ? booked : null;
}

// Where a tap goes: the page's Recap view on that week (main.js reads it).
export const recapLink = (week) => `./?recap=${Number(week)}`;

const recapPts = (x) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(2) : null);

// The push text, from Sleeper's own matchup points for the week - nothing is
// computed but who had more. A team with no matchup_id had a bye that week; a
// game with a missing score says so rather than calling a winner.
//
//   matchups  Sleeper's /league/<id>/matchups/<week> list
//   names     roster_id -> team name
export function recapMessage({ week, matchups, myRosterId, names = {} }) {
  const list = Array.isArray(matchups) ? matchups : [];
  const nameOf = (rid) => names[rid] || `Roster ${rid}`;
  const mine = list.find((m) => m.roster_id === myRosterId);
  let line;
  if (!mine || recapPts(mine.points) == null) {
    line = 'Your score is not in yet.';
  } else if (mine.matchup_id == null) {
    line = `You scored ${recapPts(mine.points)} on a bye week.`;
  } else {
    const opp = list.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== myRosterId);
    if (!opp || recapPts(opp.points) == null) {
      line = `You scored ${recapPts(mine.points)}.`;
    } else {
      const a = Math.round(mine.points * 100), b = Math.round(opp.points * 100);
      const verb = a > b ? 'beat' : a < b ? 'lost to' : 'tied';
      line = `You ${verb} ${nameOf(opp.roster_id)} ${recapPts(mine.points)}-${recapPts(opp.points)}.`;
    }
  }
  // Top score among teams in a game, every tie named.
  const played = list.filter((m) => m.matchup_id != null && recapPts(m.points) != null);
  let top = '';
  if (played.length) {
    const best = Math.max(...played.map((m) => Math.round(m.points * 100)));
    const who = played.filter((m) => Math.round(m.points * 100) === best).map((m) => nameOf(m.roster_id));
    top = ` Top score: ${who.join(' and ')}, ${(best / 100).toFixed(2)}.`;
  }
  return {
    title: `Week ${week} recap`,
    body: `${line}${top} Tap for the full recap.`,
    tag: `gz-recap-${week}`,
    url: recapLink(week),
  };
}
