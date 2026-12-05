// Best lineup and the IR-slot trap (js/lineup.js). Offline, deterministic.
//
// Inputs are shaped like winprob.buildSide() starters. The random-league
// check at the end compares every answer with a brute force over every legal
// lineup, so the exact search and the freezes are tested together.
import { bestLineup, reserveTraps, allowedReserveTags } from '../js/lineup.js';
import { positionsForSlot } from '../js/season.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

const p = (pid, pos, proj, extra = {}) => ({
  pid, pos, proj, out: false, noGame: false, started: false, projected: true, ...extra,
});
const emptySlot = { pid: '0', pos: '', proj: 0, out: false, noGame: true, started: false, projected: false };
const side = (...starters) => ({ starters });

/* ---------------------------------------------------------- the basics */
{
  const slots = ['QB', 'WR', 'FLEX'];
  const r = bestLineup({ slots, mine: side(p('qb', 'QB', 20), p('wr1', 'WR', 8), p('rb1', 'RB', 10)),
    bench: [p('wr2', 'WR', 12)] });
  check('better bench WR comes in', r.changes.length === 1 && r.changes[0].pid === 'wr2' && r.changes[0].replaces === 'wr1',
    JSON.stringify(r.changes));
  check('gain is the projection difference', r.gain === 4 && r.current === 38 && r.best === 42, JSON.stringify(r));
  check('untouched slots stay', r.lineup[0].pid === 'qb' && !r.lineup[0].change && r.lineup[2].pid === 'rb1');
}
{
  const slots = ['WR'];
  const r = bestLineup({ slots, mine: side(p('wr1', 'WR', 9)), bench: [p('wr2', 'WR', 9)] });
  check('a tie keeps the current lineup', r.changes.length === 0 && r.gain === 0);
}
{
  const slots = ['WR'];
  const r = bestLineup({ slots, mine: side(p('wr1', 'WR', 9)), bench: [p('wr2', 'WR', 9.004)] });
  check('under a cent is a tie', r.changes.length === 0, JSON.stringify(r.changes));
}
{
  const slots = ['WR', 'WR'];
  const r = bestLineup({ slots, mine: side(p('wr1', 'WR', 3, { started: true }), p('wr2', 'WR', 4)),
    bench: [p('wr3', 'WR', 15), p('wr4', 'WR', 30, { started: true })] });
  check('a locked starter keeps his slot', r.lineup[0].pid === 'wr1' && r.frozen.some((f) => f.pid === 'wr1' && f.why === 'locked'));
  check('a locked bench player never comes in', !r.changes.some((c) => c.pid === 'wr4') && r.skipped.started === 1);
  check('the open slot still improves', r.changes.length === 1 && r.changes[0].pid === 'wr3' && r.changes[0].index === 1);
}
{
  const slots = ['RB'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 0, { projected: false })), bench: [p('rb2', 'RB', 14)] });
  check('an unprojected starter with a game is frozen, not replaced', r.changes.length === 0
    && r.frozen[0]?.why === 'unprojected');
}
{
  const slots = ['RB'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 5)), bench: [p('rb2', 'RB', 0, { projected: false })] });
  check('an unprojected bench player is never proposed', r.changes.length === 0 && r.skipped.unprojected === 1);
}
{
  const slots = ['RB', 'WR'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 11, { out: true, tag: 'Out' }), p('wr1', 'WR', 7, { noGame: true })),
    bench: [p('rb2', 'RB', 6), p('wr2', 'WR', 2)] });
  check('an out starter is worth 0 and is replaced', r.changes.some((c) => c.pid === 'rb2' && c.replaces === 'rb1'));
  check('a no-game starter is worth 0 and is replaced', r.changes.some((c) => c.pid === 'wr2' && c.replaces === 'wr1'));
  check('current counts out and bye as 0', r.current === 0 && r.best === 8, JSON.stringify(r));
}
{
  const slots = ['RB'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 4)),
    bench: [p('rb2', 'RB', 20, { out: true }), p('rb3', 'RB', 20, { noGame: true })] });
  check('out and no-game bench players are skipped', r.changes.length === 0 && r.skipped.out === 1 && r.skipped.noGame === 1);
}
{
  const slots = ['QB', 'K'];
  const r = bestLineup({ slots, mine: side(p('qb', 'QB', 18), emptySlot), bench: [p('k1', 'K', 7)] });
  check('an empty slot is filled', r.changes.length === 1 && r.changes[0].pid === 'k1' && r.changes[0].replaces === null);
}
{
  // RB1 is out at RB; RB2 sits at FLEX; a WR is on the bench. Best: RB2 moves
  // to RB, the WR comes in at FLEX - two slot changes, one newcomer.
  const slots = ['RB', 'FLEX'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 12, { out: true }), p('rb2', 'RB', 10)),
    bench: [p('wr1', 'WR', 8)] });
  const at = (i) => r.lineup[i].pid;
  check('flex shuffle: RB2 moves to RB, WR fills FLEX', at(0) === 'rb2' && at(1) === 'wr1', JSON.stringify(r.lineup));
  check('flex shuffle: the move is marked as a move', r.changes.find((c) => c.pid === 'rb2')?.moved === true
    && r.changes.find((c) => c.pid === 'wr1')?.moved === false);
}
{
  // A starter already in a slot that takes him is not reshuffled when a
  // newcomer can go elsewhere.
  const slots = ['RB', 'WR', 'FLEX'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 10), p('wr1', 'WR', 9), p('te1', 'TE', 3)),
    bench: [p('wr2', 'WR', 6)] });
  check('minimal movement: only FLEX changes', r.changes.length === 1 && r.changes[0].index === 2
    && r.changes[0].pid === 'wr2', JSON.stringify(r.changes));
}
{
  // Overlapping flex kinds, where greedy slot filling goes wrong.
  const slots = ['WRRB_FLEX', 'REC_FLEX'];
  const r = bestLineup({ slots, mine: side(p('te1', 'TE', 1), p('te2', 'TE', 2)),
    bench: [p('rb1', 'RB', 10), p('wr1', 'WR', 9)] });
  check('overlapping flex: RB at WRRB, WR at REC', r.lineup[0].pid === 'rb1' && r.lineup[1].pid === 'wr1'
    && r.best === 19, JSON.stringify(r.lineup));
}
{
  const r = bestLineup({ slots: ['QB'], mine: side(p('qb', 'QB', 1), p('rb', 'RB', 1)), bench: [] });
  check('refuses slot labels that do not line up', r.error && r.changes.length === 0);
  const r2 = bestLineup({ slots: [], mine: side(), bench: [] });
  check('refuses an empty lineup', !!r2.error);
}
{
  const slots = ['RB'];
  const r = bestLineup({ slots, mine: side(p('rb1', 'RB', 5)), bench: [p('wr1', 'WR', 30)] });
  check('a bench player no slot takes is not proposed', r.changes.length === 0);
}
{
  // A starter projected below zero is still replaced by a better one, and an
  // empty slot is not filled by a negative projection: the gain must be real.
  const slots = ['K'];
  const r = bestLineup({ slots, mine: side(emptySlot), bench: [p('k1', 'K', -1)] });
  check('a negative projection does not fill an empty slot', r.changes.length === 0);
}

