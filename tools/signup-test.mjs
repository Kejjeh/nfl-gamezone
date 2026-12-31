// Who may sign a device up for alerts: the Worker's /subscribe and /health,
// and the page's side of it (js/push.js enable()). Offline: fake KV, fake
// browser, no push is sent.
//
//   node tools/signup-test.mjs                    # worker/src/
//   GZ_WORKER=bundle node tools/signup-test.mjs   # worker/dist/
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const worker = (await import(process.env.GZ_WORKER === 'bundle'
  ? '../worker/dist/gamezone-push.bundle.js' : '../worker/src/index.js')).default;

let passed = 0;
const failures = [];
const check = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) passed += 1;
  else failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const CODE = 'plum-otter-canyon-41';
const makeEnv = (over = {}) => {
  const m = new Map();
  const GZ = {
    puts: 0,
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => { GZ.puts += 1; m.set(k, v); },
    delete: async (k) => { m.delete(k); },
    list: async () => ({ keys: [], list_complete: true }),
  };
  m.set('subs:all', '{}');
  return { GZ, m, SIGNUP_CODE: CODE, ...over };
};
const post = (env, path, body) => worker.fetch(new Request(`https://w${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), env);
const signUp = async (env, endpoint, extra = {}) =>
  (await post(env, '/subscribe', { subscription: { endpoint }, bets: [], ...extra })).status;
const count = (env) => Object.keys(JSON.parse(env.m.get('subs:all'))).length;
const wholeHealth = async (env) => (await worker.fetch(new Request('https://w/health'), env)).json();
const health = async (env) => (await wholeHealth(env)).signups;
const A = 'https://fake.push.test/a';
const B = 'https://fake.push.test/b';

{
  const env = makeEnv();
  for (const [name, extra] of [
    ['no code', {}], ['an empty code', { code: '' }], ['a wrong code', { code: `${CODE}x` }],
    ['a wrong code of the same length', { code: `${CODE.slice(0, -1)}2` }],
    ['the code in another case', { code: CODE.toUpperCase() }], ['a code that is not text', { code: [CODE] }],
  ]) check(`a new device with ${name} is refused`, await signUp(env, A, extra), 403);
  check('a refused sign-up stores nothing', [count(env), env.GZ.puts], [0, 0]);
  check('health: a code is set, nobody signed up', await health(env), { code: true, devices: 0 });

  check('a new device with the code signs up', await signUp(env, A, { code: ` ${CODE} ` }), 200);
  check('health: one device', await health(env), { code: true, devices: 1 });
  check('health: the code is not listed as missing', (await wholeHealth(env)).missing.some((m) => m.startsWith('SIGNUP')), false);
  check('health never shows the code', JSON.stringify(await health(env)).includes(CODE), false);
  check('the code is not stored', env.m.get('subs:all').includes(CODE), false);

  check('a known device renews without the code', await signUp(env, A), 200);
  check('a second device still needs it', await signUp(env, B), 403);
  await post(env, '/unsubscribe', { endpoint: A });
  check('after switching off, coming back needs the code', await signUp(env, A), 403);
  const before = env.GZ.puts;
  check('switching off a device never seen is accepted', (await post(env, '/unsubscribe', { endpoint: B })).status, 200);
  check('and costs no write', env.GZ.puts - before, 0);
}
for (const [name, bad] of [['no code set', undefined], ['a blank one', '   '], ['one under 12 characters', 'short']]) {
  const env = makeEnv({ SIGNUP_CODE: bad });
  check(`${name}: nobody new can sign up`, await signUp(env, A, { code: bad ?? '' }), 403);
  check(`${name}: health says so`, [(await health(env)).code,
    (await wholeHealth(env)).missing.includes('SIGNUP_CODE (12 characters or more)')], [false, true]);
}
{
  // Devices signed up before the code existed keep working, code or not.
  const env = makeEnv();
  await signUp(env, A, { code: CODE });
  delete env.SIGNUP_CODE;
  check('no code set: a known device still syncs its bets', (await post(env, '/bets', { endpoint: A, bets: [] })).status, 200);
  check('no code set: a known device still renews', await signUp(env, A), 200);
}

/* ---------------------------------------------------------- the page */

const store = new Map();
let browserSub = null;
let sent = [];
let env = makeEnv();
const makeSub = () => ({
  endpoint: A, toJSON: () => ({ endpoint: A }), unsubscribe: async () => { browserSub = null; return true; },
});
const reg = { pushManager: {
  getSubscription: async () => browserSub,
  subscribe: async () => { browserSub ??= makeSub(); return browserSub; },
} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  userAgent: 'test', platform: 'test', maxTouchPoints: 0,
  serviceWorker: { register: async () => reg, getRegistration: async () => reg, ready: Promise.resolve(reg), addEventListener() {} },
} });
globalThis.window = { matchMedia: () => ({ matches: false }), navigator, PushManager: class {} };
globalThis.location = { href: 'https://site.test/', origin: 'https://site.test' };
globalThis.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
};
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('push-config.json')) return Response.json({ api: 'https://w', vapidPublicKey: 'BAAA' });
  sent.push([new URL(url).pathname, JSON.parse(init.body)]);
  return worker.fetch(new Request(url, init), env);
};
const push = await import('../js/push.js');
const fails = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

check('page: no code says one is needed', await fails(() => push.enable()), 'New devices need the sign-up code.');
check('page: a refused device does not read as on', [browserSub, (await push.status()).subscribed], [null, false]);
check('page: a wrong code says so', await fails(() => push.enable('not-the-code-at-all')), 'That sign-up code is not right.');
check('page: a wrong code is not kept', (await push.status()).hasCode, false);
check('page: the right code signs up', await fails(() => push.enable(CODE)), null);
check('page: on, and the code is kept', [(await push.status()).subscribed, (await push.status()).hasCode], [true, true]);
await push.disable();
check('page: off again', (await push.status()).subscribed, false);
sent = [];
check('page: on again without typing it', await fails(() => push.enable()), null);
check('page: the kept code was sent', sent.find(([p]) => p === '/subscribe')?.[1].code, CODE);
{
  // Renewing a known device whose saved code is stale must not switch it off.
  store.clear();
  check('page: a known device renews without a code', await fails(() => push.enable()), null);
  env = makeEnv();
  check('page: refused while already on in this browser', await fails(() => push.enable()), 'New devices need the sign-up code.');
  check('page: a subscription it did not create is left alone', browserSub !== null, true);
}

console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  ${f}`);
process.exit(failures.length ? 1 : 0);
