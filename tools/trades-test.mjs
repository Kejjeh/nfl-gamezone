// Tests for js/trades.js, the trade finder.
//
//   node tools/trades-test.mjs
//
// Offline and deterministic. Every league here is small enough to work by
// hand, and every expected number below was worked on paper from the slots
// and the points per game, never by calling the code under test. The failure
// this guards against is a suggestion that reads as a fair trade and is not:
// a gain computed by a greedy lineup, a player quietly dropped from a side, or
// a "mutual" trade where one manager actually loses.
import * as trades from '../js/trades.js';

let pass = 0;
const failures = [];

function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

function throws(name, fn, re) {
  try { fn(); } catch (e) {
    if (re.test(e.message)) { pass += 1; return; }
    failures.push(`${name}\n      threw ${e.message}\n      want  ${re}`);
    return;
  }
  failures.push(`${name}\n      did not throw`);
}

// A season row as players.js builds it: only id, pos, ppg and games are read.
const R = (id, pos, ppg, games = 9) => ({ id, pos, ppg, games });
const league = (rows) => new Map(rows.map((r) => [r.id, r]));
const roster = (roster_id, players, extra = {}) => ({ roster_id, players, ...extra });
const pick = (t) => [t.give, t.get, t.gain.mine, t.gain.theirs];

/* ------------------------------------------------ a plain 1-for-1 swap */

// Slots QB, RB, WR, FLEX (RB/WR/TE).
// Me:   qa QB 20, qb QB 18 (bench), ra RB 10, wa WR 8, wb WR 7.
//       QB 20 + RB 10 + WR 8 + FLEX wb 7 = 45.
// Them: qc QB 15, rc RB 16, rd RB 12, wc WR 6, tc TE 11.
//       QB 15 + RB 16 + WR 6 + FLEX rd 12 = 49.
// qb for rd: me QB 20 + RB rd 12 + WR 8 + FLEX ra 10 = 50 (+5);
//            them QB qb 18 + RB 16 + WR 6 + FLEX tc 11 = 51 (+2).
// qb for rc: me 20 + 16 + 8 + 10 = 54 (+9), but them 18 + 12 + 6 + 11 = 47 (-2),
//            so it is not a trade they would take and must not be listed.
// Every 1-for-1, worked through (me / them, total before 45 / 49):
//   qb-tc 49 (+4) / 52 (+3)   qa-rd 48 (+3) / 53 (+4)   qb-rd 50 (+5) / 51 (+2)
//   qa-tc 47 (+2) / 54 (+5)   wa-tc 48 (+3) / 51 (+2)   wa-rd 49 (+4) / 50 (+1)
//   wb-tc 49 (+4) / 50 (+1)   (they start wb at WR over wc 6)
// and no other pair helps both (ra-rd +2/-1, wb-rd +5/0, qa-rc +7/0, ...).
// qb-tc and qa-rd tie on the smaller gain (3) and on the sum (7); the user's
// own gain breaks the tie. wa-rd and wb-tc tie on everything and go in id order.
{
  const byId = league([
    R('qa', 'QB', 20), R('qb', 'QB', 18), R('ra', 'RB', 10), R('wa', 'WR', 8), R('wb', 'WR', 7),
    R('qc', 'QB', 15), R('rc', 'RB', 16), R('rd', 'RB', 12), R('wc', 'WR', 6), R('tc', 'TE', 11),
  ]);
  const res = trades.findTrades({
    slots: ['QB', 'RB', 'WR', 'FLEX'],
    rosterSize: 8,
    mine: 1,
    rosters: [roster(1, ['qa', 'qb', 'ra', 'wa', 'wb']), roster(2, ['qc', 'rc', 'rd', 'wc', 'tc'])],
    byId,
    minGames: 3,
    shapes: ['1-1'],
  });
  check('every mutual 1-for-1, ranked by the smaller gain', res.trades.map(pick), [
    [['qb'], ['tc'], 4, 3],
    [['qa'], ['rd'], 3, 4],
    [['qb'], ['rd'], 5, 2],
    [['qa'], ['tc'], 2, 5],
    [['wa'], ['tc'], 3, 2],
    [['wa'], ['rd'], 4, 1],
    [['wb'], ['tc'], 4, 1],
  ]);
  const qbRd = res.trades[2];
  check('a trade carries both lineups before and after',
    [qbRd.before, qbRd.after], [{ mine: 45, theirs: 49 }, { mine: 50, theirs: 51 }]);
  check('it is scored by the smaller gain', qbRd.score, 2);
  check('it names the other roster', qbRd.rosterId, 2);
  check('a trade that costs them points is never listed',
    res.trades.some((t) => t.give.includes('qb') && t.get.length === 1 && t.get[0] === 'rc'), false);
  check('every listed trade helps both teams',
    res.trades.every((t) => t.gain.mine > 0 && t.gain.theirs > 0), true);
  check('the list is ranked by the smaller gain',
    res.trades.every((t, i, a) => i === 0 || a[i - 1].score >= t.score), true);
}

