// Tests for js/handcuffs.js.  node tools/handcuffs-test.mjs
import { handcuffs, ownerIndex } from '../js/handcuffs.js';
import { slimPlayers } from '../js/sleeper.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

const players = {
  a: ['Ace', 'RB', 'DET'], b: ['Bo', 'RB', 'DET'], c: ['Cy', 'RB', 'DET'],
  d: ['Di', 'RB', 'NE'], e: ['Ed', 'RB', 'NE'],
  f: ['Fa', 'RB', 'KC'],
  g: ['Gus', 'RB', 'SF'],
  w: ['Wes', 'WR', 'DET'],
};
const depth = { a: 1, b: 2, c: 3, d: 2, e: 1, f: 1 };
const ownerOf = ownerIndex([{ roster_id: 3, players: ['a', 'd', 'f', 'g', 'w'] }, { roster_id: 7, players: ['e'] }]);
const h = handcuffs({ mine: ['a', 'd', 'f', 'g', 'w', 'a'], players, depth, ownerOf });

check('one row per RB of yours, WRs left out, starters first',
  h.map((x) => x.pid), ['a', 'f', 'd', 'g']);
check('the next back down, a free agent', h[0], { pid: 'a', team: 'DET', order: 1, cuff: 'b', cuffOrder: 2, owner: null });
check('nobody below him is said, not guessed', h[1], { pid: 'f', team: 'KC', order: 1, why: 'none-below' });
check('a backup\'s next man down is the one below him, not the starter', h[2].cuff, undefined);
check('...so a team\'s RB2 with nobody below reads none-below', h[2].why, 'none-below');
check('no depth order: said so', h[3], { pid: 'g', team: 'SF', order: null, why: 'no-depth' });
const h2 = handcuffs({ mine: ['e'], players, depth, ownerOf: ownerIndex([{ roster_id: 3, players: ['d'] }, { roster_id: 7, players: ['e'] }]) });
check('a cuff on your own roster is yours', [h2[0].cuff, h2[0].owner], ['d', 3]);
check('a gap in the order skips to the next listed', handcuffs({ mine: ['a'], players, depth: { a: 1, c: 3 }, ownerOf })[0].cuff, 'c');

const slim = slimPlayers({
  1: { full_name: 'Run Back', position: 'RB', team: 'DET', active: true, depth_chart_order: 2 },
  2: { full_name: 'Wide Out', position: 'WR', team: 'DET', active: true, depth_chart_order: 1 },
  3: { full_name: 'No Order', position: 'RB', team: 'DET', active: true, depth_chart_order: null },
});
check('slimPlayers keeps RB depth orders only', slim.depth, { 1: 2 });
check('...and the slim rows are unchanged', slim.slim[1], ['Run Back', 'RB', 'DET', null]);

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
