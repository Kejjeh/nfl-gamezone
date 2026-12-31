// Adds & drops: what the page hands the comparison (js/adds-ui.js), where the
// week in play, a week looked back at, a slow answer or a missing one could
// each make it compare the wrong weeks without saying so.
//
//   node tools/adds-ui-test.mjs        expect: 0 failed
//
// Offline: Sleeper is stubbed, and every player and team is made up.
import { state } from '../js/state.js';
import { slimRows } from '../js/projections.js';
import { result, flagged, render, renderStrip, onLoaded, moved } from '../js/adds-ui.js';

globalThis.localStorage = { getItem: () => null, setItem() { throw new Error('quota'); }, removeItem() {} };
const { warn } = console;
console.warn = () => {};

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
const has = (name, text, re) => eq(name, re.test(text) || text.slice(0, 400), true);

/* ---------- a four-team league whose final is week 17 ---------- */
// [id, position, team, week 16, week 17]
const P = [
  ['myWR', 'WR', 'KC', 15, 15], ['KC', 'DEF', 'KC', 8, 7], ['spare', 'WR', 'SEA', 9, 10],
  ['wrB', 'WR', 'DEN', 14, 14], ['DEN', 'DEF', 'DEN', 8, 6],
  ['wrC', 'WR', 'NYJ', 6, 6], ['NYJ', 'DEF', 'NYJ', 8, 5],
  ['wrD', 'WR', 'SEA', 3, 3], ['MIA', 'DEF', 'MIA', 2, 2],
  ['SEA', 'DEF', 'SEA', 5, 12], ['LV', 'DEF', 'LV', 6, 6],
];
const GAMES = { 16: [['KC', 'DEN'], ['SEA', 'NYJ'], ['MIA', 'LV']], 17: [['KC', 'MIA'], ['SEA', 'NYJ'], ['DEN', 'LV']] };
const league = (o = {}) => ({
  league_id: 'L', season: '2026', status: 'in_season', previous_league_id: null, scoring_settings: { pts: 1, rec: 1 },
  roster_positions: ['WR', 'DEF', 'BN'],
  settings: { playoff_week_start: 16, playoff_teams: 4, start_week: 1, last_scored_leg: 15, leg: 16, playoff_round_type: 0, playoff_seed_type: 0, league_average_match: 0, num_teams: 4, waiver_type: 2, waiver_budget: 100, ...o },
});
const lineups = { 1: ['myWR', 'KC'], 2: ['wrB', 'DEN'], 3: ['wrC', 'NYJ'], 4: ['wrD', 'MIA'] };
// Fifteen weeks of the same swing up and down, so the totals stay these.
const score = { 1: 100, 2: 90, 3: 95, 4: 60 };
const swing = (w) => (w % 3 - 1) * 15;
const rosters = [1, 2, 3, 4].map((id) => ({ roster_id: id, owner_id: `u${id}`, players: [...lineups[id], ...(id === 1 ? ['spare'] : [])], starters: lineups[id], reserve: null,
  metadata: { team_name: `<b>Team ${id}</b>` },
  settings: { ...{ 1: { wins: 15, losses: 0 }, 2: { wins: 0, losses: 15 }, 3: { wins: 15, losses: 0 }, 4: { wins: 0, losses: 15 } }[id], ties: 0, fpts: score[id] * 15, fpts_decimal: 0, waiver_budget_used: id } }));
// 1 beats 2 and 3 beats 4 every week; in week 16, 1 plays 4 and 3 plays 2.
const pairs = (w) => (w < 16 ? { 1: 1, 2: 1, 3: 2, 4: 2 } : { 1: 1, 4: 1, 3: 2, 2: 2 });
const matchups = (w) => [1, 2, 3, 4].map((id) => ({ roster_id: id, matchup_id: pairs(w)[id], points: w < 16 ? score[id] + swing(w) : 0, starters: lineups[id] }));
const bracket = [{ r: 1, m: 1, t1: 1, t2: 4, w: null, l: null }, { r: 1, m: 2, t1: 3, t2: 2, w: null, l: null },
  { r: 2, m: 3, p: 1, t1: null, t2: null, t1_from: { w: 1 }, t2_from: { w: 2 }, w: null, l: null }];
const projections = (w) => P.map(([id, position, team, a, b]) => {
  const g = GAMES[w].find((x) => x.includes(team));
  return { player_id: id, team, opponent: g.find((t) => t !== team), game_id: g.join(), stats: { rec: w === 16 ? a : b }, player: { first_name: 'The', last_name: id, position } };
});
const schedule = Object.entries(GAMES).flatMap(([w, l]) => l.map(([home, away]) => ({ week: Number(w), home, away })));

