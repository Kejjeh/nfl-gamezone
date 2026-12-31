// Adds & drops (js/adds.js): what a free player, or one you would drop, is
// worth to you and to the teams you may still face, week by week.
//
//   node tools/adds-test.mjs        expect: 0 failed
//
// Offline, fixed seed, every player and team made up. The thresholds are
// checked against a solver written here that tries every seating, so the two
// share no code.
import { ADDS_RULE, cutoffs, compare, schedule, roundWeeks } from '../js/adds.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const near = (a, b) => Math.abs(a - b) < 0.011;

let seed = 20261231;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const TAKES = { FLEX: ['RB', 'WR', 'TE'], SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'], WRRB_FLEX: ['RB', 'WR'], REC_FLEX: ['WR', 'TE'] };
const takes = (slot, pos) => (TAKES[slot] || [slot]).includes(pos);
// Every way to seat the pool, one slot at a time.
function best(slots, pool) {
  if (!slots.length) return 0;
  const [s, ...rest] = slots;
  let top = best(rest, pool);
  pool.forEach((p, i) => {
    if (takes(s, p.pos)) top = Math.max(top, p.pts + best(rest, pool.filter((_, j) => j !== i)));
  });
  return top;
}

/* ---------- the threshold, against every seating ---------- */
{
  let bad = 0, n = 0, worst = '';
  for (let k = 0; k < 250; k++) {
    const slots = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => pick(['QB', 'RB', 'WR', 'TE', 'DEF', 'FLEX', 'SUPER_FLEX', 'WRRB_FLEX', 'REC_FLEX']));
    const pool = Array.from({ length: Math.floor(rnd() * 6) }, (_, i) => ({ id: `p${i}`, pos: pick(['QB', 'RB', 'WR', 'TE', 'DEF']), pts: Math.round(rnd() * 200) / 10 }));
    const by = new Map(pool.map((p) => [p.id, p]));
    const positions = ['QB', 'RB', 'WR', 'TE', 'DEF'];
    const c = cutoffs({ slots, players: pool.map((p) => p.id), positions, ptsOf: (id) => by.get(id).pts, posOf: (id) => by.get(id).pos });
    for (const pos of positions) {
      const pts = Math.round(rnd() * 250) / 10;
      const want = best(slots, [...pool, { id: 'x', pos, pts }]) - best(slots, pool);
      const got = Number.isFinite(c.cut[pos]) ? Math.max(0, pts - c.cut[pos]) : 0;
      n++;
      if (!near(want, got)) { bad++; worst = `${slots} ${JSON.stringify(pool)} +${pos} ${pts}: want ${want}, got ${got}`; }
    }
  }
  check(`the threshold equals a full re-solve, ${n} random newcomers`, bad === 0, `${bad} wrong, e.g. ${worst}`);
}
{
  const P = { a: ['RB', 10], b: ['RB', 8], c: ['WR', 6] };
  const base = { slots: ['RB', 'WR', 'FLEX'], players: Object.keys(P), positions: ['RB', 'WR', 'QB'], ptsOf: (p) => P[p][1], posOf: (p) => P[p][0] };
  const c = cutoffs(base);
  eq('a newcomer has to beat the cheapest starter his position can reach', [c.base, c.cut.RB, c.cut.WR], [24, 8, 6]);
  check('a position no slot takes gains nothing, not a blank', c.cut.QB === Infinity);
  const on = (list) => (p) => list.includes(p);
  const l = cutoffs({ ...base, starters: ['b', 'c', 'a'], locked: on(['b']) });
  eq('a starter whose game began keeps his slot', [l.base, l.cut.RB], [16, 10]);
  check('and with every slot under way nothing can be gained',
    cutoffs({ ...base, starters: ['a', 'c', 'b'], locked: on(['a', 'b', 'c']) }).cut.RB === Infinity);
  check('games under way and no lineup to read: refused, not guessed', cutoffs({ ...base, locked: on(['a']) }) === null);
  check('or one that does not fit the slots', cutoffs({ ...base, starters: ['a'], locked: on(['a']) }) === null);
  const e = cutoffs({ ...base, starters: ['0', 'c', 'b'], locked: on(['c', 'b']) });
  eq('an empty slot is still open', [e.base, e.cut.RB], [10, 10]);
}

