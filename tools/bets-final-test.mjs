// Bets at the final whistle: a box score that was not read is not a 0, and a
// finished game settles a player leg only on a box score read after it ended.
//
// The bugs this pins (found 2026-12-25 by driving the Worker's tick on stubs):
//   - A game ended while others were live. The Worker reads summaries only for
//     live games, so its players had no stats, read as 0, and a leg already
//     past its line was pushed as "Bet leg busted · 0 / 49.5 yds".
//   - One failed summary did the same more quietly: 55 -> 0 -> 55, "hit" twice.
//   - On the page, the scoreboard says `post` up to 30 s before the box score
//     is read again, and a render in between froze the last live numbers as
//     the settlement. If that last read failed, it was never retried.
//   - A leg whose player matched nobody, but whose slip named a team, read as
//     0 and froze as a loss.
//   - ESPN sometimes answers for a finished game with every player group gone
//     (2026-12-31). It passed for a final box score, so the leg read 0, froze
//     as a loss on the page and was pushed as "busted" by the Worker.
//
// Offline: ESPN and the push service are stubbed, and the VAPID key is made
// here and thrown away.
//
//   node tools/bets-final-test.mjs                  # worker/src/
//   GZ_WORKER=bundle node tools/bets-final-test.mjs # worker/dist/ bundle
import * as B from '../js/bets-core.js';
import { state } from '../js/state.js';
import * as boxscore from '../js/boxscore.js';
import * as bets from '../js/bets.js';

const mod = await import(process.env.GZ_WORKER === 'bundle'
  ? '../worker/dist/gamezone-push.bundle.js' : '../worker/src/index.js');
const { tick } = mod;
const worker = mod.default;

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

let passed = 0, failed = 0;
const check = (name, got, want = true) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
// A failed read is part of several cases; keep its log lines out of the output.
const quietly = async (fn) => {
  const { warn, log } = console;
  console.warn = () => {}; console.log = () => {};
  try { return await fn(); } finally { console.warn = warn; console.log = log; }
};

const leg = (over = {}) => ({ id: 'l1', market: 'rec_yds', line: 49.5, athleteId: '77', team: 'KC', playerName: 'Test Receiver', ...over });
const bet = (...legs) => ({ id: 'b1', stake: 10, odds: 100, legs: legs.length ? legs : [leg()] });
const summary = (yds) => ({ boxscore: { players: [{ team: { id: '12', abbreviation: 'KC' }, statistics: [
  { name: 'receiving', keys: ['receivingYards'], labels: ['YDS'], athletes: yds == null ? []
    : [{ athlete: { id: '77', displayName: 'Test Receiver' }, stats: [String(yds)] }] },
] }] } });

// The answer that lost its player stats, as ESPN served it for event 401872928.
const lost = { boxscore: { players: ['12', '2'].map((id) => ({ team: { id, abbreviation: id === '12' ? 'KC' : 'BUF' },
  statistics: ['xfl', 'nfl', 'college-football', 'ufl', 'ufl'].map((name) => ({ name, keys: [], labels: [], athletes: [] })) })) } };

