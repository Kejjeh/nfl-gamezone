// Tests for js/faab.js - the FAAB bid guide.
//
//   node tools/faab-test.mjs
//
// Offline and deterministic. tools/faab-fixtures.mjs is one public FAAB
// league's real waiver transactions, weeks 5-13 of 2026, anonymised and
// rebuilt by tools/faab-fixtures-gen.mjs. The expected values are counted
// straight off the raw fixture in this file, independently of faab.js, and a
// few hand-built cases cover the shapes the league did not happen to show.
import { LEAGUE, ROSTERS, TRANSACTIONS, POSITIONS } from './faab-fixtures.mjs';
import {
  waiverMode, slimClaims, winningClaims, bidsByPosition, budgets, FAAB_TYPE,
} from '../js/faab.js';

let passed = 0; let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
}
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const throws = (name, fn, re) => {
  try { fn(); check(name, false, 'did not throw'); } catch (e) { check(name, !re || re.test(e.message), e.message); }
};

/* --------------------------------------------------------- waiver type */

eq('2 is FAAB', waiverMode(LEAGUE), 'faab');
eq('FAAB_TYPE is 2', FAAB_TYPE, 2);
eq('0 is a priority league', waiverMode({ settings: { waiver_type: 0 } }), 'none');
eq('1 was never measured: unknown, not guessed', waiverMode({ settings: { waiver_type: 1 } }), 'unknown');
eq('missing: unknown', waiverMode({ settings: {} }), 'unknown');
eq('no league: unknown', waiverMode(null), 'unknown');

/* ---------------------------------------------- the real league, counted */

const raw = Object.entries(TRANSACTIONS).flatMap(([w, l]) => l.map((t) => ({ ...t, w: Number(w) })));
const rawWaivers = raw.filter((t) => t.type === 'waiver');
const rawWins = rawWaivers.filter((t) => t.status === 'complete');
check('fixture has waiver claims, won and lost', rawWins.length > 20
  && rawWaivers.some((t) => t.status === 'failed'), `${rawWins.length}`);
check('fixture has free-agent adds to ignore', raw.some((t) => t.type === 'free_agent'));

const claims = Object.entries(TRANSACTIONS).flatMap(([w, l]) => slimClaims(l, Number(w)));
eq('every waiver claim is kept, nothing else', claims.length, rawWaivers.length);
eq('every claim carries its bid', claims.map((c) => c.bid),
  rawWaivers.map((t) => t.settings.waiver_bid));

const { wins, otherFailures } = winningClaims(claims);
eq('one win per processed claim', wins.length, rawWins.length);

// Rivals, counted off the raw rows: failed claims, another roster, the same
// player and processing run, noted as outbid.
{
  let mism = 0;
  for (const w of wins) {
    const beat = rawWaivers.filter((t) => t.status === 'failed'
      && Object.keys(t.adds)[0] === w.pid && t.status_updated === w.run
      && t.roster_ids[0] !== w.roster && /claimed by another owner/.test(t.metadata?.notes || ''));
    const next = beat.length ? Math.max(...beat.map((t) => t.settings.waiver_bid)) : null;
    if (beat.length !== w.rivals || next !== w.nextBid) mism += 1;
  }
  eq('rivals and next bid match the raw rows', mism, 0);
  check('some claim really had rivals with a non-zero bid', wins.some((w) => w.nextBid > 0));
}
eq('failures for other reasons are counted, not paired', otherFailures,
  rawWaivers.filter((t) => t.status === 'failed' && !/claimed by another owner/.test(t.metadata?.notes || '')).length);
check('newest first', wins.every((w, i) => i === 0 || wins[i - 1].week >= w.week));

