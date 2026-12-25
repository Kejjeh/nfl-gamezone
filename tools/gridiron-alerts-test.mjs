// gridiron's alerts on web push: the pure half (worker/src/gridiron-alerts.js)
// and the Worker's /gridiron-alerts route and look, offline. GitHub, ESPN and
// the push service are stubbed; the VAPID key is generated and thrown away.
// The comment bodies follow gridiron's alerts.comment_body() as of
// Kejjeh/gridiron b234e8b, with made-up names.
//
//   node tools/gridiron-alerts-test.mjs                  # worker/src/
//   GZ_WORKER=bundle node tools/gridiron-alerts-test.mjs # worker/dist/ bundle
import {
  alertsConfig, alertsSlot, pickIssue, newComments, alertTitles, alertCount, alertMessage,
  nextMark, issuesRequest, commentsRequest, ALERT_BOT, ALERTS_EVERY_MIN,
} from '../worker/src/gridiron-alerts.js';

const BUNDLE = process.env.GZ_WORKER === 'bundle';
const mod = await import(BUNDLE ? '../worker/dist/gamezone-push.bundle.js' : '../worker/src/index.js');
const worker = mod.default;
const { tick } = mod;

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};
const at = (iso) => Date.parse(iso);

/* ------------------------------------------------------------ fixtures */
const body = (alerts, keys) => [
  `**${alerts.length} new** (board built 2026-12-12 15:00 UTC).`, '',
  ...alerts.flatMap(([t, ...lines]) => [`- **${t}**`, ...lines.map((l) => `  - ${l}`)]), '',
  'Research, never a move: nothing is claimed or dropped for you. [Run](https://github.com/x/y/actions/runs/1)',
  `<!-- gridiron-alert-keys: ${keys} -->`,
].join('\n');
const comment = (id, created, text, who = ALERT_BOT) => ({
  id, created_at: created, updated_at: created, body: text, user: { login: who },
});
const ONE = body([['Role at risk: Ann Back (RB, KC)', 'Next back: Bo Cuff — FREE AGENT', 'Drop to check: Cy Bench']], 'risk:1:w14');
const TWO = body([
  ['Workload collapse: Dee Wide (WR, NYJ)', 'snap share 31% after 74%'],
  ['Trending free agent: Eve Kick (K, DEN) &lt;!-- not a marker', 'top 10 adds in 24 h; @​someone'],
], 'collapse:2:w14 trending:3:w14');
const BASELINE = '**Alerts are live.** Nothing to report at the first run; from now on each new alert is its own comment.\n<!-- gridiron-alert-keys:  -->';

/* ---------------------------------------------------------- pure half */
check('config: unset is off', alertsConfig({}).off === true);
check('config: "off" is off', alertsConfig({ GRIDIRON_ALERTS: 'off' }).off === true);
check('config: owner/repo', alertsConfig({ GRIDIRON_ALERTS: 'Kejjeh/gridiron' }).cfg?.repo === 'gridiron');
check('config: junk is refused, never guessed', /owner\/repo/.test(alertsConfig({ GRIDIRON_ALERTS: 'gridiron' }).invalid || ''));
check('config: token is optional', alertsConfig({ GRIDIRON_ALERTS: 'a/b' }).cfg.token === ''
  && alertsConfig({ GRIDIRON_ALERTS: 'a/b', GRIDIRON_TOKEN: 't' }).cfg.token === 't');

check(`slot: every ${ALERTS_EVERY_MIN} min at :02`, alertsSlot(at('2026-12-12T15:02:00Z')) && alertsSlot(at('2026-12-12T15:57:00Z')));
check('slot: not :00, :15, :30 or :05', ![0, 15, 30, 5].some((m) => alertsSlot(at(`2026-12-12T15:${String(m).padStart(2, '0')}:00Z`))));

const cfg = alertsConfig({ GRIDIRON_ALERTS: 'Kejjeh/gridiron', GRIDIRON_TOKEN: 'secret' }).cfg;
const ir = issuesRequest(cfg);
check('issues request: open, by the bot, with the token', ir.url.includes('creator=github-actions%5Bbot%5D')
  && ir.url.includes('state=open') && ir.init.headers.authorization === 'Bearer secret');
