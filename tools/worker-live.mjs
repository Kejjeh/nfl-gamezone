// Exercise the push Worker without deploying it.
//
//   node tools/worker-live.mjs
//
// Covers everything except the final hop to Apple: the VAPID signature is
// generated and verified, the cron tick runs against live ESPN data with a
// fake KV, and the push request is intercepted so its headers can be checked.
// Whether an iPhone actually buzzes is the one thing only an iPhone can say.
import { webcrypto as crypto } from 'node:crypto';
import * as core from '../js/bets-core.js';
import { asLive, sampleGame } from './live-sample.mjs';

// The same suite runs against either the three real modules or the flattened
// single-file bundle the Cloudflare dashboard needs:
//
//   node tools/worker-live.mjs                  # worker/src/
//   GZ_WORKER=bundle node tools/worker-live.mjs # worker/dist/
//
// A bundler that drops a function would otherwise look fine until a Sunday.
const BUNDLE = process.env.GZ_WORKER === 'bundle';
const mod = await import(BUNDLE
  ? '../worker/dist/gamezone-push.bundle.js'
  : '../worker/src/index.js');
const worker = mod.default;
const { tick, normalizeGames } = mod;
// Kickoffs for the stubbed games that are not about the lineup reminder. Never
// `new Date()` at fetch time: tick() reads the clock first, so whenever a
// millisecond passed in between the game kicked off in the future, a lineup
// window was due, and the KV and projection counts below failed at random.
const KICKED_OFF = new Date(Date.now() - 2 * 3600e3).toISOString();
const HOURS_AWAY = new Date(Date.now() + 6 * 3600e3).toISOString();
// The weekly recap looks on Tuesday and Wednesday every 30 minutes; a test
// that asserts a quiet tick costs no KV must not run on one of those minutes.
const { recapSlot } = await import('../js/recapweek.js');
const offSlot = () => { const t = Date.now(); return recapSlot(t) ? t + 60000 : t; };
const { authHeaders } = BUNDLE ? mod : await import('../worker/src/vapid.js');
const sw = BUNDLE ? mod : await import('../worker/src/swing.js');
const ln = BUNDLE ? mod : await import('../worker/src/lineup.js');
console.log(`target: ${BUNDLE ? 'worker/dist/gamezone-push.bundle.js' : 'worker/src/index.js'}`);

globalThis.crypto ??= crypto;

let pass = 0;
const failures = [];
const check = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass += 1;
  else failures.push(`${name}\n      got  ${g}\n      want ${w}`);
};
const ok = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else failures.push(`${name}${detail ? `\n      ${detail}` : ''}`);
};

/* ------------------------------------------------------------- fake KV */

// Counts every operation. The free plan's ceilings are per operation type per
// day - 1,000 writes, 1,000 lists, 100,000 reads - and the cron fires 1,440
// times, so "does a push go out" is not enough to know this Worker works.
const makeKV = () => {
  const m = new Map();
  const ops = { get: 0, put: 0, delete: 0, list: 0 };
  return {
    m,
    ops,
    reset: () => { for (const k of Object.keys(ops)) ops[k] = 0; },
    get: async (k) => { ops.get += 1; return m.has(k) ? m.get(k) : null; },
    put: async (k, v) => { ops.put += 1; m.set(k, v); },
    delete: async (k) => { ops.delete += 1; m.delete(k); },
    list: async ({ prefix = '', cursor } = {}) => {
      ops.list += 1;
      return {
        keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true,
        cursor: undefined,
      };
    },
  };
};

// Every subscription lives in one KV record. Tests reach into it to rewind a
// baseline or to check that a dead one was dropped.
const storedSubs = (KV) => JSON.parse(KV.m.get('subs:all') || '{}');
const subCount = (KV) => Object.keys(storedSubs(KV)).length;
const onlySub = (KV) => {
  const all = storedSubs(KV);
  const id = Object.keys(all)[0];
  return id ? { all, id, rec: all[id] } : null;
};
const saveSubsRaw = (KV, all) => { KV.m.set('subs:all', JSON.stringify(all)); };

/* --------------------------------------------------- VAPID, for real */

const pair = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
);
const b64url = (b) => Buffer.from(b).toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const VAPID_PUBLIC_KEY = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
const VAPID_PRIVATE_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));

{
  const env = { VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY, VAPID_SUBJECT: 'mailto:test@example.com' };
  const h = await authHeaders('https://web.push.apple.com/abc123', env);

  ok('vapid: Authorization is a vapid scheme', /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/.test(h.Authorization),
    h.Authorization.slice(0, 60));

  const jwt = h.Authorization.match(/t=([^,]+)/)[1];
  const [h64, p64, s64] = jwt.split('.');
  const header = JSON.parse(Buffer.from(h64, 'base64url'));
  const payload = JSON.parse(Buffer.from(p64, 'base64url'));

  check('vapid: header', header, { typ: 'JWT', alg: 'ES256' });
  check('vapid: audience is the push origin', payload.aud, 'https://web.push.apple.com');
  check('vapid: subject carried through', payload.sub, 'mailto:test@example.com');
  ok('vapid: expiry in the future but inside 24h',
    payload.exp > Date.now() / 1000 && payload.exp < Date.now() / 1000 + 86400);

  // The real test: does the signature verify against the public key?
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey,
    Buffer.from(s64, 'base64url'), new TextEncoder().encode(`${h64}.${p64}`),
  );
  ok('vapid: signature verifies', valid);

  // A second call for the same origin must reuse the cached JWT.
  const h2 = await authHeaders('https://web.push.apple.com/zzz', env);
  check('vapid: JWT cached per push origin', h2.Authorization === h.Authorization, true);
  const h3 = await authHeaders('https://updates.push.services.mozilla.com/x', env);
  ok('vapid: different origin gets a different JWT', h3.Authorization !== h.Authorization);
}

/* ------------------------------------------- statsFromSummary, live data */

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const sb = await (await fetch(`${ESPN}/scoreboard`)).json();
const games = normalizeGames(sb);
ok('scoreboard normalises', games.length > 0, `${games.length} games`);

