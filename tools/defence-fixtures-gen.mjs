// Rebuilds tools/defence-fixtures.mjs from the live endpoints.
//
// The fixtures are frozen real data paired with Sleeper's own counts, and
// without this script there is no way to rebuild them: the pairing is the
// whole value of the file, and a hand-edited fixture asserts whatever someone
// typed. Run it only against completed games - Sleeper corrects a stat line
// for a while after a game ends (a week-12 sack number changed between two
// audit runs minutes apart), so a fixture generated from a live slate freezes
// a number that is still moving.
//
// It emits the fields BOTH team-defence sources need, which is wider than any
// one `teamDefence()` reads:
//   - the six a scoring play is read for (`team.id`, both of `type`'s
//     descriptions, the play's own `text`, and the running
//     `awayScore`/`homeScore` the point value is derived from)
//   - the three team stat columns and the two player stat groups
//   - with `--drives`, the play-by-play reduced to `type.text`,
//     `start.team.id`, `end.team.id` and `text`, which is where a fumble
//     recovery and a blocked kick can be counted from and nowhere else
// and the eight Sleeper keys a team defence scores on. Emitting more than the
// current code reads is deliberate: the alternative is a second reduced dump
// in a different shape, and two fixture files reduced to different field sets
// cannot be merged, only regenerated.
//
// Usage, from the repo root:
//   node tools/defence-fixtures-gen.mjs                 the tracked games
//   node tools/defence-fixtures-gen.mjs --drives        ...with play-by-play
//   node tools/defence-fixtures-gen.mjs 401873023:8     ...plus one more game
//   node tools/defence-fixtures-gen.mjs --out /tmp/f.mjs   write elsewhere
//
// Calls ESPN and Sleeper, both free and unauthenticated, about 60 KB a game.

import fs from 'node:fs';
import path from 'node:path';
import { teamDefence } from '../js/espn.js';

const SEASON = '2026';

