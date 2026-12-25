// Boots the real page - index.html and every js/ module, unmodified - in jsdom
// against the made-up Sunday in world.mjs, then uses it the way a person would.
//
//   node .claude/skills/verify/verify.mjs            all three runs, about 15 s
//   node .claude/skills/verify/verify.mjs first      a first visit on a desktop
//   node .claude/skills/verify/verify.mjs phone      a return visit on a phone
//   node .claude/skills/verify/verify.mjs badline    a phone where half the answers never come
//
// Offline: fetch() is answered by world.mjs and nothing else. jsdom has no layout
// engine, so this cannot see anything CSS does; SKILL.md step 3 covers that.
// Exit 0 all passed, 1 a check failed, 2 jsdom is not installed.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createWorld, storedPlayers, EXPECTED, USER } from './world.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const CACHE = process.env.GZ_VERIFY_DEPS || join(homedir(), '.cache', 'gamezone-verify');
const RUNS = ['first', 'phone', 'badline'];
const run = process.argv[2];

if (!run) {
  let bad = 0;
  for (const r of RUNS) {
    const code = spawnSync(process.execPath, [fileURLToPath(import.meta.url), r], { stdio: 'inherit' }).status;
    if (code === 2) process.exit(2);
    if (code !== 0) bad += 1;
  }
  console.log(bad ? `\nVERIFY FAILED (${bad} of ${RUNS.length} runs)` : '\nVERIFY PASSED');
  process.exit(bad ? 1 : 0);
}
if (!RUNS.includes(run)) { console.error(`Unknown run "${run}". Use one of: ${RUNS.join(', ')}`); process.exit(1); }
if (!existsSync(join(CACHE, 'node_modules', 'jsdom'))) {
  console.error(`jsdom is missing. It stays outside the repo, which has no dependencies:\n  npm install --prefix "${CACHE}" jsdom@31`);
  process.exit(2);
}
const { JSDOM, VirtualConsole } = createRequire(join(CACHE, 'x.js'))('jsdom');
const phone = run !== 'first';
const badline = run === 'badline';
process.exitCode = 1;       // until the last line says otherwise: a run that dies early has not passed

/* ---------- the browser ---------- */