/* ---------- a league, against every seating ---------- */
const DEFS = ['QB', 'RB', 'WR', 'TE', 'DEF'];
function league(rand) {
  const slots = ['QB', 'RB', 'FLEX', 'DEF'];
  const values = new Map();
  const add = (pid, pos, pts) => { values.set(pid, { pid, name: pid, pos, team: 'T', injury: null, weeks: pts.map((p, i) => ({ week: 16 + i, kind: p == null ? 'bye' : 'game', pts: p ?? 0, opp: 'OPP' })) }); return pid; };
  const r = () => (rand() < 0.12 ? null : Math.round(rand() * 200) / 10);
  const rosters = [1, 2, 3].map((id) => ({ roster_id: id, players: ['QB', 'RB', 'WR', 'DEF', pick(DEFS)].map((pos, i) => add(`${id}${pos}${i}`, pos, [r(), r()])) }));
  for (let i = 0; i < 9; i++) add(`f${i}`, pick(DEFS), [r(), r()]);
  return { slots, size: 5, me: 1, rosters, values };
}
{
  const wrong = { gain: 0, net: 0, drop: 0, loss: 0, rival: 0, only: 0, dropOnly: 0 };
  let n = 0;
  for (let k = 0; k < 40; k++) {
    const L = league(rnd);
    const meet = new Map([[16, new Map([[2, 1]])], [17, new Map([[2, 0.3], [3, 0.5]])]]);
    const play = new Map([[16, 1], [17, 0.8]]);
    const res = compare({ ...L, weeks: [{ week: 16 }, { week: 17 }], meet, play });
    const at = (pid, w) => { const v = L.values.get(pid); return { id: pid, pos: v.pos, pts: v.weeks[w].pts }; };
    const V = (ids, w) => best(L.slots, ids.map((p) => at(p, w)));
    const mine = L.rosters[0].players;
    const free = [...L.values.keys()].filter((p) => p.startsWith('f'));
    for (const a of res.adds) {
      n++;
      for (const w of [0, 1]) if (!near(a.gain[w], V([...mine, a.pid], w) - V(mine, w))) wrong.gain++;
      const net = (d) => [0, 1].map((w) => V([...mine.filter((p) => p !== d), a.pid], w) - V(mine, w));
      const score = (x) => x[0] + 0.8 * x[1];
      if (!net(a.drop).every((x, w) => near(x, a.net[w]))) wrong.net++;
      if (Math.max(...mine.map((d) => score(net(d)))) > score(a.net) + 0.03) wrong.drop++;
    }
    const seen = (x, pid, own) => {
      for (const [w, ids] of [[0, [2]], [1, [2, 3]]]) for (const id of ids) {
        const them = L.rosters[id - 1].players;
        const g = V([...them, pid], w) - V(them, w);
        const pool = [...them, ...free.filter((p) => p !== pid)];
        const o = V([...pool, pid], w) - V(pool, w);
        const got = x.rivals.find((r) => r.id === id)?.weeks.find((y) => y.week === 16 + w);
        if (!near(got?.gain || 0, Math.max(0, g))) wrong.rival++;
        if (!near(got?.only || 0, Math.max(0, o))) wrong[own ? 'dropOnly' : 'only']++;
      }
    };
    for (const a of res.adds) seen(a, a.pid, false);
    for (const d of res.drops) {
      seen(d, d.pid, true);
      for (const w of [0, 1]) if (!near(d.loss[w], V(mine, w) - V(mine.filter((p) => p !== d.pid), w))) wrong.loss++;
    }
  }
  check(`over ${n} free players, what he adds to your best lineup`, n > 250 && wrong.gain === 0, `${wrong.gain} wrong`);
  check('what is left of it after the drop named', wrong.net === 0, `${wrong.net} wrong`);
  check('and no other drop leaves you better off', wrong.drop === 0, `${wrong.drop} wrong`);
  check('what your lineup loses without each of yours', wrong.loss === 0, `${wrong.loss} wrong`);
  check('what a free player or one of yours adds to a rival', wrong.rival === 0, `${wrong.rival} wrong`);
  check('how much of a free player’s gain nobody else free gives them', wrong.only === 0, `${wrong.only} wrong`);
  check('and how much of one you drop', wrong.dropOnly === 0, `${wrong.dropOnly} wrong`);
}

