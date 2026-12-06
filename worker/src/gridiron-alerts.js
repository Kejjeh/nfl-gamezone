// gridiron's alerts on this Worker's web push: the pure half.
//
// Kejjeh/gridiron already decides its alerts (a lead back's role at risk, a
// role opening, a workload collapse, a free handcuff, a trending free agent,
// injury news) and posts each new batch as ONE comment on its public
// "Gridiron alerts" issue. That issue is gridiron's ledger: every comment
// carries its alert keys in a hidden marker, and gridiron posts only keys no
// earlier comment carries, so a key is never announced twice (gridiron
// `alerts.py`, rule #8).
//
// This Worker reads that ledger, never gridiron's alerts.json, so what reaches
// the phone is exactly what was logged as sent. One push per new comment
// batch, to every device that switched "gridiron alerts" on. Nothing here
// decides an alert or re-ranks one.
//
// Guards, each tested in tools/gridiron-alerts-test.mjs:
//   - only comments by gridiron's own job identity (`github-actions[bot]`)
//     that carry the key marker count. The issue is public and anyone can
//     comment; nobody else's comment can reach the phone.
//   - a high-water mark (the newest comment id pushed) kept in KV. A comment
//     is pushed once: an edited old comment comes back from GitHub's `since`
//     filter and is dropped on its id.
//   - first run is a baseline: the mark is set to "now" and the history is
//     not replayed.
//   - a failed read moves nothing, so the next look picks the batch up; a
//     comment found late is still pushed, and says how late.
//   - the mark moves only after the messages were stored for the devices.

export const ALERTS_EVERY_MIN = 5;
// Off the quarter-hour, where gridiron's build trigger fires, and off :00/:30,
// the recap slots, so one minute does not carry three GitHub calls.
export const ALERTS_OFFSET_MIN = 2;
export const ALERT_BOT = 'github-actions[bot]';
export const ALERT_ISSUE_TITLE = 'Gridiron alerts';
export const ALERT_MARKER = /<!--\s*gridiron-alert-keys:\s*(.*?)\s*-->/s;
export const ALERT_PAGES = 3;               // 300 comments behind is far past any outage
export const LATE_MIN = 60;                 // a comment older than this says how old
const TITLE_CHARS = 120;
const BODY_CHARS = 300;

const REPO = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

// { cfg } when on; { off: true } for "off" or unset; { invalid } otherwise.
// The token is optional: gridiron's issue is public. When GRIDIRON_TOKEN is
// set it is sent, which lifts GitHub's 60-an-hour anonymous limit (shared by
// every Worker on the same egress address); a token GitHub refuses for reading
// falls back to an anonymous read.
export function alertsConfig(env) {
  const spec = String(env?.GRIDIRON_ALERTS ?? '').trim();
  if (!spec || spec === 'off') return { off: true };
  const m = spec.match(REPO);
  if (!m) return { invalid: `GRIDIRON_ALERTS must be "owner/repo" or "off", got ${JSON.stringify(spec)}` };
  return { cfg: { owner: m[1], repo: m[2], spec, token: env.GRIDIRON_TOKEN ? String(env.GRIDIRON_TOKEN) : '' } };
}

// A look every ALERTS_EVERY_MIN minutes, from the clock alone (no KV).
export function alertsSlot(now) {
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) return false;
  return d.getUTCMinutes() % ALERTS_EVERY_MIN === ALERTS_OFFSET_MIN;
}