const originalFetch = globalThis.fetch;
try {
const picked = await sampleGame(sb, normalizeGames, async (year, week) => {
  const response = await fetch(`${ESPN}/scoreboard?dates=${year}&seasontype=2&week=${week}`);
  if (!response.ok) throw Error('prior scoreboard HTTP ' + response.status);
  const previous = await response.json();
  if (previous.season?.year !== year || previous.season?.type !== 2 || previous.week?.number !== week)
    throw Error('prior scoreboard returned a different week');
  console.log('Box score sample from completed week', year, week);
  return previous;
});
if (!picked) throw Error('no finished game available for box score checks');
const sample = picked.game;
const summary = await (await fetch(`${ESPN}/summary?event=${sample.id}`)).json();
const flat = core.statsFromSummary(summary, sample.id);
const ids = Object.keys(flat);
ok('statsFromSummary returns players', ids.length > 10, `${ids.length} players`);

{
  const withRec = ids.find((id) => flat[id].cats.receiving?.receivingYards);
  ok('a receiving line is readable', !!withRec);
  if (withRec) {
    const yds = core.MARKETS.rec_yds.read(flat[withRec].cats);
    ok('rec_yds reads a number', Number.isFinite(yds), `got ${yds}`);
  }
  const withDef = ids.find((id) => flat[id].cats.defensive?.totalTackles);
  ok('a defensive line is readable', !!withDef);
}

/* --------------------------------------------------------- the cron tick */

// Build a real bet on a real player who already has yards, then rewind the
// baseline so the tick has something to report.
const target = ids
  .map((id) => ({ id, yds: Number(flat[id].cats.receiving?.receivingYards) }))
  .filter((x) => Number.isFinite(x.yds) && x.yds > 25)
  .sort((a, b) => b.yds - a.yds)[0];

ok('found a player with receiving yards to test against', !!target,
  target ? `athlete ${target.id} at ${target.yds}` : 'none in this game');

if (target) {
  const KV = makeKV();
  const pushes = [];
  const realFetch = globalThis.fetch;
  // The box score is ESPN's own; only the scoreboard is narrowed to its game.
  const liveBoard = JSON.stringify(asLive(picked.board, sample.id));
  const upstream = (u, url, init) => (u.startsWith(`${ESPN}/scoreboard`)
    ? new Response(liveBoard) : realFetch(url, init));
  globalThis.fetch = async (url, init) => {
    const u = String(url?.url || url);
    if (u.startsWith('https://fake.push.test/')) {
      pushes.push({ url: u, headers: init?.headers, method: init?.method });
      return new Response('', { status: 201 });
    }
    return upstream(u, url, init);
  };

  const env = {
    GZ: KV, VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY,
    VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGIN: '*', SIGNUP_CODE: 'a-test-sign-up-code',
  };
  const endpoint = 'https://fake.push.test/sub-1';
  const bet = {
    id: 'b1', stake: 10, odds: -110,
    legs: [{
      id: 'l1', market: 'rec_yds', side: 'over', cmp: 'gt',
      line: target.yds - 10,                       // already cleared
      athleteId: target.id, playerName: 'Test Player', eventId: sample.id,
    }],
  };

  // subscribe
  const res = await worker.fetch(new Request('https://w/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'a-test-sign-up-code', subscription: { endpoint, keys: { p256dh: 'x', auth: 'y' } }, bets: [bet] }),
  }), env);
  check('subscribe accepted', res.status, 200);
  ok('subscription stored', subCount(KV) === 1, `${subCount(KV)} subscriptions`);

  // first tick only primes
  const t1 = await tick(env);
  ok('first tick primes rather than alerting',
    t1.live === 1 && t1.results.length === 1 && t1.results[0].primed === true,
    JSON.stringify(t1).slice(0, 160));
  check('nothing pushed while priming', pushes.length, 0);

  // Rewind the stored baseline so the next tick sees movement.
  const { all, id, rec } = onlySub(KV);
  const legKey = Object.keys(rec.lastSeen).find((k) => k.startsWith('b1:'));
  ok('baseline recorded the leg', !!legKey, JSON.stringify(rec.lastSeen).slice(0, 120));
  rec.lastSeen[legKey] = Math.max(0, target.yds - 30);
  all[id] = rec;
  saveSubsRaw(KV, all);

  const t2 = await tick(env);
  ok('second tick sent a push', pushes.length === 1, JSON.stringify(t2).slice(0, 200));

  if (pushes.length) {
    const h = pushes[0].headers || {};
    ok('push carries a VAPID Authorization', /^vapid t=/.test(h.Authorization || ''));
    check('push is a POST with no body', pushes[0].method, 'POST');
    ok('push sets a TTL', !!h.TTL, JSON.stringify(h));
  }

  // and the message the service worker will come back for
  const pend = await worker.fetch(new Request('https://w/pending', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }), env);
  const msg = await pend.json();
  ok('pending message is about the leg hitting',
    /hit/i.test(msg.title) && /Test Player/.test(msg.body), JSON.stringify(msg));

  // and it is consumed, so the same message is not shown twice
  const again = await (await worker.fetch(new Request('https://w/pending', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }), env)).json();
  ok('pending is cleared once read', again.body === 'Your bets moved.', JSON.stringify(again));

  // the test route proves the chain on demand, without waiting for a bet
  pushes.length = 0;
  const tested = await worker.fetch(new Request('https://w/test', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }), env);
  check('test route reports success', (await tested.json()).ok, true);
  ok('test route sent a push', pushes.length === 1, `${pushes.length} pushes`);
  const tmsg = await (await worker.fetch(new Request('https://w/pending', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }), env)).json();
  check('test push carries the test message', tmsg.title, 'GameZone test');

  const bogus = await worker.fetch(new Request('https://w/test', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://stranger.example/x' }),
  }), env);
  check('test route refuses an endpoint it does not know', bogus.status, 404);

  // a dead subscription is dropped
  globalThis.fetch = async (url, init) => {
    const u = String(url?.url || url);
    if (u.startsWith('https://fake.push.test/')) return new Response('', { status: 410 });
    return upstream(u, url, init);
  };
  const stored = onlySub(KV);
  if (stored) {
    const { all, id, rec } = stored;
    const lk = Object.keys(rec.lastSeen).find((k) => k.startsWith('b1:'));
    if (lk) {
      rec.lastSeen[lk] = 0;
      rec.primed = true;
      all[id] = rec;
      saveSubsRaw(KV, all);
      await tick(env);
      check('a 410 drops the subscription', subCount(KV), 0);
    }
  }
  globalThis.fetch = realFetch;
}

} catch (error) {
  ok('live box score and push checks', false, error.message);
} finally {
  globalThis.fetch = originalFetch;
}

/* ------------------------------------------------------------- CORS etc */

{
  const env = { GZ: makeKV(), ALLOWED_ORIGIN: 'https://kejjeh.github.io' };
  const pre = await worker.fetch(new Request('https://w/subscribe', { method: 'OPTIONS' }), env);
  check('preflight is 204', pre.status, 204);
  check('preflight names the allowed origin',
    pre.headers.get('access-control-allow-origin'), 'https://kejjeh.github.io');

  const health = await worker.fetch(new Request('https://w/health'), env);
  const body = await health.json();
  check('health reports unconfigured when no key is set', body.configured, false);
  check('health names every missing secret', body.missing,
    ['VAPID_PRIVATE_JWK', 'VAPID_PUBLIC_KEY', 'VAPID_SUBJECT', 'SIGNUP_CODE (12 characters or more)']);

  const healthy = await worker.fetch(new Request('https://w/health'), {
    GZ: makeKV(), VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY,
    VAPID_SUBJECT: 'mailto:test@example.com', SIGNUP_CODE: 'a-test-sign-up-code',
  });
  const hb = await healthy.json();
  check('health is clean once everything is set', [hb.configured, hb.missing], [true, []]);

  const unknown = await worker.fetch(new Request('https://w/bets', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://nope/', bets: [] }),
  }), env);
  check('unknown subscription is rejected', unknown.status, 404);
}

/* -------------------------------------------------- KV budget per tick */

