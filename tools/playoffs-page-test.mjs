// The page during the NFL playoffs. ESPN starts counting again there: the wild
// card round is week 1 of season type 3. Read as fantasy week 1, the page showed
// September's matchup as live and kept January's numbers under September's keys.
//
//   node tools/playoffs-page-test.mjs        expect: 61 passed, 0 failed
//
// Offline: the real page boots on a stubbed document, ESPN and Sleeper. Each
// opening is its own process, because the page keeps its state in its modules.
// ESPN's playoff board has not been seen yet for this season: the one here has
// the shape its regular board has, with season.type 3 and week.number 1.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const opening = process.argv[2];
if (!opening) {
  let passed = 0, failed = 0;
  for (const name of ['live', 'round', 'week17', 'regular', 'noseason', 'preseason', 'turns']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], { encoding: 'utf8', timeout: 60000 });
    const m = /(\d+) passed, (\d+) failed\s*$/.exec(r.stdout || '');
    process.stdout.write((r.stdout || '').replace(/\d+ passed, \d+ failed\s*$/, ''));
    if (!m) { failed++; console.log(`FAIL ${name} did not finish\n${r.stderr}`); continue; }
    passed += Number(m[1]); failed += Number(m[2]);
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

let passed = 0, failed = 0;
const eq = (name, got, want = true) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log(`FAIL ${opening}: ${name}\n  got  ${g}\n  want ${w}`);
};

/* ------------------------------------------------ a document, by id */

const nodes = new Map(), heard = [];
const node = (key) => {
  if (!nodes.has(key)) {
    nodes.set(key, new Proxy({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, value: '',
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, innerHTML: '', textContent: '', children: [], childNodes: [] }, {
      get(t, k) {
        if (k in t) return t[k];
        if (k === 'querySelector' || k === 'closest') return () => null;
        if (k === 'querySelectorAll') return () => [];
        if (k === 'getBoundingClientRect') return () => ({ top: 0, left: 0, width: 0, height: 0 });
        if (k === 'addEventListener') return (type, fn) => heard.push({ key, type, fn });
        if (typeof k === 'symbol' || /^(parent|first|last|next|previous|offset|scroll(Top|Height)|client|hidden|disabled|isConnected)/.test(k)) return undefined;
        return () => {};
      },
    }));
  }
  return nodes.get(key);
};
const name = (sel) => sel.replace(/^#/, '');
let made = 0;
globalThis.document = Object.assign(node('document'), { documentElement: node('html'), body: node('body'), hidden: false,
  querySelector: (sel) => node(name(sel)), querySelectorAll: () => [], getElementById: (id) => node(id),
  createElement: () => node(`made${++made}`), createDocumentFragment: () => node(`made${++made}`) });
const search = { live: '', round: '?seasontype=3&week=2', week17: '?week=17', regular: '', noseason: '', preseason: '?seasontype=1&week=2', turns: '' }[opening];
globalThis.location = new URL(`https://page.test/${search}`);
globalThis.history = { replaceState(_, __, url) { globalThis.location = new URL(url); } };
globalThis.HTMLElement = class {};
globalThis.window = Object.assign(node('window'), { navigator, isSecureContext: false, innerWidth: 1400, matchMedia: () => node('media') });
const click = async (id) => {
  for (const h of heard) if (h.type === 'click' && h.key === id) h.fn({ target: { id } });
  await settle();
};
// The header's own button, as drawn: its week and its words.
const lastWeek = () => /<button id="mu-last" data-week="(\d+)">([^<]*)</.exec(node('matchup').innerHTML);
const clickLast = async () => {
  const [, week] = lastWeek() || [];
  for (const h of heard) if (week && h.type === 'click' && h.key === 'document') h.fn({ target: { id: 'mu-last', dataset: { week }, closest: () => null } });
  await settle();
};
const press = async (key) => {
  document.querySelector = (sel) => (sel.startsWith('.overlay') ? null : node(name(sel)));
  for (const h of heard) if (h.type === 'keydown' && h.key === 'document') h.fn({ key, target: null, preventDefault() {} });
  await settle();
};
const pick = async (value) => {
  for (const h of heard) if (h.key === 'wk-select' && h.type === 'change') h.fn({ target: { value: String(value) } });
  await settle();
};
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };

/* ------------------------------------------------ storage, ESPN, Sleeper */

const disk = new Map();
globalThis.localStorage = {
  getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, String(v)), removeItem: (k) => disk.delete(k),
  key: (i) => [...disk.keys()][i], get length() { return disk.size; },
};
const NOW = Date.parse(['regular', 'noseason', 'preseason', 'turns'].includes(opening) ? '2027-01-10T19:00:00Z' : '2027-01-16T22:00:00Z');
Date.now = () => NOW;