/* ------------------------------------------- overlapping flex slots */

// Slots W/R and W/T, which overlap without nesting.
// Me:   w WR 10, t TE 2. W/R w 10 + W/T t 2 = 12.
// Them: r RB 9, r2 RB 8. W/R r 9, and no RB can play W/T: 9.
// t for r: me holds w and r. The only legal full lineup is W/R r 9 + W/T w 10
//          = 19 (+7). Seating w at W/R first, as a slot-by-slot greedy does,
//          leaves r nowhere and reads 10, a loss - so a greedy would hide it.
//          Them: W/R r2 8 + W/T t 2 = 10 (+1).
// t for r2: me W/R r2 8 + W/T w 10 = 18 (+6); them W/R r 9 + W/T t 2 = 11 (+2),
//          so it ranks first on the smaller gain.
{
  const byId = league([R('w', 'WR', 10), R('t', 'TE', 2), R('r', 'RB', 9), R('r2', 'RB', 8)]);
  const res = trades.findTrades({
    slots: ['WRRB_FLEX', 'REC_FLEX'],
    rosterSize: 4,
    mine: 1,
    rosters: [roster(1, ['w', 't']), roster(2, ['r', 'r2'])],
    byId,
    minGames: 1,
    shapes: ['1-1'],
  });
  check('overlapping flex kinds are valued exactly', res.trades.map(pick),
    [[['t'], ['r2'], 6, 2], [['t'], ['r'], 7, 1]]);
  check('the after-lineup puts the RB in W/R and the WR in W/T',
    res.trades[1].after.mine, 19);
}

/* ------------------------- 2-for-1: consolidating frees a roster spot */

