import assert from 'node:assert/strict';
import { hasPointsAllowed, sampleGame } from './live-sample.mjs';

for (const row of [{pts_allow: 0}, {pts_allow: 21}, {pts_allow_0: 1}])
  assert.equal(hasPointsAllowed(row), true);
for (const row of [null, {}, [], {pts_allow_0: 0}, {pts_allow: null}, {pts_allow: -1},
                   {pts_allow: '0'}, {pts_allow: 7, pts_allow_0: 1}])
  assert.equal(hasPointsAllowed(row), false);
const board = {season: {year: 2026, type: 2}, week: {number: 15}};
const [pre, live, post] = ['pre', 'in', 'post'].map((state, i) => ({id: String(i+1), state}));
const never = () => assert.fail('unexpected fallback');
assert.equal(await sampleGame(board, [post, live], never), live);
assert.equal(await sampleGame(board, [pre, post], never), post);
for (const games of [[], [{state: 'pre'}], [{id: '1', state: 'unknown'}]])
  assert.equal(await sampleGame(board, games, never), undefined);
for (const [week, expected] of [[15, [2026, 14]], [1, [2025, 18]]]) {
  const game = await sampleGame({...board, week: {number: week}}, [pre], async (...args) => {
    assert.deepEqual(args, expected);
    return [live, post];
  });
  assert.equal(game, post);
}
assert.equal(await sampleGame(board, [pre], async () => [live]), undefined);
await assert.rejects(sampleGame(board, [pre], async () => { throw Error('offline'); }), /offline/);
console.log('Shutout and scoreboard regressions passed');
