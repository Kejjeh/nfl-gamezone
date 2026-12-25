// The weekly recap push: the shared week logic (js/recapweek.js) and the
// Worker's /recap route and recap tick, offline. Sleeper, ESPN and the push
// service are stubbed; the VAPID key is generated here and thrown away.
//
//   node tools/recapweek-test.mjs                  # worker/src/
//   GZ_WORKER=bundle node tools/recapweek-test.mjs # worker/dist/ bundle
import {
  bookedWeek, recapSlot, recapDue, recapMessage, recapLink, RECAP_EVERY_MIN,
} from '../js/recapweek.js';

const BUNDLE = process.env.GZ_WORKER === 'bundle';
const mod = await import(BUNDLE ? '../worker/dist/gamezone-push.bundle.js' : '../worker/src/index.js');
const worker = mod.default;
const { tick } = mod;

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

/* --------------------------------------------------------- week logic */
check('bookedWeek reads last_scored_leg', bookedWeek({ settings: { last_scored_leg: 13 } }) === 13);
check('bookedWeek: none booked is 0', bookedWeek({ settings: {} }) === 0 && bookedWeek(null) === 0);
check('bookedWeek: junk is 0', bookedWeek({ settings: { last_scored_leg: 'x' } }) === 0);

// December: Eastern is UTC-5.
const at = (iso) => Date.parse(iso);
check('slot: Tuesday 09:00 ET', recapSlot(at('2026-12-08T14:00:00Z')));
check('slot: Tuesday 09:30 ET', recapSlot(at('2026-12-08T14:30:00Z')));
check('not a slot: Tuesday 09:07 ET', !recapSlot(at('2026-12-08T14:07:00Z')));
check('slot: Wednesday 23:30 ET (Thursday in UTC)', recapSlot(at('2026-12-10T04:30:00Z')));
check('not a slot: Monday 23:30 ET (Tuesday in UTC)', !recapSlot(at('2026-12-08T04:30:00Z')));
check('slot: Tuesday 00:00 ET', recapSlot(at('2026-12-08T05:00:00Z')));
check('not a slot: Thursday 00:00 ET', !recapSlot(at('2026-12-10T05:00:00Z')));
check('not a slot: Sunday', !recapSlot(at('2026-12-06T18:00:00Z')));
check('slot every 30 minutes', RECAP_EVERY_MIN === 30);
// September: Eastern is UTC-4, and Tuesday 00:00 ET is 04:00 UTC.
check('slot: Tuesday 00:00 EDT', recapSlot(at('2026-09-15T04:00:00Z')));
check('not a slot: Monday 23:30 EDT', !recapSlot(at('2026-09-15T03:30:00Z')));
check('not a slot: bad date', !recapSlot(NaN));

check('due: booked week not yet sent', recapDue({ on: true, booked: 13, sent: 12 }) === 13);
check('due: first week for a new device', recapDue({ on: true, booked: 13, sent: null }) === 13);
check('not due: already sent', recapDue({ on: true, booked: 13, sent: 13 }) === null);
check('not due: opted out', recapDue({ on: false, booked: 13, sent: 12 }) === null);
check('not due: nothing booked', recapDue({ on: true, booked: 0, sent: null }) === null);
check('not due: an older booked week (league switched)', recapDue({ on: true, booked: 11, sent: 13 }) === null);
check('link opens that week', recapLink(13) === './?recap=13');

const names = { 1: 'Mine', 2: 'Rivals', 3: 'Third', 4: 'Fourth', 5: 'Byeteam' };
const mu = (rid, mid, points) => ({ roster_id: rid, matchup_id: mid, points });
{
  const m = recapMessage({ week: 13, myRosterId: 1, names,
    matchups: [mu(1, 1, 120.4), mu(2, 1, 98.2), mu(3, 2, 151.3), mu(4, 2, 90), mu(5, null, 160)] });
  check('message: a win', m.body.startsWith('You beat Rivals 120.40-98.20.'), m.body);
  check('message: top score among teams in a game, not the bye', m.body.includes('Top score: Third, 151.30.'), m.body);
  check('message: title, tag and link', m.title === 'Week 13 recap' && m.tag === 'gz-recap-13' && m.url === './?recap=13');
}
{
  const m = recapMessage({ week: 9, myRosterId: 1, names, matchups: [mu(1, 1, 90), mu(2, 1, 99.99)] });
  check('message: a loss', m.body.startsWith('You lost to Rivals 90.00-99.99.'), m.body);
}
{
  const m = recapMessage({ week: 9, myRosterId: 1, names, matchups: [mu(1, 1, 100), mu(2, 1, 100.004), mu(3, 2, 100), mu(4, 2, 1)] });
  check('message: a tie in whole cents', m.body.startsWith('You tied Rivals'), m.body);
  check('message: a tied top score names everyone', m.body.includes('Top score: Mine and Rivals and Third, 100.00.'), m.body);
}
{
  const m = recapMessage({ week: 15, myRosterId: 5, names, matchups: [mu(5, null, 160), mu(1, 1, 100), mu(2, 1, 90)] });
  check('message: my bye week', m.body.startsWith('You scored 160.00 on a bye week.'), m.body);
}
{
  const m = recapMessage({ week: 9, myRosterId: 1, names, matchups: [mu(1, 1, null), mu(2, 1, 90)] });
  check('message: my score missing never names a winner', m.body.startsWith('Your score is not in yet.'), m.body);
  const n = recapMessage({ week: 9, myRosterId: 1, names, matchups: [mu(1, 1, 80), mu(2, 1, undefined)] });
  check('message: their score missing never names a winner', n.body.startsWith('You scored 80.00.'), n.body);
  const u = recapMessage({ week: 9, myRosterId: 7, names: {}, matchups: [mu(7, 1, 80), mu(8, 1, 70)] });
  check('message: an unnamed roster reads Roster N', u.body.includes('Roster 8'), u.body);
}