// Slots QB, RB, RB, FLEX; rosters hold six.
// Me (six, full):  q QB 20, r1 RB 14, r2 RB 13, r3 RB 12, w1 WR 11, r4 RB 3.
//                  20 + 14 + 13 + FLEX r3 12 = 59.
// Them (three):    q2 QB 18, rA RB 20, w2 WR 2.
//                  18 + 20 + RB empty + FLEX w2 2 = 40.
// Worked 2-for-1s for rA (me / them):
//   r2+r3: 20 + 20 + 14 + FLEX w1 11 = 65 (+6) / 18 + 13 + 12 + 2 = 45 (+5)  min 5
//   r1+r3: 20 + 20 + 13 + 11 = 64 (+5)        / 18 + 14 + 12 + 2 = 46 (+6)  min 5
//   r1+r2: 20 + 20 + 12 + 11 = 63 (+4)        / 18 + 14 + 13 + 2 = 47 (+7)  min 4
//   r1+w1: 20 + 20 + 13 + 12 = 65 (+6)        / 18 + 14 + 0 + 11 = 43 (+3)  min 3
//   r2+w1: 66 (+7) / 42 (+2); r3+w1: 67 (+8) / 41 (+1).
// Every 1-for-1 for rA costs them (r2 alone: 18 + 13 + 0 + 2 = 33).
// r2+r3 and r1+r3 tie on the smaller gain and on the sum; the user's own gain
// breaks the tie.
{
  const byId = league([
    R('q', 'QB', 20), R('r1', 'RB', 14), R('r2', 'RB', 13), R('r3', 'RB', 12), R('w1', 'WR', 11), R('r4', 'RB', 3),
    R('q2', 'QB', 18), R('rA', 'RB', 20), R('w2', 'WR', 2),
  ]);
  const input = {
    slots: ['QB', 'RB', 'RB', 'FLEX'],
    rosterSize: 6,
    mine: 1,
    rosters: [roster(1, ['q', 'r1', 'r2', 'r3', 'w1', 'r4']), roster(2, ['q2', 'rA', 'w2'])],
    byId,
    minGames: 3,
  };
  const res = trades.findTrades(input);
  check('a 2-for-1 is found and ranked by the smaller gain',
    res.trades.slice(0, 3).map(pick), [
      [['r2', 'r3'], ['rA'], 6, 5],
      [['r1', 'r3'], ['rA'], 5, 6],
      [['r1', 'r2'], ['rA'], 4, 7],
    ]);
  check('giving two for one frees a spot on my full roster', res.trades[0].freesSpot, 'mine');
  check('they had room for the extra player', res.trades[0].mustCut, null);
  check('no 1-for-1 for their RB is listed',
    res.trades.some((t) => t.give.length === 1 && t.get[0] === 'rA'), false);
  check('a player who starts for neither side is never suggested',
    res.trades.some((t) => t.give.includes('r4')), false);

  // The same deal seen from the other side: I am the one taking two for one,
  // and the full roster of six giving them away frees a spot.
  const flip = trades.findTrades({ ...input, mine: 2 });
  const back = flip.trades.find((t) => t.give[0] === 'rA' && t.get.join() === 'r2,r3');
  check('from their side the same deal reads the other way round',
    back && [back.gain.mine, back.gain.theirs], [5, 6]);
  check('the side giving two frees the spot', back?.freesSpot, 'theirs');
  check('three players with room for six need no cut', back?.mustCut, null);
  // Fill my roster with three players who have no stats row: they are not
  // searched, but they still take roster spots. Six plus two minus one is
  // seven, so I must cut one. Seven players for four slots always leaves a
  // bench player, so the cut is named, never priced, and the gains do not move.
  const tight = trades.findTrades({
    ...input, mine: 2,
    rosters: [input.rosters[0], roster(2, ['q2', 'rA', 'w2', 'x1', 'x2', 'x3'])],
  }).trades.find((t) => t.give[0] === 'rA' && t.get.join() === 'r2,r3');
  check('a full roster taking two for one must cut one', tight?.mustCut, 'mine');
  check('and players with no stats row count toward the roster', tight && [tight.gain.mine, tight.gain.theirs], [5, 6]);

  // Shapes are honoured: 1-for-1 only finds nothing here.
  check('1-for-1 alone finds no mutual trade', trades.findTrades({ ...input, shapes: ['1-1'] }).trades, []);
  check('limit caps the list', trades.findTrades({ ...input, limit: 2 }).trades.length, 2);
}

/* ------------------------------------------------------- pruning */

