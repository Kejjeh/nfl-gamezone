import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validPointsAllowed, sampleGame } from './live-checks.mjs';

test('2026 week 14 IND shutout and ordinary numeric totals', () => {
  assert.ok(validPointsAllowed({ pts_allow_0: 1, yds_allow: 168 }));
  assert.ok(validPointsAllowed({ pts_allow: 0 }));
  assert.ok(validPointsAllowed({ pts_allow: 27, pts_allow_21_27: 1 }));
});

test('missing, malformed and conflicting totals fail even with other stats', () => {
  for (const row of [null, [], {}, { sack: 4 }, { pts_allow_0: '1' }, { pts_allow_0: 0 },
    { pts_allow_0: 1, pts_allow_7_13: 1 }, { pts_allow_0: 1, pts_allow: 7 },
    { pts_allow: 0, pts_allow_35p: 1 }]) assert.equal(validPointsAllowed(row), false);
  for (const pts_allow of [null, undefined, '0', -1, 1.5, Infinity, NaN]) {
    assert.equal(validPointsAllowed({ pts_allow, pts_allow_0: 1 }), false);
  }
});

const week = { season: 2026, type: 'regular', week: 15 };
const pre = { state: 'pre', id: '1' };
const live = { state: 'in', id: '2' };
const final = { state: 'post', id: '3' };

test('current live and then final games take precedence without any extra request', async () => {
  assert.equal(await sampleGame([pre, final, live], week, assert.fail), live);
  assert.equal(await sampleGame([pre, final], week, assert.fail), final);
});

test('pregame fallback requests only the previous week and requires a final', async () => {
  const calls = [];
  const game = await sampleGame([pre], week, async w => { calls.push(w); return [pre, live, final]; });
  assert.equal(game, final);
  assert.deepEqual(calls, [{ ...week, week: 14 }]);
  assert.equal(week.week, 15);
});

test('regular and postseason openers fall back to the appropriate week 18', async () => {
  for (const type of ['regular', 'post']) {
    await sampleGame([pre], { ...week, type, week: 1 }, async w => {
      assert.deepEqual(w, { ...week, season: type === 'regular' ? 2025 : 2026, week: 18 });
      return [final];
    });
  }
});

test('missing data, unknown states and failed lookups remain failures', async () => {
  await assert.rejects(sampleGame([], week, assert.fail), /pregame/);
  await assert.rejects(sampleGame([{}], week, assert.fail), /pregame/);
  await assert.rejects(sampleGame([pre], null, assert.fail), /pregame/);
  await assert.rejects(sampleGame([pre], week, async () => [pre]), /no final game/);
  await assert.rejects(sampleGame([pre], week, async () => { throw Error('503'); }), /503/);
});