/* ---------- the week after next matters more ---------- */
// Week 16 is yours either way. The defence free now is ordinary this week and
// the best there is in the final, and the team you may meet there has a poor one.
const mk = (rows) => new Map(rows.map(([pid, pos, ...pts]) => [pid, { pid, name: pid, pos, team: 'T', injury: null,
  weeks: pts.map((p, i) => ({ week: 16 + i, kind: p == null ? 'missing' : 'game', pts: p ?? 0, opp: 'OPP' })) }]));
const miss = () => ({
  slots: ['QB', 'WR', 'DEF'], size: 6, me: 1,
  rosters: [
    { roster_id: 1, players: ['myQB', 'myWR', 'myDEF', 'spareWR', 'spareQB', 'depth'] },
    { roster_id: 2, players: ['semiQB', 'semiWR', 'semiDEF'] },
    { roster_id: 3, players: ['finalQB', 'finalWR', 'finalDEF'] },
    { roster_id: 4, players: ['outQB', 'outWR', 'outDEF'] },
  ],
  values: mk([
    ['myQB', 'QB', 20, 20], ['myWR', 'WR', 15, 15], ['myDEF', 'DEF', 8, 7], ['spareWR', 'WR', 9, 10], ['spareQB', 'QB', 14, 14], ['depth', 'WR', 2, 2],
    ['semiQB', 'QB', 18, 18], ['semiWR', 'WR', 14, 14], ['semiDEF', 'DEF', 8, 7],
    ['finalQB', 'QB', 19, 19], ['finalWR', 'WR', 6, 6], ['finalDEF', 'DEF', 7, 5],
    ['outQB', 'QB', 1, 1], ['outWR', 'WR', 1, 1], ['outDEF', 'DEF', 1, 1],
    ['coldDEF', 'DEF', 5, 12], ['warmDEF', 'DEF', 8.5, 6], ['freeWR', 'WR', 7, 7], ['freeWR2', 'WR', 6, 6.5],
  ]),
  weeks: [{ week: 16 }, { week: 17 }],
  meet: new Map([[16, new Map([[2, 1]])], [17, new Map([[3, 0.6], [2, 0.05]])]]),
  play: new Map([[16, 1], [17, 0.7]]),
});
{
  const res = compare(miss());
  const k = res.key[0];
  eq('the final’s defence leads, a week before it is needed', [k.pid, k.kind], ['coldDEF', 'free']);
  eq('with what it is worth to you, in the week it is, at no cost in another', [k.you.weeks, k.you.cost], [[{ week: 17, net: 5, play: 0.7 }], []]);
  eq('and the drop that costs nothing', k.you.drop, 'depth');
  eq('and what the team you may meet there gets if you leave it', k.rivals, [{ id: 3, weeks: [{ week: 17, meet: 0.6, gain: 7, only: 6 }] }]);
  const hold = res.key.find((x) => x.kind === 'yours');
  eq('your spare receiver is named: free for you to drop, a starter for them', [hold.pid, hold.rivals], ['spareWR', [{ id: 3, weeks: [{ week: 17, meet: 0.6, gain: 4, only: 3 }] }]]);
  check('a team you cannot meet is never counted', !res.rivals.some((r) => r.id === 4) && res.adds.every((a) => a.rivals.every((r) => r.id !== 4)));
  check('one you meet one time in twenty is in the tables, not in the headlines',
    res.adds.find((a) => a.pid === 'coldDEF').rivals.some((r) => r.id === 2) && !k.rivals.some((r) => r.id === 2));
  eq('the best free defence is named for each week', res.board.find((b) => b.pos === 'DEF').weeks.map((w) => w.list[0].pid), ['warmDEF', 'coldDEF']);
  check('a small gain is in the tables only', !res.key.some((x) => x.pid === 'warmDEF') && near(res.adds.find((a) => a.pid === 'warmDEF').net[0], 0.5));
}
{
  // The same league, with only this week looked at.
  const m = miss();
  for (const v of m.values.values()) v.weeks = v.weeks.slice(0, 1);
  const res = compare({ ...m, weeks: [{ week: 16 }] });
  check('looking at one week alone does not name it: this is what the view is for', !res.key.some((x) => x.pid === 'coldDEF'));
}
{
  const m = miss();
  m.values.set('twinDEF', { ...m.values.get('coldDEF'), pid: 'twinDEF' });
  const res = compare(m);
  const k = res.key.filter((x) => /cold|twin/.test(x.pid));
  eq('two alike: one is enough for you, and taking it stops nothing', [k.length, k[0].rivals], [1, []]);
}
{
  const m = miss();
  m.play.set(17, 0); m.meet.set(17, new Map());
  check('no final to play: nothing in it is a headline', !compare(m).key.some((x) => x.pid === 'coldDEF' || x.kind === 'yours'));
}
{
  const m = miss();
  m.rosters[0].reserve = ['depth'];
  const a = compare(m).adds.find((x) => x.pid === 'coldDEF');
  eq('a player on IR frees no spot, but leaves one open', [a.drop, a.net], [null, [0, 5]]);
  m.size = 5;
  check('with the rest full, someone else goes', compare(m).adds.find((x) => x.pid === 'coldDEF').drop === 'spareQB' || compare(m).adds.find((x) => x.pid === 'coldDEF').drop === 'spareWR');
}
{
  const m = miss();
  m.weeks[0].out = (p) => p === 'myQB';
  const res = compare(m);
  const d = res.drops.find((x) => x.pid === 'spareQB');
  eq('a starter tagged out counts for nothing this week and as projected after', [d.loss, res.base], [[14, 0], [14 + 15 + 8, 42]]);
}
{
  // The final under way: your defence has played, theirs has not.
  const m = miss();
  const locked = (p) => ['myDEF', 'spareWR', 'freeWR'].includes(p);
  m.weeks = [{ week: 17, locked, lineups: new Map([[1, ['myQB', 'myWR', 'myDEF']], [3, ['finalQB', 'finalWR', 'finalDEF']]]) }];
  m.meet.set(17, new Map([[3, 1]])); m.play.set(17, 1);
  const res = compare(m);
  const a = res.adds.find((x) => x.pid === 'coldDEF');
  eq('your defence has played, so another adds nothing', a.net, [0]);
  eq('but it is still worth keeping from them', res.key.map((x) => [x.pid, x.you, x.rivals[0].weeks[0].only]), [['coldDEF', null, 6]]);
  check('a free player whose game began is no add', !res.adds.some((x) => x.pid === 'freeWR'));
  check('nor is one of yours a danger once his game began', res.drops.find((x) => x.pid === 'spareWR').rivals.length === 0);
  m.weeks[0].lineups = new Map();
  eq('no lineup to read: the week is left out and named', [compare(m).weeks, compare(m).unread], [[], [17]]);
}
{
  // Everyone of yours has played: the swap has to wait for next week.
  const m = miss();
  m.weeks[0].locked = () => true;
  m.weeks[0].lineups = new Map([[1, ['myQB', 'myWR', 'myDEF']], [2, ['semiQB', 'semiWR', 'semiDEF']]]);
  const a = compare(m).adds.find((x) => x.pid === 'coldDEF');
  eq('a drop whose game began is still the drop for next week', [a.drop, a.net], ['depth', [0, 5]]);
  // Only the players you could spare have played: no swap before next week.
  const n = miss();
  n.values.get('warmDEF').weeks[0].pts = 14;
  n.weeks[0].locked = (p) => ['depth', 'spareWR', 'spareQB', 'myQB', 'myWR'].includes(p);
  n.weeks[0].lineups = m.weeks[0].lineups;
  const b = compare(n).adds.find((x) => x.pid === 'warmDEF');
  eq('and buys nothing this week, however good he is now', [b.gain[0], b.net[0], b.drop], [6, 6, 'myDEF']);
  n.rosters[0].players.push('mine2');
  n.values.set('mine2', { ...n.values.get('depth'), pid: 'mine2' });
  n.size = 7;
  n.weeks[0].locked = (p) => p !== 'warmDEF' && p !== 'myDEF';
  n.values.get('myDEF').weeks[1].pts = 16;
  const c = compare(n).adds.find((x) => x.pid === 'warmDEF');
  n.values.get('myDEF').weeks[1].pts = 13;
  eq('a headline that costs you a later week says so', compare(n).key.find((x) => x.pid === 'warmDEF').you,
    { weeks: [{ week: 16, net: 6, play: 1 }], cost: [{ week: 17, net: -7 }], drop: 'myDEF' });
  eq('so with a defence worth keeping, the choice is this week’s gain against his later one', [c.drop, c.net], ['depth', [0, 0]]);
}
{
  // Best this week and a loss after it, beside one worth having throughout.
  const m = miss();
  m.rosters[0].players = ['myQB', 'myWR', 'myDEF']; m.size = 3; m.play.set(17, 1);
  m.values = mk([['myQB', 'QB', 20, 20], ['myWR', 'WR', 10, 30], ['myDEF', 'DEF', 8, 7], ['flash', 'WR', 16, 1], ['steady', 'WR', 12, 31]]);
  eq('the best this week is no bargain, so the one that is stands in', compare(m).key.filter((k) => k.you).map((k) => k.pid), ['steady']);
  m.values.delete('steady');
  eq('and with nobody worth the drop, nobody is named', compare(m).key.filter((k) => k.you), []);
}
{
  const m = miss();
  for (const p of ['myDEF', 'finalDEF']) m.values.get(p).weeks[1].pts = -3;
  for (const p of ['coldDEF', 'warmDEF']) m.values.get(p).weeks[1].pts = -1;
  const res = compare(m);
  eq('a defence projected below 0 is an empty slot, not a debt', [res.drops.find((d) => d.pid === 'myDEF').loss[1], res.adds.find((a) => a.pid === 'coldDEF')?.gain[1] ?? 0], [0, 0]);
  eq('but reads as projected', res.drops.find((d) => d.pid === 'myDEF').points[1].pts, -3);
}
check('not in the league: no answer', compare({ ...miss(), me: 9 }) === null);

