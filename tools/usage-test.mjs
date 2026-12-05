// Tests for js/usage.js - usage spikes.
//
//   node tools/usage-test.mjs
//
// Offline and deterministic. The fixtures (tools/usage-fixtures.mjs) are real
// Sleeper weekly stat rows for a few players, weeks 1-12 of 2026, rebuilt by
// tools/usage-fixtures-gen.mjs. The expected numbers below were worked out by
// hand from those rows (listed next to each case), not by the code under test.
import { WEEKS } from './usage-fixtures.mjs';
import { extractUsage, usageSpikes, decode, describe, USAGE_RULE } from '../js/usage.js';

let passed = 0; let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed += 1; return; }
  failed += 1;
  console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
}
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

/* ---------------------------------------------- extraction from real rows */

const weeks = new Map();
for (const [w, raw] of Object.entries(WEEKS)) {
  const { usage, bad } = extractUsage(raw);
  eq(`week ${w}: no unreadable rows`, bad, 0);
  weeks.set(Number(w), usage);
}

// 2359, week 12: targets plus carries 10, red-zone touches 3.
{
  const d = decode(weeks.get(12)['2359']);
  eq('2359 wk12 opportunities and red zone', d && [d.opps, d.rz], [10, 3]);
}
// Weeks 6, 10 and 11: a row with no offensive snap and no opportunity -
// he did not play, so it is not a game.
for (const w of [6, 10, 11]) check(`2359 wk${w}: a row without a snap is not a game`, !('2359' in weeks.get(w)));
// Weeks 4 and 5: offensive snaps and no opportunity - a game worth 0.
for (const w of [4, 5]) eq(`2359 wk${w}: snaps and no opportunity is a 0 game`, weeks.get(w)['2359'], 0);
// Player 19 is team snap counts and gms_active in every week but 7 and 10,
// where he took 3 offensive snaps and had no opportunity: two 0 games.
eq('a did-not-play row is never kept; 3 snaps is a 0 game',
  [...weeks].filter(([, m]) => '19' in m).map(([w, m]) => [w, m['19']]), [[7, 0], [10, 0]]);
// Team rows: the defence (BUF) and the team aggregate (TEAM_BUF), which has
// targets and carries of its own.
check('TEAM_ aggregate rows are skipped', [...weeks.values()].every((m) => !('TEAM_BUF' in m)));
check('team defence rows are skipped', [...weeks.values()].every((m) => !('BUF' in m)));
check('fixture really carries a TEAM_ row with targets',
  (WEEKS[12].TEAM_BUF?.rec_tgt || 0) > 0);
// The generator adds one real row a week with a target and no off_snp. It
// must still count as a game.
{
  let n = 0;
  for (const [w, raw] of Object.entries(WEEKS)) {
    for (const [pid, s] of Object.entries(raw)) {
      if (/^\d+$/.test(pid) && (s.rec_tgt || 0) > 0 && s.off_snp == null) {
        n += 1;
        check(`wk${w} ${pid}: a target with no off_snp is a game`, pid in weeks.get(Number(w)));
      }
    }
  }
  check('fixture carries rows with a target and no off_snp', n > 0, `n=${n}`);
}

/* ------------------------------------------------------ the spike rule */

const cand = (id, pos = 'WR', extra = {}) => ({ id, pos, name: id, team: 'X', owner: null, ...extra });
const spikes = usageSpikes({
  weeks, latest: 12,
  candidates: ['2359', '5844', '5967', '4034', '19'].map((id) => cand(id)),
});
const byId = new Map(spikes.map((s) => [s.player.id, s]));