let asked = [], down = () => false, theLeague = league();
globalThis.fetch = async (url) => {
  const p = new URL(url).pathname;
  asked.push(p);
  if (down(p)) return new Response('down', { status: 503 });
  let m, body = null;
  if ((m = /^\/projections\/nfl\/2026\/(\d+)$/.exec(p))) body = projections(Number(m[1]));
  else if (p.startsWith('/schedule/')) body = schedule;
  else if ((m = /\/matchups\/(\d+)$/.exec(p))) body = matchups(Number(m[1]));
  else if (p.endsWith('/winners_bracket')) body = bracket;
  else if (p.endsWith('/rosters')) body = rosters;
  else if (/\/league\/[^/]+$/.test(p)) body = theLeague;
  return new Response(JSON.stringify(body), { status: 200 });
};
const game = (home, away, st = 'pre', o = {}) => [`${home}${away}`, { id: `${home}${away}`, home: { abbr: home }, away: { abbr: away }, state: st, date: '2026-12-27T18:00Z', ...o }];
const slate = (w, st = {}) => new Map(GAMES[w].map(([h, a]) => game(h, a, st[h])));
const settle = async () => {
  for (let i = 0; i < 40; i++) { const c = result(); if (c.ok && c.settled) return c; await new Promise((r) => setTimeout(r, 5)); }
  return result();
};
const page = () => { const el = { innerHTML: '', hidden: false }; return el; };
globalThis.document = { querySelector: () => null };

/* ---------- before anything is in ---------- */
eq('no league: it says so', result().ok, false);
eq('and flags nobody', flagged(), []);
Object.assign(state.sleeper, { leagueId: 'L', league: theLeague, rosters, rostersAt: 1, usersById: new Map(), myRosterId: 1, players: Object.fromEntries(P.map(([id, pos, t]) => [id, [`The ${id}`, pos, t]])) });
eq('no week yet: it waits', /Loading/.test(result().why), true);
state.season.nflWeek = 16; state.week = 16; state.games = slate(16);
state.projections = { key: 'regular:16', week: 16, rows: slimRows(projections(16)), at: 5, error: null };
result();
let c = result();
eq('the projections are asked for, and it says it is waiting', [c.ok, /Loading/.test(c.why)], [false, true]);

/* ---------- a semifinal week, before kickoff ---------- */
let told = 0;
const off = onLoaded(() => { told += 1; });
for (let i = 0; i < 40 && !result().ok; i++) await new Promise((r) => setTimeout(r, 5));
eq('the league’s schedule waits behind the season files', [result().ok, result().settled, flagged(), asked.some((p) => /matchups/.test(p))], [true, false, [], false]);
state.season.loaded = true;
c = await settle();
eq('both weeks left are compared', c.res.weeks, [16, 17]);
eq('and it asks to be drawn once they are in', told > 0, true);
eq('the final’s defence leads the list a week early', c.res.key[0].pid, 'SEA');
eq('the semifinal is against the team in the bracket', c.res.rivals.find((r) => r.id === 4).weeks.map((w) => [w.week, w.meet]), [[16, 1]]);
const mayMeet = c.res.rivals.filter((r) => r.weeks.some((w) => w.week === 17)).map((r) => r.id).sort();
eq('the final is against either side of the other one', mayMeet, [2, 3]);
eq('the badge gets the same players', flagged()[0], 'SEA');
eq('asked again with nothing new, it is the same answer', result() === c, true);