/* ---------------------------------------------------------- bets-core */
{
  const game = (st) => ({ id: 'g1', state: st, home: { abbr: 'KC' }, away: { abbr: 'BUF' } });
  const ctx = (st, box, yds) => ({
    statsFor: () => (yds == null ? null : { receiving: { receivingYards: String(yds) } }),
    gameFor: () => game(st), boxFor: () => box,
  });
  const read = (c, b = bet()) => { const s = B.betStatus(b, c); return [s.state, s.legs[0].prog.state, s.legs[0].prog.current, B.freezable(b, s)]; };

  check('live, box read: no line yet is 0', read(ctx('in', 'live')), ['open', 'open', 0, false]);
  check('live, box not read: no number', read(ctx('in', null)), ['open', 'open', null, false]);
  check('over, box not read: open, not lost', read(ctx('post', null)), ['open', 'open', null, false]);
  check('over, last live box: short of the line is still open', read(ctx('post', 'live', 48)), ['open', 'open', 48, false]);
  check('over, last live box: past the line is hit, not won', read(ctx('post', 'live', 55)), ['all hit', 'hit', 55, false]);
  check('over, final box: lost and frozen', read(ctx('post', 'final', 48)), ['lost', 'lost', 48, true]);
  check('over, final box: won and frozen', read(ctx('post', 'final', 55)), ['won', 'won', 55, true]);
  check('over, final box, no line: 0 and lost', read(ctx('post', 'final')), ['lost', 'lost', 0, true]);
  const under = bet(leg({ side: 'under' }));
  check('under busted on the last live box is not frozen yet', read(ctx('post', 'live', 60), under), ['lost', 'busted', 60, false]);
  check('a caller with no boxFor settles as before',
    read({ statsFor: () => null, gameFor: () => game('post') }), ['lost', 'lost', 0, true]);
  const nobody = bet(leg({ athleteId: null }));
  check('an unmatched player with a team never settles', read(ctx('post', 'final'), nobody), ['open', 'unknown', null, false]);
  const seen = B.diffLegs([bet()], ctx('in', 'live', 55), {}).next;
  const gone = B.diffLegs([bet()], ctx('post', null), seen);
  check('a box score that is missing keeps the last number', [gone.events.length, gone.next['b1:l1']], [0, 55]);
}

/* ----------------------------------------------------------- the page */
{
  const kc = { id: 'g1', state: 'in', home: { abbr: 'KC', score: 7 }, away: { abbr: 'BUF', score: 3 } };
  state.games = new Map([['g1', kc]]);
  state.boxscores = new Map();
  state.bets = [bet()];
  let yds = 48, down = false;
  globalThis.fetch = async () => (down ? new Response('', { status: 503 }) : Response.json(summary(yds)));
  const now = () => { const { bet: b, status } = bets.allStatuses()[0]; return [status.state, !!b.settled]; };

  check('page: before any box score, open', now(), ['open', false]);
  await boxscore.refresh(['g1']);
  check('page: live box, 48 of 49.5', now(), ['open', false]);
  kc.state = 'post';
  check('page: whistle before the final box, nothing frozen', now(), ['open', false]);
  down = true;
  await quietly(() => boxscore.refresh(['g1']));
  check('page: a failed final read leaves the box not final, so it is asked for again',
    [!!state.boxscores.get('g1').final, ...now()], [false, 'open', false]);
  down = false; yds = 61;
  await boxscore.refresh(['g1']);
  check('page: the final box settles it, on the last-drive yards',
    [state.boxscores.get('g1').final, ...now(), state.bets[0].settled?.legs[0].current], [true, 'won', true, 61]);

  // Player stats lost from the final read. The waits between tries are skipped.
  const wait = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => wait(fn, ms > 100 ? 0 : ms, ...a);
  const final = async (...answers) => {
    kc.state = 'in';
    state.boxscores = new Map(); state.bets = [bet()];
    globalThis.fetch = async () => Response.json(summary(48));
    await boxscore.refresh(['g1']);
    kc.state = 'post';
    let asked = 0;
    globalThis.fetch = async () => Response.json(answers[Math.min(asked++, answers.length - 1)]);
    await quietly(() => boxscore.refresh(['g1']));
    return [asked, state.boxscores.get('g1').final, state.playerStats.get('77')?.cats.receiving?.receivingYards, ...now()];
  };
  check('page: player stats lost for good: the last box stands and nothing settles',
    await final(lost), [3, false, '48', 'open', false]);
  check('page: lost once: asked again, and settled on the whole one',
    await final(lost, summary(61)), [2, true, '61', 'won', true]);
  check('page: a whole answer is asked for once', await final(summary(61)), [1, true, '61', 'won', true]);
  const oneSide = { boxscore: { players: [summary(61).boxscore.players[0], lost.boxscore.players[1]] } };
  check('page: lost for one team only is lost too', (await final(oneSide)).slice(0, 2), [3, false]);
  const none = { boxscore: { players: [{ team: { id: '12', abbreviation: 'KC' }, statistics: [] }] } };
  check('page: a team with no groups at all is not that answer', (await final(none)).slice(0, 2), [1, true]);
  globalThis.setTimeout = wait;
}

