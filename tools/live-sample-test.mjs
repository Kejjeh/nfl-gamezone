import assert from 'node:assert/strict';
import { asLive, hasPointsAllowed, sampleGame } from './live-sample.mjs';
import { normalizeGames } from '../worker/src/index.js';
import { LOCK_DEFAULT_LEAD_MIN, dueWindow, kickoffWindows } from '../worker/src/lineup.js';

for (const row of [{pts_allow: 0}, {pts_allow: 21}, {pts_allow_0: 1}])
  assert.equal(hasPointsAllowed(row), true);
for (const row of [null, {}, [], {pts_allow_0: 0}, {pts_allow: null}, {pts_allow: -1},
                   {pts_allow: '0'}, {pts_allow: 7, pts_allow_0: 1}])
  assert.equal(hasPointsAllowed(row), false);
const board = {season: {year: 2026, type: 2}, week: {number: 15}};
const [pre, live, post] = ['pre', 'in', 'post'].map((state, i) => ({id: String(i+1), status: {type: {state}}}));
const slate = (...events) => ({...board, events});
const plain = b => b.events.map(e => ({id: e.id, state: e.status?.type?.state}));
const never = () => assert.fail('unexpected fallback');
// Always the finished game: one that has just kicked off has nobody to check.
for (const events of [[post, live], [live, post], [pre, post]]) {
  const b = slate(...events);
  const got = await sampleGame(b, plain, never);
  assert.equal(got.game.id, post.id);
  assert.equal(got.board, b);
}
for (const events of [[], [{status: {type: {state: 'pre'}}}], [{id: '1', status: {type: {state: 'unknown'}}}]])
  assert.equal(await sampleGame(slate(...events), plain, never), undefined);
for (const [season, week, expected] of [
  [{year: 2026, type: 2}, 15, [2026, 14]],
  [{year: 2026, type: 2}, 1, [2025, 18]],
  [{year: 2026, type: 3}, 1, [2026, 18]],
  [{year: 2026, type: 3}, 3, [2026, 18]],
]) for (const events of [[pre], [live], [pre, live]]) {
  const older = slate(live, post);
  const got = await sampleGame({season, week: {number: week}, events}, plain, async (...args) => {
    assert.deepEqual(args, expected);
    return older;
  });
  assert.equal(got.game.id, post.id);
  assert.equal(got.board, older);
}
// A called-off game is "post" as well, with nothing in its box score.
const off = {id: '7', status: {type: {state: 'post', completed: false}}};
assert.equal((await sampleGame(slate(off, post, pre), plain, never)).game.id, post.id);
for (const events of [[off, pre], [off, live, pre]])
  assert.equal((await sampleGame(slate(...events), plain, async () => slate(off, post))).game.id, post.id);
assert.equal(await sampleGame(slate(off), plain, never), undefined);
assert.equal(await sampleGame(slate(pre), plain, async () => slate(live)), undefined);
await assert.rejects(sampleGame(slate(pre), plain, async () => { throw Error('offline'); }), /offline/);

// 2026-12-25, 12:51 PM ET: Thursday's game was over, nothing was on, and the
// next kickoff was minutes away. That kickoff's lineup window kept the cron
// tick from being quiet, so the live check looked for a bet alert that no live
// game could send. The tick must see the finished game alone, as being played.
{
  const kickoff = {id: '9', date: new Date(Date.now() + 9 * 60e3).toISOString(), status: {type: {state: 'pre'}}};
  const day = slate({...post, status: {period: 4, type: {state: 'post', completed: true}}}, kickoff);
  const got = await sampleGame(day, normalizeGames, never);
  const only = asLive(got.board, got.game.id);
  assert.deepEqual(normalizeGames(only).map(g => [g.id, g.state, g.period]), [[post.id, 'in', 4]]);
  assert.equal(dueWindow(kickoffWindows(normalizeGames(day)), Date.now(), LOCK_DEFAULT_LEAD_MIN)?.start > Date.now(), true);
  assert.equal(dueWindow(kickoffWindows(normalizeGames(only)), Date.now(), LOCK_DEFAULT_LEAD_MIN), null);
  assert.equal(day.events[0].status.type.state, 'post');   // the board it came from is untouched
  assert.deepEqual([only.season, only.week], [board.season, board.week]);
}
console.log('Shutout and scoreboard regressions passed');