/* ---------- who you may face ---------- */
{
  const remaining = [{ week: 13, pairs: [[1, 2], [3, 4]] }, { week: 14, pairs: [[1, 3], [2, 4]] }];
  const path = [{ round: 1, sims: 400, opps: [{ id: 4, n: 300 }, { id: 2, n: 100 }] }, { round: 2, sims: 200, opps: [{ id: 3, n: 200 }] }];
  const weeksOf = roundWeeks({ settings: { playoff_week_start: 15 } }, 2);
  const s = schedule({ weeks: [13, 14, 15, 16], me: 1, remaining, path, sims: 1000, weeksOf, playoffStart: 15 });
  eq('the schedule says who, then the simulation says how often', [13, 14, 15, 16].map((w) => [...s.meet.get(w)]), [[[2, 1]], [[3, 1]], [[4, 0.3], [2, 0.1]], [[3, 0.2]]]);
  eq('and how likely you are to have a game', [...s.play.values()], [1, 1, 0.4, 0.2]);
  eq('nothing unknown', s.unknown, []);
  const bye = schedule({ weeks: [15], me: 1, path: [{ round: 1, sims: 0, opps: [] }], sims: 1000, weeksOf, playoffStart: 15 });
  eq('a bye, or a season that is over, is a week without a game', [bye.play.get(15), bye.unknown], [0, []]);
  const rows = new Map([[1, [{ roster_id: 1, matchup_id: 5 }, { roster_id: 7, matchup_id: 5 }, { roster_id: 8, matchup_id: null }, { roster_id: 9, matchup_id: null }]]]);
  const early = schedule({ weeks: [1, 2, 15], me: 1, rows, playoffStart: 15 });
  eq('before the odds can be worked out, Sleeper’s own pairings', [[...early.meet.get(1)], early.unknown], [[[7, 1]], [2, 15]]);
  check('a week nothing is known about still counts for you', early.play.get(15) === 1);
  eq('a team with no pairing is not matched with another', schedule({ weeks: [1], me: 8, rows }).unknown, [1]);
  eq('one week a round', [1, 2, 3].map(weeksOf), [[15], [16], [17]]);
  eq('a two-week final', roundWeeks({ settings: { playoff_week_start: 15, playoff_round_type: 1 } }, 2)(2), [16, 17]);
  eq('no playoff start, no weeks', roundWeeks({ settings: {} }, 2)(1), []);
}
eq('the thresholds are the ones the view states', ADDS_RULE, { minPoints: 1, weeksAhead: 3, minMeet: 0.1, shown: 6 });

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
