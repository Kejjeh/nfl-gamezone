// A starter with no NFL team must still read by name.
//
// The bug this pins: on 2026-12-04 an opponent started Aaron Rodgers, whom
// Sleeper's dictionary lists as active with `team: null`. The slim player
// table keeps only players on a team (it is also the bridge's input), so every
// name lookup fell back to the raw id and Diagnostics read "96 ( )".
//
// Offline and deterministic: a hand-built slice of Sleeper's /players/nfl.
import { state } from '../js/state.js';
import * as sleeper from '../js/sleeper.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

// Shapes copied from Sleeper's dictionary as served on 2026-12-04.
const all = {
  96:   { full_name: 'Aaron Rodgers', position: 'QB', team: null, active: true, status: 'Active', espn_id: 8439 },
  4984: { full_name: 'Josh Allen', position: 'QB', team: 'BUF', active: true, espn_id: 3918298 },
  PIT:  { first_name: 'Pittsburgh', last_name: 'Steelers', position: 'DEF', team: 'PIT', active: true },
  1:    { full_name: 'Retired Guy', position: 'WR', team: null, active: false },
  2:    { full_name: '', first_name: '', last_name: '', position: 'RB', team: null, active: true },
};

const { slim, teamless } = sleeper.slimPlayers(all);

// The bridge's input is unchanged: only players on a team, plus defences.
check('slim keeps a player on a team', slim[4984]?.[0] === 'Josh Allen');
check('slim keeps a defence', slim.PIT?.[0] === 'Pittsburgh Steelers' && slim.PIT[1] === 'DEF');
check('slim leaves out the teamless player (bridge input unchanged)', !('96' in slim));
check('slim leaves out an inactive player', !('1' in slim));

// The teamless table carries the name and position only.
check('teamless keeps Rodgers by name and position',
  JSON.stringify(teamless[96]) === JSON.stringify(['Aaron Rodgers', 'QB']), JSON.stringify(teamless[96]));
check('teamless leaves out an inactive player', !('1' in teamless));
check('teamless leaves out a nameless row', !('2' in teamless));
check('teamless has no overlap with slim', Object.keys(teamless).every((id) => !(id in slim)));

// The name helpers read both, slim first.
state.sleeper.players = slim;
state.sleeper.teamless = teamless;
check('playerName: teamless starter reads his name', sleeper.playerName('96') === 'Aaron Rodgers', sleeper.playerName('96'));
check('playerPos: teamless starter reads his position', sleeper.playerPos('96') === 'QB');
check('playerTeam: teamless starter reads no team', sleeper.playerTeam('96') === '');
check('playerName: player on a team unchanged', sleeper.playerName('4984') === 'Josh Allen');
check('playerName: unknown id still falls back to the id', sleeper.playerName('999999') === '999999');

// Before the teamless table has loaded, nothing throws.
state.sleeper.teamless = null;
check('no teamless table yet: falls back to the id', sleeper.playerName('96') === '96');

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