state.players.mode = 'adds';
let host = page();
render(host);
has('the page names the defence and the week', host.innerHTML, /The SEA[\s\S]*in week 17/);
has('and what is not known', host.innerHTML, /Bids and waivers/);
eq('a team name is text, never markup', /<b>Team/.test(host.innerHTML), false);
eq('nothing undefined on it', /undefined|NaN|\[object/.test(host.innerHTML), false);
renderStrip(host = page());
eq('the strip gives way to the view itself', host.hidden, true);
state.players.mode = 'table';
renderStrip(host = page());
has('and shows on the others', host.innerHTML, /The SEA/);

/* ---------- a game called off, a roster that moved ---------- */
state.games = new Map([...slate(16)].map(([id, g]) => [id, id === 'KCDEN' ? { ...g, calledOff: true } : g]));
c = await settle();
eq('a projection for a game called off is not counted', c.res.drops.find((d) => d.pid === 'myWR').points[0].out, true);
eq('and only that week', c.res.drops.find((d) => d.pid === 'myWR').points[1].pts, 15);
state.games = slate(16);
rosters[2].players.push('SEA'); state.sleeper.rostersAt = 2;
c = await settle();
eq('a player who has been claimed is no longer free', c.res.adds.some((a) => a.pid === 'SEA'), false);
rosters[2].players.pop(); state.sleeper.rostersAt = 3;

/* ---------- another team in the same league ---------- */
state.sleeper.myRosterId = 2;
c = result();
eq('connecting another team does not keep the first one’s opponents', c.ok && c.settled && c.res.rivals.some((r) => r.id === 4), false);
c = await settle();
eq('it gets its own', c.res.rivals.filter((r) => r.weeks.some((w) => w.week === 16)).map((r) => r.id), [3]);
state.sleeper.myRosterId = 1;
c = await settle();
eq('and back', c.res.rivals.filter((r) => r.weeks.some((w) => w.week === 16)).map((r) => r.id), [4]);

/* ---------- odds that cannot be read again ---------- */
const real = Date.now;
Date.now = () => real() + 2 * 3600000;
down = (p) => /winners_bracket/.test(p);
result();
for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 1));
c = await settle();
eq('a bracket that does not answer keeps the odds there were', c.res.rivals.filter((r) => r.weeks.some((w) => w.week === 17)).map((r) => r.id).sort(), [2, 3]);
eq('and says how old they are', c.oddsKept > 0, true);
down = () => false;
Date.now = real;

/* ---------- the final, under way ---------- */
theLeague = league({ last_scored_leg: 16, leg: 17 });
Object.assign(state.sleeper, { leagueId: 'L2', league: theLeague, rostersAt: 4 });
Object.assign(bracket[0], { w: 1, l: 4 }); Object.assign(bracket[1], { w: 3, l: 2 }); Object.assign(bracket[2], { t1: 1, t2: 3 });
state.season.nflWeek = 17; state.week = 17; state.games = slate(17, { DEN: 'post' });
state.projections = { key: 'regular:17', week: 17, rows: slimRows(projections(17)), at: 9, error: null };
state.sleeper.matchups = [1, 2, 3, 4].map((id) => ({ roster_id: id, matchup_id: id % 2, starters: lineups[id], points: 0 }));
state.sleeper.matchupsKey = 'L2:1:17'; state.sleeper.matchupsAt = 1;
c = await settle();
eq('after its first kickoff the last week is still compared', c.res.weeks, [17]);
eq('against the one team left', c.res.rivals.map((r) => [r.id, r.weeks[0].meet]), [[3, 1]]);
eq('a defence that has played is not offered', c.res.adds.some((a) => a.pid === 'LV'), false);
eq('one still to play is', c.res.key[0]?.pid, 'SEA');
eq('nothing has moved since it was drawn', moved(), false);
state.games = slate(17, { KC: 'in', DEN: 'post' });
eq('a kickoff is noticed', moved(), true);
state.sleeper.matchupsAt = 1.5;
c = await settle();
eq('a new copy of the same lineups is no news', moved(), false);
state.sleeper.matchups = state.sleeper.matchups.map((r) => (r.roster_id === 1 ? { ...r, starters: ['spare', 'KC'] } : r));
eq('a starter swapped in late is', moved(), true);
state.sleeper.matchups = state.sleeper.matchups.map((r) => ({ ...r, starters: lineups[r.roster_id] }));
c = await settle();
eq('once yours has kicked off, it only stops them', [c.res.adds.find((a) => a.pid === 'SEA').net, c.res.key[0]?.you, c.res.key[0]?.rivals.map((r) => r.id)], [[0], null, [3]]);
state.sleeper.matchupsKey = 'L2:1:16'; state.sleeper.matchupsAt = 2;
c = await settle();
eq('another week’s lineups are not used for it', [c.res.weeks, c.res.unread], [[], [17]]);
state.sleeper.matchupsKey = 'L2:1:17'; state.sleeper.matchupsAt = 3;
state.week = 16; state.weekOverride = 16; state.games = slate(16, { KC: 'post', SEA: 'post', MIA: 'post' });
state.projections = { key: 'regular:16', week: 16, rows: slimRows(projections(16)), at: 9, error: null };
c = result();
eq('looking back at an earlier week does not bring it back', [c.ok, c.ok ? c.res.weeks : c.why.slice(0, 13)], [false, 'The last week']);
state.week = 17; state.weekOverride = null; state.season.nflWeek = 18;
eq('and after the final there is nothing to weigh', result().why, 'The league’s season is over.');
state.sleeper.myRosterId = null;
state.games = slate(17);
eq('an account with no team is not redrawn at every kickoff', moved(), false);
state.sleeper.myRosterId = 1;
off();

