// gridiron's build trigger: the pure half.
//
// Kejjeh/gridiron rebuilds its decision pages from a GitHub Actions cron that
// is meant to run every 15 minutes. GitHub queues, delays and drops scheduled
// runs under load, and it ran 15 of them in the week to 2026-12-04, about two
// a day (gridiron issue #45, item 3). A build takes ~45 s, so the trigger is
// the bottleneck, not the build. This Worker already wakes every minute, so it
// calls the workflow's `workflow_dispatch` at the moments the advice changes.
//
// When (America/New_York, decided from the clock and the scoreboard alone, so
// a quiet minute costs no KV and no subrequest):
//   - Wednesday 03:20   waivers have processed
//   - Friday 16:30      the week's injury designations are out
//   - Sunday 11:30      inactives for the early window
//   - every 15 minutes on game days: from GAMEDAY_LEAD_MIN before a kickoff
//     until GAMEDAY_TAIL_MIN after it, so the last build sees the final
//
// The token is a fine-grained GitHub token limited to the one repository with
// Actions read/write, stored as the Worker secret GRIDIRON_TOKEN. Nothing here
// ever logs it, returns it, or puts it in a status: the request object built
// below is handed straight to fetch().

export const GRIDIRON_TZ = 'America/New_York';
export const GRIDIRON_SLOTS = [
  { day: 'Wed', at: '03:20', why: 'waivers' },
  { day: 'Fri', at: '16:30', why: 'injury designations' },
  { day: 'Sun', at: '11:30', why: 'inactives' },
];
export const GAMEDAY_EVERY_MIN = 15;
// On the quarter-hour, which is off gridiron's own cron (7,22,37,52), so a
// dispatch does not land on top of a scheduled run that did start.
export const GAMEDAY_OFFSET_MIN = 0;
export const GAMEDAY_LEAD_MIN = 90;          // inactives come out ~90 min before kickoff
export const GAMEDAY_TAIL_MIN = 4 * 60 + 30; // a long game plus Sleeper booking the stat line

const SPEC = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+\.ya?ml)@([A-Za-z0-9_./-]+)$/;

// { cfg } when the trigger is on; { off: true } when GRIDIRON_DISPATCH says
// "off"; { invalid } naming what is wrong otherwise. A missing token or an
// unreadable workflow switches the trigger off and /health says why - it never
// guesses a repository.
export function gridironConfig(env) {
  const spec = String(env?.GRIDIRON_DISPATCH ?? '').trim();
  if (spec === 'off') return { off: true };
  const m = spec.match(SPEC);
  if (!m) return { invalid: `GRIDIRON_DISPATCH must be "owner/repo/workflow.yml@ref" or "off", got ${JSON.stringify(spec)}` };
  if (!env.GRIDIRON_TOKEN) return { invalid: 'GRIDIRON_TOKEN not set (npx wrangler secret put GRIDIRON_TOKEN)' };
  return {
    cfg: { owner: m[1], repo: m[2], workflow: m[3], ref: m[4], spec, token: String(env.GRIDIRON_TOKEN) },
  };
}

// Weekday and wall-clock time in Eastern time.
export function etParts(now) {
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: GRIDIRON_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return { day: parts.weekday, hh: parts.hour, mm: parts.minute };
}

// Why this minute dispatches a build, or null. `games` is index.js
// normalizeGames() output, or null when the scoreboard would not load - the
// fixed slots still fire then, game-day builds do not.
export function gridironDue(now, games) {
  const t = etParts(now);
  if (!t) return null;
  for (const s of GRIDIRON_SLOTS) {
    if (t.day === s.day && `${t.hh}:${t.mm}` === s.at) return s.why;
  }
  const minute = Number(t.mm);
  if (!Array.isArray(games) || minute % GAMEDAY_EVERY_MIN !== GAMEDAY_OFFSET_MIN) return null;
  for (const g of games) {
    if (g.state === 'in') return 'game day';
    const kick = Date.parse(g.date);
    if (!Number.isFinite(kick)) continue;
    if (now >= kick - GAMEDAY_LEAD_MIN * 60000 && now <= kick + GAMEDAY_TAIL_MIN * 60000) return 'game day';
  }
  return null;
}

// The dispatch call. GitHub asks for a User-Agent; this one names the Worker,
// not a person.
export function dispatchRequest(cfg) {
  return {
    url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/actions/workflows/${cfg.workflow}/dispatches`,
    init: {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json',
        'user-agent': 'gamezone-push',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({ ref: cfg.ref }),
    },
  };
}

// What a reply means, for /health. 204 (or 200 with run details) is sent;
// anything else is a failure with GitHub's own words, cut short. The likely
// cause of the usual codes is named, because only the owner can fix them.
export function dispatchOutcome(status, text = '') {
  if (status === 204 || status === 200) return { outcome: 'sent' };
  const hint = {
    401: 'token rejected or expired',
    403: 'token lacks Actions write on this repository',
    404: 'repository or workflow not visible to the token',
    422: 'workflow has no workflow_dispatch trigger, or the ref does not exist',
  }[status];
  const said = String(text || '').replace(/\s+/g, ' ').slice(0, 200);
  return { outcome: 'failed', detail: `HTTP ${status}${hint ? ` (${hint})` : ''}${said ? `: ${said}` : ''}` };
}
