// Team-defence counting, against Sleeper's own numbers.
//
//   node tools/defence-test.mjs        expect: 0 failed
//
// Offline and deterministic: every input is a frozen fragment of a real ESPN
// summary in `defence-fixtures.mjs`, paired with the counts Sleeper's weekly
// stats file awarded the same team-week. Belongs in CI.
//
// Every count a team defence has, and every obvious source for it, is wrong in
// some way that looks perfectly fine on screen. The 26 games here are the ones
// that prove it, drawn from a measurement of the 348 team-sides of weeks 1-12
// that had settled at the time.
// A defence reading 21 where Sleeper read 28 is what sent us looking.
//
// Fumble recoveries and blocked kicks ARE asserted. Both used to be excluded -
// `fumblesLost` overcounted recoveries by including special-teams ones (323 of
// 348), and a blocked kick was counted nowhere at all - and both now come off
// the play-by-play, which reads 347/348 and 348/348 against Sleeper.
//
// The single exception is named and asserted on its own below: in week 1
// Sleeper booked one Chicago muffed-punt recovery under both `fum_rec` and
// `def_st_fum_rec`, and that is the one count in weeks 1-12 that no rule here
// reproduces. It is asserted BOTH ways round, so a Sleeper correction trips
// this test rather than passing unnoticed.
import { teamDefence } from '../js/espn.js';
import { defensePoints, rules } from '../js/scoring.js';
import { DEFENCE_FIXTURES } from './defence-fixtures.mjs';

let passed = 0, failed = 0;

