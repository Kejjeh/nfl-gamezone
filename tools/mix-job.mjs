// The public half of the projections job (.github/workflows/projections.yml).
//
//   node tools/mix-job.mjs due <dir>       is a new file needed now? Writes due/season/week to
//                                          $GITHUB_OUTPUT and, when it is, Sleeper's rows for the job to <dir>
//   node tools/mix-job.mjs verify <file>   stop unless the file holds only what is meant to be public
//   node tools/mix-job.mjs publish <file>  check the file the job made and commit it to the projections-feed
//                                          branch, where the page reads it. Needs GITHUB_TOKEN, contents: write
//
// `due` costs three or four small requests, so the timer can look often and
// almost always stop there. A new file is made:
//   - once a day, after the night's play-by-play and the day's rosters and
//     injury reports are out (nflverse, about 17:00 UTC), and
//   - in the three hours before a kickoff, when Sleeper's list of players
//     ruled out in games still to come is not the list the file was made with.
// GitHub starts scheduled runs late, or skips them; looking every 15 minutes
// is what makes a list that comes out 90 minutes before kickoff catchable.
//
// Tested offline by tools/mix-job-test.mjs.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readFeed, FEED_URL, SCHEMA, SHARE } from '../js/mix.js';
import { isOut } from '../js/winprob.js';

export const BRANCH = 'projections-feed';
export const FILE = 'mix.json';
const HOUR = 3600000;
const DAILY_FROM = 17.33, DAILY_TO = 19.5;    // UTC hours: about eight looks, so a skipped or failed run is tried again
const BEFORE_KICKOFF_H = 3;
const OUT_POS = new Set(['QB', 'RB', 'FB', 'WR', 'TE', 'K']);
const ESPN_TEAM = { WSH: 'WAS' };

// ESPN's scoreboard, cut to what is needed: each team's kickoff.
export function kickoffsOf(board) {
  const out = new Map();
  for (const e of board?.events || []) {
    const at = Date.parse(e.date);
    if (!Number.isFinite(at)) continue;
    for (const c of e.competitions?.[0]?.competitors || []) {
      const t = c.team?.abbreviation;
      if (t) out.set(ESPN_TEAM[t] || t, at);
    }
  }
  return out;
}

// Players Sleeper has ruled out whose game has not started: the same list the
// job writes into the file (football-db live/feed.py outs()).
export function outsNow(rows, kickoffs, nowMs) {
  const ids = [];
  for (const r of rows) {
    const team = r.team || r.player?.team, at = kickoffs.get(team);
    if (r.player_id && OUT_POS.has(r.player?.position) && isOut(r.player?.injury_status) && team && !(at <= nowMs)) ids.push(String(r.player_id));
  }
  return ids.sort();
}

// { due, why }
export function decide({ feed, season, week, outs, kickoffs, nowMs, failedMs = 0 }) {
  const next = [...kickoffs.values()].filter((t) => t > nowMs);
  if (!next.length) return { due: false, why: 'no game left to start this week' };
  const mine = feed && feed.season === season && feed.week === week ? feed : null;
  const d = new Date(nowMs), h = d.getUTCHours() + d.getUTCMinutes() / 60;
  // After a failed run, one try an hour is enough: each one sends the owner a notice.
  if (failedMs && nowMs - failedMs < HOUR) return { due: false, why: 'the last run failed under an hour ago' };
  const daily = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + DAILY_FROM * HOUR;
  if (h >= DAILY_FROM && h < DAILY_TO && (!mine || mine.builtMs < daily)) return { due: true, why: mine ? 'today’s update' : 'no file for this week yet' };
  if (Math.min(...next) - nowMs <= BEFORE_KICKOFF_H * HOUR) {
    if (!mine) return { due: true, why: 'a kickoff is near and there is no file for this week' };
    // Only players in games still to come: the file's list shrinks as games start.
    const was = new Set(mine.outs), now = new Set(outs);
    const more = outs.filter((x) => !was.has(x)).length, fewer = [...was].filter((x) => !now.has(x) && !mine.startedSince?.has(x)).length;
    if (more || fewer) return { due: true, why: `before a kickoff: ${more} more ruled out, ${fewer} back` };
  }
  return { due: false, why: mine ? 'the file is current' : 'waiting for today’s data' };
}

