// Our projections mixed with Sleeper's (js/mix.js, js/mix-ui.js) and where the
// page uses them (js/matchup.js, js/streamers-ui.js).
//
//   node tools/mix-test.mjs        expect: 0 failed
//
// Offline: a made-up league, a made-up file, fetch stubbed.
import { readFileSync } from 'node:fs';
import { state } from '../js/state.js';
import { SEASON } from '../js/config.js';
import * as sleeper from '../js/sleeper.js';
import * as wp from '../js/winprob.js';
import * as mix from '../js/mix.js';
import * as mixUi from '../js/mix-ui.js';
import { forecast } from '../js/matchup.js';
import { render as renderStreamers } from '../js/streamers-ui.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed += 1; return; }
  failed += 1; console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
const throws = (name, fn, re) => { try { fn(); } catch (e) { eq(name, re.test(e.message), true); return; } eq(name, 'did not throw', 'throws'); };

const RULES = { rush_yd: 1, rec: 0 };           // a point is a rushing yard here
const NOW = Date.now();
const file = (over = {}) => ({ schema: mix.SCHEMA, season: 2027, week: 5, built: new Date(NOW - 3600000).toISOString(), rules: RULES, weather: 'usual',
  outs: ['90'], started: [], missing: [], count: {}, players: { 2: ['RB', 10], 5: ['RB', 6], 4: ['K', 9], 21: ['RB', 4], 24: ['K', 12], KC: ['DEF', 8], 1: ['QB', 20] }, ...over });

/* ------------------------------------------------ reading the file */
const f = mix.readFeed(file());
eq('reads the players', [f.players.size, f.players.get('2')], [7, { pos: 'RB', pts: 10 }]);
for (const [name, over, re] of [['schema', { schema: 'x/2' }, /schema/], ['week', { week: '5' }, /week/], ['built', { built: 'soon' }, /build time/], ['players list', { players: [] }, /players/],
  ['no players', { players: {} }, /players/], ['row not a number', { players: { 2: ['RB', null] } }, /bad row/], ['row out of range', { players: { 2: ['RB', 900] } }, /bad row/], ['unknown position', { players: { 2: ['LB', 4] } }, /bad row/], ['outs', { outs: null }, /out/]]) throws(`refuses: ${name}`, () => mix.readFeed(file(over)), re);
throws('refuses: not an object', () => mix.readFeed(null), /object/);

/* --------------------------------------------- when it can be used */
const ctx = { season: 2027, week: 5, scoring: RULES, nowMs: NOW };
eq('usable', mix.whyNot(f, ctx), null);
eq('another week', /week 5 of 2027/.test(mix.whyNot(f, { ...ctx, week: 6 })), true);
eq('another season', /week 5 of 2027/.test(mix.whyNot(f, { ...ctx, season: 2028 })), true);
eq('35 hours is fine', mix.whyNot(f, { ...ctx, nowMs: f.builtMs + 35 * 3600000 }), null);
eq('too old', mix.whyNot(f, { ...ctx, nowMs: f.builtMs + 37 * 3600000 }), 'our projections are 2 days old');
eq('other scoring', mix.whyNot(f, { ...ctx, scoring: { ...RULES, rush_yd: 0.1 } }), 'your league scores rush_yd differently from our projections');
eq('a rule we do not know', mix.ruleGap(RULES, { ...RULES, bonus_rec_te: 0.5 }), 'bonus_rec_te');
eq('a zero we do not know', mix.ruleGap(RULES, { ...RULES, fum: 0 }), null);
eq('returns are left out on purpose', mix.ruleGap(RULES, { ...RULES, st_td: 6, fum_rec_td: 6, st_ff: 1, st_fum_rec: 1 }), null);
eq('no file yet', mix.whyNot(null, ctx), 'our projections are loading');
eq('file failed', mix.whyNot(null, { ...ctx, err: 'HTTP 500' }), 'our projections could not be loaded');
eq('no league rules', /scoring rules/.test(mix.whyNot(f, { ...ctx, scoring: null })), true);

/* ------------------------------------------------------- the numbers */
const one = (feed, pid, pos, sleeper) => { const x = mix.mixed(feed, { pid, pos, sleeper }); return [Math.round(x.pts * 1000) / 1000, x.ours]; };
eq('running back: half and half', one(f, '2', 'RB', 6), [8, true]);
eq('kicker: ours alone', one(f, '4', 'K', 7), [9, true]);
eq('quarterback: 80%', one(f, '1', 'QB', 15), [19, true]);
eq('defense: 80%', one(f, 'KC', 'DEF', 3), [7, true]);
eq('not in the file: Sleeper', one(f, '6', 'WR', 9), [9, false]);
eq('another position in the file: Sleeper', one(f, '2', 'WR', 6), [6, false]);
eq('a position left out: Sleeper', one(mix.readFeed(file({ missing: ['RB'] })), '2', 'RB', 6), [6, false]);
eq('shares as tested', mix.SHARE, { QB: 0.8, RB: 0.5, WR: 0.5, TE: 0.8, K: 1, DEF: 0.8 });

