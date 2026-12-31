// This week's projections, part ours and part Sleeper's: the pure half.
//
// Ours come from one small file a GitHub job writes through the season
// (.github/workflows/projections.yml): the points our own models give each
// player this week, by Sleeper id. The mixing happens here, in the browser, so
// Sleeper's numbers are never copied into a file of ours.
//
// Where the mix is used, and where it is not:
//   used:     the best lineup, the start/sit order and Streamers - the choices
//             made this week, before a player's kickoff
//   not used: the win odds and everything built on them (their constants were
//             fitted on Sleeper's projections, winprob-consts.js), any later
//             week (the models only forecast this one), and the pages that
//             grade Sleeper against what players scored (projacc, projrecord)
//
// The page never mixes quietly on a file that is missing, old, for another
// week, or made for other scoring rules. It uses Sleeper alone and says why.
//
// Tested offline by tools/mix-test.mjs.

export const FEED_URL = 'https://raw.githubusercontent.com/Kejjeh/nfl-gamezone/projections-feed/mix.json';
export const SCHEMA = 'gamezone.mix/1';

// Nothing changes on the page before this season.
export const FIRST_SEASON = 2027;

// Our share of each position's number; the rest is Sleeper's. Chosen on weeks
// 4-18 of 2022-2025 and graded on every week since (README, "Our projections").
export const SHARE = Object.freeze({ QB: 0.8, RB: 0.5, WR: 0.5, TE: 0.8, K: 1, DEF: 0.8 });

// The job runs every day in season, so a file older than this missed a day.
export const STALE_HOURS = 36;

// Rules in the league's settings that our points leave out on purpose: returns
// changed 43 of 12,043 graded player games. Any other rule we do not know, or
// know with another value, means the file was made for another league.
const LEFT_OUT = new Set(['st_td', 'st_ff', 'st_fum_rec', 'fum_rec_td']);

const finite = (x) => typeof x === 'number' && Number.isFinite(x);

// The file, checked. Throws on anything this code was not written for.
export function readFeed(json) {
  const bad = (what) => { throw new Error(`projections file: ${what}`); };
  if (!json || typeof json !== 'object' || Array.isArray(json)) bad('not an object');
  if (json.schema !== SCHEMA) bad(`schema ${JSON.stringify(json.schema)}, expected ${SCHEMA}`);
  if (!Number.isInteger(json.season) || !Number.isInteger(json.week)) bad('no season or week');
  const builtMs = Date.parse(json.built);
  if (!Number.isFinite(builtMs)) bad('no readable build time');
  if (!json.rules || typeof json.rules !== 'object') bad('no scoring rules');
  if (!json.players || typeof json.players !== 'object' || Array.isArray(json.players)) bad('no players');
  if (!Array.isArray(json.outs) || !Array.isArray(json.missing)) bad('no list of who was out');
  const players = new Map();
  for (const [pid, v] of Object.entries(json.players)) {
    if (!Array.isArray(v) || !(v[0] in SHARE) || !finite(v[1]) || v[1] < -10 || v[1] > 80) bad(`a bad row for ${pid}`);
    players.set(pid, { pos: v[0], pts: v[1] });
  }
  if (!players.size) bad('no players');
  return { season: json.season, week: json.week, builtMs, rules: json.rules, players,
    outs: new Set(json.outs.map(String)), missing: new Set(json.missing.map(String)), weather: json.weather };
}

// The first scoring rule on which the league and the file differ, or null.
export function ruleGap(rules, league) {
  for (const k of new Set([...Object.keys(rules), ...Object.keys(league || {})])) {
    if (LEFT_OUT.has(k)) continue;
    if (Math.abs((Number(rules[k]) || 0) - (Number(league?.[k]) || 0)) > 1e-6) return k;
  }
  return null;
}

