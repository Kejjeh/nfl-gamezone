// Team-defence counting, against Sleeper's own numbers.
//
//   node tools/defence-test.mjs        expect: 0 failed
//
// Offline and deterministic: every input is a frozen fragment of a real ESPN
// summary in `defence-fixtures.mjs`, paired with the counts Sleeper's weekly
// stats file awarded the same team-week. Belongs in CI.
//
// Every count a team defence has, and every obvious source for it, is wrong in
// some way that looks perfectly fine on screen. The nine games here are the
// ones that prove it, drawn from a survey of every scoring play of weeks 1-12.
// A defence reading 21 where Sleeper read 28 is what sent us looking.
//
// Fumble recoveries are deliberately NOT asserted against Sleeper. The
// opponent's team-stat `fumblesLost` overcounts them - it includes fumbles
// recovered on special teams, which Sleeper books as `def_st_fum_rec` - and
// that is a separate, still-open gap, measured on 25 team-sides across weeks
// 1-12. Asserting a source known to be wrong would be worse than saying so.
import { teamDefence } from '../js/espn.js';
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

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
