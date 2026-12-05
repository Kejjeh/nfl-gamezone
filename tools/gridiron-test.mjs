// gridiron's build trigger (worker/src/gridiron.js): offline, deterministic.
//
// Times are written in UTC with their Eastern wall-clock time beside them,
// worked out by hand: December is EST (UTC-5), September is EDT (UTC-4), so
// the daylight-saving switch is covered by the Intl path, not by a fixed
// offset in the code.
import {
  gridironConfig, gridironDue, etParts, dispatchRequest, dispatchOutcome,
} from '../worker/src/gridiron.js';

let passed = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failures.push(`${name}${detail ? ` :: ${detail}` : ''}`);
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const T = (iso) => Date.parse(iso);
const SPEC = 'Kejjeh/gridiron/dashboard-artifact.yml@main';
const TOKEN = 'github_pat_TEST_NOT_A_REAL_TOKEN';

/* -------------------------------------------------------------- config */

{
  const g = gridironConfig({ GRIDIRON_DISPATCH: SPEC, GRIDIRON_TOKEN: TOKEN });
  eq('config: parsed', g.cfg && [g.cfg.owner, g.cfg.repo, g.cfg.workflow, g.cfg.ref],
    ['Kejjeh', 'gridiron', 'dashboard-artifact.yml', 'main']);
  eq('config: off', gridironConfig({ GRIDIRON_DISPATCH: 'off', GRIDIRON_TOKEN: TOKEN }), { off: true });
  const noTok = gridironConfig({ GRIDIRON_DISPATCH: SPEC });
  ok('config: no token is invalid, not on', !noTok.cfg && /GRIDIRON_TOKEN not set/.test(noTok.invalid), noTok.invalid);
  for (const bad of ['', 'Kejjeh/gridiron', 'Kejjeh/gridiron/dashboard-artifact.yml', 'Kejjeh/gridiron/x.txt@main', 'a b/c/d.yml@main']) {
    const r = gridironConfig({ GRIDIRON_DISPATCH: bad, GRIDIRON_TOKEN: TOKEN });
    ok(`config: refuses ${JSON.stringify(bad)}`, !r.cfg && !r.off && /GRIDIRON_DISPATCH/.test(r.invalid || ''), JSON.stringify(r));
  }
  ok('config: unset var is invalid', !!gridironConfig({ GRIDIRON_TOKEN: TOKEN }).invalid);
  ok('config: the reason never carries the token',
    !JSON.stringify(gridironConfig({ GRIDIRON_DISPATCH: 'bad', GRIDIRON_TOKEN: TOKEN })).includes(TOKEN));
}

/* --------------------------------------------------------------- clock */

eq('et: Wed 03:20 EST', etParts(T('2026-12-09T08:20:00Z')), { day: 'Wed', hh: '03', mm: '20' });
eq('et: Sun 11:30 EDT', etParts(T('2026-09-13T15:30:00Z')), { day: 'Sun', hh: '11', mm: '30' });
eq('et: midnight is 00, not 24', etParts(T('2026-12-10T05:00:00Z')), { day: 'Thu', hh: '00', mm: '00' });
eq('et: bad date', etParts(NaN), null);

/* ---------------------------------------------------------- fixed slots */

eq('slot: Wed 03:20 waivers', gridironDue(T('2026-12-09T08:20:00Z'), []), 'waivers');
eq('slot: Wed 03:21 nothing', gridironDue(T('2026-12-09T08:21:00Z'), []), null);
eq('slot: Wed 03:20 seconds in still fires', gridironDue(T('2026-12-09T08:20:42Z'), []), 'waivers');
eq('slot: Fri 16:30 designations', gridironDue(T('2026-12-11T21:30:00Z'), []), 'injury designations');
eq('slot: Sun 11:30 inactives', gridironDue(T('2026-12-13T16:30:00Z'), []), 'inactives');
eq('slot: Sun 11:30 in EDT', gridironDue(T('2026-09-13T15:30:00Z'), []), 'inactives');
eq('slot: Sun 11:30 UTC is not 11:30 ET', gridironDue(T('2026-12-13T11:30:00Z'), []), null);
eq('slot: Thu 03:20 nothing', gridironDue(T('2026-12-10T08:20:00Z'), []), null);
eq('slot: fires with no scoreboard', gridironDue(T('2026-12-09T08:20:00Z'), null), 'waivers');

/* ------------------------------------------------------------ game day */

const game = (iso, state = 'pre') => ({ id: iso, date: iso, state });
const sunday = [game('2026-12-13T18:00:00Z'), game('2026-12-13T21:25:00Z'), game('2026-12-14T01:20:00Z')];