// Why this file cannot be used now, in words for the page, or null.
export function whyNot(feed, { season, week, scoring, nowMs, err = null }) {
  if (!feed) return err ? 'our projections could not be loaded' : 'our projections are loading';
  if (feed.season !== season || feed.week !== Number(week)) return `our projections are for week ${feed.week} of ${feed.season}`;
  const ageH = (nowMs - feed.builtMs) / 3600000;
  if (ageH > STALE_HOURS) return `our projections are ${Math.round(ageH / 24) || 1} day${Math.round(ageH / 24) > 1 ? 's' : ''} old`;
  if (!scoring || !Object.keys(scoring).length) return 'your league’s scoring rules have not loaded';
  const k = ruleGap(feed.rules, scoring);
  if (k) return `your league scores ${k} differently from our projections`;
  return null;
}

// One player's number: { pts, ours } where `ours` says whether the mix was
// used. `sleeper` is his Sleeper projection under the league's rules.
//
// A team-mate ruled out after the file was made is not corrected here: the job
// runs again before kickoffs for that. Going by Sleeper alone for such teams
// was tested and scored no better than leaving them (README).
export function mixed(feed, { pid, pos, sleeper }) {
  const f = feed?.players.get(String(pid));
  if (!f || f.pos !== pos || !finite(sleeper) || feed.missing.has(pos)) return { pts: sleeper, ours: false };
  return { pts: SHARE[pos] * f.pts + (1 - SHARE[pos]) * sleeper, ours: true };
}

// winprob.buildSide() starters with the mix as their projection. A player who
// has kicked off, is out, has no game or has no Sleeper row is left as he is.
export function mixSide(side, points) {
  return { ...side, starters: (side?.starters || []).map((s) => (
    !s.pid || s.pid === '0' || s.started || s.out || s.noGame || !s.projected ? s
      : { ...s, proj: points(s.pid, s.pos, s.proj).pts, sleeperProj: s.proj })) };
}

// The Streamers list (streamers.js) with the mix as each projection, in the
// same order it uses: gain over the slot, then projection, then id. The slot a
// pickup would fill comes from a lineup already mixed (mixSide).
export function mixPickups(list, points) {
  return list.map((x) => { const proj = points(x.pid, x.pos, x.proj).pts; return { ...x, proj, gain: proj - x.target.proj }; })
    .sort((a, b) => (b.gain - a.gain) || (b.proj - a.proj) || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0));
}

// Single swaps (winprob.startSit) ranked with the mix while the win chance they
// start from stays the header's, on Sleeper's numbers alone. In each swap the
// newcomer counts as the starter he replaces plus what the mix says he is worth
// more: only the difference between the two is ours.
export function mixSwaps({ mine, mixedMine, theirs, slots, mixedBench, startSit }) {
  const whole = startSit({ mine, theirs, slots, bench: [] });
  if (whole.error) return whole;
  const swaps = mine.starters.flatMap((cur, i) => {
    const counts = cur.pid && cur.pid !== '0' && cur.projected && !cur.out && !cur.noGame;
    const bench = mixedBench.map((b) => (counts ? { ...b, proj: Math.max(0, cur.proj + b.proj - mixedMine.starters[i].proj) } : b));
    return startSit({ mine, theirs, slots: slots.map((s, k) => (k === i ? s : 'BN')), bench }).swaps;
  });
  return { ...whole, swaps: swaps.sort((x, y) => y.delta - x.delta) };
}

const SHARE_WORDS = 'ours alone for kickers, 80% ours for QB, TE and defense, half for RB and WR';

// The line under a list that uses the mix, or that fell back from it.
export function describe(ctx) {
  if (!ctx) return '';
  if (!ctx.on) return `Projections: Sleeper’s alone, because ${ctx.why}.`;
  const h = Math.max(0, (ctx.nowMs - ctx.feed.builtMs) / 3600000);
  const age = h < 1 ? 'under an hour ago' : `${Math.round(h)} hour${Math.round(h) === 1 ? '' : 's'} ago`;
  const gone = [...ctx.feed.missing];
  return [`Projections: our models mixed with Sleeper’s (${SHARE_WORDS}), made ${age}.`,
    gone.length ? `Sleeper’s alone for ${gone.join(', ')} this time: our numbers failed a check.` : ''].filter(Boolean).join(' ');
}