// The games that carry every trap measured across weeks 1-12. `why` is the
// reason each one is here; read it before changing an expectation, and keep it
// with the game if you add one.
const GAMES = [
  ['401873083', 12, 'PIT @ DEN 27-5: a `Sack Opp Fumble Recovery` (abbreviation SFOP, not TD, and no "touchdown" in its type text), a safety scored by the side that lost, and T.J. Watt credited 0 sacks on his own row while the opponent team line reads 3-37'],
  ['401873024', 8, 'DAL @ ARI 30-33: a `Fumble Return Touchdown` scored by a Dallas TIGHT END recovering his own offence\'s fumble - the type text counts it, the player column vetoes it, and Sleeper gives the defence nothing'],
  ['401873029', 8, 'NYJ @ LV 33-38: a 95-yard kickoff return touchdown, scored by a man who IS in the defensive group, so the column counts it and the type list must not'],
  ['401873080', 12, 'DAL @ PHI 38-39: a blocked-punt return touchdown, same trap, scored by a defensive-group player; Sleeper books it as def_st_td'],
  ['401873028', 8, 'JAX @ IND 42-7: a plain interception return touchdown, and the points-allowed subtraction of exactly 6'],
  ['401873047', 9, 'SF @ LV 38-17: an interception return touchdown ESPN typed `Fumble Recovery (Own)` with NO abbreviation. Only the play text says what it was. Costs SF a def_td and LV 6 points allowed if the type text is trusted alone'],
  ['401872941', 2, 'LAC @ LV 14-26: a safety ESPN typed `Pass Incompletion` with no abbreviation, its play text reading "Team Safety". Costs LV the safety and LAC 2 points allowed'],
  ['401872955', 3, 'WSH @ SEA: a plain PASSING touchdown ESPN also typed `Fumble Recovery (Own)` - the same bogus type text as the SF game above, meaning something completely different. Must NOT count as a defensive touchdown'],
  ['401872959', 3, 'TB @ MIN: an 86-yard punt return touchdown scored by a pure returner who is in NO defensive group, so the column never counted it. Subtracting returns from the column over-subtracts here'],

  // The games the weeks 1-12 re-measurement of fumble recoveries and blocked
  // kicks turned up. Each one breaks a rule that passed on weeks 8, 11 and 12
  // alone, which is why the window had to be the whole season.
  ['401872661', 1, 'CHI @ CAR 59-37: a blocked EXTRA POINT, which ESPN gives no play of its own - it is written into the text of the `Passing Touchdown` before it ("R.Fitzgerald extra point is Blocked (D.Odeyingbo)"), so the `Blocked ...` play type alone reads 2 points low. Also the one count in weeks 1-12 that no rule here gets right: Chicago recovered a single fumble, a muffed punt, and Sleeper booked that one event under BOTH fum_rec and def_st_fum_rec'],
  ['401873018', 7, 'TB @ CAR: the OTHER wording for a blocked conversion - "(Ryan Fitzgerald PAT blocked)", inside the parentheses of a `Passing Touchdown`, where the other three in this file read "extra point is Blocked". One wording alone misses this block and its 2 points'],
  ['401872951', 3, 'HOU @ IND: a play carrying TWO fumbles - Houston takes the ball off a sacked Daniel Jones, then fumbles it back to itself - which ESPN types `Fumble Recovery (Own)` from the LAST of them. The recovery Sleeper credits is the one in the middle of the text, so no single type field can be read for it. Also a kickoff recovery that was REVERSED'],
  ['401872991', 5, 'DET @ ARI: Detroit recovers its OWN punt-return fumble while possession changes ARI -> DET because of the punt, so "possession changed" credits a takeaway that never happened. Sleeper gives Detroit nothing'],
  ['401872961', 3, 'LV @ NO: the same trap one step on - Las Vegas intercepts, the interceptor fumbles, and Las Vegas recovers its own ball, with possession reading NO -> LV off the interception. Plus a blocked extra point and two `Sack Opp Fumble Recovery` plays that DO count'],
  ['401872940', 2, 'JAX @ DEN: a Denver recovery wiped out by a penalty enforced as "- No Play". Sleeper credits it to nobody, and both teams end the game on zero fumble recoveries'],
  ['401873006', 6, 'LAC @ KC: a punt-return fumble first ruled recovered by KC and then REVERSED to the Chargers. The text before the reversal has to be discarded, and the corrected narrative still opens with a punt, so Sleeper books it def_st_fum_rec and neither defence scores it'],
  ['401873043', 9, 'LAR @ WSH: the gamebook writes the Rams as `LA`, which matches no ESPN abbreviation. Without that alias the recovering team cannot be resolved and two Rams recoveries vanish'],
  ['401873061', 10, 'LAR @ ARI: the `end.team.id` ESPN itself reports says `end.team.id` says LAR on a fumble its play text says Arizona recovered itself ("recovered by ARZ-T.McBride"). Possession alone credits the Rams a takeaway Sleeper gives nobody'],

  // Games that pin the two play-by-play counts down on weeks 8, 11 and 12,
  // including the cases where the rule must NOT fire.
  ['401873036', 8, 'CHI @ SEA: a `Blocked Field Goal`, the typed blocked-kick path. Every other block in this file is a blocked conversion written into a touchdown play, so without this game the play type itself is untested'],
  ['401873066', 11, 'IND @ HOU: a second `Blocked Field Goal`, in a different week, so the typed path is not resting on one payload'],
  ['401873023', 8, 'CAR @ GB: the CONTRAST to Chicago week 1 - Carolina recovers a muffed punt and Sleeper books it as def_st_fum_rec ONLY, leaving fum_rec to the one real takeaway. This is what the normal case looks like, and it is why counting the muff would break more than it fixes'],
  ['401873068', 11, 'BAL @ CAR: a `Muffed Punt Recovery (Opponent)` alongside a real takeaway, the same split again - the special-teams recovery must stay out of fum_rec'],
  ['401873076', 11, 'PIT @ PHI: a special-teams recovery and NOTHING else - Pittsburgh reads def_st_fum_rec 1, fum_rec 0. Note the id looks like a week-12 game and is week 11'],
  ['401873026', 8, 'BAL @ BUF: two recoveries for one side in one game, a `Sack Opp Fumble Recovery` and an opponent recovery, so the count is not just a boolean'],
  ['401873025', 8, 'ATL @ TB: a game where NOTHING counts - a `Fumble Recovery (Own)` and a fumble that went out of bounds, both sides on zero. The case a rule that fires too eagerly fails'],
  ['401873082', 12, 'KC @ BUF: the same, a week later - a `Fumble Recovery (Own)` and no takeaway for either side'],
];