eq('gameday: live game on the quarter-hour', gridironDue(T('2026-12-13T19:15:00Z'), [game('2026-12-13T18:00:00Z', 'in')]), 'game day');
eq('gameday: live game off the quarter-hour', gridironDue(T('2026-12-13T19:16:00Z'), [game('2026-12-13T18:00:00Z', 'in')]), null);
eq('gameday: 90 min before kickoff', gridironDue(T('2026-12-13T16:30:00Z'), sunday), 'inactives');
eq('gameday: 75 min before kickoff', gridironDue(T('2026-12-13T16:45:00Z'), sunday), 'game day');
eq('gameday: 105 min before kickoff is too early', gridironDue(T('2026-12-13T16:15:00Z'), sunday), null);
eq('gameday: a game marked pre past kickoff still counts', gridironDue(T('2026-12-13T18:30:00Z'), sunday), 'game day');
eq('gameday: 4.5 h after the last kickoff', gridironDue(T('2026-12-14T05:45:00Z'), sunday), 'game day');
eq('gameday: 4.75 h after the last kickoff stops', gridironDue(T('2026-12-14T06:00:00Z'), sunday), null);
eq('gameday: a final game 2 h ago still counts', gridironDue(T('2026-12-13T20:00:00Z'), [game('2026-12-13T18:00:00Z', 'post')]), 'game day');
eq('gameday: Tuesday with the week\'s finals on the board', gridironDue(T('2026-12-15T15:00:00Z'), sunday), null);
eq('gameday: no scoreboard, no game-day build', gridironDue(T('2026-12-13T19:15:00Z'), null), null);
eq('gameday: a game with no date is skipped', gridironDue(T('2026-12-13T19:15:00Z'), [{ state: 'pre', date: null }]), null);
eq('gameday: never on gridiron\'s own cron minutes',
  [7, 22, 37, 52].map((m) => gridironDue(T(`2026-12-13T19:${String(m).padStart(2, '0')}:00Z`), [game('2026-12-13T18:00:00Z', 'in')])),
  [null, null, null, null]);

{
  // A whole Sunday at one-minute ticks: builds only on quarter-hours, from
  // 11:30 ET to 4.5 h after the night kickoff.
  const hits = [];
  for (let t = T('2026-12-13T05:00:00Z'); t < T('2026-12-14T08:00:00Z'); t += 60000) {
    if (gridironDue(t, sunday)) hits.push(t);
  }
  eq('gameday: first build of the day', new Date(hits[0]).toISOString(), '2026-12-13T16:30:00.000Z');
  eq('gameday: last build of the day', new Date(hits.at(-1)).toISOString(), '2026-12-14T05:45:00.000Z');
  eq('gameday: builds that day', hits.length, 54);
  ok('gameday: every build on a quarter-hour', hits.every((t) => new Date(t).getUTCMinutes() % 15 === 0));
}

/* ------------------------------------------------------------- request */

{
  const { cfg } = gridironConfig({ GRIDIRON_DISPATCH: SPEC, GRIDIRON_TOKEN: TOKEN });
  const { url, init } = dispatchRequest(cfg);
  eq('request: url', url, 'https://api.github.com/repos/Kejjeh/gridiron/actions/workflows/dashboard-artifact.yml/dispatches');
  eq('request: method', init.method, 'POST');
  eq('request: body is the ref only', JSON.parse(init.body), { ref: 'main' });
  eq('request: bearer token', init.headers.authorization, `Bearer ${TOKEN}`);
  ok('request: has a user-agent', !!init.headers['user-agent']);
  eq('request: api version', init.headers['x-github-api-version'], '2022-11-28');
  ok('request: token only in the authorization header', !url.includes(TOKEN) && !init.body.includes(TOKEN));
}

/* ------------------------------------------------------------- outcome */

eq('outcome: 204 sent', dispatchOutcome(204), { outcome: 'sent' });
eq('outcome: 200 sent', dispatchOutcome(200, '{"workflow_run_id":1}'), { outcome: 'sent' });
eq('outcome: 401 named', dispatchOutcome(401, '{"message":"Bad credentials"}').detail,
  'HTTP 401 (token rejected or expired): {"message":"Bad credentials"}');
ok('outcome: 403 names the scope', /Actions write/.test(dispatchOutcome(403).detail));
ok('outcome: 404 names visibility', /not visible/.test(dispatchOutcome(404).detail));
ok('outcome: 422 names the trigger', /workflow_dispatch/.test(dispatchOutcome(422).detail));
eq('outcome: 500 plain', dispatchOutcome(500, 'oops\n  later'), { outcome: 'failed', detail: 'HTTP 500: oops later' });
ok('outcome: long text cut', dispatchOutcome(502, 'x'.repeat(1000)).detail.length < 260);

/* -------------------------------------------------------------- report */

for (const f of failures) console.log(`  FAIL  ${f}`);
console.log(`${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
