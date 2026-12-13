// Tests for js/nextup.js.  node tools/nextup-test.mjs
// The depth charts below are Sleeper's as read on 2026-12-13 (CLE and DET),
// cut down; the tags and usage are as they stood that Sunday.
import { nextUp, downTag, recentOpps, fresh, markOf } from '../js/nextup.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

const players = {
  judkins: ['Quinshon Judkins', 'RB', 'CLE'], sampson: ['Dylan Sampson', 'RB', 'CLE'],
  sanders: ['Raheim Sanders', 'RB', 'CLE'], haskins: ['Hassan Haskins', 'RB', 'CLE'],
  lemay: ['Benny LeMay', 'RB', 'CLE'],
  gibbs: ['Jahmyr Gibbs', 'RB', 'DET'], vaki: ['Sione Vaki', 'RB', 'DET'],
  saylors: ['Jacob Saylors', 'RB', 'DET'], pacheco: ['Isiah Pacheco', 'RB', 'DET'],
  sheds: ['Shedeur Sanders', 'QB', 'CLE'], watson: ['Deshaun Watson', 'QB', 'CLE'], gabriel: ['Dillon Gabriel', 'QB', 'CLE'],
  bond: ['Isaiah Bond', 'WR', 'CLE'], kc: ['KC Concepcion', 'WR', 'CLE'], corley: ['Malachi Corley', 'WR', 'CLE'],
  jeudy: ['Jerry Jeudy', 'WR', 'CLE'], wallace: ['Tylan Wallace', 'WR', 'CLE'],
  fannin: ['Harold Fannin', 'TE', 'CLE'], whiteheart: ['Blake Whiteheart', 'TE', 'CLE'],
  kick: ['Some Kicker', 'K', 'CLE'],
};
const depth = {
  sampson: 1, sanders: 2, haskins: 4, judkins: 5,
  gibbs: 1, vaki: 2, saylors: 3, pacheco: 4,
  sheds: 1, watson: 2, gabriel: 3,
  kc: 1, bond: 5, corley: 6, jeudy: 3, wallace: 4,
  fannin: 1, whiteheart: 2,
};
const spots = { kc: 'SWR', bond: 'SWR', corley: 'SWR', jeudy: 'RWR', wallace: 'RWR' };
const g = (pts, extra = {}) => ({ stats: { pts_ppr: pts, rec: 0 }, injury: null, injuryPart: null, gameId: 'g', opp: 'X', ...extra });
const rows = new Map(Object.entries({
  judkins: g(0, { injury: 'Out', injuryPart: 'Concussion' }), sampson: g(9), sanders: g(7), haskins: g(2),
  gibbs: g(0, { injury: 'Out', injuryPart: 'Ankle' }), vaki: g(8), saylors: g(4), pacheco: g(6),
  sheds: g(15), watson: g(0, { injury: 'IR', injuryPart: 'Knee - ACL' }), gabriel: g(1),
  kc: g(6), bond: g(0, { injury: 'Out', injuryPart: "Coach's Decision" }), corley: g(1),
  jeudy: g(9, { injury: 'Questionable', injuryPart: 'Concussion' }), wallace: g(3),
  fannin: g(8), whiteheart: g(2),
}));
// Usage tables: pid -> [tgt, att, rzTgt, rzAtt]. Judkins was the bell cow.
const usage = [
  { judkins: [3, 17, 0, 2], sampson: [1, 3, 0, 0], bond: [1, 0, 0, 0], jeudy: [7, 0, 1, 0] },
  { judkins: [2, 15, 0, 1], sampson: [2, 2, 0, 0], jeudy: [6, 0, 0, 0] },
  { judkins: 0 },
];
const owners = { sampson: 7, vaki: 9, gibbs: 3, pacheco: 3, sheds: 5, kc: 4, fannin: 6 };
const ownerOf = (pid) => owners[pid] ?? null;
// Scoring that reads pts_ppr as one point each, so the projection is that number.
const scoring = { pts_ppr: 1 };

const res = nextUp({ players, depth, spots, rows, usage, ownerOf, me: 3, scoring });
const room = (k) => res.rooms.find((r) => r.key === k);

check('downTag: Out with a body part', downTag(rows.get('gibbs')), 'Out (Ankle)');
check('downTag: Questionable alone is not down', downTag(g(5, { injury: 'Questionable', injuryPart: 'Hamstring' })), null);
check('downTag: Questionable with a concussion is down', downTag(rows.get('jeudy')), 'Questionable (Concussion)');
check('downTag: a concussion with no tag is not', downTag(g(5, { injuryPart: 'Concussion' })), null);
check('downTag: Doubtful counts', downTag(g(5, { injury: 'Doubtful' })), 'Doubtful');
check('downTag: no row is not judged', downTag(null), null);
check('recentOpps: averages over games played only', recentOpps('judkins', usage), 37 / 3);
check('recentOpps: never played is null', recentOpps('nobody', usage), null);

check('CLE RB: a starter Sleeper moved to 5th still counts, on his usage',
  room('CLE:RB')?.down, [{ pid: 'judkins', order: 5, tag: 'Out (Concussion)', why: 'usage', opps: 12.3 }]);
check('CLE RB: the healthy backs next on the chart, Sampson taken, Sanders free',
  room('CLE:RB')?.backups.map((b) => [b.pid, b.owner, b.free]), [['sampson', 7, false], ['sanders', null, true], ['haskins', null, true]]);