// Sleeper and ESPN disagree on three abbreviations. Getting this wrong does
// not throw: it silently pairs a real payload with an all-zero truth, and the
// fixture then asserts that a defence scored nothing. It did, for WSH, until
// the test started failing against a game everyone could see points in.
const ALIAS = {
  WSH: 'WAS', WAS: 'WSH',
  JAX: 'JAC', JAC: 'JAX',
  LV: 'LVR', LVR: 'LV',
};

// Every key a team defence can score on, so the file serves both the counts
// read off the box score and the two read off the play-by-play.
// `def_st_fum_rec` is not scored by the defaults and nothing reads it for
// points. It is frozen anyway because it is what distinguishes a recovery on
// special teams from a defensive takeaway, and one week-1 team-week where
// Sleeper set both keys for the same event is asserted against it.
const TRUTH_KEYS = ['sack', 'int', 'fum_rec', 'def_td', 'safe', 'blk_kick', 'pts_allow', 'yds_allow',
  'def_st_fum_rec'];

// The three player columns that are summed. Zero rows cannot change a sum, so
// they are dropped; names ride along for readability and nothing reads them.
const KEEP = ['sacks', 'interceptions', 'defensiveTouchdowns'];
const TEAM_STATS = ['sacksYardsLost', 'fumblesLost', 'totalYards'];

/* ---------- arguments ---------- */

const argv = process.argv.slice(2);
let withDrives = false;
let outPath = path.join('tools', 'defence-fixtures.mjs');
const extra = [];

for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === '--drives') { withDrives = true; continue; }
  if (a === '--out') { outPath = argv[i += 1]; continue; }
  if (a === '--help' || a === '-h') {
    console.log('usage: node tools/defence-fixtures-gen.mjs [--drives] [--out PATH] [GAMEID:WEEK ...]');
    process.exit(0);
  }
  const m = /^(\d{9,})(?::(\d{1,2}))?$/.exec(a);
  if (!m) {
    console.error(`unrecognised argument "${a}" - a game is GAMEID:WEEK, e.g. 401873023:8`);
    process.exit(2);
  }
  if (!m[2]) {
    console.error(`game ${m[1]} needs its week: "${m[1]}:8". The week picks the Sleeper stats file,`
      + ' and guessing it would pair the payload with another week\'s counts.');
    process.exit(2);
  }
  extra.push([m[1], Number(m[2]), 'added on the command line - replace this with the trap it carries']);
}

if (!outPath) {
  console.error('--out needs a path');
  process.exit(2);
}

const games = [...GAMES, ...extra];
const seen = new Set();
for (const [id] of games) {
  if (seen.has(id)) {
    console.error(`game ${id} is listed twice`);
    process.exit(2);
  }
  seen.add(id);
}

/* ---------- fetching ---------- */

