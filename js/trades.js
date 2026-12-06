// The trade finder: trades between your roster and each other roster that
// make BOTH teams' best weekly lineup better. Pure - everything it reads is an
// argument - and tested by tools/trades-test.mjs.
//
// Basis, the same one Trade and Compare use: the row field `by` - Sleeper's
// projected points per game for the rest of the season ('proj') when
// players.js has them, season points per game ('ppg') when not - and only
// players with at least `minGames` games. A lineup's value is
// season.optimalLineup() over those players - exact, because a greedy
// slot-filler misvalues overlapping flex slots (W/R and W/T) and would print
// a plausible wrong gain. Everyone left out of the search (under the minimum,
// no stats row, no position, on IR or taxi) is named in the result with his
// roster, never dropped quietly.
//
// What a trade is worth to a team is its best lineup after minus before. A
// trade is listed only when both gains are above zero (a tie is not an
// upgrade), ranked by the smaller of the two - the one the other manager
// would also take - then by the sum, then by your own gain.
//
// Cost. With 16-man rosters a 2-for-1 search against eleven teams is ~40k
// trades in each direction. Most of them move a player who starts for nobody,
// so a player is searched only if he starts for his own team now, or could
// start for the other team after (fewer than `room + 2` players at his
// position there score more than him, where room is the slots that take his
// position and 2 the most the other team gives away). That test is sound: a
// player it drops cannot start for either side, so a trade with him is the
// same trade without him plus a throw-in. After evaluation the same rule is
// applied exactly, against the real lineups, and a trade carrying a throw-in
// is dropped. One side is valued first and the other only if it gained.
// All of this assumes no negative per-game value; with one anywhere, the
// search runs exhaustively instead (see `nonNegative` below).
import { optimalLineup, positionsForSlot } from './season.js';

export const SHAPES = {
  '1-1': [1, 1],   // [players you give, players you get]
  '2-1': [2, 1],
  '1-2': [1, 2],
};

const cents = (v) => Math.round(v * 100) / 100;

const pairs = (list) => {
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) out.push([list[i], list[j]]);
  }
  return out;
};

/**
 * @param {object} a
 * @param {string[]} a.slots      starting slots (roster_positions without BN/IR/TAXI)
 * @param {number} a.rosterSize   roster spots that are not IR or taxi
 * @param {*} a.mine              your roster_id
 * @param {object[]} a.rosters    Sleeper rosters: { roster_id, players, reserve?, taxi? }
 * @param {Map} a.byId            id -> season row { id, pos, ppg, games }
 * @param {number} a.minGames
 * @param {string} [a.by]       the row field a player is valued on: 'ppg' (season points
 *                                per game) or 'proj' (Sleeper's projected points per game)
 * @param {string[]} [a.shapes]   keys of SHAPES
 * @param {number} [a.limit]
 * @param {boolean} [a.prune]     false only in the test that proves pruning loses nothing
 */
