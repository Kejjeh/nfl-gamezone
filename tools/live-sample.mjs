// A shutout has its own explicit bucket in the weekly Sleeper response.
export function hasPointsAllowed(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (!Object.hasOwn(row, 'pts_allow')) return row.pts_allow_0 === 1;
  return Number.isInteger(row.pts_allow) && row.pts_allow >= 0 &&
    (row.pts_allow_0 !== 1 || row.pts_allow === 0);
}

// A finished game and the scoreboard it came from. Always a finished one: a
// game that has just kicked off has no receivers to check yet, and the daily
// run starts hours late often enough to land in one.
export async function sampleGame(board, normalize, fetchWeek) {
  const valid = g => /^\d+$/.test(String(g?.id));
  // ESPN files a called-off game as "post" too, with completed: false and an
  // empty box score.
  const played = b => normalize({ ...b, events: (b?.events ?? []).filter(e =>
    !(e.status?.type?.state === 'post' && e.status.type.completed === false)) });
  const finished = b => {
    const game = played(b).find(g => valid(g) && g.state === 'post');
    return game && { game, board: b };
  };
  const now = finished(board);
  if (now) return now;
  // Keep the real current scoreboard for the projection checks. Only the box
  // score fixture may come from a prior completed week.
  const { year, type } = board?.season ?? {};
  const week = board?.week?.number;
  const games = played(board);
  if (!Number.isInteger(year) || !Number.isInteger(week) || !games.length ||
      !games.every(g => valid(g) && ['pre', 'in'].includes(g.state))) return;
  // Between playoff rounds the newest certain week is the last regular one.
  if (type === 3) return finished(await fetchWeek(year, 18));
  if (type !== 2 || week < 1 || week > 18) return;
  return finished(await fetchWeek(week === 1 ? year - 1 : year, week === 1 ? 18 : week - 1));
}

// The same scoreboard with that game alone on it, and being played. A cron
// tick then has one live game whatever the hour, so the bet alert is checked
// every day and no other kickoff can get in its way.
export function asLive(board, id) {
  const live = s => ({ ...s, type: { ...s?.type, state: 'in' } });
  const events = board.events.filter(e => String(e.id) === String(id))
    .map(e => ({ ...e, status: live(e.status) }));
  return { ...board, events };
}