// Exactly the fields the page reads, nothing else: the last check that a file
// made by private code carries only what is meant to be public.
const RULE_NAMES = new Set(['pass_yd', 'pass_td', 'pass_int', 'pass_2pt', 'rush_yd', 'rush_td', 'rush_2pt', 'rec', 'rec_yd', 'rec_td', 'rec_2pt', 'fum_lost',
  'fgm_0_19', 'fgm_20_29', 'fgm_30_39', 'fgm_40_49', 'fgm_50p', 'fgmiss', 'xpm', 'xpmiss', 'sack', 'int', 'fum_rec', 'ff', 'def_td', 'def_st_td', 'def_st_ff', 'def_st_fum_rec', 'safe', 'blk_kick',
  'pts_allow_0', 'pts_allow_1_6', 'pts_allow_7_13', 'pts_allow_14_20', 'pts_allow_21_27', 'pts_allow_28_34', 'pts_allow_35p']);
const FIELDS = ['schema', 'season', 'week', 'built', 'rules', 'weather', 'outs', 'started', 'missing', 'count', 'players'];
export function publishable(json, nowMs) {
  const feed = readFeed(json);
  const extra = Object.keys(json).filter((k) => !FIELDS.includes(k));
  if (extra.length) throw new Error(`unexpected field ${extra[0]}`);
  // No free text anywhere: keys come from fixed lists, rows are exactly a
  // position and a number, and the time is a plain one.
  const keys = (o) => o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o) : ['?'];
  if (!keys(json.rules).every((k) => RULE_NAMES.has(k))) throw new Error('a scoring rule with an unexpected name');
  if (!keys(json.count).every((k) => k in SHARE) || !json.missing.every((k) => typeof k === 'string' && k in SHARE)) throw new Error('a position with an unexpected name');
  if (!Object.values(json.players).every((v) => v.length === 2)) throw new Error('a row with more than a position and a number');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(json.built)) throw new Error('an unexpected time');
  if (!Array.isArray(json.started)) throw new Error('a field with an unexpected value');
  const id = /^(\d{1,7}|[A-Z]{2,3})$/;
  if (![...feed.players.keys(), ...feed.outs].every((k) => id.test(k))) throw new Error('an id that is not Sleeper’s');
  if (!json.started.every((t) => /^[A-Z]{2,3}$/.test(t)) || !['forecast', 'usual'].includes(json.weather)) throw new Error('a field with an unexpected value');
  if (!Object.values(json.rules).every(Number.isFinite) || !Object.values(json.count).every(Number.isInteger)) throw new Error('a field with an unexpected value');
  if (Math.abs(nowMs - feed.builtMs) > 3 * HOUR) throw new Error('not made just now');
  return feed;
}

/* ---------------------------------------------------------------- network */

async function get(url, opt = {}) {
  let err;
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000), ...opt });
      if (r.status === 404) return null;
      if (r.ok) return await r.json();
      err = new Error(`HTTP ${r.status}`);
    } catch (e) { err = e; }
    await new Promise((f) => setTimeout(f, 2000 * (i + 1)));
  }
  throw new Error(`${new URL(url).host}: ${err.message}`);
}
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map((p) => `&position[]=${p}`).join('');