check('issues request: anonymous when asked', !issuesRequest(cfg, '').init.headers.authorization);
const cr = commentsRequest(cfg, 37, '2026-12-12T15:00:00.000Z', 2);
check('comments request: since and page', cr.url.includes('/issues/37/comments?') && cr.url.includes('since=2026-12-12T15%3A00%3A00.000Z') && cr.url.includes('page=2'));

const issue = (n, title, who = ALERT_BOT, pr = false) => ({ number: n, title, user: { login: who }, ...(pr ? { pull_request: {} } : {}) });
check('pickIssue: the bot\'s issue with the exact title', pickIssue([issue(5, 'Gridiron alerts', 'someone'), issue(6, 'Gridiron alerts (old)'), issue(37, 'Gridiron alerts')]) === 37);
check('pickIssue: never a pull request', pickIssue([issue(9, 'Gridiron alerts', ALERT_BOT, true)]) === null);
check('pickIssue: none is null', pickIssue([]) === null);
let threw = false; try { pickIssue({}); } catch (e) { threw = true; }
check('pickIssue: a non-list throws', threw);

const mark = { issue: 37, lastId: 100, floorAt: '2026-12-12T15:00:00Z', since: '2026-12-12T15:00:00Z' };
const rows = [
  comment(100, '2026-12-12T15:00:00Z', ONE),                      // already pushed
  comment(105, '2026-12-12T15:06:00Z', TWO),
  comment(103, '2026-12-12T15:04:00Z', ONE),
  comment(104, '2026-12-12T15:05:00Z', ONE, 'stranger'),           // anyone can comment
  comment(106, '2026-12-12T15:07:00Z', 'no marker here'),
];
const fresh = newComments(rows, mark);
check('newComments: the bot\'s marked comments past the mark, oldest first', fresh.map((c) => c.id).join() === '103,105', fresh.map((c) => c.id).join());
check('newComments: an edited old comment is dropped on its id', newComments([{ ...rows[0], updated_at: '2026-12-12T16:00:00Z' }], mark).length === 0);
check('newComments: before a baseline floor is dropped',
  newComments([comment(101, '2026-12-12T14:59:00Z', ONE)], { lastId: 0, floorAt: '2026-12-12T15:00:00Z' }).length === 0);

check('titles: top-level bullets only', alertTitles(TWO).join(' | ') === 'Workload collapse: Dee Wide (WR, NYJ) | Trending free agent: Eve Kick (K, DEN) <!-- not a marker');
check('titles: the zero-width break is removed', !alertTitles(TWO).join('').includes('​'));
check('count: read from the head', alertCount(TWO) === 2 && alertCount(BASELINE) === null);

const NOW = at('2026-12-12T15:07:00Z');
const m1 = alertMessage([comment(103, '2026-12-12T15:04:00Z', ONE)], NOW);
check('one alert: its title is the push title', m1.title === 'gridiron: Role at risk: Ann Back (RB, KC)', m1.title);
check('one alert: says research, links the page', /never a move/.test(m1.body) && m1.url === './' && m1.tag === 'gridiron-alerts');
check('one alert, on time: no lateness', !/posted/.test(m1.body));
const m2 = alertMessage(fresh, NOW);
check('several: counted, every title listed', m2.title === 'gridiron: 3 new alerts' && m2.body.includes('Role at risk') && m2.body.includes('Workload collapse'), JSON.stringify(m2));
const capped = body([['A one']], 'k').replace('**1 new**', '**45 new**');
check('a capped comment names the rest', /and 44 more on the Alerts issue/.test(alertMessage([comment(1, '2026-12-12T15:06:00Z', capped)], NOW).body));
check('late: says how late', /\(posted 3 h ago\)/.test(alertMessage([comment(1, '2026-12-12T12:00:00Z', ONE)], NOW).body));
check('the baseline comment names no alert: no push', alertMessage([comment(1, '2026-12-12T15:06:00Z', BASELINE)], NOW) === null);
check('message stays short', m2.title.length <= 120 && m2.body.length <= 300);