check('DET RB: the top of the chart out counts as the starter', room('DET:RB')?.down.map((d) => [d.pid, d.why]), [['gibbs', 'starter']]);
check('DET RB: three backups, one of them yours', room('DET:RB')?.backups.map((b) => [b.pid, b.mine]), [['vaki', false], ['saylors', false], ['pacheco', true]]);
check('QB: a backup on IR is not a starter down', room('CLE:QB'), undefined);
check('WR: a fringe slot receiver scratched by the coach does not count', room('CLE:WR:SWR'), undefined);
check('WR: a concussion on the RWR starter lists the RWR backup only',
  room('CLE:WR:RWR')?.backups.map((b) => b.pid), ['wallace']);
check('TE: nobody down, no room', room('CLE:TE'), undefined);
check('free backups ranked by this week\'s projection with no playoff numbers',
  res.free.map((b) => [b.pid, b.proj]), [['saylors', 4], ['wallace', 3], ['sanders', 7], ['haskins', 2]].sort((a, b) => b[1] - a[1]));
check('a free backup says who he is behind', res.free.find((b) => b.pid === 'sanders')?.behind, ['judkins']);

// Without usage, only the chart's starters count: Judkins at 5th is missed,
// which is why the view says so when the season has not loaded.
const noUse = nextUp({ players, depth, spots, rows, usage: null, ownerOf, me: 3, scoring });
check('no usage: the demoted starter is missed (and the view says so)', noUse.rooms.find((r) => r.key === 'CLE:RB'), undefined);
check('no usage: the chart-top starters still count', noUse.rooms.map((r) => r.key).sort(), ['CLE:WR:RWR', 'DET:RB']);

// Playoff numbers rank first when there are any.
const playoff = new Map([['sanders', 30], ['saylors', 10], ['haskins', 5], ['wallace', 12]]);
const withPo = nextUp({ players, depth, spots, rows, usage, ownerOf, me: 3, scoring, playoff });
check('playoff-week points rank first', withPo.free.map((b) => b.pid), ['sanders', 'wallace', 'saylors', 'haskins']);
check('rooms with the best free backup come first', withPo.rooms.map((r) => r.key), ['CLE:RB', 'CLE:WR:RWR', 'DET:RB']);

// A bye or zero-projection filler row projects 0, a missing row null.
const rows2 = new Map(rows); rows2.set('sanders', g(5, { gameId: null })); rows2.delete('haskins');
const r2 = nextUp({ players, depth, spots, rows: rows2, usage, ownerOf, me: 3, scoring });
check('a bye projects 0, no row is null (never 0)', r2.rooms.find((r) => r.key === 'CLE:RB').backups.map((b) => b.proj), [9, 0, null]);
// A backup who is himself down is skipped, not listed.
const rows3 = new Map(rows); rows3.set('sanders', g(0, { injury: 'IR' }));
check('a backup who is himself down is skipped',
  nextUp({ players, depth, spots, rows: rows3, usage, ownerOf, me: 3, scoring }).rooms.find((r) => r.key === 'CLE:RB').backups.map((b) => b.pid),
  ['sampson', 'haskins']);
// Sleeper lists a few receivers at RB, TE, KR or PR, or with no spot: they
// join no room (seen live: a WR at "RB" once pulled Seattle's backs into a
// receivers' room).
const odd = nextUp({ players: { ...players, oddwr: ['Odd Wr', 'WR', 'CLE'], nospot: ['No Spot', 'WR', 'CLE'] },
  depth: { ...depth, oddwr: 1, nospot: 1 }, spots: { ...spots, oddwr: 'RB', nospot: undefined },
  rows: new Map([...rows, ['oddwr', g(0, { injury: 'IR' })], ['nospot', g(0, { injury: 'IR' })]]), usage, ownerOf, me: 3, scoring });
check('a receiver at RB stays out of the backs\' room', odd.rooms.find((r) => r.key === 'CLE:RB').down.map((d) => d.pid), ['judkins']);
check('a receiver with no spot, or an odd one, is in no room', odd.rooms.map((r) => r.key).sort(), ['CLE:RB', 'CLE:WR:RWR', 'DET:RB']);
// A room where everyone left is down names nobody, so it is not listed.
const alone = nextUp({ players: { solo: ['Solo', 'TE', 'NYJ'] }, depth: { solo: 1 }, spots: {}, rows: new Map([['solo', g(0, { injury: 'IR' })]]), usage, ownerOf, me: 3, scoring });
check('a room with no healthy backup is not listed', alone.rooms, []);
check('kickers are never in a room', res.rooms.some((r) => r.pos === 'K'), false);

check('fresh: only the ones not yet announced', fresh(res.free, ['sanders>judkins']).map((b) => b.pid).includes('sanders'), false);
check('fresh: the same backup behind a newly hurt starter is news again', fresh(res.free, ['sanders>other']).map((b) => b.pid).includes('sanders'), true);
check('markOf names the backup and who he is behind', markOf({ pid: 'x', behind: ['b', 'a'] }), 'x>a+b');
check('fresh: with nothing seen, all of them', fresh(res.free, null).length, res.free.length);

if (failures.length) console.log(failures.map((f) => `FAIL ${f}`).join('\n'));
console.log(`${pass} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
