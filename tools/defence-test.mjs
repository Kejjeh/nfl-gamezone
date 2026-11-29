// Team-defence counting, against Sleeper's own numbers.
//
//   node tools/defence-test.mjs        expect: 0 failed
//
// Offline and deterministic: every input is a frozen fragment of a real ESPN
// summary in `defence-fixtures.mjs`, paired with the counts Sleeper's weekly
// stats file awarded the same team-week. Belongs in CI.
//
// Four counts, and every obvious source for each of them is wrong in a way
// that looks right on screen. The five games here are the ones that prove it:
// a defence scoring 21 instead of Sleeper's 28 is what sent us looking.
//
// Fumble recoveries are deliberately NOT asserted against Sleeper here. The
// opponent's team-stat `fumblesLost` overcounts them - it includes fumbles
// recovered on special teams, which Sleeper books as `def_st_fum_rec` - and
// that is a separate, still-open gap, measured on CAR and ATL in week 8. The
// five games below happen to agree; pretending that is a verified source
// would be worse than saying so.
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

// Every fixture, every team-side, against Sleeper.
for (const fx of DEFENCE_FIXTURES) {
  const out = teamDefence(fx.payload);
  const byAbbr = new Map();
  for (const [tid, ab] of Object.entries(fx.abbr)) byAbbr.set(ab, out.get(tid));

  for (const [ab, truth] of Object.entries(fx.truth)) {
    const d = byAbbr.get(ab);
    const tag = `week ${fx.week} ${ab}`;
    ok(!!d, `${tag}: a defence row exists`);
    if (!d) continue;
    eq(d.sacks, truth.sack, `${tag} sacks`);
    eq(d.ints, truth.int, `${tag} interceptions`);
    eq(d.defTd, truth.def_td, `${tag} defensive touchdowns`);
    eq(d.safeties, truth.safe, `${tag} safeties`);
    eq(d.ptsAllowed, truth.pts_allow, `${tag} points allowed`);
  }
}

// The individual traps, named, so a regression says which one came back
// rather than only that a number moved.
const byId = new Map(DEFENCE_FIXTURES.map((f) => [f.id, f]));
const side = (id, ab) => {
  const fx = byId.get(id);
  const tid = Object.entries(fx.abbr).find(([, a]) => a === ab)[0];
  return teamDefence(fx.payload).get(tid);
};

// 1. A sack-fumble recovery in the end zone is a defensive touchdown, and its
//    type text ("Sack Opp Fumble Recovery") carries no "return".
eq(side('401873083', 'PIT').defTd, 2, 'PIT week 12: both defensive touchdowns counted');

// 2. T.J. Watt's own row read 0 sacks on the strip-sack; the count comes from
//    the opponent's team line ("3-37"), never from summing player rows.
eq(side('401873083', 'PIT').sacks, 3, 'PIT week 12: sacks from the opponent team stat');

// 3. Points allowed drops 6 per defensive touchdown and 2 per safety, and
//    nothing else. Denver read 15 against Pittsburgh's 27: the two conversion
//    kicks after the defensive scores still count.
eq(side('401873083', 'DEN').ptsAllowed, 15, 'DEN week 12: conversion kicks still charged');
eq(side('401873083', 'PIT').ptsAllowed, 3, 'PIT week 12: the safety is not charged');
eq(side('401873028', 'IND').ptsAllowed, 36, 'IND week 8: exactly 6 off for the interception return');

// 4. A special-teams return touchdown is charged in full - the Jets ate all
//    38 of Las Vegas's points, a 95-yard kickoff return among them - and it is
//    not a defensive touchdown for the side that scored it, though the player
//    `defensiveTouchdowns` column says it is.
eq(side('401873029', 'NYJ').ptsAllowed, 38, 'NYJ week 8: kickoff return charged in full');
eq(side('401873029', 'LV').defTd, 0, 'LV week 8: kickoff return is not a defensive touchdown');
eq(side('401873080', 'PHI').defTd, 0, 'PHI week 12: blocked punt is not a defensive touchdown');

// 5. ...and the column is still needed, because the type text alone counts a
//    touchdown the offence scored: a Dallas tight end recovering his own
//    side's fumble in the end zone, typed `Fumble Return Touchdown`.
eq(side('401873024', 'DAL').defTd, 0, 'DAL week 8: an offensive fumble recovery is not a defensive touchdown');
eq(side('401873024', 'ARI').ptsAllowed, 30, 'ARI week 8: that touchdown is still charged in full');

// A missing payload degrades to an empty map rather than throwing: ESPN
// serves a summary with no boxscore for a game that has not kicked off.
ok(teamDefence(undefined).size === 0, 'no payload yields no rows');
ok(teamDefence({}).size === 0, 'empty payload yields no rows');
ok(teamDefence({ boxscore: { players: [] } }).size === 0, 'no player groups yields no rows');

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
