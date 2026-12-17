// Sleeper omits zero totals, but still awards the shutout scoring bucket.
// A missing total alone (or a contradictory bucket) is never evidence of zero.
export function validPointsAllowed(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (Object.hasOwn(row, 'pts_allow')) {
    const total = row.pts_allow;
    if (!Number.isSafeInteger(total) || total < 0) return false;
    if (total > 0) return !Object.hasOwn(row, 'pts_allow_0') || row.pts_allow_0 === 0;
  } else if (row.pts_allow_0 !== 1) {
    return false;
  }
  return Object.entries(row).every(([key, value]) =>
    !key.startsWith('pts_allow_') || value === 0 || (key === 'pts_allow_0' && value === 1));
}

// Only the player sample may use a previous slate. Cron and projections
// must continue to exercise the current scoreboard.
export async function sampleGame(games, week, loadWeek) {
  const current = games.find(g => g.state === 'in') || games.find(g => g.state === 'post');
  if (current) return current;
  if (!games.length || !games.every(g => g.state === 'pre') || !week
      || !Number.isInteger(week.season) || week.season < 1
      || !Number.isInteger(week.week) || week.week < 1 || !['regular', 'post'].includes(week.type)) {
    throw new Error('expected a nonempty pregame slate with season and week');
  }
  const previous = week.week > 1 ? { ...week, week: week.week - 1 }
    : { season: week.season - (week.type === 'regular' ? 1 : 0), type: 'regular', week: 18 };
  const prior = await loadWeek(previous);
  const final = prior.find(g => g.state === 'post');
  if (!final) throw new Error(`no final game in ${previous.season} ${previous.type} week ${previous.week}`);
  return final;
}