function headers(token) {
  const h = {
    accept: 'application/vnd.github+json',
    'user-agent': 'gamezone-push',
    'x-github-api-version': '2022-11-28',
  };
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

// The open issues gridiron's job opened, newest first.
export function issuesRequest(cfg, token = cfg.token) {
  const q = new URLSearchParams({ state: 'open', creator: ALERT_BOT, per_page: '100' });
  return { url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/issues?${q}`, init: { headers: headers(token) } };
}

// Comments on the ledger updated at or after `since` (GitHub filters on
// updated_at, so an edit brings an old one back: newComments() drops it).
export function commentsRequest(cfg, issue, since, page = 1, token = cfg.token) {
  const q = new URLSearchParams({ since, per_page: '100', page: String(page) });
  return {
    url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/issues/${issue}/comments?${q}`,
    init: { headers: headers(token) },
  };
}

const login = (r) => r?.user?.login;

// The ledger issue: open, the exact title, opened by gridiron's job, not a
// pull request. Never matched on its label, which a person can remove - the
// same rule as gridiron's own find_issue().
export function pickIssue(rows) {
  if (!Array.isArray(rows)) throw new Error('issues: not a list');
  const hit = rows.find((r) => r && r.title === ALERT_ISSUE_TITLE && !r.pull_request && login(r) === ALERT_BOT);
  return hit ? hit.number : null;
}

// The comments to push: gridiron's own, carrying the marker, newer than the
// mark (by id, which GitHub assigns in order) and, on the first look after a
// baseline, created at or after it. Oldest first.
export function newComments(rows, mark) {
  if (!Array.isArray(rows)) throw new Error('comments: not a list');
  const floor = Date.parse(mark?.floorAt || '') || 0;
  return rows
    .filter((r) => r && login(r) === ALERT_BOT && typeof r.body === 'string' && ALERT_MARKER.test(r.body))
    .filter((r) => Number(r.id) > Number(mark?.lastId || 0))
    .filter((r) => (Date.parse(r.created_at) || 0) >= floor)
    .sort((a, b) => Number(a.id) - Number(b.id));
}

// Undo gridiron's _md(): it escapes "<!--" and breaks "@" with a zero-width
// space so a feed cannot hide a marker or mention anyone. The phone shows
// plain text.
const plain = (s) => String(s).replace(/&lt;!--/g, '<!--').replace(/​/g, '').replace(/\*\*/g, '').trim();

// The alert titles in one comment: its top-level "- **title**" bullets.
// Detail lines are indented under them and are left for the issue.
export function alertTitles(body) {
  const out = [];
  for (const line of String(body || '').split('\n')) {
    const m = line.match(/^- \*\*(.+?)\*\*\s*$/);
    if (m) out.push(plain(m[1]));
  }
  return out;
}

// How many alerts a comment says it holds ("**N new**"), which can be more
// than its bullets (gridiron caps a comment at 40 and summarises the rest).
export function alertCount(body) {
  const m = String(body || '').match(/\*\*(\d+) new\*\*/);
  return m ? Number(m[1]) : null;
}

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// One push for every new comment found in one look. null when the comments
// name no alert (gridiron's first-run baseline says only "Alerts are live").
export function alertMessage(comments, now) {
  const titles = [];
  let count = 0;
  let oldest = Infinity;
  for (const c of comments) {
    const t = alertTitles(c.body);
    titles.push(...t);
    count += Math.max(alertCount(c.body) ?? 0, t.length);
    const at = Date.parse(c.created_at);
    if (Number.isFinite(at)) oldest = Math.min(oldest, at);
  }
  if (!titles.length) return null;
  const lateMin = Number.isFinite(oldest) ? Math.floor((now - oldest) / 60000) : 0;
  const late = lateMin >= LATE_MIN ? ` (posted ${lateMin >= 120 ? `${Math.floor(lateMin / 60)} h` : `${lateMin} min`} ago)` : '';
  const title = count === 1 ? `gridiron: ${titles[0]}` : `gridiron: ${count} new alerts`;
  const shown = count === 1 ? [] : titles.slice();
  let body = shown.join(' · ');
  if (count > titles.length) body += `${body ? ' · ' : ''}…and ${count - titles.length} more on the Alerts issue`;
  body = `${body}${body ? '. ' : ''}Research, never a move: check the Sleeper card first.${late}`;
  return { title: cut(title, TITLE_CHARS), body: cut(body, BODY_CHARS), tag: 'gridiron-alerts', url: './' };
}

// The mark after a look: the newest id pushed, and the issue number so the
// next look skips the issue lookup. The very first look is a baseline that
// starts at `now`. A NEW ledger issue (gridiron opens one past 5,000
// comments) starts at the old mark's `since`, so nothing posted on it between
// two looks is lost.
export function nextMark(mark, issue, pushed, now) {
  const base = mark && mark.issue === issue
    ? mark
    : { issue, lastId: 0, floorAt: mark?.since || new Date(now).toISOString() };
  const top = pushed.reduce((m, c) => Math.max(m, Number(c.id) || 0), Number(base.lastId) || 0);
  const newest = pushed.length ? pushed[pushed.length - 1] : null;
  return {
    issue,
    lastId: top,
    floorAt: base.floorAt,
    // `since` for the next look: the newest pushed comment's creation time
    // (ids and creation times rise together, so no comment not yet pushed is
    // older), or the floor.
    since: newest?.created_at || base.since || base.floorAt,
  };
}

// What a GitHub reply means, for /health.
export function readOutcome(status) {
  return {
    401: 'token rejected or expired',
    403: 'rate limited or not allowed',
    404: 'repository or issue not visible',
  }[status] || '';
}