/* ----------------------------------------------- the page around it */
const LATER = '2099-12-21T01:20:00Z';
const game = (id, away, home, st) => [id, { id, state: st, date: st === 'pre' ? LATER : '2020-12-20T18:00:00Z', period: st === 'pre' ? 0 : 2, clock: '10:00', home: { abbr: home, score: 14 }, away: { abbr: away, score: 10 } }];
const PEOPLE = { 1: ['Quarterback', 'QB', 'PHI', 15], 2: ['Our Back', 'RB', 'KC', 6], 5: ['Their Back', 'RB', 'SEA', 7], 4: ['My Kicker', 'K', 'DEN', 8], 21: ['Free Back', 'RB', 'DEN', 14], 24: ['Free Kicker', 'K', 'LAR', 7], 11: ['Other Quarterback', 'QB', 'BUF', 18], 12: ['Other Back', 'RB', 'DAL', 10], 13: ['Other Kicker', 'K', 'BUF', 9] };
const MATCHUPS = [{ roster_id: 1, matchup_id: 1, points: 0, players: ['1', '5', '2', '4'], starters: ['1', '5', '4'], players_points: {} }, { roster_id: 2, matchup_id: 1, points: 0, players: ['11', '12', '13'], starters: ['11', '12', '13'], players_points: {} }];
const league = async () => {
  state.games = new Map([game('g1', 'DAL', 'PHI', 'pre'), game('g2', 'NYJ', 'BUF', 'pre'), game('g3', 'DEN', 'KC', 'pre'), game('g4', 'LAR', 'SEA', 'pre')]);
  Object.assign(state, { week: 5, sleeperWeek: 5, seasonType: 2, view: 'players' });
  Object.assign(state.sleeper, { leagueId: 'x', error: null, usersById: new Map(), league: { name: 'Made up', scoring_settings: RULES, settings: {}, roster_positions: ['QB', 'RB', 'K', 'BN'] }, myRosterId: 1,
    players: Object.fromEntries(Object.entries(PEOPLE).map(([id, [n, p, t]]) => [id, [n, p, t]])),
    rosters: [{ roster_id: 1, players: ['1', '5', '2', '4'], starters: [], reserve: [], taxi: [] }, { roster_id: 2, players: ['11', '12', '13'] }] });
  state.projections.week = 5; state.projections.error = null; state.projections.at = Date.now();
  state.projections.rows = new Map(Object.entries(PEOPLE).map(([id, [name, pos, team, pts]]) => [id, { stats: { rush_yd: pts }, injury: null, pos, name, team, opp: 'XXX', gameId: 'g' }]));
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(MATCHUPS));
  await sleeper.refreshMatchups(5);
  globalThis.fetch = real;
};
await league();
eq('the season before: nothing is fetched', [SEASON < mix.FIRST_SEASON, mixUi.available(), mixUi.ensure(), mixUi.current(RULES)], [SEASON < 2027, SEASON >= 2027, null, null]);
const plain = forecast();
eq('the season before: Sleeper’s lineup and no word about ours', [plain.best.changes.length, plain.mixLine], [0, '']);

state.mix.season = 2027;
const served = { body: file(), ok: true };
let asked = 0;
globalThis.fetch = async (url) => { asked += 1; if (!String(url).startsWith(mix.FEED_URL)) throw new Error(`unexpected ${url}`); return { ok: served.ok, status: served.ok ? 200 : 500, json: async () => served.body }; };
await mixUi.ensure();
eq('fetched once, then kept', [asked, mixUi.ensure()], [1, null]);
const fc = forecast();
eq('best lineup: our back over the one Sleeper likes', fc.best.changes.map((c) => [c.pid, c.replaces]), [['2', '5']]);
eq('best lineup: gain is in mixed points', [fc.best.current, fc.best.best], [19 + 6.5 + 9, 19 + 8 + 9]);
eq('start/sit agrees', [fc.ss.swaps[0].pid, fc.ss.swaps[0].delta > 0], ['2', true]);
eq('the win odds do not move', [fc.result.p, fc.mine.starters.map((s) => s.proj)], [plain.result.p, [15, 7, 8]]);
// Over their back (7 by Sleeper, 6.5 mixed) ours is worth 8 - 6.5 more, so he counts as 8.5 there.
const as = (pts) => wp.pWin({ ...fc.mine, starters: fc.mine.starters.map((s, i) => (i === 1 ? { ...s, pid: '2', proj: pts } : s)) }, fc.theirs).p;
eq('start/sit starts from the header’s chance', [fc.ss.base, plain.ss.base], [plain.result.p, plain.result.p]);
eq('and adds only what the mix says separates the two', Math.abs(fc.ss.swaps[0].p - as(8.5)) < 1e-12, true);
const flat = (s, pts) => [{ ...fc.mine.starters[1], ...s, pid: '5', proj: pts }];
const alone = (cur, mixedCur) => mix.mixSwaps({ mine: { now: 0, starters: cur }, mixedMine: { starters: mixedCur }, theirs: fc.theirs, slots: ['RB'], mixedBench: [{ ...fc.mine.starters[1], pid: '2', proj: 8 }], startSit: (a) => ({ base: 0, error: null, swaps: a.bench.map((b) => ({ pid: b.pid, delta: b.proj })) }) }).swaps.map((s) => s.delta);
eq('for a starter who is out, has no game or no projection he counts in full', [{ out: true }, { noGame: true }, { projected: false }].map((s) => alone(flat(s, 7), flat(s, 7))[0]), [8, 8, 8]);
eq('labels that do not line up are still refused', mix.mixSwaps({ mine: fc.mine, mixedMine: fc.mine, theirs: fc.theirs, slots: ['QB'], mixedBench: [], startSit: wp.startSit }).error, '1 lineup slots for 3 starters');
eq('it says so', /our models mixed with Sleeper’s .*made 1 hour ago/.test(fc.mixLine), true);