/* ------------------------------------------ random leagues vs brute force */
// Every legal assignment of (movable starters + eligible bench) to the free
// slots, scored; the frozen slots fixed. bestLineup must reach the same best
// total, never project less than the current lineup, and keep every frozen
// and locked player where he is.
let seed = 20261205;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const SLOTSETS = [
  ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF'],
  ['QB', 'RB', 'WR', 'WRRB_FLEX', 'REC_FLEX', 'SUPER_FLEX'],
  ['QB', 'RB', 'WR', 'TE', 'FLEX', 'FLEX'],
];
const brute = (slots, fixed, cands) => {
  let best = -Infinity;
  const used = new Set();
  const go = (i, tot) => {
    if (i === slots.length) { best = Math.max(best, tot); return; }
    if (fixed[i] !== undefined) { go(i + 1, tot + fixed[i]); return; }
    go(i + 1, tot);                           // leave it empty / worth 0
    cands.forEach((c, j) => {
      if (used.has(j) || !positionsForSlot(slots[i]).has(c.pos)) return;
      used.add(j); go(i + 1, tot + c.v); used.delete(j);
    });
  };
  go(0, 0);
  return Math.round(best * 100) / 100;
};
let agree = 0;
for (let t = 0; t < 150; t++) {
  const slots = SLOTSETS[t % SLOTSETS.length];
  let n = 0;
  const mk = (extra = {}) => {
    const pos = POS[Math.floor(rand() * POS.length)];
    const r = rand();
    return p(`p${n++}`, pos, Math.round(rand() * 2500) / 100, {
      started: r < 0.12, out: r >= 0.12 && r < 0.2, noGame: r >= 0.2 && r < 0.25,
      projected: !(r >= 0.25 && r < 0.3), ...extra,
    });
  };
  // Starters: a player legal for his slot, or empty now and then.
  const starters = slots.map((s) => {
    if (rand() < 0.08) return emptySlot;
    const opts = [...positionsForSlot(s)];
    const pl = mk();
    pl.pos = opts[Math.floor(rand() * opts.length)];
    return pl;
  });
  const bench = Array.from({ length: 6 }, () => mk());
  const r = bestLineup({ slots, mine: side(...starters), bench });
  const val = (s) => (s.out || s.noGame ? 0 : s.proj);
  const fixed = {};
  starters.forEach((s, i) => {
    if (s.pid !== '0' && (s.started || (!s.projected && !s.out && !s.noGame))) fixed[i] = val(s);
  });
  const cands = [
    ...starters.filter((s, i) => s.pid !== '0' && fixed[i] === undefined).map((s) => ({ pos: s.pos, v: val(s) })),
    ...bench.filter((b) => !b.started && !b.out && !b.noGame && b.projected).map((b) => ({ pos: b.pos, v: b.proj })),
  ];
  const want = brute(slots, fixed, cands);
  const frozenSum = Object.values(fixed).reduce((a, b) => a + b, 0);
  const curAll = Math.round((r.current + frozenSum) * 100) / 100;
  const got = Math.round((r.best + frozenSum) * 100) / 100;
  // With no strict gain the lineup stays; otherwise it reaches the brute optimum.
  const okTotal = r.changes.length ? Math.abs(got - want) < 0.011 : want <= curAll + 0.011;
  const okFrozen = Object.keys(fixed).every((i) => r.lineup[i].pid === starters[i].pid);
  const pids = r.lineup.map((x) => x.pid).filter(Boolean);
  const okUnique = new Set(pids).size === pids.length;
  const okLegal = r.lineup.every((x, i) => {
    if (!x.pid) return true;
    const pl = [...starters, ...bench].find((y) => y.pid === x.pid);
    return fixed[i] !== undefined || positionsForSlot(slots[i]).has(pl.pos);
  });
  const okSum = !r.changes.length || Math.abs(r.lineup.reduce((a, x, i) => a + (fixed[i] === undefined ? x.proj : 0), 0) - r.best) < 0.011;
  if (okTotal && okFrozen && okUnique && okLegal && okSum && r.gain >= 0) agree++;
  else check(`random league ${t}`, false, JSON.stringify({ want, got, curAll, okTotal, okFrozen, okUnique, okLegal, okSum }));
}
check('random leagues: 150/150 match brute force', agree === 150, `${agree}/150`);