export function findTrades({ slots, rosterSize, mine, rosters, byId, minGames, by = 'ppg', shapes = Object.keys(SHAPES), limit = 30, prune = true }) {
  if (!Array.isArray(slots) || !slots.length) throw new Error('findTrades: the league has no starting slots');
  // Sleeper's roster size counts the starting slots plus the bench, so it is
  // never smaller; that is also what makes a forced cut free (see mustCut).
  if (!Number.isFinite(rosterSize) || rosterSize < slots.length) {
    throw new Error(`findTrades: rosterSize ${rosterSize} is smaller than the ${slots.length} starting slots`);
  }
  if (!Number.isFinite(minGames)) throw new Error('findTrades: minGames is not a number');
  for (const s of shapes) if (!SHAPES[s]) throw new Error(`findTrades: unknown trade shape ${s}`);

  // Who is on which roster, and who is searched. A player on two rosters is a
  // broken join (stale data, a wrong league), and pairing it would credit one
  // team with another's player: refuse rather than guess.
  const owner = new Map();
  const report = { short: [], missing: [], noPos: [], held: [] };
  const teams = [];
  for (const r of rosters || []) {
    const rid = r.roster_id;
    const held = new Set([...(r.reserve || []), ...(r.taxi || [])].map(String));
    const team = { rid, valued: [], active: 0 };
    for (const raw of r.players || []) {
      const id = String(raw);
      if (owner.has(id)) throw new Error(`findTrades: player ${id} is on two rosters (${owner.get(id)} and ${rid})`);
      owner.set(id, rid);
      if (held.has(id)) { report.held.push({ id, rosterId: rid }); continue; }
      team.active += 1;
      const row = byId.get(id);
      if (!row) { report.missing.push({ id, rosterId: rid }); continue; }
      if (!row.pos) { report.noPos.push({ id, rosterId: rid }); continue; }
      if (row[by] == null || !(row.games >= minGames)) { report.short.push({ id, rosterId: rid }); continue; }
      team.valued.push({ id, pos: row.pos, pts: row[by] });
    }
    teams.push(team);
  }
  const me = teams.find((t) => t.rid === mine);
  if (!me) throw new Error(`findTrades: your roster ${mine} is not in the league`);

  // How many starting slots take each position.
  const room = new Map();
  const accepts = slots.map((s) => positionsForSlot(s));
  const roomOf = (pos) => {
    if (!room.has(pos)) room.set(pos, accepts.filter((a) => a.has(pos)).length);
    return room.get(pos);
  };

  // Best-lineup value of a set of players, memoised by the set.
  const memo = new Map();
  const value = (players) => {
    const key = players.map((p) => p.id).sort().join('|');
    let v = memo.get(key);
    if (!v) {
      const best = optimalLineup(slots, players);
      v = { total: best.total, starts: new Set(best.lineup.map((e) => e.id).filter(Boolean)) };
      memo.set(key, v);
    }
    return v;
  };

  const maxGive = Math.max(...shapes.flatMap((s) => SHAPES[s]));
  // Could p start for `team` once it has given away up to maxGive players?
  // Only if fewer than room + maxGive of its players at his position score
  // more than him; with that many better, at least `room` remain after any
  // trade, and within one position only the top `room` ever start.
  const couldStart = (p, team) => {
    if (!monotone) return true;
    const r = roomOf(p.pos);
    if (!r) return false;
    let better = 0;
    for (const q of team.valued) if (q.pos === p.pos && q.pts > p.pts) better += 1;
    return better < r + maxGive;
  };

  // With no negative per-game value anywhere, a lineup can only get better
  // when a player is added (the old lineup is still legal, and an augmenting
  // path seats the newcomer without unseating anyone). So giving a second
  // player away never raises your own gain: a 2-for-1 can help you only if
  // both of its 1-for-1 halves do, and a 1-for-2 can help them only if both
  // of theirs do.
  //
  // One negative value voids every shortcut here, because optimalLineup()
  // fills every slot it can before it scores: taking a player away can force
  // a negative one into an empty slot, so a "throw-in" who starts for nobody
  // can still be what makes a trade work. With one anywhere in the league,
  // nothing is pruned and no trade is dropped as a throw-in: the search is
  // exhaustive (and slower), which is the price of not guessing.
  const nonNegative = teams.every((t) => t.valued.every((p) => p.pts >= 0));
  const monotone = prune && nonNegative;

  const meBefore = value(me.valued);
  const found = [];
  const searched = { teams: 0, candidates: 0, evaluated: 0, pruned: 0, bounded: 0 };

  for (const them of teams) {
    if (them === me) continue;
    searched.teams += 1;
    const themBefore = value(them.valued);

    const mineLive = me.valued.filter((p) => meBefore.starts.has(p.id) || couldStart(p, them));
    const theirLive = them.valued.filter((p) => themBefore.starts.has(p.id) || couldStart(p, me));
    searched.candidates += mineLive.length + theirLive.length;
    searched.pruned += (me.valued.length - mineLive.length) + (them.valued.length - theirLive.length);

    const groups = (live, n) => (n === 1 ? live.map((p) => [p]) : pairs(live));
    const mineGain1 = (a, c) => cents(value([...me.valued.filter((p) => p !== a), c]).total - meBefore.total);
    const theirGain1 = (a, c) => cents(value([...them.valued.filter((p) => p !== c), a]).total - themBefore.total);

    for (const s of shapes) {
      const [nGive, nGet] = SHAPES[s];
      for (const give of groups(mineLive, nGive)) {
        const giveIds = new Set(give.map((p) => p.id));
        const mineKeep = me.valued.filter((p) => !giveIds.has(p.id));
        for (const get of groups(theirLive, nGet)) {
          if (monotone && ((nGive === 2 && (mineGain1(give[0], get[0]) <= 0 || mineGain1(give[1], get[0]) <= 0))
            || (nGet === 2 && (theirGain1(give[0], get[0]) <= 0 || theirGain1(give[0], get[1]) <= 0)))) {
            searched.bounded += 1;
            continue;
          }
          const mineAfter = value([...mineKeep, ...get]);
          const gainMine = cents(mineAfter.total - meBefore.total);
          if (!(gainMine > 0)) continue;

          const getIds = new Set(get.map((p) => p.id));
          const themAfter = value([...them.valued.filter((p) => !getIds.has(p.id)), ...give]);
          const gainTheirs = cents(themAfter.total - themBefore.total);
          searched.evaluated += 1;
          if (!(gainTheirs > 0)) continue;

          // A player who starts for neither side, before or after, is a
          // throw-in: the trade is the smaller one plus nothing. Drop it.
          const throwIn = give.some((p) => !meBefore.starts.has(p.id) && !themAfter.starts.has(p.id))
            || get.some((p) => !themBefore.starts.has(p.id) && !mineAfter.starts.has(p.id));
          if (throwIn && nonNegative) { searched.pruned += 1; continue; }

          // Taking more players than you give means cutting one if the
          // roster is full. Lineup value is unchanged by it: the roster then
          // holds more players than there are starting slots, so someone is
          // on the bench to cut. It is named, not priced.
          const mineActive = me.active - nGive + nGet;
          const themActive = them.active - nGet + nGive;
          found.push({
            rosterId: them.rid,
            give: give.map((p) => p.id),
            get: get.map((p) => p.id),
            before: { mine: meBefore.total, theirs: themBefore.total },
            after: { mine: mineAfter.total, theirs: themAfter.total },
            gain: { mine: gainMine, theirs: gainTheirs },
            score: Math.min(gainMine, gainTheirs),
            mustCut: nGet > nGive && mineActive > rosterSize ? 'mine'
              : nGive > nGet && themActive > rosterSize ? 'theirs' : null,
            freesSpot: nGive > nGet ? 'mine' : nGet > nGive ? 'theirs' : null,
          });
        }
      }
    }
  }

  const tie = (t) => `${t.rosterId}:${t.give.join(',')}>${t.get.join(',')}`;
  found.sort((a, b) => b.score - a.score
    || (b.gain.mine + b.gain.theirs) - (a.gain.mine + a.gain.theirs)
    || b.gain.mine - a.gain.mine
    || tie(a).localeCompare(tie(b)));

  return { trades: found.slice(0, limit), total: found.length, searched, ...report };
}
