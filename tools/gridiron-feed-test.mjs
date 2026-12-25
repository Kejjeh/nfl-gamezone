// gridiron's public feed on the header button (js/gridiron-feed.js).
//
// The feed's shape is gridiron's `publication.feed_from_record`
// (schema gridiron.gamezone/1); the actions below copy the kinds, statuses
// and urgencies of a real week-13 board (run 335), with made-up names.
// Offline and deterministic.
import { readFeed, buttonState, SCHEMA, STALE_HOURS } from '../js/gridiron-feed.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (name, fn, re) => {
  try { fn(); check(name, false, 'did not throw'); } catch (e) { check(name, re.test(e.message), e.message); }
};

const BUILT = Date.parse('2026-12-03T13:15:12+00:00');
const H = 3600000;
const action = (kind, status, urgency, title) => ({
  kind, status, urgency, title, body: `${title} - body`, deadline: null, deadline_note: '', player_ids: ['1'], slot: 'K',
});
const FEED = {
  schema: SCHEMA, generated: '2026-12-03T13:15:12+00:00', season: 2026, week: 13, phase: 'pregame',
  degraded: false, board: 'dashboard_latest.html', sources: ['sleeper_league FRESH as-of ...'],
  actions: [
    action('empty_slot', 'ACTIONABLE', 'UNKNOWN', 'K is EMPTY - it scores 0 as it stands'),
    action('swap', 'ACTIONABLE', 'INFO', 'Optional: Ann over Bob at FLEX'),
    action('acquire', 'CONDITIONAL', 'INFO', 'If available, claim Cal (K)'),
    action('swap', 'ACTIONABLE', 'TODAY', 'Start Dee over Eve at WR'),
    action('swap', 'WITHHELD', 'NOW', 'Start Fay over Gus at RB'),
  ],
  ir_traps: [], ir_tags_as_of: '2026-12-03 13:15 UTC',
};
const clone = (o) => JSON.parse(JSON.stringify(o));

// readFeed: what is counted
const f = readFeed(FEED, BUILT + 2 * H);
eq('counts ACTIONABLE moves with a real urgency only', f.counted.map((a) => a.title),
  ['K is EMPTY - it scores 0 as it stands', 'Start Dee over Eve at WR']);
eq('keeps every action for the tooltip', f.actions.length, 5);
check('age from the build time', Math.abs(f.ageH - 2) < 1e-9, String(f.ageH));
check('two hours old is not stale', f.stale === false);
check(`over ${STALE_HOURS} h is stale`, readFeed(FEED, BUILT + (STALE_HOURS + 0.1) * H).stale === true);
check(`exactly ${STALE_HOURS} h is not yet stale`, readFeed(FEED, BUILT + STALE_HOURS * H).stale === false);
check('a clock behind the build reads age 0, never negative', readFeed(FEED, BUILT - H).ageH === 0);

// readFeed: refusals - never "nothing to do" on a feed it cannot read
throws('not an object', () => readFeed(null, BUILT), /not an object/);
throws('a list', () => readFeed([], BUILT), /not an object/);
throws('another schema', () => readFeed({ ...FEED, schema: 'gridiron.gamezone/2' }, BUILT), /schema/);
throws('no build time', () => readFeed({ ...FEED, generated: 'soon' }, BUILT), /build time/);
throws('no week', () => readFeed({ ...FEED, week: '13' }, BUILT), /no week/);
throws('no actions list', () => readFeed({ ...FEED, actions: null }, BUILT), /actions/);
throws('no ir_traps list', () => { const x = clone(FEED); delete x.ir_traps; readFeed(x, BUILT); }, /ir_traps/);

// buttonState
const s = buttonState(f, 13);
eq('badge is the count, in the moves colour', [s.badge, s.level], ['2', 'moves']);
check('tooltip opens with week and age', s.title.startsWith("gridiron's board for week 13, built 2 h ago"), s.title);
check('tooltip lists the counted titles', s.title.includes('- K is EMPTY') && s.title.includes('- Start Dee over Eve at WR'));
check('tooltip counts the rest without listing them', s.title.includes('2 more on the board') && !s.title.includes('Optional: Ann'));

check('a withheld move is said, beside the count', s.title.includes('holding back 1 move: the data behind it is too old'), s.title);
const held = clone(FEED);
held.actions = [action('swap', 'WITHHELD', 'NOW', 'Start Fay over Gus at RB'), action('swap', 'WITHHELD', 'TODAY', 'x'), action('swap', 'ACTIONABLE', 'INFO', 'Optional')];
const sh = buttonState(readFeed(held, BUILT), 13);
eq('only withheld moves: a grey ?, not an empty button', [sh.badge, sh.level], ['?', 'stale']);
check('and never "no move needed"', sh.title.includes('holding back 2 moves') && !sh.title.includes('No move'), sh.title);
eq('not on another week', buttonState(readFeed(held, BUILT), 14).badge, '');

const old = buttonState(readFeed(FEED, BUILT + 20 * H), 13);
eq('a stale board keeps its count, greyed', [old.badge, old.level], ['2', 'stale']);
check('and says so', old.title.includes('built 20 h ago - may be out of date'), old.title);

const other = buttonState(f, 14);
eq('a board for another week shows no count', [other.badge, other.level], ['', 'off']);
check('and says why', other.title.includes('showing week 14; the count is left off'), other.title);
eq('no week known yet still shows the count', buttonState(f, null).badge, '2');

const ir = clone(FEED);
ir.ir_traps = [{ id: '9', name: 'Ira Slot', tag: '', deadline: null, locked: false, text: 'Ira Slot is in your IR slot with no injury tag' }];
const si = buttonState(readFeed(ir, BUILT), 13);
eq('an IR trap outranks the count', [si.badge, si.level], ['IR', 'ir']);
check('and leads the tooltip after the header', si.title.split('\n')[1] === 'IR SLOT: Ira Slot is in your IR slot with no injury tag', si.title);

const quiet = clone(FEED);
quiet.actions = [action('swap', 'ACTIONABLE', 'INFO', 'Optional: Ann over Bob')];
const sq = buttonState(readFeed(quiet, BUILT), 13);
eq('only optional moves: no badge', sq.badge, '');
check('tooltip says nothing is needed', sq.title.includes('No move it marks as needed.'), sq.title);

const many = clone(FEED);
many.actions = Array.from({ length: 12 }, (_, i) => action('swap', 'ACTIONABLE', 'NOW', `m${i}`));
eq('more than nine reads 9+', buttonState(readFeed(many, BUILT), 13).badge, '9+');

const bad = buttonState(null, 13, new Error('HTTP 404'));
eq('a failed load shows no badge', [bad.badge, bad.level], ['', 'off']);
check('and names the failure, never "no moves"', bad.title.includes('could not read its feed: HTTP 404') && !bad.title.includes('No move'), bad.title);

const deg = buttonState(readFeed({ ...FEED, degraded: true }, BUILT), 13);
check('a degraded board says so', deg.title.includes('degraded'), deg.title);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
