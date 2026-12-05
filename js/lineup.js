// Best lineup for the week in play, and the IR-slot trap.
//
// Pure: no state, no fetch. matchup.js builds the inputs from what the header
// already holds (winprob.buildSide() for the lineup and the bench, Sleeper's
// slot labels, the league's settings) and draws the result in the start/sit
// popover.
//
// The objective is Sleeper's projection under the league's rules - the same
// number the forecast and Streamers use - and the search is
// season.optimalLineup(), which is exact (Hall's condition over the slot
// kinds), so overlapping flex slots cannot fool it. What this module adds is
// what makes the answer a lineup Sleeper would accept and a change the
// projections can actually support. The rules are the ones Kejjeh/gridiron's
// lineup.py settled on, so the two never give the owner different answers:
//
//   * A player whose game has kicked off stays where he is: Sleeper locks him.
//     Locked starters keep their slots; locked bench players never come in.
//   * A starter with a game and NO projection row stays where he is, and is
//     named. "We do not know what he will score" is not evidence that a bench
//     player is better.
//   * A bench player with no projection row is never proposed.
//   * Out (winprob.isOut), no game (bye, or a team the scoreboard does not
//     carry) and empty slots are worth 0 - they are what a fix replaces.
//   * Ties keep the current lineup. A change is proposed only when the best
//     lineup projects more, in whole cents, than the one set now.
//   * IR and taxi are not on the bench (matchup.js leaves them out), because
//     moving a player off IR is a roster move, not a lineup one.
//
// Nothing here is a probability, so the gain is projected points, which the
// page already shows pre-game (Streamers, the preview). The win-chance view
// of a single swap stays in winprob.startSit().

import { optimalLineup, positionsForSlot } from './season.js';

const cents = (x) => Math.round((Number(x) || 0) * 100);
const real = (pid) => !!pid && pid !== '0';

/**
 * @param {object}   a
 * @param {string[]} a.slots   Sleeper's lineup slot labels, one per starter
 * @param {object}   a.mine    winprob.buildSide() of the lineup
 * @param {object[]} a.bench   winprob.buildSide(bench ids).starters
 * @returns {{ error: string|null, lineup: object[], changes: object[],
 *   current: number, best: number, gain: number, frozen: object[],
 *   skipped: { started: number, out: number, noGame: number, unprojected: number } }}
 */
export function bestLineup({ slots, mine, bench = [] }) {
  const starters = mine?.starters || [];
  const skipped = { started: 0, out: 0, noGame: 0, unprojected: 0 };
  const empty = { lineup: [], changes: [], current: 0, best: 0, gain: 0, frozen: [], skipped };
  // The labels must be this lineup's, or every eligibility answer is wrong
  // while looking right (the same refusal as winprob.startSit()).
  if (!Array.isArray(slots) || !starters.length || slots.length !== starters.length) {
    return { ...empty, error: `${slots?.length ?? 0} lineup slots for ${starters.length} starters` };
  }

  const value = (s) => (s.out || s.noGame ? 0 : Number(s.proj) || 0);

  // Which slots stay as they are, and why.
  const frozen = [];
  const free = [];          // slot indexes the search may fill
  const pool = [];          // { id, pos, pts } - current starters first, so a tie keeps them
  let current = 0;
  starters.forEach((s, index) => {
    if (!real(s.pid)) { free.push(index); return; }
    let why = null;
    if (s.started) why = 'locked';
    else if (!s.projected && !s.out && !s.noGame) why = 'unprojected';
    else if (!s.pos) why = 'no position';
    if (why) { frozen.push({ index, pid: s.pid, slot: slots[index], why }); return; }
    free.push(index);
    current += value(s);
    pool.push({ id: s.pid, pos: s.pos, pts: value(s), from: index });
  });

  for (const b of bench) {
    if (!real(b.pid)) continue;
    if (b.started) { skipped.started += 1; continue; }
    if (b.out) { skipped.out += 1; continue; }
    if (b.noGame) { skipped.noGame += 1; continue; }
    if (!b.projected) { skipped.unprojected += 1; continue; }
    if (!b.pos) continue;
    pool.push({ id: b.pid, pos: b.pos, pts: value(b), from: null });
  }

  const keep = () => starters.map((s, index) => ({
    index, slot: slots[index], pid: real(s.pid) ? s.pid : null, was: real(s.pid) ? s.pid : null,
    proj: real(s.pid) ? value(s) : 0, change: false,
  }));

  const freeSlots = free.map((i) => slots[i]);
  const opt = optimalLineup(freeSlots, pool);
  const best = opt.total;
  const gain = (cents(best) - cents(current)) / 100;
  if (cents(best) <= cents(current)) {
    return { error: null, lineup: keep(), changes: [], current: cents(current) / 100,
      best: cents(current) / 100, gain: 0, frozen, skipped };
  }

  // Seat the chosen players so the lineup moves as little as it can: a chosen
  // current starter keeps his own slot when it still takes him, and only a
  // newcomer who needs that slot moves him (an augmenting path). The counts
  // already fit - optimalLineup seated them once - so everyone is seated.
  const byId = new Map(pool.map((p) => [p.id, p]));
  const chosen = opt.lineup.map((x) => x.id).filter(Boolean).map((id) => byId.get(id));
  const accept = freeSlots.map((s) => positionsForSlot(s));
  const fits = (k, pos) => accept[k].has(pos);
  const seat = freeSlots.map(() => null);
  const own = (p) => (p.from == null ? -1 : free.indexOf(p.from));
  const place = (p, seen) => {
    const mineK = own(p);
    const order = [...freeSlots.keys()].sort((a, b) => (b === mineK) - (a === mineK));
    for (const k of order) if (!seat[k] && fits(k, p.pos)) { seat[k] = p; return true; }
    for (const k of order) {
      if (seen.has(k) || !fits(k, p.pos)) continue;
      seen.add(k);
      const was = seat[k];
      seat[k] = p;
      if (place(was, seen)) return true;
      seat[k] = was;
    }
    return false;
  };
  const stayers = chosen.filter((p) => p.from != null);
  const comers = chosen.filter((p) => p.from == null);
  for (const p of [...stayers, ...comers]) {
    if (!place(p, new Set())) throw new Error(`bestLineup: could not seat ${p.id} after the counts fit`);
  }

  const lineup = keep();
  free.forEach((index, k) => {
    const p = seat[k];
    lineup[index] = { ...lineup[index], pid: p ? p.id : null, proj: p ? p.pts : 0,
      change: (p ? p.id : null) !== lineup[index].was };
  });
  const changes = lineup.filter((x) => x.change).map((x) => ({
    index: x.index, slot: x.slot, pid: x.pid, replaces: x.was,
    // A starter who only moves slot is not "in": the manager drags him, and
    // says so; a bench player coming in is the change that matters.
    moved: !!x.pid && starters.some((s) => s.pid === x.pid),
  }));
  return { error: null, lineup, changes, current: cents(current) / 100, best: cents(best) / 100,
    gain, frozen, skipped };
}

