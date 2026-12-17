// A shutout has its own explicit bucket in the weekly Sleeper response.
export function hasPointsAllowed(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (!Object.hasOwn(row, 'pts_allow')) return row.pts_allow_0 === 1;
  return Number.isInteger(row.pts_allow) && row.pts_allow >= 0 &&
    (row.pts_allow_0 !== 1 || row.pts_allow === 0);
}

export async function sampleGame(board, games, fetchWeek) {
  const valid = g => /^\d+$/.test(String(g?.id));
  const current = games.find(g => valid(g) && g.state === 'in') ??
    games.find(g => valid(g) && g.state === 'post');
  if (current) return current;
  // Keep the real current scoreboard for the projection and cron checks.
  // Only the box score fixture may come from a prior completed week.
  const { year, type } = board?.season ?? {};
  const week = board?.week?.number;
  if (!Number.isInteger(year) || !Number.isInteger(week) || type !== 2 ||
      week < 1 || week > 18 || !games.length ||
      !games.every(g => valid(g) && g.state === 'pre')) return;
  const past = await fetchWeek(week === 1 ? year - 1 : year, week === 1 ? 18 : week - 1);
  return past.find(g => valid(g) && g.state === 'post');
}