function eq(got, want, what) {
  if (got === want) { passed++; return; }
  failed++;
  console.log(`FAIL ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

function ok(cond, what) {
  if (cond) { passed++; return; }
  failed++;
  console.log(`FAIL ${what}`);
}

// Sleeper counted one event twice: Chicago's only week-1 recovery was a muffed
// punt, booked under `def_st_fum_rec` AND `fum_rec`. Every other team-side in
// weeks 1-12 keeps special-teams recoveries out of `fum_rec`, so counting the
// muff would break the many sides that get it right to fix this one. The
// blanket loop skips this one count and rule 18 asserts both halves of it.
const UPSTREAM_DOUBLE_BOOK = { id: '401872661', abbr: 'CHI' };

const side = (id, abbr) => {
  const fx = DEFENCE_FIXTURES.find((f) => f.id === id);
  if (!fx) throw new Error(`no fixture ${id}`);
  const entry = Object.entries(fx.abbr).find(([, a]) => a === abbr);
  if (!entry) throw new Error(`no team ${abbr} in fixture ${id}`);
  return teamDefence(fx.payload).get(entry[0]);
};

/* ------------------------------------- every fixture, against Sleeper */

for (const fx of DEFENCE_FIXTURES) {
  const out = teamDefence(fx.payload);
  for (const [tid, ab] of Object.entries(fx.abbr)) {
    const d = out.get(tid);
    const truth = fx.truth[ab];
    const tag = `week ${fx.week} ${ab}`;
    ok(!!d, `${tag}: a defence row exists`);
    if (!d || !truth) continue;
    eq(d.sacks, truth.sack, `${tag} sacks`);
    eq(d.ints, truth.int, `${tag} interceptions`);
    if (!(fx.id === UPSTREAM_DOUBLE_BOOK.id && ab === UPSTREAM_DOUBLE_BOOK.abbr)) {
      eq(d.fumRec, truth.fum_rec, `${tag} fumble recoveries`);
    }
    eq(d.blkKick, truth.blk_kick, `${tag} blocked kicks`);
    eq(d.defTd, truth.def_td, `${tag} defensive touchdowns`);
    eq(d.safeties, truth.safe, `${tag} safeties`);
    eq(d.ptsAllowed, truth.pts_allow, `${tag} points allowed`);
    eq(d.ydsAllowed, truth.yds_allow, `${tag} yards allowed`);
  }
}

/* ---------------------------------------- each trap, named individually */

// 1. A `Sack Opp Fumble Recovery` is a defensive touchdown. Its type text
//    carries no "touchdown" and its abbreviation is `SFOP`, not `TD`, so any
//    rule gated on either of those misses it. This is the Pittsburgh bug.
eq(side('401873083', 'PIT').defTd, 2, 'PIT wk12: both defensive touchdowns counted');

// 2. Sacks come from the opponent's team line, never from summing player rows:
//    T.J. Watt's own row reads 0 on the strip-sack.
eq(side('401873083', 'PIT').sacks, 3, 'PIT wk12: sacks from the opponent team stat');

// 3. Points allowed drops 6 per defensive touchdown and 2 per safety, and
//    nothing else - the conversion kicks after Pittsburgh's two defensive
//    scores still count against Denver (15, not 13).
eq(side('401873083', 'DEN').ptsAllowed, 15, 'DEN wk12: conversion kicks still charged');
eq(side('401873083', 'PIT').ptsAllowed, 3, 'PIT wk12: the safety is not charged');
eq(side('401873028', 'IND').ptsAllowed, 36, 'IND wk8: exactly 6 off for the interception return');

// 4. A special-teams return touchdown is charged in full, and is not a
//    defensive touchdown for the side that scored it - even though the player
//    `defensiveTouchdowns` column counts it when the scorer happens to be a
//    defensive-group player, as these two were.
eq(side('401873029', 'NYJ').ptsAllowed, 38, 'NYJ wk8: kickoff return charged in full');
eq(side('401873029', 'LV').defTd, 0, 'LV wk8: kickoff return is not a defensive touchdown');
eq(side('401873080', 'PHI').defTd, 0, 'PHI wk12: blocked punt is not a defensive touchdown');

// 5. ...and the column is still needed, because the type text alone counts a
//    touchdown the OFFENCE scored: a Dallas tight end recovering his own
//    side's fumble in the end zone, typed `Fumble Return Touchdown`.
eq(side('401873024', 'DAL').defTd, 0, 'DAL wk8: an offensive fumble recovery is not a defensive touchdown');
eq(side('401873024', 'ARI').ptsAllowed, 30, 'ARI wk8: that touchdown is still charged in full');

// 6. `type.text` itself lies. `Fumble Recovery (Own)` appeared twice in weeks
//    1-12 and meant two different things; only the play's own sentence
//    distinguishes them. Trusting the type text alone costs San Francisco a
//    defensive touchdown and Las Vegas six points allowed.
eq(side('401873047', 'SF').defTd, 1, 'SF wk9: an interception return mistyped `Fumble Recovery (Own)`');
eq(side('401873047', 'LV').ptsAllowed, 32, 'LV wk9: and the 6 comes off the opponent');
eq(side('401872955', 'SEA').defTd, 0, 'SEA wk3: the same bogus type text on a plain passing touchdown');

// 7. A safety can arrive typed `Pass Incompletion` with no abbreviation at all,
//    recognisable only by its play text ending "Safety".
eq(side('401872941', 'LV').safeties, 1, 'LV wk2: a safety typed `Pass Incompletion`');
eq(side('401872941', 'LAC').ptsAllowed, 24, 'LAC wk2: and the 2 comes off the opponent');

// 8. The return touchdown that the column never counted. Myles Price's 86-yard
//    punt return was scored by a man in no defensive group, so Minnesota's
//    column reads 0 - subtracting returns FROM the column over-subtracts here.
eq(side('401872959', 'MIN').defTd, 0, 'MIN wk3: a pure returner the column never counted');
eq(side('401872959', 'TB').ptsAllowed, 23, 'TB wk3: the punt return is charged in full');

/* --------- the case no real game has yet produced, which the old rule broke */

// A team with BOTH a special-teams return touchdown by a non-defender AND a
// genuine defensive touchdown. Subtracting the return from the column cancels
// the real one: the defence silently loses 6 and its opponent is overcharged by
// 6. No game in weeks 1-12 has both, so this is built from the exact shapes
// measured above - MIN week 3's returner absent from the group, and any
// pick-six's scorer present in it.
const BOTH = {
  header: { competitions: [{ competitors: [{ team: { id: '1' }, score: 14 }, { team: { id: '2' }, score: 0 }] }] },
  scoringPlays: [
    {
      team: { id: '1' },
      type: { abbreviation: 'TD', text: 'Punt Return Touchdown' },
      text: 'Myles Price 86 Yd Punt Return (Will Reichard Kick)',
      awayScore: 7, homeScore: 0,
    },
    {
      team: { id: '1' },
      type: { abbreviation: 'TD', text: 'Interception Return Touchdown' },
      text: 'Devin Lloyd 16 Yd Interception Return (Ryan Fitzgerald Kick)',
      awayScore: 14, homeScore: 0,
    },
  ],
  boxscore: {
    teams: [
      { team: { id: '1' }, statistics: [{ name: 'totalYards', displayValue: '300' }] },
      { team: { id: '2' }, statistics: [{ name: 'totalYards', displayValue: '200' }] },
    ],
    players: [
      {
        team: { id: '1' },
        statistics: [{
          name: 'defensive',
          keys: ['sacks', 'interceptions', 'defensiveTouchdowns'],
          // Only the pick-six scorer. The punt returner is not a defender and
          // so appears in no defensive row at all - measured, not assumed.
          athletes: [{ name: 'Devin Lloyd', stats: ['0', '1', '1'] }],
        }],
      },
      { team: { id: '2' }, statistics: [] },
    ],
  },
};
const both = teamDefence(BOTH);
eq(both.get('1').defTd, 1, 'both kinds in one game: the real defensive touchdown survives');
eq(both.get('2').ptsAllowed, 8, 'both kinds in one game: 6 off for it, the return charged in full');
eq(both.get('1').ptsAllowed, 0, 'both kinds in one game: a shutout is still a shutout');

// The point-value gate, which nothing above exercises. A defensive two-point
// conversion is worth 2 and is not a touchdown, however its play text reads -
// one occurred in week 7 ("Zyon McCollum Defensive PAT Conversion", abbr D2P),
// and Sleeper scores it as `def_2pt`, not `def_td`. The wording below is
// synthetic: the real one says "Conversion" and would be rejected by the
// patterns anyway, so only the +2 value can carry this.
const TWO_POINTER = {
  header: { competitions: [{ competitors: [{ team: { id: '1' }, score: 2 }, { team: { id: '2' }, score: 0 }] }] },
  scoringPlays: [{
    team: { id: '1' },
    type: { abbreviation: 'D2P', text: 'Defensive 2pt Conversion' },
    text: 'Zyon McCollum 4 Yd Fumble Return (Defensive PAT Conversion)',
    awayScore: 2, homeScore: 0,
  }],
  boxscore: {
    teams: [{ team: { id: '1' }, statistics: [] }, { team: { id: '2' }, statistics: [] }],
    players: [
      {
        team: { id: '1' },
        statistics: [{
          name: 'defensive',
          keys: ['sacks', 'interceptions', 'defensiveTouchdowns'],
          athletes: [{ name: 'Zyon McCollum', stats: ['0', '0', '1'] }],
        }],
      },
      { team: { id: '2' }, statistics: [] },
    ],
  },
};
const twoPt = teamDefence(TWO_POINTER);
eq(twoPt.get('1').defTd, 0, 'a 2-point play is not a touchdown whatever its text says');
eq(twoPt.get('2').ptsAllowed, 2, 'and nothing is deducted from the opponent for it');

/* ------------------------------------------------------ degrade, never throw */

// ESPN is undocumented and serves a summary with no boxscore for a game that
// has not kicked off. A missing or malformed field must cost one row, never the
// whole box score: a throw here takes the game's player stats, win probability
// and drives with it.
ok(teamDefence(undefined).size === 0, 'no payload yields no rows');
ok(teamDefence({}).size === 0, 'empty payload yields no rows');
ok(teamDefence({ boxscore: { players: [] } }).size === 0, 'no player groups yields no rows');

// A non-array where a list belongs. Truthy-testing these threw "not iterable".
for (const [what, payload] of [
  ['scoringPlays', { scoringPlays: {}, boxscore: { players: [] } }],
  ['boxscore.players', { boxscore: { players: {} } }],
  ['boxscore.teams', { boxscore: { teams: {}, players: [] } }],
  ['competitors', { header: { competitions: [{ competitors: {} }] }, boxscore: { players: [] } }],
  ['statistics', { boxscore: { players: [{ team: { id: '1' }, statistics: {} }] } }],
  ['athletes', { boxscore: { players: [{ team: { id: '1' }, statistics: [{ name: 'defensive', keys: [], athletes: {} }] }] } }],
  ['drives', { drives: {}, boxscore: { players: [] } }],
  ['drives.previous', { drives: { previous: {} }, boxscore: { players: [] } }],
  ['drives.previous[].plays', { drives: { previous: [{ plays: {} }] }, boxscore: { players: [] } }],
  ['drives.current.plays', { drives: { current: { plays: {} } }, boxscore: { players: [] } }],
]) {
  let threw = null;
  try { teamDefence(payload); } catch (e) { threw = e; }
  ok(threw === null, `a non-array ${what} does not throw (${threw && threw.message})`);
}

// A short `stats` row, a `keys` array missing the column, and a scoring play
// with no team: all must be survivable.
ok((() => {
  try {
    teamDefence({
      scoringPlays: [{ type: { text: 'Interception Return Touchdown' }, text: 'x', awayScore: 7, homeScore: 0 }],
      boxscore: {
        players: [{
          team: { id: '1' },
          statistics: [{ name: 'defensive', keys: ['sacks', 'interceptions', 'defensiveTouchdowns'], athletes: [{ stats: ['1'] }] }],
        }],
      },
    });
    return true;
  } catch { return false; }
})(), 'a short stats row and a teamless scoring play do not throw');

/* ------------------------------- fumble recoveries and blocked kicks */

// 9. A fumble recovered on a kickoff or a punt belongs to Sleeper's
//    `def_st_fum_rec`, which full-PPR defaults do not score. The opponent's
//    team-stat `fumblesLost` counts it and so reads high.
eq(side('401873076', 'PIT').fumRec, 0, 'PIT week 11: a kickoff fumble recovery is not a defensive one');
eq(side('401873023', 'CAR').fumRec, 1, 'CAR week 8: the kickoff recovery does not count, the scrimmage one does');
eq(side('401873068', 'CAR').fumRec, 1, 'CAR week 11: two muffed punts out of three fumbles lost');

// 10. ...and a play type naming a fumble is not the source either. Green Bay
//     took one away on a play ESPN typed `Pass Reception` for its main result.
eq(side('401873023', 'GB').fumRec, 1, 'GB week 8: a recovery on a play typed Pass Reception still counts');

// 11. An own recovery never counts, whoever is charged the fumble. Philadelphia
//     recovered its own on a sack; Tampa Bay is charged a lost fumble in the
//     team stat line that no Atlanta player ever recovered.
eq(side('401873076', 'PHI').fumRec, 0, 'PHI week 11: recovering your own fumble is not a takeaway');
eq(side('401873025', 'ATL').fumRec, 0, 'ATL week 8: a lost fumble nobody recovered is no takeaway');

// 12. A reversed play names a recovery in its text and then takes it back.
//     Possession is what decides, so the text alone would count four of these
//     across the slate that Sleeper credits to nobody.
eq(side('401873026', 'BUF').fumRec, 2, 'BUF week 8: the two real recoveries count, the REVERSED one does not');

// 13. Possession alone is not enough either: the Kansas City punter fumbled,
//     recovered his own ball and punted, so the ball changed hands on the play
//     with no recovery by Buffalo at all.
eq(side('401873082', 'BUF').fumRec, 0, 'BUF week 12: a punt after an own recovery is not a takeaway');

// 14. A fumble recovered for a touchdown is still a recovery.
eq(side('401873083', 'PIT').fumRec, 1, 'PIT week 12: the end-zone recovery is also a fumble recovery');

// 15. Blocked kicks: worth 2, in no stat group, and not a scoring play unless
//     returned for a touchdown. The play type is the only source, and it is
//     credited to the side that did NOT have the ball.
eq(side('401873066', 'HOU').blkKick, 1, 'HOU week 11: blocked field goal counted');
eq(side('401873036', 'CHI').blkKick, 1, 'CHI week 8: blocked field goal counted');
eq(side('401873080', 'PHI').blkKick, 1, 'PHI week 12: blocked punt counted');
eq(side('401873066', 'IND').blkKick, 0, 'IND week 11: the kicking team gets nothing');
eq(side('401873036', 'SEA').blkKick, 0, 'SEA week 8: the kicking team gets nothing');
eq(side('401873080', 'DAL').blkKick, 0, 'DAL week 12: the punting team gets nothing');

// 16. A blocked EXTRA POINT gets no play of its own. ESPN writes it into the
//     text of the touchdown play before it, typed `Passing Touchdown` or
//     `Rushing Touchdown`, so the `Blocked ...` play type cannot see it. Four
//     of the 17 blocks in weeks 1-12 are these, and each is worth 2 points.
eq(side('401872661', 'CHI').blkKick, 1, 'CHI week 1: blocked extra point counted');
eq(side('401872961', 'LV').blkKick, 1, 'LV week 3: blocked extra point counted');
eq(side('401872661', 'CAR').blkKick, 0, 'CAR week 1: the kicking team gets nothing for its own block');
eq(side('401872961', 'NO').blkKick, 0, 'NO week 3: the kicking team gets nothing for its own block');

// 17. A PLAY CAN CARRY MORE THAN ONE FUMBLE, and ESPN types the whole play from
//     the LAST of them. Houston took the ball off a sacked Daniel Jones and
//     then fumbled it straight back to itself: the play is typed
//     `Fumble Recovery (Own)` and the recovery Sleeper credits is the one in
//     the middle of the text. Trusting the type loses it; vetoing the type
//     loses it too. Only walking the text in order finds it.
eq(side('401872951', 'HOU').fumRec, 2, 'HOU week 3: the takeaway inside a two-fumble play counts');
eq(side('401872951', 'IND').fumRec, 0, 'IND week 3: and the other side gets nothing from it');

// 18. Possession changes on a punt and on an interception by design, so a
//     possession change is no evidence of a takeaway. Detroit recovered its
//     own punt-return fumble; Las Vegas intercepted and then recovered its own
//     interceptor's fumble. Sleeper credits neither.
eq(side('401872991', 'DET').fumRec, 0, 'DET week 5: recovering your own punt-return fumble is not a takeaway');
eq(side('401872961', 'LV').fumRec, 3, 'LV week 3: the own recovery after an interception does not add a fourth');

// 19. `end.team.id` is sometimes simply wrong. In week 10 its text reads
//     "recovered by ARZ-T.McBride" - Arizona recovering its own fumble - and
//     ESPN's possession field says the Rams.
eq(side('401873061', 'LAR').fumRec, 0, 'LAR week 10: possession disagreeing with the text is not a takeaway');
eq(side('401873061', 'ARI').fumRec, 0, 'ARI week 10: and recovering your own is still nothing');

// 20. A penalty enforced as "- No Play" wipes the play out, recovery included,
//     and text after "the play was REVERSED." replaces everything before it.
//     Ignoring either credited three defences a recovery Sleeper gave nobody.
eq(side('401872940', 'DEN').fumRec, 0, 'DEN week 2: a recovery wiped out by No Play counts for nothing');
eq(side('401873006', 'LAC').fumRec, 0, 'LAC week 6: the reversed punt-return recovery is special teams');
eq(side('401873006', 'KC').fumRec, 1, 'KC week 6: and its real takeaway still counts');

// 21. The gamebook writes six team codes ESPN does not - CLV, ARZ, BLT, HST,
//     WAS, and `LA` for the Rams. Without the alias the recovering team cannot
//     be resolved and the recoveries vanish.
eq(side('401873043', 'LAR').fumRec, 2, 'LAR week 9: the gamebook code LA resolves to the Rams');

// 22. A recovery on a kick or a punt is Sleeper's `def_st_fum_rec`, which the
//     defaults do not score, so it must stay out of `fum_rec`. These are the
//     sides that get it right, and they are why the week-1 Chicago case below
//     is left alone rather than patched around.
eq(side('401873023', 'CAR').fumRec, 1, 'CAR week 8: the muffed punt stays out, the real takeaway stays in');
eq(side('401873068', 'CAR').fumRec, 1, 'CAR week 11: same split a different week');
eq(side('401873076', 'PIT').fumRec, 0, 'PIT week 11: a special-teams recovery and nothing else');

// 23. And the one Sleeper itself counted twice. Asserted both ways round: our
//     count, and what Sleeper's row says, so if Sleeper ever corrects the row
//     this test fails and says so instead of quietly starting to agree.
{
  const fx = DEFENCE_FIXTURES.find((f) => f.id === UPSTREAM_DOUBLE_BOOK.id);
  eq(side(UPSTREAM_DOUBLE_BOOK.id, 'CHI').fumRec, 0,
    'CHI week 1: the muffed punt is special teams, so no defensive recovery');
  eq(fx.truth.CHI.fum_rec, 1,
    'CHI week 1: Sleeper still double-books that muff under fum_rec');
  eq(fx.truth.CHI.def_st_fum_rec, 1,
    'CHI week 1: and books the same event as a special-teams recovery');
}

/* ------- guards no game in weeks 1-12 exercises, built from measured shapes */

// Three things the counting leans on that the 348 measured team-sides happen
// not to discriminate. Each is built from the exact wording ESPN uses, because
// a mutation that survives the real games would otherwise go unnoticed - and
// each of these, left wrong, invents a count rather than losing one.
const synth = (plays, { abbrs = { 1: 'AAA', 2: 'BBB' } } = {}) => ({
  header: {
    competitions: [{
      competitors: Object.entries(abbrs).map(([id, abbreviation]) => ({
        team: { id, abbreviation }, score: 0,
      })),
    }],
  },
  scoringPlays: [],
  boxscore: {
    teams: Object.keys(abbrs).map((id) => ({ team: { id }, statistics: [] })),
    players: Object.keys(abbrs).map((id) => ({ team: { id }, statistics: [] })),
  },
  drives: { previous: [{ plays }], current: { plays: [] } },
});

// A. A fumble AFTER a blocked field goal is still special teams, and the text
//    of such a play does not open with a kick ("C.Santos 23 yard field goal is
//    BLOCKED"), so the play TYPE is the only thing keeping it out of the
//    defensive count. No blocked kick in weeks 1-12 was followed by a fumble,
//    so without this the type check could be deleted and all 26 games would
//    still pass. Sleeper books a recovery like this as `def_st_fum_rec`.
{
  const out = teamDefence(synth([{
    type: { text: 'Blocked Field Goal' },
    start: { team: { id: '1' } },
    end: { team: { id: '2' } },
    text: 'C.Santos 23 yard field goal is BLOCKED (I.Ekonomou), RECOVERED by AAA-J.Doe at AAA 30.'
      + ' J.Doe to AAA 34 for 4 yards (K.Smith). FUMBLES (K.Smith), RECOVERED by BBB-K.Davis at AAA 36.',
  }]));
  eq(out.get('2').fumRec, 0, 'a fumble after a blocked kick is special teams, not a defensive takeaway');
  eq(out.get('1').fumRec, 0, 'and nothing is credited to the kicking side either');
  eq(out.get('2').blkKick, 1, 'while the block itself still counts for the blocking side');
  eq(out.get('1').blkKick, 0, 'and the kicking side gets nothing');
}

// B. Every gamebook code the alias table carries, resolved on a recovery that
//    counts. Four of the six (BLT, HST, WAS, LA) are exercised by real games
//    above; ARZ and CLV are not, so dropping either from the table passed every
//    fixture. Here each code is asserted directly.
for (const [code, abbr] of [
  ['CLV', 'CLE'], ['ARZ', 'ARI'], ['BLT', 'BAL'],
  ['HST', 'HOU'], ['WAS', 'WSH'], ['LA', 'LAR'],
]) {
  const out = teamDefence(synth([{
    type: { text: 'Fumble Recovery (Opponent)' },
    start: { team: { id: '1' } },
    end: { team: { id: '2' } },
    text: `J.Doe pass short right to A.Smith to OPP 24 for 4 yards (B.Jones). FUMBLES (B.Jones), RECOVERED by ${code}-C.Brown at OPP 18.`,
  }], { abbrs: { 1: 'ZZZ', 2: abbr } }));
  eq(out.get('2').fumRec, 1, `the gamebook code ${code} resolves to ${abbr}`);
  eq(out.get('1').fumRec, 0, `and ${code} credits nothing to the fumbling side`);
}

// C. A code that resolves to NEITHER team cannot be credited to anybody. The
//    six above are all that weeks 1-12 contained, so a seventh appearing
//    upstream must lose the recovery loudly - the audit compares against
//    Sleeper - rather than hand it to whoever happened to hold the ball.
{
  const out = teamDefence(synth([{
    type: { text: 'Fumble Recovery (Opponent)' },
    start: { team: { id: '1' } },
    end: { team: { id: '2' } },
    text: 'J.Doe to OPP 24 for 4 yards (B.Jones). FUMBLES (B.Jones), RECOVERED by QQQ-C.Brown at OPP 18.',
  }]));
  eq(out.get('1').fumRec, 0, 'an unknown team code credits the fumbling side nothing');
  eq(out.get('2').fumRec, 0, 'and credits the other side nothing either');
}

// D. Without both sides' abbreviations no code can be resolved, so every
//    recovery would silently come out 0 - an ordinary-looking number. It reads
//    null instead. Blocked kicks do not need the codes and still read.
{
  const bare = synth([{
    type: { text: 'Fumble Recovery (Opponent)' },
    start: { team: { id: '1' } },
    end: { team: { id: '2' } },
    text: 'J.Doe to OPP 24 for 4 yards. FUMBLES (B.Jones), RECOVERED by BBB-C.Brown at OPP 18.',
  }]);
  for (const c of bare.header.competitions[0].competitors) delete c.team.abbreviation;
  const out = teamDefence(bare);
  eq(out.get('1').fumRec, null, 'no abbreviations: fumble recoveries read null, not 0');
  eq(out.get('2').fumRec, null, 'no abbreviations: the other side reads null too');
  eq(out.get('2').blkKick, 0, 'blocked kicks do not need the codes and still read');
}

// 16. Both counts are scored, not merely counted. A weight dropped from
//     defensePoints() leaves every count right and the total wrong, so the
//     wiring is checked on its own rather than through a frozen total.
{
  const r = rules();
  const base = { sacks: 0, ints: 0, fumRec: 0, blkKick: 0, defTd: 0, safeties: 0, ptsAllowed: 21, ydsAllowed: 300 };
  const at = (over) => defensePoints({ ...base, ...over }, r).pts;
  eq(at({ blkKick: 1 }) - at({}), r.blk_kick, 'a blocked kick is worth blk_kick on the total');
  eq(at({ fumRec: 1 }) - at({}), r.fum_rec, 'a fumble recovery is worth fum_rec on the total');
}

// 17. Both live only in the play-by-play, so a payload without one reads null,
//     never 0: `Number(null)` is 0, so a plausible zero would pass against any
//     team Sleeper also credits with none.
{
  const fx = DEFENCE_FIXTURES.find((f) => f.id === '401873066');
  const bare = teamDefence({ ...fx.payload, drives: undefined });
  for (const [tid, ab] of Object.entries(fx.abbr)) {
    eq(bare.get(tid).fumRec, null, `${ab}: fumble recoveries unknown without a play-by-play`);
    eq(bare.get(tid).blkKick, null, `${ab}: blocked kicks unknown without a play-by-play`);
    ok(bare.get(tid).sacks != null, `${ab}: sacks still read without a play-by-play`);
  }
  eq(defensePoints(bare.get(Object.keys(fx.abbr)[0]), rules()).fumRec, null,
    'an unknown count survives scoring as null rather than becoming 0');
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
