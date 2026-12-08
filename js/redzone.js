// Who is in the red zone: the pure part of the red-zone alert's fantasy line.
// When a game's drive enters the red zone (main.js, rising edge only), the
// alert names the starters of yours and your opponent's on the team that has
// the ball. ESPN often leaves the possession team null on a red-zone game
// (alerts.js says so), and then the starters on both teams of the game are
// named, said as "in this game", never guessed onto one side.
//
// lineups: { mine: [pid], theirs: [pid] }; teamOf(pid) -> NFL abbreviation
// (a team defence's id is its abbreviation); same(a, b) compares ESPN and
// Sleeper codes; nameOf(pid). driving: the ESPN abbreviation with the ball,
// or null; home, away: the game's two abbreviations.
// Returns { mine: [names], theirs: [names], scope: 'driving' | 'game' }.
export function redZoneStarters({ driving, home, away, lineups, teamOf, same, nameOf }) {
  const scope = driving ? 'driving' : 'game';
  const teams = driving ? [driving] : [home, away].filter(Boolean);
  const on = (pid) => {
    if (!pid || pid === '0') return false;
    const t = teamOf(pid);
    return !!t && teams.some((x) => same(x, t));
  };
  // A defence is on the field when the other team drives; it is never
  // "in the red zone" for its own points, so it is left out.
  const pick = (ids) => (ids || []).map(String).filter((pid) => !/^[A-Z]{2,3}$/.test(pid) && on(pid)).map(nameOf);
  return { mine: pick(lineups.mine), theirs: pick(lineups.theirs), scope };
}

// The line for the notification body, or ''.
export function redZoneLine(r) {
  const parts = [];
  if (r.mine.length) parts.push(`yours: ${r.mine.join(', ')}`);
  if (r.theirs.length) parts.push(`theirs: ${r.theirs.join(', ')}`);
  if (!parts.length) return '';
  return `${r.scope === 'game' ? 'Starters in this game' : 'Starters on the drive'} - ${parts.join('; ')}`;
}