// When a run last failed. The looks that waited since then count as successes,
// so a later success says nothing. Not knowing is the same as no failure.
export const failureAt = (runs) => Math.max(0, ...(runs || []).filter((r) => ['failure', 'timed_out'].includes(r.conclusion)).map((r) => Date.parse(r.updated_at) || 0));
async function lastFailure() {
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) return 0;
  try {
    const j = await get(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/projections.yml/runs?per_page=10`, { headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } });
    return failureAt(j?.workflow_runs);
  } catch { return 0; }
}

async function due(dir) {
  const nowMs = Date.now(), st = await get('https://api.sleeper.app/v1/state/nfl');
  const season = Number(st.season); let week = Number(st.week);
  const say = (r) => { console.log(`due: ${r.due} (${r.why})`); if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `due=${r.due}\nseason=${season}\nweek=${week}\n`); };
  if (st.season_type !== 'regular' || !week) return say({ due: false, why: 'not the regular season' });
  const board = (w) => get(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=${w}&dates=${season}`).then(kickoffsOf);
  let kickoffs = await board(week);
  if (![...kickoffs.values()].some((t) => t > nowMs) && week < 18) { week += 1; kickoffs = await board(week); }
  const rows = await get(`https://api.sleeper.app/projections/nfl/${season}/${week}?season_type=regular${POSITIONS}`);
  // A published file this code cannot read is replaced, not a reason to stop.
  let feed = null;
  try { const old = await get(`${FEED_URL}?t=${nowMs}`); feed = old && { ...readFeed(old) }; } catch (e) { console.log(`the published file cannot be used: ${e.message}`); }
  // A player the file had out, whose game has started since, is not "back".
  if (feed) { const teamOf = new Map(rows.map((r) => [String(r.player_id), r.team || r.player?.team])); feed.startedSince = new Set([...feed.outs].filter((x) => kickoffs.get(teamOf.get(x)) <= nowMs)); }
  const r = decide({ feed, season, week, outs: outsNow(rows, kickoffs, nowMs), kickoffs, nowMs, failedMs: await lastFailure() });
  if (r.due || process.env.FORCE === 'true') {
    mkdirSync(`${dir}/stats`, { recursive: true });
    writeFileSync(`${dir}/live.json`, JSON.stringify(rows));
    if (week > 1) {
      const s = await get(`https://api.sleeper.com/stats/nfl/${season}/${week - 1}?season_type=regular${POSITIONS}`);
      if (s?.length) writeFileSync(`${dir}/stats/${week - 1}.json`, JSON.stringify(s));
    }
  }
  say(process.env.FORCE === 'true' ? { due: true, why: 'asked for by hand' } : r);
}

// `call` is GitHub's git API: (method, path, body) => answer, null for a 404.
export async function commitFile(text, feed, call) {
  // The branch holds this one file and shares no history with main. Every
  // version stays in its log, which is what a later grading of the live
  // numbers reads.
  const head = await call('GET', `/ref/heads/${BRANCH}`);
  // The new tree holds only this file, so it must never land on a branch that
  // holds anything else.
  if (head) {
    const now = await call('GET', `/trees/${head.object.sha}`);
    if (!now || now.truncated || now.tree.some((x) => x.path !== FILE)) throw new Error(`${BRANCH} holds more than ${FILE}: not touched`);
  }
  const tree = await call('POST', '/trees', { tree: [{ path: FILE, mode: '100644', type: 'blob', content: text }] });
  const commit = await call('POST', '/commits', { message: `Week ${feed.week} of ${feed.season}, ${feed.players.size} players`, tree: tree.sha, parents: head ? [head.object.sha] : [] });
  if (head) await call('PATCH', `/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
  else await call('POST', '/refs', { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
}

const read = (path) => { const text = readFileSync(path, 'utf8'); return { text, feed: publishable(JSON.parse(text), Date.now()) }; };
const words = (feed) => `${SCHEMA}: week ${feed.week} of ${feed.season}, ${feed.players.size} players`;
async function publish(path) {
  const { text, feed } = read(path), api = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/git`;
  await commitFile(text, feed, async (method, p, body) => {
    const r = await fetch(api + p, { method, signal: AbortSignal.timeout(30000), body: body && JSON.stringify(body),
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${process.env.GITHUB_TOKEN}` } });
    if (r.status === 404 && method === 'GET') return null;
    if (!r.ok) throw new Error(`GitHub ${method} ${p}: HTTP ${r.status}`);
    return r.json();
  });
  console.log(`published ${words(feed)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [cmd, arg] = process.argv.slice(2);
  if (!arg || !['due', 'verify', 'publish'].includes(cmd)) { console.error('usage: mix-job.mjs due <dir> | verify <file> | publish <file>'); process.exit(2); }
  if (cmd === 'verify') console.log(`checked ${words(read(arg).feed)}`);
  else await (cmd === 'due' ? due(arg) : publish(arg));
}
