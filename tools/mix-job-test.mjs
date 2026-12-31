// The projections job's public half (tools/mix-job.mjs): when it runs, and what
// it lets out. And the workflow file's own promises.
//
//   node tools/mix-job-test.mjs        expect: 0 failed
import { readFileSync } from 'node:fs';
import { BRANCH, FILE, commitFile, decide, failureAt, kickoffsOf, outsNow, publishable } from './mix-job.mjs';
import { SCHEMA, readFeed } from '../js/mix.js';

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed += 1; return; }
  failed += 1; console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`);
};
const throws = (name, fn, re) => { try { fn(); } catch (e) { eq(name, re.test(e.message), true); return; } eq(name, 'did not throw', 'throws'); };

const at = (s) => Date.parse(s);
const SUNDAY = at('2027-10-10T17:00:00Z');       // 1 PM in New York
const json = (over = {}) => ({ schema: SCHEMA, season: 2027, week: 5, built: '2027-10-09T17:40:00Z', rules: { rec: 0.5 }, weather: 'usual', outs: ['10', '20'], started: [], missing: [], count: { RB: 1 }, players: { 30: ['RB', 9.5], KC: ['DEF', 7] }, ...over });
const kicks = new Map([['KC', SUNDAY], ['DEN', SUNDAY], ['SEA', SUNDAY + 3.4 * 3600000]]);
const go = (now, over = {}) => { const r = decide({ feed: readFeed(json()), season: 2027, week: 5, outs: ['10', '20'], kickoffs: kicks, nowMs: at(now), ...over }); return r.due; };

/* ------------------------------------------------------ once a day */
eq('Saturday before the day’s data: no', go('2027-10-09T17:05:00Z', { feed: readFeed(json({ built: '2027-10-08T17:40:00Z' })) }), false);
eq('Saturday after it: yes', go('2027-10-09T17:25:00Z', { feed: readFeed(json({ built: '2027-10-08T17:40:00Z' })) }), true);
eq('and then not again', go('2027-10-09T18:10:00Z'), false);
eq('a run that failed is tried again, but not all night', [go('2027-10-09T19:20:00Z', { feed: null }), go('2027-10-09T21:00:00Z', { feed: null })], [true, false]);
eq('last week’s file does not count', go('2027-10-09T18:10:00Z', { week: 6 }), true);

/* ------------------------------------------------ before a kickoff */
eq('nothing new: no', go('2027-10-10T15:45:00Z'), false);
eq('someone ruled out: yes', go('2027-10-10T15:45:00Z', { outs: ['10', '20', '30'] }), true);
eq('someone back: yes', go('2027-10-10T15:45:00Z', { outs: ['10'] }), true);
eq('from three hours before', go('2027-10-10T14:05:00Z', { outs: ['10', '20', '30'] }), true);
eq('the same news four hours out waits', go('2027-10-10T12:45:00Z', { outs: ['10', '20', '30'] }), false);
const gone = readFeed(json({ built: '2027-10-10T17:40:00Z' })); gone.startedSince = new Set(['20']);
eq('a player out in a game that has started is not back', go('2027-10-10T18:00:00Z', { feed: gone, outs: ['10'] }), false);
eq('no file and a kickoff near: yes', go('2027-10-10T15:45:00Z', { feed: null }), true);
eq('every game started: no', go('2027-10-11T04:00:00Z', { feed: null }), false);

/* ------------------------------------------------- after a failed run */
eq('one try an hour after a failure', [go('2027-10-10T15:45:00Z', { feed: null, failedMs: at('2027-10-10T15:00:00Z') }), go('2027-10-10T15:45:00Z', { feed: null, failedMs: at('2027-10-10T14:40:00Z') })], [false, true]);
const run = (conclusion, t) => ({ status: 'completed', conclusion, updated_at: t });
eq('the last failure, whatever ran since', failureAt([run('success', '2027-10-10T15:30:00Z'), run('failure', '2027-10-10T15:00:00Z'), run('failure', '2027-10-10T13:00:00Z')]), at('2027-10-10T15:00:00Z'));
eq('no failure, or no answer', [failureAt([run('success', '2027-10-10T15:30:00Z'), { status: 'in_progress', conclusion: null }]), failureAt(undefined)], [0, 0]);

/* --------------------------------------------- Sleeper's and ESPN's rows */
const board = { events: [{ date: '2027-10-10T17:00Z', competitions: [{ competitors: [{ team: { abbreviation: 'WSH' } }, { team: { abbreviation: 'KC' } }] }] }, { date: 'TBD', competitions: [{ competitors: [{ team: { abbreviation: 'SF' } }] }] }] };
eq('kickoffs by Sleeper’s team codes; a game with no time is left out', [...kickoffsOf(board)], [['WAS', SUNDAY], ['KC', SUNDAY]]);
const who = (id, position, team, injury_status) => ({ player_id: id, team, player: { position, injury_status } });
eq('who is out: tagged, a position we use, game not started', outsNow([who('9', 'RB', 'KC', 'Out'), who('8', 'WR', 'SEA', 'IR'), who('7', 'TE', 'SEA', 'Questionable'), who('6', 'LB', 'SEA', 'Out'), who('5', 'QB', 'SEA', 'Doubtful'), who('4', 'RB', null, 'Out')], kicks, SUNDAY + 1000), ['5', '8']);

/* ---------------------------------------------------- what may go public */
const NOW = at('2027-10-09T17:41:00Z');
eq('a good file passes', publishable(json(), NOW).players.size, 2);
for (const [name, over, re] of [['an extra field', { log: 'x' }, /unexpected field/], ['a name for an id', { players: { 'Some Body': ['RB', 5] } }, /not Sleeper/], ['a name among the outs', { outs: ['Some Body'] }, /not Sleeper/],
  ['words in the weather', { weather: 'rain in KC' }, /unexpected value/], ['words in the rules', { rules: { rec: 'half' } }, /unexpected value/], ['words in the teams', { started: ['Kansas City'] }, /unexpected value/], ['an old file', { built: '2027-10-09T10:00:00Z' }, /just now/], ['a bad row', { players: { 30: ['RB'] } }, /bad row/], ['a third thing in a row', { players: { 30: ['RB', 5, 'note'] } }, /more than a position/], ['words among the missing', { missing: ['a log line'] }, /position/], ['words as a count', { count: { 'a log line': 1 } }, /position/],
  ['words as a rule', { rules: { 'a log line': 1 } }, /scoring rule/], ['words in the time', { built: '2027-10-09T17:40:00Z (a log line)' }, /time/], ['no list of started teams', { started: 'KC' }, /unexpected value/]]) throws(`refuses ${name}`, () => publishable(json(over), NOW), re);

/* --------------------------------------------------- where it is written */
const github = (tree) => { const log = []; return { log, call: async (method, p, body) => { log.push([method, p, body]); if (method === 'GET') return p.startsWith('/ref/') ? (tree ? { object: { sha: 'h' } } : null) : { tree }; return { sha: `${p}-sha` }; } }; };
const write = async (tree) => { const g = github(tree); let err = null; try { await commitFile('{}', publishable(json(), NOW), g.call); } catch (e) { err = e.message; } return { log: g.log.filter((x) => x[0] !== 'GET'), err }; };
eq('its own branch and file', [BRANCH, FILE], ['projections-feed', 'mix.json']);
let w = await write(null);
eq('the first time: a new branch, no history', [w.log.at(-1).slice(0, 2), w.log.at(-1)[2].ref, w.log[1][2].parents], [['POST', '/refs'], 'refs/heads/projections-feed', []]);
w = await write([{ path: 'mix.json' }]);
eq('then one more commit, never forced', [w.log[1][2].parents, w.log.at(-1)], [['h'], ['PATCH', '/refs/heads/projections-feed', { sha: '/commits-sha', force: false }]]);
w = await write([{ path: 'mix.json' }, { path: 'index.html' }]);
eq('a branch with anything else on it is not touched', [w.log.length, /not touched/.test(w.err)], [0, true]);

/* --------------------------------------------------------- the workflow */
const yml = readFileSync(new URL('../.github/workflows/projections.yml', import.meta.url), 'utf8'), code = yml.replace(/^\s*#.*$/gm, '');
eq('never on pull requests or pushes', /pull_request|\bpush:/.test(code), false);
eq('off unless the owner’s variable says on', /if: vars\.MIX_FEED == 'on'/.test(code), true);
eq('September to January only', [...code.matchAll(/cron: '([^']+)'/g)].map((m) => m[1].split(' ')[3]), ['9-12,1']);
eq('every action is pinned to a commit', [...code.matchAll(/uses: (\S+)/g)].every((m) => /@[0-9a-f]{40}$/.test(m[1])), true);
eq('the models are pinned to a commit', /^\s+MODELS: [0-9a-f]{40}$/m.test(code), true);
eq('the token for the models is used once', (code.match(/secrets\./g) || []).length, 1);
eq('what the models print is never shown', [/> "\$RUNNER_TEMP\/private\.log" 2>&1/.test(code), (code.match(/private\.log/g) || []).length], [true, 1]);
eq('only the public file is uploaded, only public data cached', [[...code.matchAll(/^\s+path: (.*)$/gm)].map((m) => m[1])], [['site', 'models', 'store', '${{ runner.temp }}/out/mix.json', '${{ runner.temp }}/mix']]);
eq('the file is checked before it is uploaded', code.indexOf('mix-job.mjs verify') > 0 && code.indexOf('mix-job.mjs verify') < code.indexOf('actions/upload-artifact'), true);
eq('one job can write, and it runs no models', [(code.match(/contents: write/g) || []).length, code.indexOf('contents: write') > code.indexOf('  publish:')], [1, true]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