/* ---------- the odds cannot be worked out ---------- */
theLeague = league({ playoff_week_start: 17, playoff_teams: 2, last_scored_leg: 0, leg: 16, start_week: 16 });
Object.assign(state.sleeper, { leagueId: 'L3', league: theLeague, rostersAt: 5, matchups: null, matchupsKey: null });
for (const r of rosters) Object.assign(r.settings, { wins: 0, losses: 0, fpts: 0 });
state.season.nflWeek = 16; state.week = 16; state.games = slate(16, {});
state.projections = { key: 'regular:16', week: 16, rows: slimRows(projections(16)), at: 11, error: null };
c = await settle();
eq('with no week played, Sleeper’s own schedule still says who is next', c.res.rivals.map((r) => [r.id, r.weeks.map((w) => w.week)]), [[4, [16]]]);
eq('and the weeks nobody can know are named', c.when.unknown, [17]);
state.players.mode = 'adds';
render(host = page());
has('in words', host.innerHTML, /Who you may face in week 17 is not known/);
eq('without reading out roster numbers', /roster 1, 2/.test(host.innerHTML), false);
has('and the list says so itself, not only the last section', host.innerHTML.split('Best free player by week')[0], /week 17 is not known/);

/* pairings that do not answer */
Object.assign(state.sleeper, { leagueId: 'L4', matchups: null, matchupsKey: null, rostersAt: 6 });
state.games = slate(16);
down = (p) => /matchups/.test(p);
result();
eq('while they are being asked, it is not settled', result().settled, false);
c = await settle();
eq('nobody to meet, and it knows that it does not know', [c.res.rivals, c.when.unknown], [[], [16, 17]]);
render(host = page());
const top = host.innerHTML.split('Best free player by week')[0];
eq('so it does not say nobody would gain', /none would give/.test(top), false);
has('it says the opponent is not known', top, /Who you may face in week 16 and 17 is not known|Who you may face in weeks 16 and 17 is not known/);
has('with the reason for each', host.innerHTML, /in week 16 is not known \(Sleeper HTTP 503/);
down = () => false;
const { now } = Date;
Date.now = () => now() + 6 * 60000;
c = await settle();
for (let i = 0; i < 40 && c.when.unknown.includes(16); i++) { await new Promise((r) => setTimeout(r, 5)); c = result(); }
eq('and asks again within minutes, not an hour', c.when.unknown, [17]);
Date.now = now;

/* the first week under way: the lineup is the header's, not the hour-old pairings' */
state.sleeper.matchups = matchups(16).map((r) => (r.roster_id === 1 ? { ...r, starters: ['spare', 'KC'] } : r));
state.sleeper.matchupsKey = 'L4:1:16'; state.sleeper.matchupsAt = 7;
state.games = slate(16, { SEA: 'in' });
c = await settle();
eq('a starter who has kicked off holds the slot he was moved to', c.res.base, [8, 22]);

/* one week of a whole season does not answer */
Object.assign(state.sleeper, { leagueId: 'L5', league: league({ playoff_week_start: 17, playoff_teams: 2, last_scored_leg: 13, leg: 14, start_week: 14 }), rostersAt: 7 });
theLeague = state.sleeper.league;
state.season.nflWeek = 14; state.week = 14; state.games = new Map();
state.projections = { key: null, week: null, rows: null, at: 0, error: null };
GAMES[14] = GAMES[15] = GAMES[16];
down = (p) => /matchups\/15$/.test(p);
c = await settle();
eq('the others are known', c.when.unknown, [15, 17]);
let drawn = 0, clock = now();
const off2 = onLoaded(() => { drawn += 1; });
Date.now = () => clock;
result();
await new Promise((r) => setTimeout(r, 20));
drawn = 0; asked = [];
for (let m = 0; m < 60; m++) { clock += 60000; result(); await new Promise((r) => setTimeout(r, 1)); }
await new Promise((r) => setTimeout(r, 20));
const again = asked.filter((p) => /matchups/.test(p));
eq('in an hour it asks for that week a few times, not for the season every minute', [again.length < 40, again.filter((p) => /15$/.test(p)).length < 12], [true, true]);
console.log(`  (an hour with one week down: ${again.length} pairings read, ${drawn} redraws)`);
off2();
Date.now = now;

console.warn = warn;
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