// 2359: games before week 12 are 1,2,3,4,5,8,9 (7). Opportunities
// 5+4+4+0+0+6+7 = 26 -> 3.7 a game; red zone 0+0+1+0+0+0+4 = 5 -> 0.7.
// Week 12: 10 and 3. 10 >= 8 and 10-3.7 = 6.3 >= 5; 3 >= 3 and 2.3 >= 2.
{
  const s = byId.get('2359');
  check('2359 flagged', !!s);
  eq('2359 prior', s?.prior.games, 7);
  eq('2359 prior opps', s?.prior.opps, 3.7);
  eq('2359 prior rz', s?.prior.rz, 0.7);
  eq('2359 jump', s?.jump, 6.3);
  eq('2359 rz jump', s?.rzJump, 2.3);
  eq('2359 why', s?.why, ['opps', 'rz']);
}
// 5844: 6 opportunities in week 12 (< 8), 3 red-zone touches against 8
// red-zone touches over 9 earlier games (0.9): a red-zone spike only.
{
  const s = byId.get('5844');
  check('5844 flagged', !!s);
  eq('5844 why', s?.why, ['rz']);
  eq('5844 prior games', s?.prior.games, 9);
  eq('5844 prior rz', s?.prior.rz, 0.9);
}
// 4034: 19 against 179 over 10 games (17.9); red zone 5 against 3.7. Neither.
check('4034 steady starter not flagged', !byId.has('4034'));
// 5967: 25 against 194 over 10 games (19.4) - an absolute jump of 5.6 flags
// even a heavy-volume back. That is the rule as written; the owner may want
// a ratio instead, which is why it is stated in the UI.
eq('5967 heavy volume flags on the absolute jump', byId.get('5967')?.jump, 5.6);
check('19 (did not play) not flagged', !byId.has('19'));
eq('sorted by jump', spikes.map((s) => s.player.id), ['2359', '5967', '5844']);

// Position: quarterbacks and kickers are never judged on this.
eq('QB left out', usageSpikes({ weeks, latest: 12, candidates: [cand('2359', 'QB')] }).length, 0);
eq('TE and RB counted', usageSpikes({ weeks, latest: 12, candidates: [cand('2359', 'TE'), cand('5844', 'RB')] }).length, 2);

// The rule is a parameter: raising the bar drops 2359's opportunity flag.
eq('stricter rule', usageSpikes({
  weeks, latest: 12, candidates: [cand('2359')], rule: { ...USAGE_RULE, minJump: 7 },
})[0]?.why, ['rz']);

// A week that was never loaded is null, never an empty list ("nobody").
eq('latest week missing -> null', usageSpikes({ weeks, latest: 13, candidates: [cand('2359')] }), null);
eq('no weeks -> null', usageSpikes({ weeks: new Map(), latest: 12, candidates: [] }), null);

// Only weeks before `latest` are the baseline: week 9 as latest.
{
  const s = usageSpikes({ weeks, latest: 9, candidates: [cand('2359')] })[0];
  // before 9: 1,2,3,4,5,8 -> 6 games, 19 opps (3.2), rz 1 (0.2); wk9 7/4.
  eq('baseline stops at latest', s && [s.prior.games, s.prior.opps, s.cur.rz, s.why], [6, 3.2, 4, ['rz']]);
}

// No earlier game: the baseline is zero and the row says so.
{
  const w = new Map([[3, { a: [6, 3, 1, 1] }]]);
  const s = usageSpikes({ weeks: w, latest: 3, candidates: [cand('a', 'RB')] })[0];
  eq('first game: prior 0', s && [s.prior.games, s.jump, s.why], [0, 9, ['opps']]);
  check('first game described', describe(s).includes('no earlier game'), describe(s));
}

// Exactly at the thresholds counts; one under does not.
{
  const mk = (cur) => new Map([[1, { a: [3, 0, 0, 0] }], [2, { a: cur }]]);
  eq('8 opps, +5: flagged', usageSpikes({ weeks: mk([8, 0, 0, 0]), latest: 2, candidates: [cand('a')] }).length, 1);
  eq('8 opps, +4.9: not', usageSpikes({ weeks: new Map([[1, { a: [3, 0, 0, 0] }], [2, { a: [7.9, 0, 0, 0] }]]), latest: 2, candidates: [cand('a')] }).length, 0);
  eq('7 opps: not', usageSpikes({ weeks: new Map([[1, { a: 0 }], [2, { a: [7, 0, 0, 0] }]]), latest: 2, candidates: [cand('a')] }).length, 0);
}

/* ------------------------------------------------- refusals and bad rows */

let threw = false;
try { extractUsage([]); } catch { threw = true; }
check('a list is not a stats file', threw);
threw = false;
try { extractUsage(null); } catch { threw = true; }
check('null is not a stats file', threw);

{
  const { usage, bad } = extractUsage({
    1: { rec_tgt: '5', off_snp: 30 },          // a string count
    2: { rec_tgt: -1, off_snp: 30 },           // negative
    3: { rec_tgt: 2, rec_rz_tgt: 3 },          // red zone above total
    4: { rush_att: 4, rush_rz_att: 1 },        // fine, no off_snp
    5: null,
  });
  eq('unreadable rows counted, never zero', bad, 4);
  eq('the readable row is kept', usage, { 4: [0, 4, 0, 1] });
}

check('decode refuses a malformed entry', decode([1, 2]) === null && decode('x') === null);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