// Sleeper lets a player sit in the IR slot only while he carries a tag the
// league allows there. IR is always allowed; the others follow the league's
// `reserve_allow_*` settings. When the tag clears and he is still in the slot,
// Sleeper blocks EVERY lineup move, add and drop for the team until he is
// moved out - and he cannot be moved once his own game kicks off. In week 10
// of 2026 that froze the owner's whole lineup for a Sunday (gridiron
// ADR-0002). The tag names are the ones that ADR verified against this
// league's settings; a tag outside them is flagged, never assumed allowed.
export const RESERVE_FLAGS = {
  OUT: 'reserve_allow_out',
  DOUBTFUL: 'reserve_allow_doubtful',
  SUS: 'reserve_allow_sus',
  NA: 'reserve_allow_na',
  COV: 'reserve_allow_cov',
  DNR: 'reserve_allow_dnr',
};

export function allowedReserveTags(settings) {
  const out = new Set(['IR']);
  for (const [tag, flag] of Object.entries(RESERVE_FLAGS)) {
    if (Number(settings?.[flag]) === 1) out.add(tag);
  }
  return out;
}

/**
 * Who is in the IR slot without a tag the league allows there.
 *
 * @param {object}   a
 * @param {string[]} a.reserve   the roster's `reserve` ids
 * @param {object}   a.settings  league.settings (reserve_allow_*)
 * @param {Function} a.tagFor    pid -> live injury tag; undefined = could not read
 * @param {Function} a.startedFor pid -> true once his game has kicked off
 * @param {Array}    a.kickoffs  kickoff times (ms or ISO) of every rostered player still to play
 * @param {number}   a.now       ms
 * @returns {{ pid: string, tag: string|null, locked: boolean, deadline: number|null }[]}
 *   tag null = no tag; '?' = could not read it (flagged, never assumed allowed)
 */
export function reserveTraps({ reserve, settings, tagFor, startedFor = () => false, kickoffs = [], now = Date.now() }) {
  if (!settings) return [];
  const allowed = allowedReserveTags(settings);
  const future = kickoffs.map((k) => (typeof k === 'number' ? k : Date.parse(k)))
    .filter((k) => Number.isFinite(k) && k > now).sort((a, b) => a - b);
  const deadline = future.length ? future[0] : null;
  const out = [];
  for (const raw of reserve || []) {
    const pid = String(raw);
    if (!real(pid)) continue;
    const t = tagFor(pid);
    if (t !== undefined && t !== null && allowed.has(String(t).trim().toUpperCase())) continue;
    out.push({
      pid,
      tag: t === undefined ? '?' : (t == null || String(t).trim() === '' ? null : String(t).trim()),
      locked: !!startedFor(pid),
      deadline,
    });
  }
  return out;
}