// The Worker did one KV list() per cron tick, before checking whether any game
// was live. 1,440 ticks a day against a 1,000/day list ceiling meant it died
// every day at 16:40 UTC, games or not. These assertions are the budget, and a
// push arriving is not evidence the budget is intact.
{
  const prevFetch = globalThis.fetch;
  const ENDPOINT = 'https://fake.push.test/kv-budget-1';
  const ENDPOINT2 = 'https://fake.push.test/kv-budget-2';
  const secrets = { VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY, VAPID_SUBJECT: 'https://example.test/', SIGNUP_CODE: 'a-test-sign-up-code' };

  const scoreboard = (state) => ({
    events: [{
      // Kicked off hours ago, never "now": see KICKED_OFF.
      id: '401999', date: KICKED_OFF, status: { type: { state } },
      competitions: [{ competitors: [
        { homeAway: 'home', team: { abbreviation: 'KC' }, score: '7' },
        { homeAway: 'away', team: { abbreviation: 'BUF' }, score: '3' },
      ] }],
    }],
  });

  // No network: these tests are about operation counts, so the upstream has to
  // be identical on every run.
  const stub = (state) => {
    globalThis.fetch = async (url) => {
      const u = String(url?.url || url);
      if (u.includes('/scoreboard')) return new Response(JSON.stringify(scoreboard(state)));
      if (u.includes('/summary')) return new Response(JSON.stringify({ boxscore: { players: [] } }));
      if (u.startsWith('https://fake.push.test/')) return new Response('', { status: 201 });
      throw new Error(`unexpected fetch ${u}`);
    };
  };

  const post = (env, path, body) => worker.fetch(new Request(`https://w${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }), env);

  // 1. Nothing live: the tick must cost no KV operations whatsoever.
  {
    const KV = makeKV();
    stub('post');
    const out = await tick({ GZ: KV, ...secrets }, offSlot());
    check('quiet tick skips before touching KV', out.skipped, 'no live games');
    check('quiet tick costs no KV operations', KV.ops, { get: 0, put: 0, delete: 0, list: 0 });
  }

  // 2. Live games, no subscribers: one read per tick and never a list.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    stub('in');
    await tick(env);
    KV.reset();
    await tick(env); await tick(env); await tick(env);
    check('steady-state ticks never list', KV.ops.list, 0);
    check('steady-state ticks write nothing when nobody subscribes', KV.ops.put, 0);
    ok('steady-state ticks read at most once each', KV.ops.get <= 3, JSON.stringify(KV.ops));
  }

  // 3. A subscription stored by the old one-key-per-endpoint build is folded
  //    into the single record, so nobody has to re-enable alerts by hand.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    KV.m.set('sub:0123456789abcdef', JSON.stringify({
      subscription: { endpoint: ENDPOINT, keys: { p256dh: 'x', auth: 'y' } },
      bets: [], lastSeen: {}, primed: true, updated: Date.now(),
    }));
    stub('in');
    await tick(env);
    ok('legacy key is folded into one record', KV.m.has('subs:all'), [...KV.m.keys()].join(','));
    check('the migrated subscription survived', subCount(KV), 1);
    check('the legacy key is cleaned up', KV.m.has('sub:0123456789abcdef'), false);
    KV.reset();
    await tick(env);
    check('migration runs once, not every tick', KV.ops.list, 0);
  }

  // 4. The one that cost the quota: a tick where no tracked stat moved must
  //    not write. This was an unconditional put() on every live minute.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    stub('in');
    await post(env, '/subscribe', { code: 'a-test-sign-up-code',
      subscription: { endpoint: ENDPOINT, keys: { p256dh: 'x', auth: 'y' } },
      bets: [{ id: 'b1', book: 'test', stake: 10, odds: -110, legs: [
        { id: 'l1', market: 'rec_yds', line: 50, athleteId: '999999',
          playerName: 'Nobody', eventId: '401999' }] }],
    });
    await tick(env);            // primes the baseline
    KV.reset();
    await tick(env);
    check('an unchanged tick writes nothing', KV.ops.put, 0);
    check('an unchanged tick reads once', KV.ops.get, 1);
    check('an unchanged tick never lists', KV.ops.list, 0);
  }

  // 5. A second device must not double the write bill.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    stub('in');
    for (const e of [ENDPOINT, ENDPOINT2]) {
      await post(env, '/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: e, keys: { p256dh: 'x', auth: 'y' } }, bets: [] });
    }
    check('both devices are in one record', subCount(KV), 2);
    KV.reset();
    await tick(env);
    ok('priming two devices takes one write, not one each', KV.ops.put <= 1, JSON.stringify(KV.ops));
  }

  globalThis.fetch = prevFetch;
}

/* ------------------------------------------ matchup swing: the decision */

// Offline and deterministic. These are the rules that decide whether a phone
// buzzes, so every branch is driven here rather than waiting for a Sunday.
{
  const { swingConfig, decideSwing, swingMessage, zoneOf } = sw;

  const d = swingConfig({});
  check('swing: defaults are 30/70, 20 points, 5 hysteresis, 3 min cooldown',
    [d.cfg.low, d.cfg.high, d.cfg.move, d.cfg.hysteresis, d.cfg.cooldownMin, d.invalid],
    [0.3, 0.7, 0.2, 0.05, 3, []]);
  check('swing: thresholds are read as whole percentages',
    [swingConfig({ SWING_LOW: '25', SWING_HIGH: '80', SWING_MOVE: '15' }).cfg.low,
      swingConfig({ SWING_HIGH: '80' }).cfg.high, swingConfig({ SWING_MOVE: '15' }).cfg.move],
    [0.25, 0.8, 0.15]);
  const bad = swingConfig({ SWING_LOW: 'thirty' });
  ok('swing: an unreadable threshold switches alerts off rather than defaulting',
    bad.cfg === null && /SWING_LOW/.test(bad.invalid[0] || ''), JSON.stringify(bad));
  const inverted = swingConfig({ SWING_HIGH: '40' });
  ok('swing: a high line under 50 is refused', inverted.cfg === null && /SWING_HIGH/.test(inverted.invalid.join()),
    JSON.stringify(inverted));

  const cfg = d.cfg;
  const W = '2026:13';
  const T0 = 1_800_000_000_000;
  const at = (min) => T0 + min * 60000;

  // Pre-game: never a push, and not even a baseline.
  const pre = decideSwing({ p: 0.9, phase: 'pre', week: W }, null, cfg, at(0));
  check('swing: pre-game never pushes and sets no baseline', [pre.push, pre.next], [false, null]);
  const settled = decideSwing({ p: 1, phase: 'settled', week: W }, { week: W, p: 0.5, zone: 'mid', pushedAt: 0 }, cfg, at(0));
  check('swing: a settled week never pushes', settled.push, false);

  // First live reading is a baseline, however lopsided.
  const base = decideSwing({ p: 0.82, phase: 'live', week: W }, null, cfg, at(0));
  check('swing: the first live reading is a silent baseline',
    [base.push, base.reason, base.next.zone], [false, 'baseline', 'high']);

  // A quiet minute returns the stored object itself, so nothing is written.
  const b = decideSwing({ p: 0.5, phase: 'live', week: W }, null, cfg, at(0)).next;
  const quiet = decideSwing({ p: 0.55, phase: 'live', week: W }, b, cfg, at(1));
  ok('swing: a quiet reading leaves the stored record untouched', quiet.next === b && !quiet.push);

  const cross = decideSwing({ p: 0.71, phase: 'live', week: W }, b, cfg, at(2));
  check('swing: crossing 70% pushes', [cross.push, cross.reason, cross.from], [true, 'crossed high', 0.5]);

  // ...and staying up there, or wobbling on the line, does not push again.
  let st = cross.next;
  let extra = 0;
  for (const [i, p] of [0.72, 0.74, 0.73, 0.69, 0.71, 0.68, 0.70].entries()) {
    const r = decideSwing({ p, phase: 'live', week: W }, st, cfg, at(10 + i));
    if (r.push) extra += 1;
    st = r.next;
  }
  check('swing: wobbling around 70% after the push sends nothing more', extra, 0);
  check('swing: hysteresis keeps 68% in the high zone', zoneOf(0.68, 'high', cfg), 'high');
  check('swing: 64% has left it', zoneOf(0.64, 'high', cfg), 'mid');

  const left = decideSwing({ p: 0.6, phase: 'live', week: W }, st, cfg, at(20));
  check('swing: drifting back to the middle is remembered, not pushed',
    [left.push, left.reason, left.next.zone, left.next.p], [false, 'left zone', 'mid', 0.71]);
  const fell = decideSwing({ p: 0.5, phase: 'live', week: W }, left.next, cfg, at(21));
  check('swing: a 21-point fall since the last push pushes', [fell.push, fell.reason], [true, 'moved']);

  // Cooldown: a second swing a minute later waits, and is sent once it ends.
  const soon = decideSwing({ p: 0.25, phase: 'live', week: W }, fell.next, cfg, at(22));
  ok('swing: a second swing inside the cooldown waits', !soon.push && soon.reason === 'cooldown' && soon.next === fell.next,
    JSON.stringify(soon));
  const later = decideSwing({ p: 0.25, phase: 'live', week: W }, soon.next, cfg, at(25));
  check('swing: and is sent when the cooldown is over', [later.push, later.reason], [true, 'crossed low']);

  // A new week starts again from a baseline.
  const nextWeek = decideSwing({ p: 0.1, phase: 'live', week: '2026:14' }, later.next, cfg, at(9000));
  check('swing: a new week resets to a baseline', [nextWeek.push, nextWeek.reason], [false, 'baseline']);

  // The point of all of it: a steady climb is a couple of pushes, not one a poll.
  let s2 = null;
  let pushes = 0;
  for (let i = 0; i <= 40; i += 1) {
    const r = decideSwing({ p: 0.5 + i * 0.01, phase: 'live', week: W }, s2, cfg, at(i * 5));
    if (r.push) pushes += 1;
    s2 = r.next;
  }
  check('swing: 41 polls climbing 50% -> 90% send 2 pushes (cross 70, then +20)', pushes, 2);

  let threw = false;
  try { decideSwing({ p: NaN, phase: 'live', week: W }, null, cfg, at(0)); } catch (e) { threw = true; }
  ok('swing: a NaN probability throws instead of reading as a quiet afternoon', threw);

  check('swing: message for a crossing names the line',
    swingMessage({ p: 0.742, from: 0.48, reason: 'crossed high' }, cfg),
    { title: '74% to win', body: 'Crossed 70%.', tag: 'gz-swing' });
  // Push at 74%, drift to 60%, back to 72%: a fresh crossing whose `from` is
  // the 74% push. It must not read "Down from 74%" on the way up.
  {
    let s3 = decideSwing({ p: 0.5, phase: 'live', week: W }, null, cfg, at(0)).next;
    const steps = [0.74, 0.6, 0.72].map((p, i) => {
      const r = decideSwing({ p, phase: 'live', week: W }, s3, cfg, at(10 * (i + 1)));
      s3 = r.next;
      return r;
    });
    const last = steps[2];
    const body = last.push ? swingMessage({ p: 0.72, from: last.from, reason: last.reason }, cfg).body : '';
    ok('swing: a re-crossing after a drift never says it went down', last.push && !/Down/.test(body), body);
  }
  check('swing: message for a fall',
    swingMessage({ p: 0.31, from: 0.55, reason: 'moved' }, cfg).body, 'Down from 55%.');
  check('swing: message never says 100%', swingMessage({ p: 0.999, from: 0.7, reason: 'moved' }, cfg).title, '99% to win');
}

/* ------------------------------------ matchup swing: assembling the sides */

// A synthetic matchup: my QB against their WR, both in a KC-BUF game midway
// through the third quarter, plus a WAS defence ESPN calls WSH.
const SWING_SCORING = { pass_yd: 0.04, rec_yd: 0.1, def_int: 2 };
const projRow = (pid, pos, team, stats, injury = null) => ({
  player_id: pid, stats, team, player: { position: pos, team, injury_status: injury },
});
const SWING_PROJ = [
  projRow('1001', 'QB', 'KC', { pass_yd: 250 }),
  projRow('2002', 'WR', 'BUF', { rec_yd: 100 }),
  projRow('WAS', 'DEF', 'WAS', { def_int: 1 }),
  projRow('3003', 'RB', 'KC', { rec_yd: 50 }, 'Out'),
  projRow('9999', 'WR', null, { rec_yd: 40 }),
];
const swingGames = (state = 'in', period = 3, clock = '7:30') => ([
  { id: '401999', state, period, clock, home: { abbr: 'KC', score: 0 }, away: { abbr: 'BUF', score: 0 } },
  { id: '401998', state: 'pre', period: 0, clock: '0:00', home: { abbr: 'WSH', score: 0 }, away: { abbr: 'NYG', score: 0 } },
]);

{
  const { buildForecast, slimProjections, pairFor } = sw;
  const rows = slimProjections(SWING_PROJ, new Set(['1001', '2002', 'WAS', '3003']));
  check('projections: only the wanted rows are kept', Object.keys(rows).sort(), ['1001', '2002', '3003', 'WAS']);
  check('projections: position, team and injury come off the row',
    rows['3003'], { stats: { rec_yd: 50 }, pos: 'RB', team: 'KC', injury: 'Out' });
  let threw = false;
  try { slimProjections([], new Set(['1'])); } catch (e) { threw = true; }
  ok('projections: an empty list is an error, not a week of zeros', threw);

  const pair = pairFor([
    { roster_id: 1, matchup_id: 4, starters: ['1001', 'WAS'], points: 10 },
    { roster_id: 2, matchup_id: 4, starters: ['2002', '0'], points: 10 },
    { roster_id: 3, matchup_id: 5, starters: [], points: 0 },
  ], 1);
  check('matchups: my entry and my opponent\'s are paired on matchup_id',
    [pair.mine.roster_id, pair.theirs.roster_id], [1, 2]);

  const even = buildForecast({ ...pair, scoring: SWING_SCORING, rows, games: swingGames() });
  // Level on points; my side has a defence still to play, theirs an empty slot.
  ok('forecast: level mid-game, with more to come on my side, is live and leaning my way',
    even.phase === 'live' && even.result.p > 0.5 && even.result.p < 0.75, JSON.stringify(even).slice(0, 200));
  // WAS (Sleeper) plays in a game ESPN lists as WSH, not yet kicked off: the
  // whole of its 2-point projection is still to come on my side.
  // QB: 10 projected x 0.375 of the game left = 3.75; DEF: all 2 still to come.
  ok('forecast: a Sleeper WAS starter is found in an ESPN WSH game',
    Math.abs(even.result.muA - 5.75) < 1e-9, `muA ${even.result.muA}`);

  const ahead = buildForecast({
    mine: { ...pair.mine, points: 40 }, theirs: pair.theirs, scoring: SWING_SCORING, rows, games: swingGames(),
  });
  ok('forecast: 30 points up mid-game reads as a big favourite', ahead.result.p > 0.9, `p ${ahead.result.p}`);

  const early = buildForecast({ ...pair, scoring: SWING_SCORING, rows, games: swingGames('in', 1, '14:00') });
  check('forecast: two minutes in is still the pre-game bucket', early.phase, 'pre');

  const hole = buildForecast({
    mine: { ...pair.mine, starters: ['1001', '7777'] }, theirs: pair.theirs, scoring: SWING_SCORING, rows, games: swingGames(),
  });
  ok('forecast: a starter with no projection row refuses rather than reading as finished',
    /7777/.test(hole.reason || ''), JSON.stringify(hole).slice(0, 160));
  ok('forecast: no league scoring settings, no forecast',
    !!buildForecast({ ...pair, scoring: {}, rows, games: swingGames() }).reason);
}

/* ---------------------------------- matchup swing: through the Worker */

// The whole cron path with a stubbed ESPN and Sleeper: link a matchup, take a
// baseline, swing the score, and count pushes and KV operations.
{
  const prevFetch = globalThis.fetch;
  const secrets = { VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY, VAPID_SUBJECT: 'mailto:test@example.com', SIGNUP_CODE: 'a-test-sign-up-code' };
  const LEAGUE = '123456789012345678';
  const ENDPOINT = 'https://fake.push.test/swing-1';
  const pushes = [];
  const calls = { matchups: 0, league: 0, projections: 0 };
  const world = { mine: 10, theirs: 10, state: 'in', period: 3, clock: '7:30', starters: ['1001', 'WAS'] };

  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) {
      return new Response(JSON.stringify({
        week: { number: 13 }, season: { year: 2026, type: 2 },
        events: [{
          id: '401999', date: KICKED_OFF,
          status: { type: { state: world.state }, period: world.period, displayClock: world.clock },
          competitions: [{ competitors: [
            { homeAway: 'home', team: { abbreviation: 'KC' }, score: '7' },
            { homeAway: 'away', team: { abbreviation: 'BUF' }, score: '3' },
          ] }],
        }, {
          // Sleeper's WAS is ESPN's WSH; not kicked off yet.
          id: '401998', date: HOURS_AWAY,
          status: { type: { state: 'pre' }, period: 0, displayClock: '0:00' },
          competitions: [{ competitors: [
            { homeAway: 'home', team: { abbreviation: 'WSH' }, score: '0' },
            { homeAway: 'away', team: { abbreviation: 'NYG' }, score: '0' },
          ] }],
        }],
      }));
    }
    if (u.includes('/summary')) return new Response(JSON.stringify({ boxscore: { players: [] } }));
    if (u.includes(`/league/${LEAGUE}/matchups/13`)) {
      calls.matchups += 1;
      return new Response(JSON.stringify([
        { roster_id: 1, matchup_id: 4, starters: world.starters, points: world.mine },
        { roster_id: 2, matchup_id: 4, starters: ['2002'], points: world.theirs },
      ]));
    }
    if (u.endsWith(`/league/${LEAGUE}`)) {
      calls.league += 1;
      return new Response(JSON.stringify({ scoring_settings: SWING_SCORING }));
    }
    if (u.startsWith('https://api.sleeper.app/projections/nfl/2026/13?')) {
      calls.projections += 1;
      return new Response(JSON.stringify(SWING_PROJ));
    }
    if (u.startsWith('https://fake.push.test/')) { pushes.push(u); return new Response('', { status: 201 }); }
    throw new Error(`unexpected fetch ${u}`);
  };

  const KV = makeKV();
  const env = { GZ: KV, ...secrets };
  const post = (path, body, e = env) => worker.fetch(new Request(`https://w${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), e);
  const pending = async () => (await post('/pending', { endpoint: ENDPOINT })).json();

  await post('/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: ENDPOINT, keys: { p256dh: 'x', auth: 'y' } }, bets: [] });
  check('matchup: unknown device is refused', (await post('/matchup', {
    endpoint: 'https://stranger.example/x', matchup: { leagueId: LEAGUE, rosterId: 1 } })).status, 404);
  check('matchup: a malformed league id is refused', (await post('/matchup', {
    endpoint: ENDPOINT, matchup: { leagueId: 'drop table', rosterId: 1 } })).status, 400);
  const linked = await (await post('/matchup', { endpoint: ENDPOINT, matchup: { leagueId: LEAGUE, rosterId: 1 } })).json();
  check('matchup: linking a league and roster is accepted', linked, { ok: true, linked: true });
  check('matchup: only the league and roster ids are stored', onlySub(KV).rec.matchup, { leagueId: LEAGUE, rosterId: 1 });

  const t1 = await tick(env);
  check('swing tick: the first live reading is a baseline', t1.swings.map((s) => s.reason), ['baseline']);
  check('swing tick: no push on the baseline', pushes.length, 0);
  check('swing tick: league scoring fetched once', calls.league, 1);

  KV.reset();
  const t2 = await tick(env);
  check('swing tick: a quiet minute does not push', [pushes.length, t2.swings[0].reason], [0, 'quiet']);
  check('swing tick: a quiet minute writes nothing', KV.ops.put, 0);
  check('swing tick: a quiet minute reads twice (subscriptions, projections cache)', KV.ops.get, 2);
  check('swing tick: projections come from the cache, not a refetch', calls.projections, 1);
  check('swing tick: scoring settings are not refetched within the week', calls.league, 1);

  world.mine = 40;                                   // a 30-point swing
  const t3 = await tick(env);
  check('swing tick: a big swing pushes once', [pushes.length, t3.swings[0].push], [1, true]);
  const msg = await pending();
  ok('swing tick: the notification says the new chance and the line it crossed',
    /^\d+% to win$/.test(msg.title) && msg.body === 'Crossed 70%.' && msg.tag === 'gz-swing', JSON.stringify(msg));

  await tick(env); await tick(env);
  check('swing tick: the same swing does not push again on later polls', pushes.length, 1);

  // A lineup change brings in a starter the cache has never seen: one refetch.
  world.starters = ['1001', 'WAS', '3003'];
  await tick(env);
  check('swing tick: a new starter triggers one projections refetch', calls.projections, 2);
  await tick(env);
  check('swing tick: and not one per minute after that', calls.projections, 2);

  // A starter Sleeper does not project: no forecast, said out loud, no push.
  world.starters = ['1001', '7777'];
  const t4 = await tick(env);
  ok('swing tick: an unprojectable starter names itself and does not push',
    /7777/.test(t4.swings[0].reason || '') && pushes.length === 1, JSON.stringify(t4.swings));
  world.starters = ['1001', 'WAS'];

  // The test route runs the same chain on demand and puts the number on the
  // lock screen - without moving the swing baseline.
  const before = JSON.stringify(onlySub(KV).rec.swing);
  pushes.length = 0;
  const tested = await (await post('/test', { endpoint: ENDPOINT })).json();
  ok('test route: reports the live forecast for the linked matchup',
    tested.ok && tested.matchup?.linked && /% to win/.test(tested.matchup?.text || ''), JSON.stringify(tested));
  const tmsg = await pending();
  ok('test route: the test notification carries the matchup line', /Matchup now: \d+% to win/.test(tmsg.body), tmsg.body);
  check('test route: pressing it does not move the swing baseline', JSON.stringify(onlySub(KV).rec.swing), before);
  check('test route: sent exactly one push', pushes.length, 1);

  // Pre-game: a live game two minutes in is still the model's pre bucket.
  {
    const KV2 = makeKV();
    const env2 = { GZ: KV2, ...secrets };
    world.mine = 10; world.period = 1; world.clock = '13:00';
    await post('/subscribe', { code: 'a-test-sign-up-code',
      subscription: { endpoint: ENDPOINT, keys: { p256dh: 'x', auth: 'y' } }, bets: [],
      matchup: { leagueId: LEAGUE, rosterId: 1 },
    }, env2);
    pushes.length = 0;
    const a = await tick(env2);
    world.mine = 30;
    const bb = await tick(env2);
    check('swing tick: never alerts in the pre-game bucket, however the score moves',
      [a.swings[0].reason, bb.swings[0].reason, pushes.length], ['pre-game', 'pre-game', 0]);
    world.period = 3; world.clock = '7:30';
  }

  // Thresholds set wrong switch the feature off, and /health says which.
  const offHealth = await (await worker.fetch(new Request('https://w/health'), { ...env, SWING_LOW: 'thirty' })).json();
  ok('health: an unreadable threshold is named and swing alerts read off',
    offHealth.swing?.on === false && /SWING_LOW/.test(offHealth.swing.invalid.join()), JSON.stringify(offHealth.swing));
  const onHealth = await (await worker.fetch(new Request('https://w/health'), env)).json();
  check('health: reports the swing thresholds in force',
    onHealth.swing, { on: true, lowPct: 30, highPct: 70, movePct: 20, cooldownMin: 3 });
  const offTick = await tick({ ...env, SWING_LOW: 'thirty' });
  ok('swing tick: with a bad threshold the tick says so instead of guessing', !!offTick.swings[0]?.off,
    JSON.stringify(offTick.swings));

  const unlinked = await (await post('/matchup', { endpoint: ENDPOINT, matchup: null })).json();
  check('matchup: null unlinks', [unlinked.linked, onlySub(KV).rec.matchup], [false, null]);

  globalThis.fetch = prevFetch;
}

/* ------------------------------------------- lineup lock: the decisions */

// Pure: windows, the lead time, who counts as a problem, and the words.
{
  const { lockConfig, kickoffWindows, dueWindow, nextWindow, lineupRows, checkLineup, lockMessage } = ln;

  check('lock: the lead time defaults to 60 minutes', lockConfig({}).cfg, { leadMin: 60 });
  check('lock: the lead time is read from LOCK_LEAD_MIN', lockConfig({ LOCK_LEAD_MIN: '45' }).cfg, { leadMin: 45 });
  check('lock: "off" switches reminders off without calling it an error',
    lockConfig({ LOCK_LEAD_MIN: 'off' }), { cfg: null, invalid: [] });
  for (const bad of ['an hour', '2', '1000', '30.5']) {
    const c = lockConfig({ LOCK_LEAD_MIN: bad });
    ok(`lock: LOCK_LEAD_MIN=${bad} switches reminders off and is named`,
      c.cfg === null && /LOCK_LEAD_MIN/.test(c.invalid.join()), JSON.stringify(c));
  }

  // Week 13 of 2026 as ESPN listed it (2026-11-30): Thursday night, Sunday
  // 1:00, Sunday 4:05 and 4:25, Sunday night, Monday night.
  const at = (iso, id, home, away, state = 'pre') => ({
    id, date: iso, state, period: 0, clock: '0:00', home: { abbr: home, score: 0 }, away: { abbr: away, score: 0 },
  });
  const WEEK = [
    at('2026-12-04T01:15Z', 'thu', 'DET', 'GB'),
    at('2026-12-06T18:00Z', 'e1', 'KC', 'BUF'),
    at('2026-12-06T18:00Z', 'e2', 'WSH', 'NYG'),
    at('2026-12-06T21:05Z', 'l1', 'SF', 'SEA'),
    at('2026-12-06T21:25Z', 'l2', 'DAL', 'PHI'),
    at('2026-12-07T01:20Z', 'snf', 'MIN', 'CHI'),
    at('2026-12-08T01:15Z', 'mnf', 'MIA', 'NE'),
    { id: 'tbd', date: 'TBD', state: 'pre', home: { abbr: 'TB', score: 0 }, away: { abbr: 'NO', score: 0 } },
  ];
  const wins = kickoffWindows(WEEK);
  check('lock: a week groups into Thursday, Sunday early/late/night and Monday',
    wins.map((w) => w.games.join('+')), ['thu', 'e1+e2', 'l1+l2', 'snf', 'mnf']);
  check('lock: a window is keyed by its first kickoff', wins[2].key, '2026-12-06T21:05:00.000Z');

  const T = (iso) => Date.parse(iso);
  check('lock: 61 minutes before the early window nothing is due',
    dueWindow(wins, T('2026-12-06T16:59Z'), 60), null);
  check('lock: 60 minutes before it, the early window is due',
    dueWindow(wins, T('2026-12-06T17:00Z'), 60)?.key, '2026-12-06T18:00:00.000Z');
  check('lock: 1 minute before it, still due',
    dueWindow(wins, T('2026-12-06T17:59Z'), 60)?.key, '2026-12-06T18:00:00.000Z');
  check('lock: at kickoff it is too late, so nothing is due',
    dueWindow(wins, T('2026-12-06T18:00Z'), 60), null);
  check('lock: the 4:25 game does not get a reminder of its own after 4:05 kicks off',
    dueWindow(wins, T('2026-12-06T21:10Z'), 60), null);
  check('lock: the next window, for the test route', nextWindow(wins, T('2026-12-06T18:30Z'))?.key,
    '2026-12-06T21:05:00.000Z');

  const prow = (pid, first, last, pos, team, injury = null, stats = { adp_dd_ppr: 1000 }) => ({
    player_id: pid, team, stats, player: { first_name: first, last_name: last, position: pos, team, injury_status: injury },
  });
  const PROJ = [
    prow('11', 'Pat', 'Early', 'QB', 'KC'),
    prow('12', 'Ollie', 'Out', 'WR', 'BUF', 'Out'),
    prow('13', 'Iris', 'Reserve', 'RB', 'DAL', 'IR'),
    prow('14', 'Quinn', 'Maybe', 'TE', 'SF', 'Questionable'),
    prow('15', 'Bea', 'Bye', 'WR', 'BAL'),           // no BAL game: bye
    prow('16', 'Fran', 'Agent', 'RB', null),          // on no team
    prow('17', 'Thad', 'Thursday', 'WR', 'GB', 'Out'), // locked by Sunday
    prow('99', 'Not', 'Wanted', 'QB', 'KC', 'Out'),
  ];
  const rows = lineupRows(PROJ, new Set(['11', '12', '13', '14', '15', '16', '17']));
  check('lock: rows carry the name, and a row with no real stats is kept (bye players arrive that way)',
    [rows['15'].name, rows['15'].team, Object.keys(rows).length], ['Bea Bye', 'BAL', 7]);
  let threw = false;
  try { lineupRows([], new Set(['1'])); } catch (e) { threw = true; }
  ok('lock: an empty projections list is an error, not a clean lineup', threw);
  threw = false;
  try { lineupRows({ error: 'down' }, new Set(['1'])); } catch (e) { threw = true; }
  ok('lock: a projections reply that is not a list is an error', threw);

  const early = wins[1];
  const starters = ['11', '12', '13', '14', '15', '16', '17', '0', 'WAS', 'BAL', '7777'];
  const res = checkLineup({ starters, rows, games: WEEK, window: early });
  const kinds = Object.fromEntries(res.issues.map((i) => [i.pid === '0' ? 'slot' : i.pid, i.kind]));
  check('lock: Out and IR are named; Questionable is not; the Thursday player is already locked',
    [kinds['12'], kinds['13'], kinds['14'], kinds['17']], ['out', 'out', undefined, undefined]);
  check('lock: a bye, no team, an empty slot and an unreadable starter are all named',
    [kinds['15'], kinds['16'], kinds.slot, kinds['7777']], ['bye', 'no team', 'empty', 'unknown']);
  check('lock: a defence is read from its id - WAS is ESPN\'s WSH and plays; BAL has no game and no row',
    [kinds.WAS, kinds.BAL, res.issues.find((i) => i.pid === 'BAL')?.name], [undefined, 'bye', 'BAL defence']);
  check('lock: a later window does not remind about a player locked in an earlier one',
    checkLineup({ starters: ['11', '12'], rows, games: WEEK, window: wins[2] }).issues.length, 0);

  const started = WEEK.map((g) => (g.id === 'e1' ? { ...g, state: 'in' } : g));
  check('lock: a game already under way is locked whatever its date says',
    checkLineup({ starters: ['12'], rows, games: started, window: null }).issues, []);
  check('lock: a clean lineup has no issues', checkLineup({ starters: ['11', '14'], rows, games: WEEK, window: early }).issues, []);

  const msg = lockMessage(res.issues, 59.6);
  check('lock: the push names every player and the tag, and counts the empty slot', msg, {
    title: 'Lineup: 7 starters to fix',
    body: 'Ollie Out (Out), Iris Reserve (IR), Bea Bye (bye), Fran Agent (no team), BAL defence (bye), '
      + '7777 (could not check), 1 empty slot. Kickoff in 60 min.',
    tag: 'gz-lock',
  });
  check('lock: one problem reads in the singular', lockMessage([res.issues[0]], 30).title, 'Lineup: 1 starter to fix');
  check('lock: nothing to say is null, never an all-clear', lockMessage([], 30), null);
}

/* ------------------------------------------ lineup lock: through the Worker */

// The cron path with ESPN and Sleeper stubbed: a window comes due, one push
// names the players, the next minute says nothing, and a failure sends
// nothing and shows up on /health.
{
  const prevFetch = globalThis.fetch;
  const secrets = { VAPID_PRIVATE_JWK, VAPID_PUBLIC_KEY, VAPID_SUBJECT: 'mailto:test@example.com', SIGNUP_CODE: 'a-test-sign-up-code' };
  const LEAGUE = '223456789012345678';
  const ENDPOINT = 'https://fake.push.test/lock-1';
  const pushes = [];
  const calls = { matchups: 0, projections: 0, league: 0, rosters: 0 };
  // The early window kicks off 50 minutes from now; the late one 4 hours on.
  const kick = Date.now() + 50 * 60000;
  const world = {
    starters: ['1001', '3003', '0'],
    projFail: false,
    sbFail: false,
    // The best fix needs both; scenarios 1-7 run without them, so the
    // reminder must go out unchanged when they are missing.
    positions: undefined,
    rosters: false,
    // The IR slot: who is in it, his tag, and the league's reserve switches.
    reserve: null,
    irTag: 'IR',
    settings: { reserve_allow_out: 1, reserve_slots: 1 },
    games: () => [
      { id: '501', at: kick, home: 'KC', away: 'BUF' },
      { id: '502', at: kick + 4 * 3600000, home: 'SF', away: 'SEA' },
    ],
  };
  const PROJ = [
    { player_id: '1001', team: 'KC', stats: { pass_yd: 250 },
      player: { first_name: 'Kay', last_name: 'Cee', position: 'QB', team: 'KC', injury_status: null } },
    { player_id: '3003', team: 'KC', stats: { rush_yd: 50 },
      player: { first_name: 'Ruth', last_name: 'Out', position: 'RB', team: 'KC', injury_status: 'Out' } },
    { player_id: '4004', team: 'SF', stats: { rec_yd: 60 },
      player: { first_name: 'Sam', last_name: 'Late', position: 'WR', team: 'SF', injury_status: 'IR' } },
    // My bench, and two free agents, for the best fix.
    { player_id: '5005', team: 'SF', opponent: 'SEA', game_id: 'g502', stats: { rush_yd: 42 },
      player: { first_name: 'Kay', last_name: 'Moore', position: 'RB', team: 'SF', injury_status: null } },
    { player_id: '6006', team: 'BUF', opponent: 'KC', game_id: 'g501', stats: { rush_yd: 60 },
      player: { first_name: 'Lou', last_name: 'Lutz', position: 'RB', team: 'BUF', injury_status: null } },
    { player_id: '7007', team: 'SEA', opponent: 'SF', game_id: 'g502', stats: { rec_yd: 45 },
      player: { first_name: 'Wes', last_name: 'Wide', position: 'WR', team: 'SEA', injury_status: null } },
  ];
  // In my IR slot when world.reserve says so; his tag is world.irTag.
  const irRow = () => ({ player_id: '8008', team: 'SF', opponent: 'SEA', game_id: 'g502', stats: { rush_yd: 70 },
    player: { first_name: 'Ira', last_name: 'Slot', position: 'RB', team: 'SF', injury_status: world.irTag } });

  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) {
      if (world.sbFail) return new Response('down', { status: 503 });
      return new Response(JSON.stringify({
        week: { number: 13 }, season: { year: 2026, type: 2 },
        events: world.games().map((g) => ({
          id: g.id, date: new Date(g.at).toISOString(),
          status: { type: { state: 'pre' }, period: 0, displayClock: '0:00' },
          competitions: [{ competitors: [
            { homeAway: 'home', team: { abbreviation: g.home }, score: '0' },
            { homeAway: 'away', team: { abbreviation: g.away }, score: '0' },
          ] }],
        })),
      }));
    }
    if (u.includes(`/league/${LEAGUE}/matchups/13`)) {
      calls.matchups += 1;
      return new Response(JSON.stringify([
        { roster_id: 1, matchup_id: 4, starters: world.starters, points: 0 },
        { roster_id: 2, matchup_id: 4, starters: ['4004'], points: 0 },
      ]));
    }
    if (u.endsWith(`/league/${LEAGUE}`)) {
      calls.league += 1;
      return new Response(JSON.stringify({
        scoring_settings: { pass_yd: 0.04, rush_yd: 0.1, rec_yd: 0.1 }, roster_positions: world.positions,
        settings: world.settings,
      }));
    }
    if (u.endsWith(`/league/${LEAGUE}/rosters`)) {
      calls.rosters += 1;
      if (!world.rosters) throw new Error('rosters not served in this scenario');
      return new Response(JSON.stringify([
        { roster_id: 1, players: ['1001', '3003', '5005', ...(world.reserve || [])], starters: world.starters,
          reserve: world.reserve, taxi: null },
        { roster_id: 2, players: ['4004'], starters: ['4004'], reserve: null, taxi: null },
      ]));
    }
    if (u.startsWith('https://api.sleeper.app/projections/nfl/2026/13?')) {
      calls.projections += 1;
      if (world.projFail) return new Response('busy', { status: 503 });
      return new Response(JSON.stringify([...PROJ, irRow()]));
    }
    if (u.startsWith('https://fake.push.test/')) { pushes.push(u); return new Response('', { status: 201 }); }
    throw new Error(`unexpected fetch ${u}`);
  };

  const post = (env, path, body) => worker.fetch(new Request(`https://w${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  const health = async (env) => (await (await worker.fetch(new Request('https://w/health'), env)).json()).lock;
  const subscribe = async (env) => {
    await post(env, '/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: ENDPOINT, keys: { p256dh: 'x', auth: 'y' } }, bets: [] });
    await post(env, '/matchup', { endpoint: ENDPOINT, matchup: { leagueId: LEAGUE, rosterId: 1 } });
  };

  // 1. Outside the lead time: no KV at all, as before.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets, LOCK_LEAD_MIN: '30' };
    await subscribe(env);
    KV.reset();
    const out = await tick(env, offSlot());
    check('lock tick: 50 minutes out with a 30-minute lead, the tick skips', out.skipped, 'no live games');
    check('lock tick: and costs no KV operations', KV.ops, { get: 0, put: 0, delete: 0, list: 0 });
  }

  // 2. Inside it: one push naming the problems, then silence for the window.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    await subscribe(env);
    pushes.length = 0;
    const t1 = await tick(env);
    check('lock tick: a due window with an Out starter and an empty slot pushes once',
      [pushes.length, t1.lock?.status?.outcome], [1, 'sent']);
    const msg = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
    ok('lock tick: the push names the player, his tag and the empty slot',
      msg.title === 'Lineup: 2 starters to fix' && /^Ruth Out \(Out\), 1 empty slot\. Kickoff in (49|50) min\.$/.test(msg.body)
      && msg.tag === 'gz-lock', JSON.stringify(msg));
    ok('lock tick: only my starters are named, never my opponent\'s',
      !/Sam Late/.test(msg.body), msg.body);

    KV.reset();
    const before = calls.matchups + calls.projections;
    await tick(env); await tick(env);
    check('lock tick: the same window never pushes twice', pushes.length, 1);
    check('lock tick: once checked, later minutes fetch nothing from Sleeper', calls.matchups + calls.projections, before);
    check('lock tick: and write nothing', KV.ops.put, 0);

    const h = await health(env);
    check('health: the lock check reports its lead time and the last outcome',
      [h.on, h.leadMin, h.last?.outcome, h.last?.pushed], [true, 60, 'sent', 1]);

    // Relinking the matchup re-arms this window's reminder.
    await post(env, '/matchup', { endpoint: ENDPOINT, matchup: { leagueId: LEAGUE, rosterId: 2 } });
    pushes.length = 0;
    await tick(env);
    const m2 = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
    ok('lock tick: a newly linked roster gets the window\'s check too (its IR starter is in a later, unlocked game)',
      pushes.length === 1 && /Sam Late \(IR\)/.test(m2.body), JSON.stringify(m2));
  }

  // 3. A clean lineup: no push, but the window is done.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    world.starters = ['1001'];
    await subscribe(env);
    pushes.length = 0;
    const t = await tick(env);
    check('lock tick: a clean lineup sends nothing', [pushes.length, t.lock?.status?.outcome], [0, 'clean']);
    const n = calls.projections;
    await tick(env);
    check('lock tick: and is not re-checked every minute', calls.projections, n);
    world.starters = ['1001', '3003', '0'];
  }

  // 4. Projections fail: nothing is sent, nothing is marked, /health says so,
  //    and the next minute tries again and succeeds.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    await subscribe(env);
    pushes.length = 0;
    world.projFail = true;
    const t = await tick(env);
    check('lock tick: projections down sends nothing', [pushes.length, t.lock?.status?.outcome], [0, 'failed']);
    check('lock tick: and marks nothing done', onlySub(KV).rec.lock, null);
    const h = await health(env);
    ok('health: names the failure', h.last?.outcome === 'failed' && /503/.test(h.last.detail), JSON.stringify(h.last));
    KV.reset();
    await tick(env);
    check('lock tick: the same failure a minute later is not written again', KV.ops.put, 0);
    world.projFail = false;
    await tick(env);
    check('lock tick: once projections are back the reminder goes', pushes.length, 1);
    check('health: and the outcome moves on to sent', (await health(env)).last?.outcome, 'sent');
  }

  // 5. Scoreboard down: no push, the tick fails, /health shows it - once.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    await subscribe(env);
    pushes.length = 0;
    world.sbFail = true;
    let threw = false;
    try { await tick(env); } catch (e) { threw = true; }
    KV.reset();
    try { await tick(env); } catch (e) { /* same again */ }
    ok('lock tick: a scoreboard that will not load fails the tick and sends nothing', threw && pushes.length === 0);
    check('lock tick: the repeated scoreboard failure costs no second write', KV.ops.put, 0);
    world.sbFail = false;
    ok('health: names the scoreboard failure', /503/.test((await health(env)).lastScoreboardFailure?.error || ''));
  }

  // 6. Config: off, and unreadable.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    await subscribe(env);
    pushes.length = 0;
    const off = await tick({ ...env, LOCK_LEAD_MIN: 'off' }, offSlot());
    check('lock tick: "off" means no check and no KV', [off.skipped, pushes.length], ['no live games', 0]);
    const bad = await health({ ...env, LOCK_LEAD_MIN: 'soon' });
    ok('health: an unreadable lead time reads off and is named', bad.on === false && /LOCK_LEAD_MIN/.test(bad.invalid.join()),
      JSON.stringify(bad));
  }

  // 7. The test route runs the real check on demand and never marks a window.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    await subscribe(env);
    pushes.length = 0;
    const r = await (await post(env, '/test', { endpoint: ENDPOINT })).json();
    ok('test route: reports the lineup check with the names',
      r.lineup?.linked && r.lineup.issues?.some((i) => i.name === 'Ruth Out' && i.kind === 'out'), JSON.stringify(r.lineup));
    const tmsg = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
    ok('test route: the test notification carries the lineup line', /Lineup: Lineup: 2 starters to fix\. Ruth Out \(Out\)/.test(tmsg.body),
      tmsg.body);
    check('test route: pressing it marks no window, so the real reminder still goes', onlySub(KV).rec.lock, null);
    world.projFail = true;
    const f = await (await post(env, '/test', { endpoint: ENDPOINT })).json();
    ok('test route: a failed check says it failed, never "nothing to fix"', /check failed/.test(f.lineup?.text || ''),
      JSON.stringify(f.lineup));
    world.projFail = false;
    ok('test route: with no league rosters it sends the lineup line without a fix, and says why',
      /^Lineup: 2 starters to fix\. Ruth Out \(Out\), 1 empty slot\. \(No fix: not checked: /.test(r.lineup?.text || '')
      && !/Fix:/.test(r.lineup?.text || ''), r.lineup?.text);
  }

  // 8. The best fix: a bench swap and a free agent, in the push, on /health
  //    and on the test route - and nothing extra fetched once checked.
  {
    world.positions = ['QB', 'RB', 'FLEX', 'BN', 'BN', 'IR'];
    world.rosters = true;
    const FIX = 'Fix: start Kay Moore for Ruth Out (+4.2) or add FA Lou Lutz (+6.0); '
      + 'add FA Wes Wide for empty FLEX (+4.5).';
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    await subscribe(env);
    pushes.length = 0;
    const c0 = { ...calls };
    await tick(env);
    const msg = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
    ok('fix: the reminder names the best bench swap, a better free agent, and a free agent for the empty slot',
      pushes.length === 1 && msg.body.startsWith(`Ruth Out (Out), 1 empty slot. ${FIX} Kickoff in `), msg.body);
    check('fix: one league and one rosters fetch for the window', [calls.league - c0.league, calls.rosters - c0.rosters], [1, 1]);
    check('health: the last check says a fix was suggested', (await health(env)).last?.fix, 'suggested');
    const n = { ...calls };
    KV.reset();
    await tick(env);
    check('fix: the rest of the window fetches nothing and writes nothing',
      [calls.league - n.league, calls.rosters - n.rosters, KV.ops.put], [0, 0, 0]);

    const r = await (await post(env, '/test', { endpoint: ENDPOINT })).json();
    ok('test route: shows the same fix', r.lineup?.fix === 'suggested' && r.lineup.text.includes(FIX), r.lineup?.text);
    check('test route: the fix is listed in the reply',
      (r.lineup?.fixes || []).map((f) => [f.bench?.pid || null, f.fa?.pid || null]), [['5005', '6006'], [null, '7007']]);

    // Two devices following the same league: one league and one rosters
    // fetch between them, and both get the fix.
    {
      const KVd = makeKV();
      const envd = { GZ: KVd, ...secrets };
      await subscribe(envd);
      const E2 = 'https://fake.push.test/lock-2';
      await post(envd, '/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: E2, keys: { p256dh: 'x', auth: 'y' } }, bets: [] });
      await post(envd, '/matchup', { endpoint: E2, matchup: { leagueId: LEAGUE, rosterId: 1 } });
      pushes.length = 0;
      const d0 = { ...calls };
      await tick(envd);
      const b1 = (await (await post(envd, '/pending', { endpoint: ENDPOINT })).json()).body;
      const b2 = (await (await post(envd, '/pending', { endpoint: E2 })).json()).body;
      check('fix: two devices in one league share one league and one rosters fetch',
        [calls.league - d0.league, calls.rosters - d0.rosters, pushes.length], [1, 1, 2]);
      ok('fix: and both reminders carry it', b1.includes(FIX) && b2.includes(FIX), `${b1} | ${b2}`);
    }

    // A clean lineup with an empty IR slot costs one rosters fetch (to see
    // the slot) and no league fetch.
    world.starters = ['1001'];
    const KV2 = makeKV();
    const env2 = { GZ: KV2, ...secrets };
    await subscribe(env2);
    const r0 = { ...calls };
    await tick(env2);
    check('fix: a clean lineup with an empty IR slot costs one rosters fetch and no league fetch',
      [calls.rosters - r0.rosters, calls.league - r0.league], [1, 0]);
    world.starters = ['1001', '3003', '0'];

    // Rosters down: the reminder still goes, with no fix, and /health says why.
    world.rosters = false;
    const KV3 = makeKV();
    const env3 = { GZ: KV3, ...secrets };
    await subscribe(env3);
    pushes.length = 0;
    await tick(env3);
    const m3 = await (await post(env3, '/pending', { endpoint: ENDPOINT })).json();
    ok('fix: rosters down - the reminder goes without a fix', pushes.length === 1 && !/Fix:/.test(m3.body)
      && /^Ruth Out \(Out\), 1 empty slot\. Kickoff/.test(m3.body), m3.body);
    ok('health: and names why there was no fix', /^not checked: rosters not served/.test((await health(env3)).last?.fix || ''),
      JSON.stringify((await health(env3)).last));

    // Slot labels that do not line up with the lineup: never a guessed fix.
    world.rosters = true;
    world.positions = ['QB', 'RB', 'BN'];
    const KV4 = makeKV();
    const env4 = { GZ: KV4, ...secrets };
    await subscribe(env4);
    await tick(env4);
    const m4 = await (await post(env4, '/pending', { endpoint: ENDPOINT })).json();
    ok('fix: slot labels that do not match the lineup - no fix, reason on /health',
      !/Fix:/.test(m4.body) && /2 lineup slots for 3 starters/.test((await health(env4)).last?.fix || ''), m4.body);
    world.positions = ['QB', 'RB', 'FLEX', 'BN', 'BN', 'IR'];
  }

  // 8b. The IR slot (gridiron's ADR-0002): a player there whose tag the
  //     league does not allow locks every lineup move in Sleeper.
  {
    world.rosters = true;
    world.starters = ['1001'];                  // otherwise clean
    world.reserve = ['8008'];
    const fresh = async () => {
      const KVi = makeKV();
      const envi = { GZ: KVi, ...secrets };
      await subscribe(envi);
      pushes.length = 0;
      const t = await tick(envi);
      const m = pushes.length ? await (await post(envi, '/pending', { endpoint: ENDPOINT })).json() : null;
      return { envi, t, m };
    };

    world.irTag = null;                          // activated, still in the slot
    const a = await fresh();
    ok('ir: an activated player in the IR slot is a reminder on its own',
      a.m?.title === 'Lineup: fix your IR slot'
      && /^IR slot: move Ira Slot \(no injury tag\) out before your first kickoff, or Sleeper blocks every lineup move, add and drop\. Kickoff in (49|50) min\.$/.test(a.m.body),
      JSON.stringify(a.m));
    check('ir: the check sent', a.t.lock?.status?.outcome, 'sent');

    world.irTag = 'Questionable';
    const q = await fresh();
    ok('ir: Questionable is not allowed there either', /Ira Slot \(tagged Questionable\)/.test(q.m?.body || ''), JSON.stringify(q.m));

    for (const tag of ['IR', 'Out']) {
      world.irTag = tag;
      const c = await fresh();
      check(`ir: tagged ${tag} in a league that allows it sends nothing`, [pushes.length, c.t.lock?.status?.outcome], [0, 'clean']);
    }

    world.irTag = 'Doubtful';                    // this league allows only out
    const d = await fresh();
    ok('ir: the league\'s own switches decide (Doubtful not allowed here)',
      /Ira Slot \(tagged Doubtful\)/.test(d.m?.body || ''), JSON.stringify(d.m));

    world.irTag = null;
    world.starters = ['1001', '3003', '0'];
    const both = await fresh();
    ok('ir: with starters to fix too, the IR slot goes first',
      both.m?.title === 'Lineup: IR slot + 2 starters to fix'
      && /^IR slot: move Ira Slot .*\. Ruth Out \(Out\), 1 empty slot\. Fix: /.test(both.m.body), JSON.stringify(both.m));

    const r = await (await post(both.envi, '/test', { endpoint: ENDPOINT })).json();
    ok('ir: the test route reports the trap', (r.lineup?.irTraps || []).some((t) => t.name === 'Ira Slot' && t.kind === 'ir trap')
      && /IR slot: move Ira Slot/.test(r.lineup?.text || ''), JSON.stringify(r.lineup));

    // Rosters down: the starters' reminder still goes, unchanged, and /health
    // says the IR slot was not checked.
    world.rosters = false;
    const down = await fresh();
    ok('ir: rosters down - the reminder still goes without an IR line',
      /^Ruth Out \(Out\), 1 empty slot\. Kickoff/.test(down.m?.body || ''), JSON.stringify(down.m));
    ok('health: and says the IR slot was not checked',
      /^not checked: rosters not served/.test((await health(down.envi)).last?.ir || ''), JSON.stringify((await health(down.envi)).last));

    world.rosters = true;
    world.reserve = null;
    world.irTag = 'IR';
  }

  // 9. The calendar feed: no KV, cacheable, RFC 5545, and a failure is a 502.
  {
    const KV = makeKV();
    const env = { GZ: KV, ...secrets };
    const get = (q, e = env) => worker.fetch(new Request(`https://w/calendar.ics${q}`), e);
    const before = { ...calls };
    const res = await get(`?league=${LEAGUE}&roster=1`);
    const body = await res.text();
    check('calendar: 200 as text/calendar', [res.status, res.headers.get('content-type')], [200, 'text/calendar; charset=utf-8']);
    check('calendar: cacheable for 30 minutes', res.headers.get('cache-control'), 'public, max-age=1800');
    check('calendar: no KV operation of any kind', KV.ops, { get: 0, put: 0, delete: 0, list: 0 });
    check('calendar: one matchups and one projections fetch, no league and no rosters',
      [calls.matchups - before.matchups, calls.projections - before.projections, calls.league - before.league,
        calls.rosters - before.rosters], [1, 1, 0, 0]);
    ok('calendar: CRLF line endings only', body.endsWith('\r\n') && !/\r(?!\n)|(?<!\r)\n/.test(body));
    ok('calendar: no line over 75 octets', body.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
    const lines = body.replace(/\r\n /g, '').split('\r\n');
    const kickIcs = new Date(kick).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    ok('calendar: one event, both starters in its title, UID, DTSTAMP and a UTC start',
      lines.filter((l) => l === 'BEGIN:VEVENT').length === 1
      && lines.includes('SUMMARY:Kay Cee\\, Ruth Out (BUF @ KC)')
      && lines.includes(`UID:501-${LEAGUE}-1@gamezone-push`)
      && lines.some((l) => /^DTSTAMP:\d{8}T\d{6}Z$/.test(l))
      && lines.includes(`DTSTART:${kickIcs}`), lines.join(' | '));
    ok('calendar: the description says the lineup locks at kickoff, the alarm matches LOCK_LEAD_MIN',
      lines.some((l) => l.startsWith('DESCRIPTION:Lineup locks at kickoff.')) && lines.includes('TRIGGER:-PT60M'));
    const r45 = await (await get(`?league=${LEAGUE}&roster=1`, { ...env, LOCK_LEAD_MIN: '45' })).text();
    ok('calendar: the alarm follows LOCK_LEAD_MIN', r45.includes('TRIGGER:-PT45M'));
    const rOff = await (await get(`?league=${LEAGUE}&roster=1`, { ...env, LOCK_LEAD_MIN: 'off' })).text();
    ok('calendar: lock reminders off means no alarm', !rOff.includes('VALARM') && rOff.includes('BEGIN:VEVENT'));

    const bad = await get('?league=abc&roster=1');
    check('calendar: a bad league id is a 400', bad.status, 400);
    const none = await get(`?league=${LEAGUE}&roster=9`);
    check('calendar: a roster not in the league is a 404', none.status, 404);
    world.projFail = true;
    const down = await get(`?league=${LEAGUE}&roster=1`);
    check('calendar: projections down is a 502, never an empty calendar, and never cached',
      [down.status, down.headers.get('cache-control'), /BEGIN:VCALENDAR/.test(await down.text())], [502, 'no-store', false]);
    world.projFail = false;

    // Cloudflare's edge cache: the second request is served without a fetch,
    // whichever order the query string is in.
    const store = new Map();
    globalThis.caches = { default: {
      match: async (req) => store.get(req.url)?.clone(),
      put: async (req, r) => { store.set(req.url, r); },
    } };
    const waits = [];
    await worker.fetch(new Request(`https://w/calendar.ics?league=${LEAGUE}&roster=1`), env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    const c1 = { ...calls };
    const hit = await worker.fetch(new Request(`https://w/calendar.ics?roster=1&league=${LEAGUE}`), env, { waitUntil: () => {} });
    ok('calendar: a repeat is served from the edge cache with no upstream fetch',
      hit.status === 200 && calls.projections === c1.projections && calls.matchups === c1.matchups
      && (await hit.text()).includes('BEGIN:VEVENT'));
    delete globalThis.caches;
  }

  globalThis.fetch = prevFetch;
}

/* ------------------------------------ matchup swing: the real upstream */

// The Worker takes position, team and injury tag off Sleeper's projection
// rows instead of the 14.6 MB player dictionary. That is only safe while the
// rows carry them, so check the live endpoint for this week every run.
{
  const wk = mod.weekOf(sb);
  if (!wk) {
    ok('upstream: ESPN scoreboard names a week (offseason: nothing to check)', true);
  } else {
    const qs = new URLSearchParams({ season_type: wk.type });
    for (const pos of ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']) qs.append('position[]', pos);
    const list = await (await fetch(`https://api.sleeper.app/projections/nfl/${wk.season}/${wk.week}?${qs}`)).json();
    ok('upstream: Sleeper projects this week', Array.isArray(list) && list.length > 1000, `${list?.length} rows`);
    const teamed = list.filter((r) => r.team || r.player?.team);
    ok('upstream: every row with a team carries a position',
      teamed.length > 500 && teamed.every((r) => r.player?.position), `${teamed.length} rows with a team`);
    ok('upstream: rows carry an injury_status field',
      teamed.every((r) => r.player && 'injury_status' in r.player));
    // The lineup-lock reminder names players from these rows, and finds a
    // bye from the row's team being on no game - so a bye player must still
    // have a row with his team on it.
    ok('upstream: rows carry the player name',
      teamed.every((r) => r.player?.first_name && r.player?.last_name), 'a row with a team has no name');
    const wkGames = normalizeGames(await (await fetch(
      `${ESPN}/scoreboard?week=${wk.week}&seasontype=${{ regular: 2, post: 3 }[wk.type]}&dates=${wk.season}`)).json());
    const byeTeams = [...new Set(teamed.map((r) => r.team))].filter((t) => !wkGames.some((g) =>
      sw.sameTeam(g.home.abbr, t) || sw.sameTeam(g.away.abbr, t)));
    ok('upstream: a team on a bye still has rows for its players (offseason or no byes: vacuous)',
      byeTeams.every((t) => teamed.filter((r) => r.team === t && r.player?.position !== 'DEF').length > 5),
      `bye teams ${byeTeams.join(',')}`);
    ok('upstream: every defence not on a bye is projected by team abbreviation',
      teamed.filter((r) => r.player?.position === 'DEF').length >= 26,
      `${teamed.filter((r) => r.player?.position === 'DEF').length} DEF rows (byes excluded)`);
  }
}

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