/* ----------------------------------------------------------- IR-slot trap */
{
  const settings = { reserve_allow_out: 1, reserve_allow_doubtful: 1, reserve_allow_sus: 0 };
  const allowed = allowedReserveTags(settings);
  check('IR is always allowed', allowed.has('IR'));
  check('reserve_allow_out = 1 allows Out', allowed.has('OUT') && allowed.has('DOUBTFUL'));
  check('reserve_allow_sus = 0 does not allow Sus', !allowed.has('SUS'));

  const tags = { a: 'IR', b: 'Out', c: 'Questionable', d: null, f: 'Sus' };
  const now = Date.parse('2026-12-06T17:00:00Z');
  const traps = reserveTraps({
    reserve: ['a', 'b', 'c', 'd', 'e', 'f'], settings,
    tagFor: (pid) => (pid in tags ? tags[pid] : undefined),
    startedFor: (pid) => pid === 'c',
    kickoffs: ['2026-12-06T14:30:00Z', '2026-12-06T18:00:00Z', '2026-12-07T01:20:00Z'],
    now,
  });
  const by = Object.fromEntries(traps.map((t) => [t.pid, t]));
  check('IR and an allowed Out are fine', !by.a && !by.b);
  check('Questionable in the IR slot is a trap', !!by.c && by.c.tag === 'Questionable');
  check('no tag in the IR slot is a trap', !!by.d && by.d.tag === null);
  check('an unreadable tag is flagged, never assumed allowed', !!by.e && by.e.tag === '?');
  check('a tag the league does not allow is a trap', !!by.f && by.f.tag === 'Sus');
  check('locked once his own game kicked off', by.c.locked === true && by.d.locked === false);
  check('deadline is the first kickoff still to come', by.d.deadline === Date.parse('2026-12-06T18:00:00Z'));
  check('no league settings: no claim either way', reserveTraps({ reserve: ['c'], settings: null, tagFor: () => 'Questionable' }).length === 0);
  check('tag case and spaces do not matter', reserveTraps({ reserve: ['x'], settings, tagFor: () => ' out ' }).length === 0);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
