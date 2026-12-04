// Box-score fantasy points must follow the connected league's scoring rules,
// even when the box score arrived before the league did.
//
// The bug this pins: on 2026-12-04, with a half-PPR league connected,
// Diagnostics read "final games: 3/11 exact". Every miss was half a point per
// catch too high (Josh Downs 16.6 against Sleeper's 12.6, on 8 catches for 86
// yards). The table had been scored under the full-PPR defaults at boot, before
// the league's scoring_settings landed, and nothing scored it again.
//
// Offline and deterministic: a hand-built box score, no network.
import { state } from '../js/state.js';
import * as boxscore from '../js/boxscore.js';

// store.js reads localStorage when the roster map is asked for a position.
// Node has none; an empty in-memory one keeps the output to the checks.
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

// Josh Downs, week 13 of 2026: 8 catches, 86 yards, no touchdown.
// Full PPR: 8 + 8.6 = 16.6. Half PPR: 4 + 8.6 = 12.6 (Sleeper's own number).
function seed() {
  state.games = new Map([['g1', { state: 'post', home: { abbr: 'KC' }, away: { abbr: 'LAR' } }]]);
  state.boxscores = new Map([['g1', {
    eventId: 'g1',
    teams: [{
      abbr: 'KC',
      categories: {
        receiving: {
          rows: [{
            id: 'a1', name: 'Josh Downs', short: 'J. Downs',
            stats: { receptions: '8', receivingYards: '86', receivingTouchdowns: '0' },
          }],
        },
      },
    }],
  }]]);
}

const downs = () => state.playerStats.get('a1')?.fpts;

// 1. Box score first, no league yet: the defaults (full PPR) apply.
seed();
state.sleeper.league = null;
boxscore.rebuildPlayerTable();
check('no league: scored under the full-PPR defaults', downs() === 16.6, `got ${downs()}`);

// 2. The half-PPR league lands afterwards. Rescoring must pick it up.
state.sleeper.league = { scoring_settings: { rec: 0.5, rec_yd: 0.1, rec_td: 6 } };
const changed = boxscore.rescoreIfRulesChanged();
check('league lands: rescore reports a change', changed === true, `got ${changed}`);
check('league lands: points follow the league (12.6, Sleeper\'s number)', downs() === 12.6, `got ${downs()}`);

// 3. Nothing changed since: no needless rebuild.
check('same rules again: no rebuild', boxscore.rescoreIfRulesChanged() === false);

// 4. A rebuild from a fresh box score stays on the league's rules.
seed();
boxscore.rebuildPlayerTable();
check('later rebuild keeps the league rules', downs() === 12.6, `got ${downs()}`);

// 5. Switching to a league with other rules rescoring again.
state.sleeper.league = { scoring_settings: { rec: 1, rec_yd: 0.1, rec_td: 6 } };
check('league switch: rescore reports a change', boxscore.rescoreIfRulesChanged() === true);
check('league switch: back to full PPR', downs() === 16.6, `got ${downs()}`);

// 6. Diagnostics' check reads the rescored numbers: exact against Sleeper.
state.sleeper.league = { scoring_settings: { rec: 0.5, rec_yd: 0.1, rec_td: 6 } };
boxscore.rescoreIfRulesChanged();
state.bridge.ready = true;
state.bridge.athleteToSleeper = new Map([['a1', 's1']]);
state.sleeper.pointsByPlayer = new Map([['s1', 12.6]]);
const v = boxscore.validate();
check('Diagnostics: final games exact', v?.final?.n === 1 && v.final.exact === 1,
  JSON.stringify(v?.final));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