const dom = () => { const el = { innerHTML: '', textContent: '' }; return el; };
const streamed = () => { const host = dom(), meta = dom(); globalThis.document = { querySelector: (q) => (q === '#pl-meta' ? meta : null) };
  Object.assign(state.players, { mode: 'stream', pos: 'all', q: '' }); renderStreamers(host); return { rows: [...host.innerHTML.matchAll(/pl-c-name">([^<]+)<\/td>\s*<td>\w+<\/td>\s*<td class="pl-c-num">([\d.]+)/g)].map((m) => [m[1], m[2]]), meta: meta.textContent }; };
let st = streamed();
eq('Streamers: mixed and ranked by gain', st.rows, [['Free Kicker', '12.0'], ['Free Back', '9.0']]);
eq('Streamers: says what it is', /our projections and Sleeper's under/.test(st.meta), true);

const kept = [{ started: true }, { out: true }, { noGame: true }, { projected: false }].map((s) => mixUi.current(RULES).side({ starters: [{ pid: '2', pos: 'RB', proj: 6, projected: true, ...s }] }).starters[0].proj);
eq('started, out, no game, no projection: left as Sleeper has them', kept, [6, 6, 6, 6]);
state.seasonType = 3; eq('the NFL playoffs: off', mixUi.current(RULES), null); state.seasonType = 2;
for (let i = 0; i < 60; i += 1) state.projections.rows.set(`9${100 + i}`, { stats: { rush_yd: i === 0 ? 3 : 5 }, injury: null, pos: 'RB', name: `Extra ${100 + i}`, team: 'DEN', opp: 'XXX', gameId: 'g' });
state.mix.feed.players.set('9100', { pos: 'RB', pts: 40 });
eq('Streamers: one only the mix likes is not cut off first', [streamed().rows.length, streamed().rows[0]], [40, ['Extra 100', '21.5']]);
eq('Streamers: says where the numbers come from', /our models mixed with Sleeper’s/.test(streamed().meta), true);
state.mix.feed = mix.readFeed(file()); await league();

state.settings.mix = false;
st = streamed();
eq('switched off: Sleeper’s own', [st.rows, forecast().best.changes.length, forecast().mixLine], [[['Free Back', '14.0'], ['Free Kicker', '7.0']], 0, '']);
state.settings.mix = true;

await league();

served.ok = false; state.mix.at = 0; const quiet = console.warn; console.warn = () => {};
await mixUi.ensure();
eq('a failed refresh keeps the last good file', forecast().best.changes.length, 1);
state.mix.feed = null;
eq('no file at all: Sleeper alone, and why', [forecast().best.changes.length, forecast().mixLine], [0, 'Projections: Sleeper’s alone, because our projections could not be loaded.']);
served.ok = true; served.body = file({ players: { 2: ['RB', 'ten'] } }); state.mix.at = 0;
await mixUi.ensure(); console.warn = quiet;
eq('a malformed file is not used', [state.mix.feed, /could not be loaded/.test(forecast().mixLine)], [null, true]);
state.mix.feed = mix.readFeed(file({ week: 4 })); state.mix.error = null;
eq('last week’s file: Sleeper alone', [forecast().best.changes.length, /week 4 of 2027/.test(forecast().mixLine)], [0, true]);

const g = state.games.get('g3'); state.mix.feed = mix.readFeed(file()); g.state = 'in';
eq('a player who has kicked off is left as he is', mixUi.current(RULES).side({ starters: [{ pid: '2', pos: 'RB', proj: 6, started: true, projected: true }] }).starters[0].proj, 6);

/* wiring that needs a browser, read from the source */
const src = (p) => readFileSync(new URL(`../js/${p}`, import.meta.url), 'utf8');
eq('the start/sit box prints the line; a file that lands redraws both views', [/if \(fc\.mixLine\) parts\.push\(/.test(src('matchup.js')), /mix\.ensure\(\)\?\.then\(\(\) => \{ matchup\.render\(\); players\.render\(\); \}\)/.test(src('main.js'))], [true, true]);
eq('nothing before season 2027', mix.FIRST_SEASON, 2027);

/* the settings row is there, hidden until the season comes */
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
eq('settings row', [/id="mix-row" hidden/.test(html), /data-setting="mix"/.test(html)], [true, true]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