const getJson = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${url}`);
  return r.json();
};

const str = (v) => String(v ?? '');

// Reduce one play to the four fields a fumble recovery or a blocked kick is
// counted from. `end.team` is the load-bearing one: it is ESPN's adjudicated
// possession, so a play whose text names a recovery and was then reversed does
// not read as one.
const reducePlay = (p) => ({
  type: { text: p?.type?.text },
  start: { team: { id: str(p?.start?.team?.id) } },
  end: { team: { id: str(p?.end?.team?.id) } },
  text: p?.text,
});

// The counts `teamDefence()` reads out of a summary, flattened so two
// summaries can be compared. This is what makes a reduced fixture worth
// anything: the file is a subset of ESPN's payload chosen by hand, and if the
// subset drops a field the code reads, the fixture quietly encodes different
// behaviour from the real thing. The test would still pass - against a
// scenario that never happened. So the reduction is checked against the whole
// summary before anything is written, and a mismatch refuses the write.
//
// It also makes `--drives` self-enforcing: once `teamDefence()` counts fumble
// recoveries and blocked kicks off the play-by-play, a reduction without the
// drives will not match the full summary, and this guard stops it rather than
// freezing a file that reads "no fumbles, no blocks" for 26 real games.
//
// What it does NOT cover, measured rather than assumed: dropping each play's
// running `awayScore`/`homeScore` from the reduction passes this guard. That
// is a true statement about these 26 games, not a hole - `teamDefence()`
// falls back to the descriptions when a play carries no score, and on every
// real game here the fallback reaches the same counts. The score only changes
// an answer on a 2-point conversion typed as a touchdown, and the one case of
// that is synthetic, built inside `defence-test.mjs` rather than fetched. So
// the score fields are carried for the fixture game that will eventually need
// them; do not drop them because this guard stays quiet.
const defenceShape = (summary) => JSON.stringify(
  [...teamDefence(summary).entries()].sort((a, b) => a[0].localeCompare(b[0])),
);

// Which games a week actually contains, straight from ESPN's own scoreboard.
//
// The `:week` on a game picks the Sleeper stats file, so a wrong week pairs a
// real payload with another week's counts. That is worse than it sounds. An
// unresolved abbreviation yields zeroes, which look like a bug; a wrong week
// yields plausible numbers, and the suite goes red on whichever assertion the
// two weeks happen to disagree about - which is a trap in some other game,
// pointing at a rule that was never broken. One of these cost a week of the
// wrong suspicion: 401873076 is week 11 (PIT at PHI), the ids are not ordered
// by week, and both teams also played in week 12, so every abbreviation
// resolved and the only symptom would have been a fumble-recovery assertion
// failing for no reason.
//
// The scoreboard lists its own event ids, so membership is free to check.
const boardCache = new Map();
const weekEvents = async (week) => {
  if (!boardCache.has(week)) {
    const d = await getJson('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard'
      + `?dates=${SEASON}&seasontype=2&week=${week}`);
    boardCache.set(week, new Set((d?.events || []).map((e) => String(e?.id))));
  }
  return boardCache.get(week);
};

// Probe the weeks either side, so a near miss says which week to use rather
// than only that this one is wrong. Only runs when a game has already failed.
const findWeek = async (id, given) => {
  for (const w of [given - 1, given + 1, given - 2, given + 2]) {
    if (w < 1 || w > 18) continue;
    if ((await weekEvents(w)).has(id)) return w;
  }
  return null;
};

const sleeperCache = new Map();
const out = [];

for (const [id, week, why] of games) {
  if (!(await weekEvents(week)).has(id)) {
    const actual = await findWeek(id, week);
    throw new Error(`game ${id} is not in week ${week} of the ${SEASON} regular season.`
      + (actual ? ` ESPN's scoreboard has it in week ${actual} - use "${id}:${actual}".` : '')
      + ' The week picks the Sleeper stats file, so going on would pair this payload with'
      + " another week's counts, and the assertion that failed would be in some other game.");
  }

  const d = await getJson(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`);

  if (!sleeperCache.has(week)) {
    sleeperCache.set(week, await getJson(`https://api.sleeper.app/v1/stats/nfl/regular/${SEASON}/${week}`));
  }
  const sl = sleeperCache.get(week);

  const competitors = d?.header?.competitions?.[0]?.competitors;
  if (!Array.isArray(competitors) || competitors.length !== 2) {
    throw new Error(`game ${id}: expected two competitors, got ${competitors?.length}`);
  }

  const abbrOf = new Map();
  for (const c of competitors) abbrOf.set(str(c?.team?.id), c?.team?.abbreviation);

  const payload = {
    header: {
      competitions: [{
        // The abbreviation rides along because a fumble recovery is credited
        // by the team code written in the play text, and `teamDefence()`
        // resolves that code against this list. Without it the count reads
        // `null` for every team - which the equivalence guard below catches.
        competitors: competitors.map((c) => ({
          team: { id: str(c?.team?.id), abbreviation: c?.team?.abbreviation },
          score: c?.score,
        })),
      }],
    },
    scoringPlays: (d?.scoringPlays || []).map((p) => ({
      team: { id: str(p?.team?.id) },
      type: { abbreviation: p?.type?.abbreviation, text: p?.type?.text },
      text: p?.text,
      awayScore: p?.awayScore,
      homeScore: p?.homeScore,
    })),
    boxscore: {
      teams: (d?.boxscore?.teams || []).map((t) => ({
        team: { id: str(t?.team?.id) },
        statistics: (t?.statistics || [])
          .filter((s) => TEAM_STATS.includes(s?.name))
          .map((s) => ({ name: s.name, displayValue: s.displayValue })),
      })),
      players: (d?.boxscore?.players || []).map((g) => ({
        team: { id: str(g?.team?.id) },
        statistics: (g?.statistics || [])
          .filter((c) => c?.name === 'defensive' || c?.name === 'interceptions')
          .map((c) => {
            const idx = KEEP.map((k) => (c?.keys || []).indexOf(k));
            const athletes = (c?.athletes || []).map((a) => ({
              name: a?.athlete?.displayName,
              stats: idx.map((i) => (i < 0 ? '0' : str(a?.stats?.[i] ?? '0'))),
            })).filter((a) => a.stats.some((v) => Number(v) > 0));
            return { name: c.name, keys: KEEP, athletes };
          }),
      })),
    },
  };

  if (withDrives) {
    const prev = Array.isArray(d?.drives?.previous) ? d.drives.previous : [];
    const cur = Array.isArray(d?.drives?.current?.plays) ? d.drives.current.plays : [];
    payload.drives = {
      previous: prev.map((dr) => ({
        plays: (Array.isArray(dr?.plays) ? dr.plays : []).map(reducePlay),
      })),
      current: { plays: cur.map(reducePlay) },
    };
    const n = payload.drives.previous.reduce((a, dr) => a + dr.plays.length, 0) + cur.length;
    if (!n) {
      throw new Error(`game ${id}: --drives was asked for but the summary carries no play-by-play.`
        + ' A fixture with an empty play list would assert "no fumbles, no blocks" for a real game.');
    }
  }

  const whole = defenceShape(d);
  const reduced = defenceShape(payload);
  if (whole !== reduced) {
    throw new Error(`game ${id}: the reduced payload does not count the same as the whole summary,`
      + ' so this fixture would test a scenario ESPN never served.'
      + ` Something teamDefence() reads is not being carried over${withDrives ? '' : ' - try --drives'}.`
      + `\n  whole summary: ${whole}`
      + `\n  reduced:       ${reduced}`);
  }

  // Pair with Sleeper, loudly. A missing record is the one failure mode that
  // looks like data: it would freeze a defence that scored as having scored
  // nothing, and every assertion against it would pass.
  const truth = {};
  for (const [, ab] of abbrOf) {
    const rec = sl?.[ab] ?? sl?.[ALIAS[ab]];
    if (!rec) {
      throw new Error(`game ${id} week ${week}: Sleeper has no stats row for "${ab}"`
        + `${ALIAS[ab] ? ` (nor for "${ALIAS[ab]}")` : ''}.`
        + ' Pairing it with zeroes would freeze a wrong truth that nothing can catch -'
        + ' add the abbreviation to ALIAS in this file instead.');
    }
    truth[ab] = Object.fromEntries(TRUTH_KEYS.map((k) => [k, rec[k] ?? 0]));
  }

  out.push({ id, week, why, abbr: Object.fromEntries(abbrOf), payload, truth });
}