const nm = nextMark(mark, 37, fresh, NOW);
check('nextMark: newest id, since its creation', nm.lastId === 105 && nm.since === '2026-12-12T15:06:00Z' && nm.floorAt === mark.floorAt);
check('nextMark: nothing new keeps the mark', JSON.stringify(nextMark(mark, 37, [], NOW)) === JSON.stringify({ ...mark }));
const first = nextMark(null, 37, [], NOW);
check('nextMark: first look is a baseline at now', first.lastId === 0 && first.since === new Date(NOW).toISOString());
const moved = nextMark(nm, 41, [], NOW);
check('nextMark: a new ledger issue starts where the old one stopped', moved.issue === 41 && moved.lastId === 0 && moved.floorAt === nm.since);

/* -------------------------------------------------------------- Worker */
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

let ledger = [];
let githubDown = false;
let tokenRefused = false;
const calls = [];
const pushes = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url?.url || url);
  calls.push({ u, auth: init?.headers?.authorization || '' });
  if (u.includes('/scoreboard')) return new Response(JSON.stringify({ events: [] }));
  if (u.startsWith('https://fake.push.test/')) { pushes.push(u); return new Response('', { status: 201 }); }
  if (u.startsWith('https://api.github.com/repos/Kejjeh/gridiron/')) {
    if (githubDown) return new Response('down', { status: 502 });
    if (tokenRefused && init?.headers?.authorization) return new Response('no', { status: 403 });
    if (u.includes('/issues?')) return new Response(JSON.stringify([issue(37, 'Gridiron alerts')]));
    if (u.includes('/issues/37/comments?')) {
      const q = new URL(u).searchParams;
      const since = Date.parse(q.get('since'));
      const page = Number(q.get('page'));
      const all = ledger.filter((c) => Date.parse(c.updated_at) >= since);
      return new Response(JSON.stringify(all.slice((page - 1) * 100, page * 100)));
    }
  }
  throw new Error(`unexpected fetch ${u}`);
};
const post = (env, path, b) => worker.fetch(new Request(`https://w${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
}), env);
const subs = (KV) => JSON.parse(KV.m.get('subs:all') || '{}');
const only = (KV) => Object.values(subs(KV))[0];
const markOf = (KV) => JSON.parse(KV.m.get('gridiron-alerts:mark') || 'null');
const gh = () => calls.filter((c) => c.u.includes('api.github.com'));

// Saturday 12 December 2026: no recap slot, no gridiron build slot (the
// dispatch is off here), no games on the stubbed scoreboard.
{
  const KV = makeKV();
  const env = { GZ: KV, ...secrets, GRIDIRON_ALERTS: 'Kejjeh/gridiron', GRIDIRON_TOKEN: 'secret' };
  const ENDPOINT = 'https://fake.push.test/gz-1';
  ledger = [comment(90, '2026-12-11T20:00:00Z', ONE)];   // history before the Worker ever looked

  await post(env, '/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: ENDPOINT, keys: {} }, bets: [] });
  check('subscribe: gridiron alerts off by default', only(KV).gridironAlerts?.on === false);

  KV.ops.get = 0; KV.ops.put = 0; calls.length = 0;
  let out = await tick(env, at('2026-12-12T15:01:00Z'));
  check('not a look minute: no KV, no GitHub', out.skipped === 'no live games' && KV.ops.get === 0 && gh().length === 0, JSON.stringify(KV.ops));

  out = await tick(env, at('2026-12-12T15:02:00Z'));
  check('first look is a baseline: the history is not pushed', pushes.length === 0 && out.alerts?.outcome === 'baseline', JSON.stringify(out));
  check('baseline: mark set at now', markOf(KV)?.since === '2026-12-12T15:02:00.000Z' && markOf(KV).issue === 37, JSON.stringify(markOf(KV)));
  check('the token is sent', gh().every((c) => c.auth === 'Bearer secret'));

  ledger.push(comment(110, '2026-12-12T15:04:00Z', ONE));
  await tick(env, at('2026-12-12T15:07:00Z'));
  check('opted out: nothing pushed', pushes.length === 0);
  check('opted out: the mark still moves (no backlog later)', markOf(KV).lastId === 110, JSON.stringify(markOf(KV)));

  check('/gridiron-alerts refuses a non-boolean', (await post(env, '/gridiron-alerts', { endpoint: ENDPOINT, on: 1 })).status === 400);
  check('/gridiron-alerts refuses an unknown device', (await post(env, '/gridiron-alerts', { endpoint: 'https://fake.push.test/nobody', on: true })).status === 404);
  check('/gridiron-alerts turns it on', (await post(env, '/gridiron-alerts', { endpoint: ENDPOINT, on: true })).status === 200 && only(KV).gridironAlerts.on === true);

  KV.ops.put = 0;
  out = await tick(env, at('2026-12-12T15:12:00Z'));
  check('nothing new: no push, no write', pushes.length === 0 && KV.ops.put === 0, JSON.stringify({ ops: KV.ops, a: out }));

  ledger.push(comment(111, '2026-12-12T15:13:00Z', TWO), comment(112, '2026-12-12T15:14:00Z', ONE, 'stranger'));
  out = await tick(env, at('2026-12-12T15:17:00Z'));
  check('a new comment: one push', pushes.length === 1, JSON.stringify(out.alerts));
  const pend = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
  check('the pending message is the alert', pend.title === 'gridiron: 2 new alerts' && pend.body.includes('Workload collapse') && pend.url === './', JSON.stringify(pend));
  check('a stranger\'s comment is never pushed', !pend.body.includes('Role at risk'));
  check('mark at the bot\'s newest comment', markOf(KV).lastId === 111);

  await tick(env, at('2026-12-12T15:22:00Z'));
  check('the same comment is never pushed twice', pushes.length === 1);

  // GitHub down: nothing moves, one write for the failure, then the backlog goes.
  githubDown = true;
  ledger.push(comment(120, '2026-12-12T15:23:00Z', ONE));
  KV.ops.put = 0;
  out = await tick(env, at('2026-12-12T15:27:00Z'));
  check('GitHub down: nothing pushed', pushes.length === 1 && out.alerts?.outcome === 'failed', JSON.stringify(out.alerts));
  check('GitHub down: mark kept, failure recorded once', markOf(KV).lastId === 111 && /502/.test(markOf(KV).lastError) && KV.ops.put === 1);
  await tick(env, at('2026-12-12T15:32:00Z'));
  check('a long outage costs one write, not one a look', KV.ops.put === 1, JSON.stringify(KV.ops));
  githubDown = false;
  out = await tick(env, at('2026-12-12T16:37:00Z'));
  check('after the outage the missed alert goes', pushes.length === 2 && markOf(KV).lastId === 120 && markOf(KV).lastError === null);
  const late = await (await post(env, '/pending', { endpoint: ENDPOINT })).json();
  check('and says how late', /posted 74 min ago/.test(late.body), late.body);

  // A token GitHub refuses for reading falls back to an anonymous read.
  tokenRefused = true;
  ledger.push(comment(130, '2026-12-12T16:40:00Z', ONE));
  calls.length = 0;
  await tick(env, at('2026-12-12T16:42:00Z'));
  check('token refused: read anonymously', pushes.length === 3 && gh().some((c) => !c.auth), JSON.stringify(gh()));
  tokenRefused = false;

  await post(env, '/gridiron-alerts', { endpoint: ENDPOINT, on: false });
  ledger.push(comment(140, '2026-12-12T16:45:00Z', ONE));
  await tick(env, at('2026-12-12T16:47:00Z'));
  check('switched off: nothing', pushes.length === 3);

  const health = await (await worker.fetch(new Request('https://w/health'), env)).json();
  check('/health names the ledger and the mark', health.gridironAlerts?.on === true && health.gridironAlerts.repo === 'Kejjeh/gridiron'
    && health.gridironAlerts.mark?.lastId === 140 && health.gridironAlerts.token === true, JSON.stringify(health.gridironAlerts));
  check('/health never shows the token', !JSON.stringify(health).includes('secret'));
}

// Off: no GitHub call ever.
{
  const KV = makeKV();
  const env = { GZ: KV, ...secrets };
  calls.length = 0;
  await post(env, '/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: 'https://fake.push.test/gz-2', keys: {} }, bets: [], gridironAlerts: true });
  check('subscribe can opt in at once', only(KV).gridironAlerts.on === true);
  await tick(env, at('2026-12-12T15:02:00Z'));
  check('GRIDIRON_ALERTS unset: no GitHub call', gh().length === 0);
  const health = await (await worker.fetch(new Request('https://w/health'), env)).json();
  check('/health says off', health.gridironAlerts?.on === false);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
