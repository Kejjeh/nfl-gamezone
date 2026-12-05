// Streamers: free agents ranked by this week's projection under the league's
// rules, against the weakest open lineup slot that takes them.
//
// Offline and deterministic. Rows are shaped like Sleeper's
// /projections/nfl/<season>/<week> rows as projections.js keeps them; the
// filler cases (no game_id, a game but no opponent) are copied from week 14
// of 2026, where six kickers had a game id, no opponent and a 0 projection.
import { slotValues, targetFor, streamers } from '../js/streamers.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

// Scoring: easy to add up by hand.
const scoring = { fgm: 3, xpm: 1, rec: 0.5, rec_yd: 0.1, pass_yd: 0.04 };

// My lineup, as winprob.buildSide() returns it.
const starter = (pid, proj, extra = {}) => ({ pid, proj, out: false, noGame: false, started: false, ...extra });
const slots = ['QB', 'WR', 'FLEX', 'K', 'DEF'];
const mine = { starters: [
  starter('qb1', 18),
  starter('wr1', 9),
  starter('rb9', 4, { out: true }),          // FLEX: tagged out, worth 0
  { pid: '0', proj: 0, out: false, noGame: true, started: false },   // K: empty
  starter('NE', 7, { started: true }),        // DEF: his game kicked off
] };

const values = slotValues(mine, slots);
check('slotValues: lines up with the lineup', values?.length === 5);
check('slotValues: empty slot is worth 0', values[3].proj === 0 && values[3].why === 'empty' && values[3].pid === null);
check('slotValues: an out starter is worth 0', values[2].proj === 0 && values[2].why === 'out');
check('slotValues: a started starter is locked', values[4].locked === true);
check('slotValues: refuses when labels do not line up', slotValues(mine, ['QB', 'WR']) === null);
check('slotValues: refuses an empty lineup', slotValues({ starters: [] }, []) === null);

// targetFor: the weakest open slot that accepts the position.
check('targetFor K: the empty K slot', targetFor('K', values)?.slot === 'K');
check('targetFor WR: FLEX (0, out) beats WR (9)', targetFor('WR', values)?.slot === 'FLEX');
check('targetFor RB: only FLEX takes him', targetFor('RB', values)?.slot === 'FLEX');
check('targetFor DEF: locked slot is no target', targetFor('DEF', values) === null);
check('targetFor TE: FLEX', targetFor('TE', values)?.slot === 'FLEX');

const row = (pos, name, team, stats, extra = {}) => ({
  pos, name, team, opp: 'XYZ', gameId: 'g-' + team, injury: null, stats, ...extra,
});
const rows = new Map([
  ['k1', row('K', 'Kicker One', 'BUF', { fgm: 2, xpm: 3 })],                      // 9
  ['k2', row('K', 'Kicker Two', 'KC', { fgm: 1, xpm: 2 })],                       // 5
  ['k3', row('K', 'Kicker Filler', 'LAR', { fgm: 0 }, { opp: null })],           // filler: game, no opponent
  ['k4', row('K', 'Kicker Bye', 'SEA', { fgm: 0 }, { gameId: null, opp: null })], // bye filler
  ['k5', row('K', 'Kicker Out', 'DAL', { fgm: 3 }, { injury: 'Out' })],          // out
  ['k6', row('K', 'Kicker Early', 'DET', { fgm: 3 })],                            // game started
  ['k7', row('K', 'Kicker Owned', 'MIA', { fgm: 4 })],                            // rostered elsewhere
  ['w1', row('WR', 'Wide One', 'BUF', { rec: 6, rec_yd: 70 })],                   // 3 + 7 = 10
  ['w2', row('WR', 'Wide Two', 'NYJ', { rec: 4, rec_yd: 50 }, { injury: 'Questionable' })], // 7
  ['t1', row('TE', 'Tight One', 'KC', { rec: 2, rec_yd: 20 })],                   // 3
  ['d1', row('DEF', 'Buffalo Bills', 'BUF', {})],                                 // DEF: no open slot
]);
const owned = new Set(['k7', 'qb1', 'wr1']);
const started = (team) => team === 'DET';

const k = streamers({ rows, owned, values, scoring, pos: 'K', started });
check('K: two rankable kickers, best first',
  k.list.map((x) => x.pid).join() === 'k1,k2', k.list.map((x) => x.pid).join());
check('K: projection scored under the league rules (2 FG + 3 XP = 9)', k.list[0].proj === 9, String(k.list[0].proj));
check('K: gain is against the empty slot (0)', k.list[0].gain === 9 && k.list[0].target.slot === 'K');
check('K: filler with a game but no opponent counted as no game', k.counts.noGame === 2, JSON.stringify(k.counts));
check('K: out kicker left out and counted', k.counts.out === 1);
check('K: kicked-off kicker left out and counted', k.counts.started === 1);
check('K: rostered kicker never listed', !k.list.some((x) => x.pid === 'k7'));

const flex = streamers({ rows, owned, values, scoring, pos: 'FLEX', started });
check('FLEX: WR and TE pool, best first',
  flex.list.map((x) => x.pid).join() === 'w1,w2,t1', flex.list.map((x) => x.pid).join());
check('FLEX: questionable is ranked, tag kept', flex.list[1].injury === 'Questionable');
check('FLEX: WR target is the out FLEX starter, not the WR at 9',
  flex.list[0].target.slot === 'FLEX' && flex.list[0].gain === 10);

const all = streamers({ rows, owned, values, scoring, pos: 'all', started });
check('all: DEF with only a locked slot is counted, not listed',
  all.counts.noSlot === 1 && !all.list.some((x) => x.pid === 'd1'), JSON.stringify(all.counts));
check('all: sorted by gain over the slot', all.list.every((x, i, a) => i === 0 || a[i - 1].gain >= x.gain));
// A QB projected above the kicker, but below my own QB, ranks under the
// kicker who fills an empty slot.
const qbRows = new Map([...rows, ['q2', row('QB', 'Backup QB', 'NYG', { pass_yd: 300 })]]);   // 12
const mixed = streamers({ rows: qbRows, owned, values, scoring, pos: 'all', started });
const at = (pid) => mixed.list.findIndex((x) => x.pid === pid);
check('all: 9-pt kicker for an empty slot above a 12-pt QB behind an 18-pt QB',
  at('k1') < at('q2') && mixed.list[at('q2')].gain === -6, mixed.list.map((x) => `${x.pid}:${x.gain}`).join());

const q = streamers({ rows, owned, values, scoring, pos: 'all', started, q: 'kc' });
check('search matches team', q.list.map((x) => x.pid).sort().join() === 'k2,t1', q.list.map((x) => x.pid).join());

const lim = streamers({ rows, owned, values, scoring, pos: 'all', started, limit: 2 });
check('limit caps the list, total says how many', lim.list.length === 2 && lim.total === 5, `${lim.list.length}/${lim.total}`);

check('no rows: empty, not a throw', streamers({ rows: null, owned, values, scoring }).list.length === 0);
check('no slot values: empty, not a throw', streamers({ rows, owned, values: null, scoring }).list.length === 0);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
