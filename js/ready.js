// "Ready for kickoff?": one verdict at the top of the start/sit popover, from
// the checks that already exist - the IR-slot trap (lineup.js), lineup holes
// (winprob.js), the best lineup's projected gain (lineup.js), late-swap
// moves (flexorder.js) and starters nobody can judge (no projection). Pure:
// it counts and words, and decides nothing the pieces did not.
//
//   fix      something will cost points or block the lineup: a trap or a hole
//   improve  the best lineup by projection scores more, or a late-swap move
//            is open (same points, more options)
//   old      something the verdict rests on is old (freshness.js), so neither
//            "ready" nor "can be better" is a claim this page can make
//   ready    none of those
// Starters with no projection never make a lineup "ready" on their own say:
// they are listed as a check in every verdict.

export function readiness({ traps = 0, holes = 0, gain = 0, flex = 0, unprojected = 0, old = [] } = {}) {
  const lines = [];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  if (traps) lines.push({ level: 'fix', text: `${plural(traps, 'IR-slot trap', 'IR-slot traps')}: Sleeper blocks every lineup move until it is cleared` });
  if (holes) lines.push({ level: 'fix', text: `${plural(holes, 'starter', 'starters')} will score nothing` });
  for (const text of old) lines.push({ level: 'old', text });
  // Whole cents, the same tie rule as the best lineup.
  if (Math.round(gain * 100) > 0) lines.push({ level: 'improve', text: `The best lineup projects +${gain.toFixed(1)} points` });
  if (flex) lines.push({ level: 'improve', text: `${plural(flex, 'late-swap move', 'late-swap moves')} open (same points)` });
  if (unprojected) lines.push({ level: 'check', text: `${plural(unprojected, 'starter has', 'starters have')} no projection: check by hand` });
  const level = lines.some((l) => l.level === 'fix') ? 'fix'
    : old.length ? 'old'
      : lines.some((l) => l.level === 'improve') ? 'improve' : 'ready';
  return { level, lines };
}

export const HEADLINE = {
  fix: 'Not ready: fix before kickoff',
  old: 'Check in Sleeper: this data is old',
  improve: 'Playable, and it can be better',
  ready: 'Ready for kickoff',
};