const game = (id, away, home, st, type, week) => ({ id, date: '2027-01-16T21:30Z', season: { year: 2026, type }, week: { number: week },
  shortName: `${away} @ ${home}`, status: { clock: 600, displayClock: '10:00', period: 2, type: { id: '2', name: st === 'in' ? 'STATUS_IN_PROGRESS' : 'STATUS_FINAL', state: st, completed: st === 'post' } },
  competitions: [{ competitors: [
    { homeAway: 'home', team: { id: `${home}1`, abbreviation: home }, score: '10' },
    { homeAway: 'away', team: { id: `${away}1`, abbreviation: away }, score: '7' }] }] });
const playoffBoard = (round) => ({ season: { year: 2026, type: 3 }, week: { number: round }, events: [game(`po${round}`, 'BUF', 'KC', 'in', 3, round)] });
const regularBoard = (week, st = 'post') => ({ season: { year: 2026, type: 2 }, week: { number: week }, events: [game(`wk${week}`, 'BUF', 'KC', st, 2, week)] });

let opens = { live: playoffBoard(1), round: playoffBoard(1), week17: playoffBoard(1), regular: regularBoard(16, 'in'),
  noseason: { ...regularBoard(16, 'in'), season: undefined }, turns: regularBoard(18) }[opening];
let hold = null, holds = '/scoreboard';            // answers kept waiting, by a word in the address
let asked = [];
const league = { league_id: 'L', name: 'Made Up League', roster_positions: ['QB', 'RB', 'BN'],
  scoring_settings: { rush_yd: 0.1, pass_yd: 0.04 }, settings: { playoff_week_start: 15, playoff_teams: 6, playoff_round_type: 0 } };
const rosters = [1, 2].map((n) => ({ roster_id: n, owner_id: `u${n}`, players: [`q${n}`, `r${n}`], starters: [`q${n}`, `r${n}`], settings: {} }));
const matchup = (week) => (week > 17 ? [] : [1, 2].map((n) => ({ roster_id: n, matchup_id: 1, points: week + n, starters: [`q${n}`, `r${n}`], players_points: { [`q${n}`]: week, [`r${n}`]: n } })));
const people = Object.fromEntries([1, 2].flatMap((n) => [[`q${n}`, 'QB'], [`r${n}`, 'RB']].map(([id, position]) =>
  [id, { full_name: `Player ${id}`, position, team: n === 1 ? 'KC' : 'BUF', active: true, depth_chart_order: 1, depth_chart_position: position }])));