// One QB slot. Me: q1 30, q2 29, q3 28, q4 5. Them: qa 20, qb 25, qc 22, qd 21.
// q4 starts for neither: on their side four QBs beat him, and at most two can
// leave in a trade, so two still would; the same holds for qa, qc and qd on
// mine. qb starts for them, and q2 and q3 would start there. Pruned: 4.
{
  const byId = league([
    R('q1', 'QB', 30), R('q2', 'QB', 29), R('q3', 'QB', 28), R('q4', 'QB', 5),
    R('qa', 'QB', 20), R('qb', 'QB', 25), R('qc', 'QB', 22), R('qd', 'QB', 21),
  ]);
  const res = trades.findTrades({
    slots: ['QB'], rosterSize: 6, mine: 1,
    rosters: [roster(1, ['q1', 'q2', 'q3', 'q4']), roster(2, ['qa', 'qb', 'qc', 'qd'])],
    byId, minGames: 1,
  });
  check('a player who can start for neither team is pruned before the search',
    [res.searched.pruned, res.searched.candidates], [4, 4]);
}

// A negative per-game value breaks "a throw-in changes nothing". The lineup
// fills every slot it can before it scores, so removing a player can force a
// negative one into an empty slot. Slots RB, WR.
// Me:   a RB 10, p RB -10, w WR 5. RB a 10 + WR w 5 = 15.
// Them: r RB 1, c WR 20, x WR 19. RB r 1 + WR c 20 = 21.
// a+p for c: me w and c, no RB, so RB empty + WR c 20 = 20 (+5);
//            them RB a 10 + WR x 19 = 29 (+8). Mutual.
// p starts for neither side, yet a-for-c alone is worth -5 to me: without
// a, p is forced into RB (-10 + 20 = 10). So p is not a throw-in here, and
// the 2-for-1 must be listed.
{
  const byId = league([R('a', 'RB', 10), R('p', 'RB', -10), R('w', 'WR', 5), R('r', 'RB', 1), R('c', 'WR', 20), R('x', 'WR', 19)]);
  const res = trades.findTrades({
    slots: ['RB', 'WR'], rosterSize: 4, mine: 1,
    rosters: [roster(1, ['a', 'p', 'w']), roster(2, ['r', 'c', 'x'])],
    byId, minGames: 1,
  });
  check('with a negative value, a trade carrying a non-starter is still found',
    res.trades.some((t) => t.give.join() === 'a,p' && t.get.join() === 'c' && t.gain.mine === 5 && t.gain.theirs === 8), true);
}

// The pruning must never lose a trade. Seeded random leagues, each searched
// with and without it: the two lists must be identical. (The exact throw-in
// rule still runs with pruning off, so this isolates the player-level prune.)
{
  let seed = 20261204;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const POS = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'K', 'DEF'];
  const SLOTS = [
    ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF'],
    ['QB', 'RB', 'WR', 'WR', 'WRRB_FLEX', 'REC_FLEX', 'SUPER_FLEX'],
  ];
  let same = 0, leagues = 0, nonEmpty = 0, sameBy = 0;
  for (let n = 0; n < 40; n += 1) {
    const rows = [];
    const rs = [];
    for (let t = 1; t <= 4; t += 1) {
      const ids = [];
      for (let k = 0; k < 9; k += 1) {
        const id = `t${t}p${k}`;
        // Every fourth league carries negative per-game values (a kicker or
        // a defence can average below zero), which must switch the 2-for-1
        // bound off rather than let it drop a real trade.
        const lo = n % 4 === 3 ? -400 : 0;
        rows.push(R(id, POS[Math.floor(rnd() * POS.length)], Math.round(lo + rnd() * 2500) / 100));
        ids.push(id);
      }
      rs.push(roster(t, ids));
    }
    const input = { slots: SLOTS[n % 2], rosterSize: 12, mine: 1, rosters: rs, byId: league(rows), minGames: 1, limit: 1e6 };
    const a = trades.findTrades(input);
    const b = trades.findTrades({ ...input, prune: false });
    leagues += 1;
    if (a.trades.length) nonEmpty += 1;
    if (JSON.stringify(a.trades) === JSON.stringify(b.trades)) same += 1;
    else failures.push(`pruning changed the result in random league ${n}: ${a.trades.length} vs ${b.trades.length} trades`);
    // The projected basis is the same search on another field: move every
    // value to `proj`, leave `ppg` meaningless, and the trades must not move.
    const moved = new Map([...input.byId].map(([id, r]) => [id, { ...r, proj: r.ppg, ppg: 0 }]));
    const c = trades.findTrades({ ...input, byId: moved, by: 'proj' });
    if (JSON.stringify(a.trades) !== JSON.stringify(c.trades)) failures.push(`by: 'proj' changed the result in random league ${n}`);
    else sameBy += 1;
  }
  check('valuing on projections is the same search on another field (40 random leagues)', sameBy, leagues);
  check('pruning never changes the trades found (40 random leagues)', same, leagues);
  check('and the random leagues do have trades to find', nonEmpty > 20, true);
}

