// The public half of the projections job (.github/workflows/projections.yml).
//
//   node tools/mix-job.mjs due <dir>       is a new file needed now? Writes due/season/week to
//                                          $GITHUB_OUTPUT and, when it is, Sleeper's rows for the job to <dir>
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
import { readFeed, FEED_URL, SCHEMA } from '../js/mix.js';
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
export function decide({ feed, season, week, outs, kickoffs, nowMs }) {
  const next = [...kickoffs.values()].filter((t) => t > nowMs);
  if (!next.length) return { due: false, why: 'no game left to start this week' };
  const mine = feed && feed.season === season && feed.week === week ? feed : null;
  const d = new Date(nowMs), h = d.getUTCHours() + d.getUTCMinutes() / 60;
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
const FIELDS = ['schema', 'season', 'week', 'built', 'rules', 'weather', 'outs', 'started', 'missing', 'count', 'players'];
export function publishable(json, nowMs) {
  const feed = readFeed(json);
  const extra = Object.keys(json).filter((k) => !FIELDS.includes(k));
  if (extra.length) throw new Error(`unexpected field ${extra[0]}`);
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

async function due(dir) {
  const nowMs = Date.now(), st = await get('https://api.sleeper.app/v1/state/nfl');
  const season = Number(st.season); let week = Number(st.week);
  const say = (r) => { console.log(`due: ${r.due} (${r.why})`); if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `due=${r.due}\nseason=${season}\nweek=${week}\n`); };
  if (st.season_type !== 'regular' || !week) return say({ due: false, why: 'not the regular season' });
  const board = (w) => get(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=${w}&dates=${season}`).then(kickoffsOf);
  let kickoffs = await board(week);
  if (![...kickoffs.values()].some((t) => t > nowMs) && week < 18) { week += 1; kickoffs = await board(week); }
  const rows = await get(`https://api.sleeper.app/projections/nfl/${season}/${week}?season_type=regular${POSITIONS}`);
  const old = await get(`${FEED_URL}?t=${nowMs}`), feed = old && { ...readFeed(old) };
  // A player the file had out, whose game has started since, is not "back".
  if (feed) { const teamOf = new Map(rows.map((r) => [String(r.player_id), r.team || r.player?.team])); feed.startedSince = new Set([...feed.outs].filter((x) => kickoffs.get(teamOf.get(x)) <= nowMs)); }
  const r = decide({ feed, season, week, outs: outsNow(rows, kickoffs, nowMs), kickoffs, nowMs });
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

async function publish(path) {
  const text = readFileSync(path, 'utf8'), feed = publishable(JSON.parse(text), Date.now());
  const api = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/git`;
  const call = async (method, p, body) => {
    const r = await fetch(api + p, { method, signal: AbortSignal.timeout(30000), body: body && JSON.stringify(body),
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${process.env.GITHUB_TOKEN}` } });
    if (r.status === 404 && method === 'GET') return null;
    if (!r.ok) throw new Error(`GitHub ${method} ${p}: HTTP ${r.status}`);
    return r.json();
  };
  // The branch holds this one file and shares no history with main. Every
  // version stays in its log, which is what a later grading of the live
  // numbers reads.
  const head = await call('GET', `/ref/heads/${BRANCH}`);
  const tree = await call('POST', '/trees', { tree: [{ path: FILE, mode: '100644', type: 'blob', content: text }] });
  const commit = await call('POST', '/commits', { message: `Week ${feed.week} of ${feed.season}, ${feed.players.size} players`, tree: tree.sha, parents: head ? [head.object.sha] : [] });
  if (head) await call('PATCH', `/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
  else await call('POST', '/refs', { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
  console.log(`published ${SCHEMA}: week ${feed.week} of ${feed.season}, ${feed.players.size} players`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [cmd, arg] = process.argv.slice(2);
  if (!arg || !['due', 'publish'].includes(cmd)) { console.error('usage: mix-job.mjs due <dir> | publish <file>'); process.exit(2); }
  await (cmd === 'due' ? due(arg) : publish(arg));
}