/* --------------------------------------------------------- the Worker */
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const secrets = {
  VAPID_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
  VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  VAPID_SUBJECT: 'mailto:test@example.com',
};
// Sunday, off every recap, gridiron-alert and game-day slot.
const AT = Date.parse('2026-12-20T21:07:00Z');

async function world(theBet) {
  const m = new Map();
  const w = { one: 'in', two: 'in', yds: 55, down: false, lost: false, puts: 0, reads: 0, pushes: 0 };
  const env = { ...secrets, GZ: {
    get: async (k) => m.get(k) ?? null, put: async (k, v) => { w.puts += 1; m.set(k, v); },
    delete: async (k) => m.delete(k), list: async () => ({ keys: [], list_complete: true }),
  } };
  const ev = (id, home, away, st) => ({ id, date: '2026-12-20T18:00:00Z', status: { type: { state: st } },
    competitions: [{ competitors: [
      { homeAway: 'home', team: { abbreviation: home }, score: '7' },
      { homeAway: 'away', team: { abbreviation: away }, score: '3' }] }] });
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) return Response.json({ events: [ev('1', 'KC', 'BUF', w.one), ev('2', 'DAL', 'NYG', w.two)] });
    if (u.endsWith('/summary?event=1')) { w.reads += 1; return w.down ? new Response('', { status: 503 }) : Response.json(w.lost ? lost : summary(w.yds)); }
    if (u.includes('/summary')) return Response.json({ boxscore: { players: [] } });
    if (u.startsWith('https://fake.push.test/')) { w.pushes += 1; return new Response('', { status: 201 }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  await worker.fetch(new Request('https://w/subscribe', { method: 'POST',
    body: JSON.stringify({ subscription: { endpoint: 'https://fake.push.test/1' }, bets: [theBet] }) }), env);
  // One minute: what was pushed, if anything.
  w.minute = async () => (await quietly(() => tick(env, AT))).results?.[0]?.body || null;
  await w.minute();                         // the first tick only primes
  return w;
}
{
  const w = await world(bet());
  w.down = true;
  check('worker: a failed summary announces nothing', await w.minute(), null);
  w.down = false;
  check('worker: and its return is not a second hit', await w.minute(), null);
  w.one = 'post'; w.down = true;
  check('worker: over, final read failed: no "busted"', await w.minute(), null);
  w.down = false;
  check('worker: over, same number: nothing to say', await w.minute(), null);
  const { reads, puts } = w;
  await w.minute(); await w.minute();
  check('worker: a finished game is read once, then costs no fetch and no write', [w.reads - reads, w.puts - puts], [0, 0]);
  check('worker: no push went out at all', w.pushes, 0);
}
{
  const w = await world(bet());
  w.lost = true; await w.minute();
  w.lost = false;
  check('worker: live, player stats lost and back: not a second hit', [await w.minute(), w.pushes], [null, 0]);
}
{
  const w = await world(bet());
  w.one = 'post'; w.lost = true;
  check('worker: over, player stats lost: no "busted"', [await w.minute(), w.pushes], [null, 0]);
  const { reads } = w;
  w.lost = false; await w.minute(); await w.minute();
  check('worker: asked again the next minute, and only until it is whole', w.reads - reads, 1);
}
{
  const w = await world(bet());
  w.yds = 48; await w.minute();
  w.one = 'post'; w.yds = 61;
  check('worker: a line cleared on the last drive is announced', await w.minute(), 'Test Receiver hit · 61 / 49.5 yds');
  check('worker: once', [await w.minute(), w.pushes], [null, 1]);
}
{
  const w = await world({ ...bet(), settled: { state: 'won', legs: [] } });
  w.one = 'post';
  const { reads } = w;
  await w.minute();
  check('worker: a settled bet asks for no final read', w.reads - reads, 0);
}
{
  const w = await world(bet(leg({ market: 'moneyline', athleteId: null, teamAbbr: 'KC' })));
  w.one = 'post';
  const { reads } = w;
  await w.minute();
  check('worker: a game leg settles on the scoreboard, no final read', w.reads - reads, 0);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