/* ---------------------------- players left out are named, never dropped */

// A player under minGames, one with no stats row, one with no position and
// one on IR or taxi are all left out of the search - and every one of them is
// named, with his roster, so the view can say who was not considered.
{
  const byId = league([
    R('q', 'QB', 20), R('r', 'RB', 10), R('rook', 'RB', 30, 2), R('nopos', '', 12),
    R('q2', 'QB', 15), R('r2', 'RB', 14), R('irr', 'RB', 25), R('tx', 'WR', 9),
  ]);
  const res = trades.findTrades({
    slots: ['QB', 'RB'],
    rosterSize: 6,
    mine: 1,
    rosters: [
      roster(1, ['q', 'r', 'rook', 'gone', 'nopos']),
      roster(2, ['q2', 'r2', 'irr', 'tx'], { reserve: ['irr'], taxi: ['tx'] }),
    ],
    byId,
    minGames: 3,
  });
  check('under minGames is named with his roster', res.short, [{ id: 'rook', rosterId: 1 }]);
  check('no stats row is named', res.missing, [{ id: 'gone', rosterId: 1 }]);
  check('no position is named', res.noPos, [{ id: 'nopos', rosterId: 1 }]);
  check('IR and taxi are named', res.held, [{ id: 'irr', rosterId: 2 }, { id: 'tx', rosterId: 2 }]);
  check('none of them is ever in a suggestion',
    res.trades.some((t) => [...t.give, ...t.get].some((id) => ['rook', 'gone', 'nopos', 'irr', 'tx'].includes(id))),
    false);
}

/* ------------------------------------------------------- fail loud */

{
  const byId = league([R('a', 'QB', 10), R('b', 'QB', 9)]);
  const base = { slots: ['QB'], rosterSize: 2, byId, minGames: 1 };
  throws('my roster must be in the league',
    () => trades.findTrades({ ...base, mine: 9, rosters: [roster(1, ['a']), roster(2, ['b'])] }), /roster 9/);
  throws('a player on two rosters is a broken join, not a trade',
    () => trades.findTrades({ ...base, mine: 1, rosters: [roster(1, ['a']), roster(2, ['a', 'b'])] }), /on two rosters/);
  throws('an unknown trade shape is refused',
    () => trades.findTrades({ ...base, mine: 1, rosters: [roster(1, ['a']), roster(2, ['b'])], shapes: ['3-1'] }), /shape/);
  throws('fewer roster spots than starting slots is not a Sleeper league',
    () => trades.findTrades({ ...base, slots: ['QB', 'QB', 'QB'], mine: 1, rosters: [roster(1, ['a']), roster(2, ['b'])] }), /rosterSize/);
  throws('a league with no lineup slots is refused',
    () => trades.findTrades({ ...base, slots: [], mine: 1, rosters: [roster(1, ['a']), roster(2, ['b'])] }), /slots/);
  // No other roster at all is not an error, but it is not "no good trades"
  // either: it reads as zero teams searched.
  const alone = trades.findTrades({ ...base, mine: 1, rosters: [roster(1, ['a'])] });
  check('a league of one searches no teams', [alone.trades, alone.searched.teams], [[], 0]);
}

/* ----------------------------------------------------------------- report */

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
