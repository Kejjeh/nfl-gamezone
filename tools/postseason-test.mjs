// The NFL postseason is not a fantasy week. ESPN's scoreboard numbers its
// rounds from 1 again (season type 3), and Sleeper's /matchups/<n> counts the
// fantasy league's weeks, so "week 1" there is September.
//
// The bug this pins (found 2026-12-25 by driving the Worker on stubs): on
// wild-card weekend the Worker read the league's week-1 matchup as the current
// one, sent a lineup-lock reminder about September's starters before every
// kickoff window, took them for the swing alert, and put them in the calendar.
//
// Offline: ESPN, Sleeper and the push service are stubbed, and the VAPID key
// is made here and thrown away.
//
//   node tools/postseason-test.mjs                  # worker/src/
//   GZ_WORKER=bundle node tools/postseason-test.mjs # worker/dist/ bundle
const mod = await import(process.env.GZ_WORKER === 'bundle'
  ? '../worker/dist/gamezone-push.bundle.js' : '../worker/src/index.js');
const { tick, weekOf } = mod;
const worker = mod.default;

let passed = 0, failed = 0;
const check = (name, got, want = true) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

const board = (type, number) => ({ season: { year: 2026, type }, week: { number } });
check('weekOf: a regular-season week', weekOf(board(2, 17)), { week: 17, season: 2026, type: 'regular' });
check('weekOf: the postseason is no fantasy week', weekOf(board(3, 1)), null);
check('weekOf: nor is the preseason', weekOf(board(1, 1)), null);

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const secrets = {
  VAPID_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
  VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  VAPID_SUBJECT: 'mailto:test@example.com',
  SIGNUP_CODE: 'a-test-sign-up-code',
};
const LEAGUE = '123456789012345678';
const ENDPOINT = 'https://fake.push.test/1';
// 40 minutes before a Saturday 1:00 PM ET kickoff: inside the reminder's lead,
// off every recap and gridiron-alert slot.
const KICK = Date.parse('2027-01-16T18:00:00Z');
const AT = KICK - 38 * 60000;

// Your starters: a KC back (KC plays) and a CLE receiver (Cleveland does not).
const row = (id, pos, team) => ({ player_id: id, team, opponent: 'BUF', game_id: 'g',
  player: { position: pos, first_name: 'A', last_name: id, team, injury_status: null }, stats: { rush_yd: 80 } });

async function run({ type, week, live = false }) {
  const m = new Map();
  const ops = { get: 0, put: 0 };
  const calls = [];
  const pushes = [];
  const env = { ...secrets, GZ: {
    get: async (k) => { ops.get += 1; return m.get(k) ?? null; },
    put: async (k, v) => { ops.put += 1; m.set(k, v); },
    delete: async (k) => m.delete(k), list: async () => ({ keys: [], list_complete: true }),
  } };
  const ev = (id, home, away, state, date) => ({ id, date: new Date(date).toISOString(),
    status: { period: 3, displayClock: '7:30', type: { state } },
    competitions: [{ competitors: [
      { homeAway: 'home', team: { abbreviation: home }, score: '7' },
      { homeAway: 'away', team: { abbreviation: away }, score: '3' }] }] });
  globalThis.fetch = async (url) => {
    const u = String(url?.url || url);
    if (u.includes('/scoreboard')) {
      return Response.json({ ...board(type, week), events: [
        ev('401', 'KC', 'BUF', 'pre', KICK),
        ...(live ? [ev('402', 'DAL', 'NYG', 'in', AT - 3600e3)] : [])] });
    }
    if (u.includes('/summary')) return Response.json({ boxscore: { players: [] } });
    if (u.startsWith('https://fake.push.test/')) { pushes.push(u); return new Response('', { status: 201 }); }
    calls.push(u);
    if (u.includes('/matchups/')) return Response.json([
      { roster_id: 1, matchup_id: 1, starters: ['1001', '1002'], points: 10 },
      { roster_id: 2, matchup_id: 1, starters: ['1003'], points: 10 }]);
    if (u.endsWith('/rosters')) return Response.json([{ roster_id: 1, players: ['1001', '1002'] }, { roster_id: 2, players: ['1003'] }]);
    if (u.includes('/projections/')) return Response.json([row('1001', 'RB', 'KC'), row('1002', 'WR', 'CLE'), row('1003', 'RB', 'KC')]);
    if (u.endsWith(`/league/${LEAGUE}`)) return Response.json({ scoring_settings: { rush_yd: 0.1 }, roster_positions: ['RB', 'WR'], settings: {} });
    throw new Error(`unexpected fetch ${u}`);
  };
  const post = async (path, body) => (await worker.fetch(new Request(`https://w${path}`,
    { method: 'POST', body: JSON.stringify(body) }), env)).json();
  await post('/subscribe', { code: 'a-test-sign-up-code', subscription: { endpoint: ENDPOINT }, bets: [], matchup: { leagueId: LEAGUE, rosterId: 1 } });
  ops.get = 0; ops.put = 0;
  const out = await tick(env, AT);
  const cost = { ...ops };
  const pending = pushes.length ? await post('/pending', { endpoint: ENDPOINT }) : null;
  return { env, out, cost, calls, pushes, pending, post };
}
const sleeper = (r) => r.calls.filter((u) => u.includes('api.sleeper.app')).length;

// The control: the same board in the regular season does warn.
{
  const r = await run({ type: 2, week: 17 });
  check('regular season: the reminder goes', [r.pushes.length, /1002/.test(r.pending?.body || '')], [1, true]);
}
{
  const r = await run({ type: 3, week: 1 });
  check('postseason: no reminder about week 1', r.pushes.length, 0);
  check('postseason: Sleeper is not asked for week 1', sleeper(r), 0);
  check('postseason: with nothing live, the tick costs no KV', [r.out.skipped, r.cost], ['no live games', { get: 0, put: 0 }]);
  const health = await (await worker.fetch(new Request('https://w/health'), r.env)).json();
  check('postseason: /health shows no failed check', health.lock.last, null);

  const test = await r.post('/test', { endpoint: ENDPOINT });
  check('postseason: the test alert says there is no fantasy week',
    [test.matchup.reason, test.lineup.text, sleeper(r)],
    ['no regular-season week on the scoreboard', 'check skipped, no regular-season week on the scoreboard.', 0]);

  const res = await worker.fetch(new Request(`https://w/calendar.ics?league=${LEAGUE}&roster=1`), r.env);
  const ics = await res.text();
  check('postseason: the calendar is valid and has no week-1 starters',
    [res.status, ics.includes('BEGIN:VEVENT'), ics.includes('No regular-season week on the scoreboard'), sleeper(r)], [200, false, true, 0]);
}
{
  const r = await run({ type: 3, week: 1, live: true });
  check('postseason, a game live: no swing reading on week 1',
    [r.out.swings, sleeper(r), r.pushes.length], [[{ skipped: 'no regular-season week on the scoreboard' }], 0, 0]);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