const problems = [];
const say = (a) => a.map((x) => (x instanceof Error ? `${x.message}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
let expectNoise = false;    // true only while the outage check is on
// Said on purpose, by this league: it is in its first season.
const EXPECTED_WARNINGS = [/^title odds: this league has no earlier season/];
const log = console.log.bind(console);
for (const level of ['error', 'warn']) {
  console[level] = (...a) => { if (!expectNoise && !EXPECTED_WARNINGS.some((r) => r.test(say(a)))) problems.push(`console.${level}: ${say(a)}`); };
}
console.log = () => {};
process.on('unhandledRejection', (e) => problems.push(`unhandled rejection: ${e?.message || e}`));
process.on('uncaughtException', (e) => problems.push(`uncaught: ${e?.message || e}`));

const world = createWorld();
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) problems.push(`page error: ${e.message}`); });
const dom = new JSDOM(readFileSync(join(ROOT, 'index.html'), 'utf8'), {
  url: 'http://localhost:8765/', pretendToBeVisual: true, runScripts: 'dangerously', virtualConsole,
  beforeParse(w) {
    // A return visit: the league is remembered, so no setup dialog.
    if (phone) w.localStorage.setItem('gamezone:sleeperUser', JSON.stringify({ v: USER, exp: 0 }));
    // And yesterday's player list, without the mark that says it is today's.
    if (badline) for (const [k, v] of Object.entries(storedPlayers())) w.localStorage.setItem(`gamezone:${k}`, JSON.stringify({ v, exp: 0 }));
    Object.defineProperty(w, 'innerWidth', { value: phone ? 375 : 1440 });
    w.matchMedia = (q) => ({ matches: phone && /max-width: 700px/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
    w.Element.prototype.scrollTo = () => {};
    w.Element.prototype.scrollIntoView = () => {};
  },
});
const { window } = dom;
const { document } = window;
// Everything the header has said, in order.
const headerSaid = [];
new window.MutationObserver(() => headerSaid.push(document.querySelector('#matchup').textContent.replace(/\s+/g, ' ').trim()))
  .observe(document.querySelector('#matchup'), { childList: true, subtree: true });
window.addEventListener('error', (e) => problems.push(`page error: ${e.message}`));
for (const k of ['window', 'document', 'localStorage', 'history', 'location', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'DOMParser', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle']) {
  Object.defineProperty(globalThis, k, { value: k === 'window' ? window : window[k], configurable: true, writable: true });
}
// The page's own repeating timers, so a check can run one without waiting for it.
const repeating = [];
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...rest) => { repeating.push(fn); return realInterval(fn, ms, ...rest); };
globalThis.fetch = window.fetch = (input) => {
  const url = String(input?.url || input);
  if (/^https?:/.test(url)) return world.fetch(url);
  return Promise.resolve(new Response(readFileSync(join(ROOT, url)), { status: 200 }));   // ./push-config.json
};

/* ---------- checks ---------- */

let failed = 0; let passed = 0;
const check = (name, ok, got) => {
  if (ok) { passed += 1; log(`  ok    ${name}`); } else { failed += 1; log(`  FAIL  ${name}${got === undefined ? '' : `\n          got: ${got}`}`); }
};
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const text = (s) => ($(s)?.textContent || '').replace(/\s+/g, ' ').trim();
const click = (s) => { const el = typeof s === 'string' ? $(s) : s; if (!el) throw new Error(`nothing to click: ${s}`); el.click(); };
const key = (k) => document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
const cards = () => $$('#feed article.p').length;
const until = async (what, fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) { check(what, true); return true; } await new Promise((r) => setTimeout(r, 20)); }
  check(`${what} (waited ${ms / 1000} s)`, false, `feed ${cards()} cards; header "${text('#matchup').slice(0, 120)}"`);
  return false;
};
// Everything logged since the last call belongs to the step that just ran.
const quiet = (step) => {
  const p = problems.splice(0);
  if (document.querySelector('.planted')) p.push(`markup from outside data was rendered, in ${document.querySelector('.planted').closest('[id]')?.id}`);
  check(`${step}: no errors, warnings or planted markup`, !p.length, p.slice(0, 4).join(' | '));
};

log(`\n${{ first: 'First visit on a desktop', phone: 'Return visit on a phone', badline: 'Return visit on a bad line' }[run]}`);
if (badline) {
  // The live game's plays, every box score and the player list never answer, and
  // Sleeper refuses the first request.
  world.silence(/events\/402\/.*\/plays|\/summary|players\/nfl$/);
  world.refuseUser(1);
  expectNoise = true;
}
let gz;
try {
  await import(pathToFileURL(join(ROOT, 'js', 'main.js')));
  if (await until('the page finishes booting', () => window.gz)) {
    gz = window.gz;
    if (badline) await badLine(); else if (phone) await returnVisit(); else await firstVisit();
  }
} catch (e) {
  check('the run gets to the end', false, e?.message || String(e));
}
if (problems.length) quiet('left over');

check('every address the page asked for is one the site is known to use', !world.unknown.length, [...new Set(world.unknown)].join(' '));
log(`  ${passed} passed, ${failed} failed (${world.asked.length} upstream requests answered offline)`);
process.exit(failed ? 1 : 0);

async function firstVisit() {
  check('without a league it offers to connect one', !$('#setup').hidden);
  await until('and the feed already works', () => cards() === EXPECTED.cards);
  $('#su-name').value = 'nobody_by_this_name';
  click('#su-go');
  await until('a wrong username is refused', () => /No Sleeper user/.test(text('#su-err')));
  $('#su-name').value = USER;
  click('#su-go');
  await until('connecting closes the dialog', () => $('#setup').hidden);
  await until('players link and the season table loads', () => gz.state.bridge.ready && gz.state.season.loaded);
  check('alerts are on once the backlog is in', gz.state.primed);
  quiet('boot and connect');

  const pts = $$('#matchup .mu-pts').map((e) => e.textContent.trim());
  check(`the header reads ${EXPECTED.mine} to ${EXPECTED.theirs}`, pts.join() === `${EXPECTED.mine},${EXPECTED.theirs}`, pts.join());
  check('and gives a win chance', /\d+%/.test(text('#matchup')), text('#matchup'));
  check('games are listed live, upcoming, final', $$('#rail .sec-label').map((e) => e.textContent).join() === 'Live,Upcoming,Final', text('#rail'));

  click('#btn-settings');
  const diag = $('#set-diag').textContent;
  check('Diagnostics links every league starter', /all league starters linked/.test(diag), diag);
  check(`and scores the finished game ${EXPECTED.finalPlayers}/${EXPECTED.finalPlayers}`, diag.includes(`final games: ${EXPECTED.finalPlayers}/${EXPECTED.finalPlayers} exact`), diag);
  check(`and the live one ${EXPECTED.livePlayers}/${EXPECTED.livePlayers}`, diag.includes(`live games: ${EXPECTED.livePlayers}/${EXPECTED.livePlayers} exact`), diag);
  click('#set-close');
  quiet('settings');

  key('3');
  check(`Scoring shows ${EXPECTED.scoring} plays`, cards() === EXPECTED.scoring, cards());
  click('#filters [data-mode="mine"]');
  check(`Mine shows ${EXPECTED.mineCards}, each badged as yours`, cards() === EXPECTED.mineCards && $$('#feed .fan-badge').every((b) => b.textContent === 'Your starter') && $$('#feed .fan-badge').length === cards(), cards());
  for (const mode of ['big', 'redzone', 'turning', 'all']) click(`#filters [data-mode="${mode}"]`);
  click('#type-filters [data-type="turnover"]'); click('#type-clear');
  check('clearing the filters brings every play back', cards() === EXPECTED.cards, cards());
  quiet('filters');

  click('#rail [data-game="401"]');
  check('picking a game narrows the feed to it', cards() === 6, cards());
  const wynn = $$('#panel .bx-table tr').find((r) => /Wynn/.test(r.textContent));
  check(`its box score has Wynn on ${EXPECTED.wynnPoints}`, wynn?.querySelector('.fp')?.textContent === EXPECTED.wynnPoints, wynn?.textContent.replace(/\s+/g, ' '));
  click(wynn);
  check('clicking him follows him', !$('#follow-chip').hidden && /Wynn/.test(text('#follow-chip')) && cards() === 1, `${cards()} cards, chip "${text('#follow-chip')}"`);
  click('#follow-clear');
  key('g');
  quiet('game and player');

  for (const tab of $$('#panel [data-tab]').map((b) => b.dataset.tab)) {
    click(`#panel [data-tab="${tab}"]`);
    await new Promise((r) => setTimeout(r, 150));
    check(`panel tab "${tab}" draws something`, text('#panel').length > 60, text('#panel'));
  }
  quiet('panel tabs');

  key('t');
  check('t opens the players table', document.body.dataset.view === 'players' && $$('#pl-table tbody tr').length > 10, $$('#pl-table tbody tr').length);
  for (const mode of $$('#players [data-mode], #pl-mode [data-mode]').map((b) => b.dataset.mode).filter((m, i, a) => a.indexOf(m) === i)) {
    click(`#pl-mode [data-mode="${mode}"]`);
    await new Promise((r) => setTimeout(r, 250));
    const body = ['#pl-table', '#pl-compare', '#pl-tool'].filter((s) => $(s) && !$(s).hidden).map(text).join(' ');
    check(`players view "${mode}" draws something`, body.length > 30 && !/undefined|NaN|\[object/.test(body), body.slice(0, 200) || '(empty)');
  }
  quiet('players views');
  key('t');

  // A touchdown lands between two polls.
  world.touchdown();
  gz.pollers.scoreboard.kick(); gz.pollers.plays.kick();
  await until('a new touchdown arrives by itself', () => cards() === EXPECTED.cards + 1);
  check('at the top of the feed', /to J\.Pike for 9 yards, TOUCHDOWN/.test($('#feed article.p')?.textContent || ''), $('#feed article.p')?.textContent.replace(/\s+/g, ' '));
  check('with the new score on the game tile', /24/.test(text('#rail [data-game="402"]')), text('#rail [data-game="402"]'));
  quiet('new play');

  // ESPN and Sleeper both go away, then come back.
  expectNoise = true;
  world.outage(true);
  gz.pollers.scoreboard.kick(); gz.pollers.matchups.kick();
  await until('an outage says so', () => text('#conn') === 'reconnecting');
  check('and keeps the scores on screen', $$('#matchup .mu-pts').length === 2, text('#matchup'));
  // Ten minutes of it: the header has to say its numbers are old.
  gz.state.sleeper.matchupsAt -= 600000;
  gz.pollers.matchups.kick();
  await until('ten minutes later the header says the scores are old', () => /Old data: scores/.test(text('#matchup')));
  check('and keeps the plays on screen', cards() === EXPECTED.cards + 1, cards());
  world.outage(false);
  gz.pollers.scoreboard.kick(); gz.pollers.matchups.kick();
  await until('and it recovers', () => text('#conn') !== 'reconnecting' && $$('#matchup .mu-pts').length === 2 && !/Old data/.test(text('#matchup')));
  problems.length = 0; expectNoise = false;

  // The phone was locked for half an hour, so no poll ran. Each part of the
  // advice has a time of its own, and every one has to say it is old.
  const { status, sleeper, projections } = gz.state;
  const times = () => [status.scoreboardAt, sleeper.matchupsAt, sleeper.rostersAt, projections.at];
  const away = Date.now() - 1800000;
  status.scoreboardAt = sleeper.matchupsAt = sleeper.rostersAt = projections.at = away;
  expectNoise = true;                     // a reading older than the last one is refused, aloud
  repeating.forEach((fn) => fn());
  expectNoise = false;
  check('with no poll at all the header still says what is old',
    /Old data: injury tags .*, scores .*, game clocks .*, rosters /.test(text('#matchup')), text('#matchup'));
  document.dispatchEvent(new window.Event('visibilitychange'));
  await until('coming back to the page asks for all four again', () => times().every((t) => t > away + 1000));
  await until('and the warning goes', () => !/Old data/.test(text('#matchup')));
  quiet('back from a locked phone');

  click('#wk-prev');
  await until('the week arrows move the slate', () => $('#wk-select').value === '2' && $$('#rail [data-game]').length === 1 && !$('#wk-next').disabled);
  check('without mixing two weeks', cards() === 0, cards());
  click('#wk-next');
  await until('and back', () => $('#wk-select').value === '3' && cards() === EXPECTED.cards + 1);
  quiet('week change');
}

async function returnVisit() {
  check('a remembered league needs no dialog', $('#setup').hidden);
  await until('it reconnects by itself', () => $$('#matchup .mu-pts').length === 2 && gz.state.bridge.ready);
  check('the feed is the pane on show', document.body.dataset.mview === 'feed');
  check('the filters move into the chip row', $('#type-filters').contains($('#filters')));
  for (const pane of ['games', 'stats', 'feed']) {
    click(`#mnav [data-mview="${pane}"]`);
    check(`the bottom bar opens ${pane}`, document.body.dataset.mview === pane && $(`#mnav [data-mview="${pane}"]`).getAttribute('aria-pressed') === 'true', document.body.dataset.mview);
  }
  click('#mnav [data-mview="games"]');
  click('#rail [data-game="402"]');
  check('picking a game goes to its plays', document.body.dataset.mview === 'feed' && cards() === 8, `${document.body.dataset.mview}, ${cards()} cards`);
  quiet('phone');
}

// The lineup must not wait for the feed. Yesterday's player list is in the browser.
async function badLine() {
  check('while it asks, the header says so', headerSaid.some((t) => /Loading your matchup/.test(t)), headerSaid.join(' | '));
  await until('a refused first request is said', () => /Sleeper: .*503/.test(text('#matchup')));
  await until('the finished game is in the feed without the live one', () => cards() === 6);
  await until('the league connects on its own, with the scores and a win chance', () => $$('#matchup .mu-pts').length === 2 && /\d+%/.test(text('#matchup')));
  check('before the plays, box scores or day\'s player list have come', !gz.state.primed && !gz.state.boxscores.size && !gz.state.bridge.ready);
  check('and nothing big that is not the header\'s was asked for', !world.asked.some((u) => /trending|\/stats\/|\/roster$|projections\/nfl\/2026\/(?!3\?)/.test(u)), world.asked.join(' '));
  check('the start/sit button is there to use', !!$('#matchup button'), text('#matchup'));
  expectNoise = false;
  quiet('bad line');
}