// Distribution by position, against a sort of the raw bids.
{
  const dist = bidsByPosition(wins, (p) => POSITIONS[p], LEAGUE.settings.waiver_budget);
  const total = dist.reduce((a, d) => a + d.n, 0);
  eq('every win lands in one position', total, rawWins.length);
  for (const d of dist) {
    const bids = rawWins.filter((t) => (POSITIONS[Object.keys(t.adds)[0]] || '?') === d.pos)
      .map((t) => t.settings.waiver_bid).sort((a, b) => a - b);
    const at = (p) => bids[Math.max(0, Math.ceil((p / 100) * bids.length) - 1)];
    eq(`${d.pos}: n, zero, median, p75, max`, [d.n, d.zero, d.median, d.p75, d.max],
      [bids.length, bids.filter((b) => b === 0).length, at(50), at(75), bids[bids.length - 1]]);
  }
  eq('positions in roster order', dist.map((d) => d.pos), ['QB', 'RB', 'WR', 'TE']);
  // $100 budget: a share is the bid itself.
  check('share of a $100 budget is the bid', dist.every((d) => d.maxPct === d.max));
}

// Remaining budget is Sleeper's own `used`, never rebuilt.
{
  const b = budgets(LEAGUE, ROSTERS);
  eq('one row per roster', b.length, ROSTERS.length);
  check('left = budget - used', b.every((r) => r.left === LEAGUE.settings.waiver_budget
    - ROSTERS.find((x) => x.roster_id === r.roster).settings.waiver_budget_used));
  check('most left first', b.every((r, i) => i === 0 || b[i - 1].left >= r.left));
}

/* --------------------------------------------- shapes that must refuse */

throws('not a list', () => slimClaims({}, 3), /not a list/);
throws('a FAAB claim with no bid', () => slimClaims([{ type: 'waiver', status: 'complete', adds: { 1: 2 }, roster_ids: [2], settings: {} }], 3), /waiver_bid/);
throws('a string bid', () => slimClaims([{ type: 'waiver', status: 'complete', adds: { 1: 2 }, roster_ids: [2], settings: { waiver_bid: '5' } }], 3), /waiver_bid/);
throws('a claim adding two players', () => slimClaims([{ type: 'waiver', status: 'complete', adds: { 1: 2, 3: 2 }, roster_ids: [2], settings: { waiver_bid: 1 } }], 3), /adds 2/);
throws('a claim with no roster', () => slimClaims([{ type: 'waiver', status: 'complete', adds: { 1: 2 }, settings: { waiver_bid: 1 } }], 3), /roster/);
eq('pending claims are left out', slimClaims([{ type: 'waiver', status: 'pending', adds: { 1: 2 }, roster_ids: [2], settings: { waiver_bid: 1 } }], 3), []);
eq('an empty week is an empty list', slimClaims([], 3), []);

/* ------------------------------------------------ hand-built pairings */

{
  const t = (roster, bid, status, notes, leg = 4) => ({
    type: 'waiver', status, leg, status_updated: 100, roster_ids: [roster], adds: { 77: roster },
    settings: { waiver_bid: bid }, metadata: { notes },
  });
  const OUT = 'This player was claimed by another owner.';
  // A loser filed under the week before the winner, same run: still paired.
  const c = [...slimClaims([t(1, 12, 'complete', 'ok', 5)], 5),
    ...slimClaims([t(2, 9, 'failed', OUT, 4)], 4),
    ...slimClaims([t(1, 3, 'failed', OUT, 5)], 5),               // own team's other claim
    ...slimClaims([t(3, 40, 'failed', 'You are over the budget for this transaction.', 5)], 5)];
  const r = winningClaims(c);
  eq('paired across weeks on (player, run); own claim and budget failure are not rivals',
    [r.wins[0].rivals, r.wins[0].nextBid, r.otherFailures], [1, 9, 1]);
}

eq('a player with no position is counted under ?',
  bidsByPosition([{ pid: 'x', bid: 4 }], () => null, 100).map((d) => [d.pos, d.n]), [['?', 1]]);
eq('no budget: no table', budgets({ settings: {} }, ROSTERS), null);
eq('a roster without used reads null, not the full budget',
  budgets({ settings: { waiver_budget: 100 } }, [{ roster_id: 1, settings: {} }]),
  [{ roster: 1, used: null, left: null }]);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