/* ---------- writing ---------- */

const header = `// Real ESPN summary fragments for the games of 2026 weeks 1-12 that carry
// every trap in team-defence counting, each paired with the counts Sleeper's
// own weekly stats file awarded for the same team-week.
//
// GENERATED by tools/defence-fixtures-gen.mjs, then frozen. Do not hand-edit:
// rerun the generator, and only against completed games. The pairing is the
// whole point - a fixture without its upstream truth tests nothing.
//
// Reduced to the fields a team defence is counted from: the three stat columns
// and the two player groups, and only the player rows with a non-zero value
// among them, since the code sums and a zero row cannot change a sum. Each
// scoring play keeps its running \`awayScore\`/\`homeScore\`, because the play's
// point value is derived from those - ESPN has been caught mislabelling both
// \`type.abbreviation\` and \`type.text\`, and the score is the one number that
// cannot lie. Generated with \`--drives\`, each entry also carries the
// play-by-play reduced to four fields, which is the only source for a fumble
// recovery or a blocked kick. Athlete names are for readability; nothing reads
// them.
//
// \`why\` on each entry names the trap it exists for. Read it before changing
// an expectation.
`;

const body = `${header}export const DEFENCE_FIXTURES = ${JSON.stringify(out, null, 2)};\n`;

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, body);

console.log(`wrote ${outPath}  ${(Buffer.byteLength(body) / 1024).toFixed(1)} KB`
  + `  ${out.length} games${withDrives ? ', with play-by-play' : ''}`);
for (const g of out) {
  const sides = Object.values(g.abbr).join('/');
  console.log(`  ${g.id} wk${String(g.week).padStart(2)} ${sides.padEnd(9)} ${JSON.stringify(g.truth)}`);
}