const answer = (url) => {
  if (url.includes('/scoreboard')) {
    const q = new URL(url).searchParams;
    if (!q.has('week')) return opens;
    if (q.get('seasontype') === '1') return { ...regularBoard(Number(q.get('week'))), season: { year: 2026, type: 1 } };
    return q.get('seasontype') === '3' ? playoffBoard(Number(q.get('week'))) : regularBoard(Number(q.get('week')));
  }
  if (url.endsWith('gamezone.json')) {
    return { schema: 'gridiron.gamezone/1', generated: new Date(NOW - 36e5).toISOString(), week: 17, ir_traps: [], actions: [{ status: 'ACTIONABLE', urgency: 'TODAY', title: 'A move' }] };
  }
  if (url.endsWith('/state/nfl')) return { season: '2026', season_type: ['regular', 'noseason', 'preseason', 'turns'].includes(opening) ? 'regular' : 'post', week: 16, display_week: 16 };
  if (url.includes('/user/saved')) return { user_id: 'u1', username: 'saved' };
  if (url.includes('/user/u1/leagues')) return [league];
  if (/\/league\/L\/rosters$/.test(url)) return rosters;
  if (/\/league\/L\/users$/.test(url)) return [];
  if (/\/league\/L\/matchups\//.test(url)) return matchup(Number(url.split('/').pop()));
  if (/\/league\/L$/.test(url)) return league;
  if (url.endsWith('/players/nfl')) return people;
  if (/\/projections\//.test(url)) return Object.keys(people).map((id) => ({ player_id: id, stats: { rush_yd: 80 }, player: { injury_status: 'Questionable' }, team: people[id].team }));
  return null;
};
globalThis.fetch = async (url) => {
  const u = String(url);
  asked.push(u);
  const body = answer(u);
  if (hold && u.includes(holds)) await hold;
  return new Response(JSON.stringify(body), { status: body == null ? 404 : 200 });
};
console.warn = console.error = () => {};
const say = console.log;
console.log = (...a) => { if (/^(FAIL|\d+ passed)/.test(String(a[0]))) say(...a); };

const store = await import('../js/store.js');
store.set('sleeperUser', 'saved');
store.set('sleeperLeague', 'L');
store.set('settings', { gridiron: true });
const { state } = await import('../js/state.js');
await import('../js/main.js');
await settle(); await settle();

const header = () => node('matchup').innerHTML.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;|&#\d+;/g, ' ').replace(/\s+/g, ' ').trim();
const options = () => [...node('wk-select').innerHTML.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map((m) => ({ value: m[1], on: !!m[2], text: m[3].replace(/\u00a0/g, ' ') }));
const shown = () => options().find((o) => o.on)?.text;
const matchupWeeks = () => asked.filter((u) => /\/matchups\/\d+$/.test(u)).map((u) => Number(u.split('/').pop()));
const headerProjections = () => asked.filter((u) => /\/projections\//.test(u)).map((u) => `${u.split('?')[0].split('/').pop()}:${/season_type=(\w+)/.exec(u)[1]}`);
const kept = () => [...disk.keys()].filter((k) => /wpHist|wpSwing|outAlerts|injTags|injuryWatch|nextUpSeen/i.test(k));
const mine = () => [state.sleeper.myStarters.size, state.sleeper.myLineup.length, state.sleeper.oppLineup.length, state.sleeper.pointsByPlayer.size];
const boards = () => asked.filter((u) => u.includes('/scoreboard')).map((u) => u.split('/scoreboard')[1]);
const page = window.gz;

const seasonOver = (when) => {
  eq(`${when}: the header says the fantasy season is over, not a matchup`, [/Fantasy season over/.test(header()), /Wk 1|week 1\b|to win/.test(header())], [true, false]);
  eq(`${when}: nobody is starting`, mine(), [0, 0, 0, 0]);
  eq(`${when}: the picker says Playoffs`, shown(), 'Playoffs');
};

if (opening === 'live') {
  seasonOver('opened');
  eq('no fantasy matchup or projection is asked for', [matchupWeeks(), headerProjections()], [[], []]);
  eq('nothing is kept under a regular week', kept(), []);
  eq('the NFL games are there and live', [...state.games.values()].map((g) => [g.id, g.state]), [['po1', 'in']]);
  eq('weeks 1 to 18 can all be picked, none called now', [options().length, options().slice(1).map((o) => o.value).join(), options().some((o) => /now/.test(o.text))],
    [19, Array.from({ length: 18 }, (_, i) => i + 1).join(), false]);
  state.panel.tab = 'team';
  const panel = await import('../js/panel.js');
  panel.render();
  eq('My Team says it too', /fantasy season is over/i.test(node('panel').innerHTML), true);
  state.players.mode = 'stream';
  const streamers = await import('../js/streamers-ui.js');
  const host = node('host'); streamers.render(host);
  eq('Streamers does not wait for a week that is not coming', /fantasy season is over/i.test(host.innerHTML), true);
  state.players.mode = 'nextup';
  host.innerHTML = '';
  (await import('../js/nextup-ui.js')).render(host);
  eq('nor does Next up', /fantasy season is over/i.test(host.innerHTML), true);
  state.players.mode = 'table';
  eq('gridiron\'s button counts no moves', node('lnk-gridiron-badge').textContent, '');
  eq('the button names the league\'s own championship week', lastWeek()?.slice(1), ['17', 'See week 17']);

  asked = [];
  let plays;                                       // week 17's play logs are slow
  hold = new Promise((r) => { plays = r; }); holds = 'sports.core.api';
  await clickLast();
  eq('it answers at once', [header(), /loading your lineup/i.test(node('panel').innerHTML)], ['Loading your matchup…', true]);
  hold = null; plays(); await settle();
  eq('the last result is one click away', [matchupWeeks(), /18\.0/.test(header()), shown().startsWith('Wk 17')], [[17], true, true]);
  eq('asked of the regular season', boards(), ['?dates=2026&seasontype=2&week=17']);
  eq('and the address keeps it', location.search, '?week=17');
  eq('the playoffs are still in the list', options()[0].text, 'Playoffs');
  asked = [];
  await pick('playoffs');
  seasonOver('back');
  eq('back: the board as it opens, and no week in the address', [boards(), location.search, [...state.games.keys()]], [[''], '', ['po1']]);
  eq('back: nothing asked of Sleeper for it', matchupWeeks(), []);

  await pick('1');
  eq('Wk 1 is September\'s, on purpose', [matchupWeeks(), boards().at(-1), [...state.games.keys()]], [[1], '?dates=2026&seasontype=2&week=1', ['wk1']]);
  // Week 17's poll is still out when the playoffs are picked, and their board is slow.
  await pick('17');
  let late, board;
  hold = new Promise((r) => { late = r; }); holds = '/matchups/';
  page.pollers.matchups.kick(); await settle();
  hold = new Promise((r) => { board = r; }); holds = '/scoreboard';
  await pick('playoffs');
  seasonOver('before the board is in');
  late(); await settle();
  eq('a late answer for week 17 puts nobody back', mine(), [0, 0, 0, 0]);
  hold = null; board(); await settle();
  eq('and then it is in', [...state.games.keys()], ['po1']);

  asked = [];
  await click('wk-prev');
  eq('the arrow back from the playoffs is week 18', boards(), ['?dates=2026&seasontype=2&week=18']);
  eq('and forward again', [node('wk-next').disabled, (await click('wk-next'), shown())], [false, 'Playoffs']);
  eq('the picker and the arrows work there', [node('wk-select').disabled, node('wk-prev').disabled, node('wk-next').disabled], [false, false, true]);
  await press('['); const down = shown();
  await press(']');
  eq('the [ and ] keys do the same', [down, shown()], ['Wk 18', 'Playoffs']);
}

if (opening === 'round') {
  seasonOver('a round in the address');
  eq('ESPN is asked for that round', boards()[0], '?dates=2026&seasontype=3&week=2');
  eq('Sleeper for no week', matchupWeeks(), []);
  asked = [];
  await pick('17');
  eq('week 17 from there is the regular season\'s', [boards(), matchupWeeks(), location.search], [['?dates=2026&seasontype=2&week=17'], [17], '?week=17']);
  await pick('playoffs');
  eq('and back is the round it came from', [boards().at(-1), location.search], ['?dates=2026&seasontype=3&week=2', '?week=2&seasontype=3']);
}

if (opening === 'week17') {
  eq('a week in the address opens as before', [shown().startsWith('Wk 17'), matchupWeeks(), /18\.0/.test(header())], [true, [17], true]);
  eq('with a way to the playoffs', options()[0].text, 'Playoffs');
  await pick('playoffs');
  seasonOver('from there');
}

if (opening === 'regular' || opening === 'noseason') {
  eq('week 16 is the matchup', [matchupWeeks(), state.projections.key, shown()], [[16], 'regular:16', 'Wk 16 \u00b7 now'.replace(/\u00a0/g, ' ')]);
  eq('no Playoffs in the list', options().length, 18);
  eq('gridiron\'s button says its board is for another week', [node('lnk-gridiron-badge').textContent, /showing week 16/.test(node('lnk-gridiron').title)], ['', true]);
  eq('your starters are known', mine()[0], 2);
}

if (opening === 'preseason') {
  eq('the preseason is as it was', [state.playoffs, shown(), boards()[0]], [false, 'Wk 2 \u00b7 now'.replace(/\u00a0/g, ' '), '?dates=2026&seasontype=1&week=2']);
  await pick('3');
  eq('and its weeks stay its own', [boards().at(-1), location.search], ['?dates=2026&seasontype=1&week=3', '?seasontype=1&week=3']);
}

if (opening === 'turns') {
  // Left open on the last regular week, then ESPN moves on.
  await pick('17');
  opens = playoffBoard(1);
  for (const h of heard) if (h.type === 'visibilitychange') h.fn({});
  await settle();
  eq('coming back to a tab left on a week finds the playoffs', [options()[0].text, shown()], ['Playoffs', 'Wk 17']);
  opens = regularBoard(18);
  await pick('18');
  eq('a week no longer pinned by the page', state.weekOverride, 18);
  state.weekOverride = null; state.sleeperWeek = 17;           // as left open since week 17
  await page.pollers.matchups.kick(); await settle();
  eq('starters before', mine()[0], 2);
  opens = playoffBoard(1);
  page.pollers.scoreboard.kick(); await settle();
  seasonOver('ESPN moves on');

  // A live board that answers after a week was picked is not that week's.
  let go; hold = new Promise((r) => { go = r; });
  page.pollers.scoreboard.kick(); await settle();
  hold = null;
  await pick('17');
  go(); await settle();
  eq('a late live answer does not end week 17', [state.playoffs, [...state.games.keys()], shown().startsWith('Wk 17')], [false, ['wk17'], true]);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