/* ------------------------------------------------------------- Worker */
const makeKV = () => {
  const m = new Map();
  const ops = { get: 0, put: 0 };
  return {
    m, ops,
    async get(k) { ops.get += 1; return m.has(k) ? m.get(k) : null; },
    async put(k, v) { ops.put += 1; m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    async list() { return { keys: [], list_complete: true }; },
  };
};
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const secrets = {
  VAPID_PUBLIC_KEY: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)),
  VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  VAPID_SUBJECT: 'mailto:test@example.com',
  SIGNUP_CODE: 'a-test-sign-up-code',
};
const LEAGUE = '123456789012345678';
let booked = 13;
let sleeperDown = false;
const calls = [];
const pushes = [];
globalThis.fetch = async (url) => {
  const u = String(url?.url || url);
  calls.push(u);
  if (u.includes('/scoreboard')) return new Response(JSON.stringify({ events: [] }));
  if (u.startsWith('https://fake.push.test/')) { pushes.push(u); return new Response('', { status: 201 }); }
  if (u.includes('api.sleeper.app')) {
    if (sleeperDown) return new Response('down', { status: 503 });
    if (u.endsWith(`/league/${LEAGUE}`)) return new Response(JSON.stringify({ settings: { last_scored_leg: booked } }));
    if (u.includes('/matchups/')) {
      const w = Number(u.split('/').pop());
      return new Response(JSON.stringify([mu(1, 1, 100 + w), mu(2, 1, 90)]));
    }
    if (u.endsWith('/rosters')) return new Response(JSON.stringify([{ roster_id: 1, owner_id: 'u1' }, { roster_id: 2, owner_id: 'u2' }]));
    if (u.endsWith('/users')) return new Response(JSON.stringify([{ user_id: 'u2', display_name: 'rival', metadata: { team_name: 'Rivals' } }]));
  }
  throw new Error(`unexpected fetch ${u}`);
};
const post = (env, path, body) => worker.fetch(new Request(`https://w${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), env);
const subs = (KV) => JSON.parse(KV.m.get('subs:all') || '{}');
const only = (KV) => Object.values(subs(KV))[0];

const TUE = at('2026-12-08T14:00:00Z');     // a slot
const TUE_OFF = at('2026-12-08T14:07:00Z'); // not a slot
const WED = at('2026-12-09T14:00:00Z');
{
  const KV = makeKV();
  const env = { GZ: KV, ...secrets };
  const ENDPOINT = 'https://fake.push.test/recap-1';
  await post(env, '/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: ENDPOINT, keys: {} }, bets: [],
    matchup: { leagueId: LEAGUE, rosterId: 1 } });
  check('subscribe: recap is off by default', only(KV).recap?.on === false);

  calls.length = 0;
  let out = await tick(env, TUE);
  check('opted out: a slot tick fetches nothing from Sleeper', !calls.some((u) => u.includes('sleeper')), calls.join(' '));
  check('opted out: no push', pushes.length === 0);

  const bad = await post(env, '/recap', { endpoint: ENDPOINT, on: 'yes' });
  check('/recap refuses a non-boolean', bad.status === 400);
  const unknown = await post(env, '/recap', { endpoint: 'https://fake.push.test/nobody', on: true });
  check('/recap refuses an unknown device', unknown.status === 404);
  const on = await post(env, '/recap', { endpoint: ENDPOINT, on: true });
  check('/recap turns it on', on.status === 200 && only(KV).recap.on === true);

  KV.ops.get = 0; KV.ops.put = 0; calls.length = 0;
  out = await tick(env, TUE_OFF);
  check('not a slot: the tick skips before KV', out.skipped === 'no live games' && KV.ops.get === 0, JSON.stringify(KV.ops));

  out = await tick(env, TUE);
  check('slot: one push', pushes.length === 1, JSON.stringify(out.recap));
  check('slot: marked sent for the booked week', only(KV).recap.sent === 13);
  const pend = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
  check('the pending message is the recap', pend.title === 'Week 13 recap' && pend.url === './?recap=13'
    && pend.body.startsWith('You beat Rivals 113.00-90.00.'), JSON.stringify(pend));

  calls.length = 0;
  await tick(env, at('2026-12-08T14:30:00Z'));
  check('same week again: no second push', pushes.length === 1);
  check('same week again: only the league is fetched', calls.filter((u) => u.includes('sleeper')).length === 1, calls.join(' '));

  booked = 14;
  sleeperDown = true;
  out = await tick(env, WED);
  check('Sleeper down: nothing pushed', pushes.length === 1);
  check('Sleeper down: nothing marked', only(KV).recap.sent === 13);
  sleeperDown = false;
  await tick(env, at('2026-12-09T14:30:00Z'));
  check('next slot after an outage: the new week goes', pushes.length === 2 && only(KV).recap.sent === 14);

  booked = 15;
  await post(env, '/recap', { endpoint: ENDPOINT, on: false });
  await tick(env, at('2026-12-15T15:00:00Z'));
  check('switched off: nothing', pushes.length === 2);
  await post(env, '/recap', { endpoint: ENDPOINT, on: true });
  check('switching back on keeps the last week sent', only(KV).recap.sent === 14);

  await post(env, '/matchup', { endpoint: ENDPOINT, matchup: { leagueId: '999999999999999999', rosterId: 1 } });
  check('a new league forgets the last week sent', only(KV).recap.sent === null && only(KV).recap.on === true);

  const health = await (await worker.fetch(new Request('https://w/health'), env)).json();
  check('/health names the recap schedule', health.recap?.everyMin === 30 && health.recap?.days?.join() === 'Tue,Wed');
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
