// gamezone-push: the part GitHub Pages cannot be.
//
// The site is static, and iOS gives an installed web app no way to wake itself
// (no Background Sync, no Periodic Background Sync). Web Push is
// server-initiated by definition, so something has to sit on a cron, watch the
// box scores, and send. This is that something, and it is deliberately the
// smallest thing that can do the job.
//
// It evaluates bets with the SAME js/bets-core.js the page uses, imported
// directly rather than reimplemented, so the phone and the browser can never
// disagree about whether a leg has hit.
import * as core from '../../js/bets-core.js';
import { sendPush } from './vapid.js';
import {
  swingConfig, decideSwing, swingMessage, buildForecast, slimProjections, pairFor,
} from './swing.js';
import {
  lockConfig, kickoffWindows, dueWindow, nextWindow, lineupRows, checkLineup, lockMessage,
  reserveAllowed, irTraps,
} from './lineup.js';
import {
  slotLabels, projectionPool, leagueRosters, hasFixable, bestFixes, fixText,
} from './fix.js';
import {
  calendarParams, startersByGame, buildICS, CALENDAR_MAX_AGE_S,
} from './calendar.js';
import {
  RECAP_DAYS, RECAP_TZ, RECAP_EVERY_MIN, bookedWeek, recapSlot, recapDue, recapMessage,
} from '../../js/recapweek.js';
import {
  gridironConfig, gridironDue, dispatchRequest, dispatchOutcome,
  GRIDIRON_TZ, GRIDIRON_SLOTS, GAMEDAY_EVERY_MIN,
} from './gridiron.js';
import {
  alertsConfig, alertsSlot, issuesRequest, commentsRequest, pickIssue, newComments,
  alertMessage, nextMark, readOutcome, ALERTS_EVERY_MIN, ALERT_PAGES,
} from './gridiron-alerts.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const SLEEPER_API = 'https://api.sleeper.app/v1';
const SLEEPER_PROJ = 'https://api.sleeper.app/projections/nfl';

/* ------------------------------------------------------------------ http */

const cors = (env) => ({
  'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
});

const json = (body, env, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...cors(env) },
  });

// Subscription endpoints are long and contain a token, so they are hashed
// rather than used as identifiers directly.
async function idFor(endpoint) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Every subscription lives in ONE record, keyed by endpoint hash inside it.
//
// It used to be one KV key each, which meant a list() on every cron tick to
// find them. The free plan allows 1,000 list requests a day and the cron fires
// 1,440 times, so list operations ran out at 16:40 UTC every day and the
// Worker then did nothing at all until the quota reset. One key means one read
// per tick, no list, and a second phone that costs nothing.
const SUBS_KEY = 'subs:all';

async function loadSubs(env) {
  const all = await read(env, SUBS_KEY);
  if (all) return all;
  return migrateSubs(env);
}

// Deployments before 2026-11-09 stored one key per subscription. Fold them in,
// so nobody has to re-enable alerts on their phone. The list() below runs only
// while SUBS_KEY is absent, and the record is written even when it is empty, so
// the next tick reads it instead of listing again.
//
// A failure here throws on purpose. Writing an empty record because a list
// failed would silently discard a working subscription; the cron just tries
// again next minute.
async function migrateSubs(env) {
  const all = {};
  const legacy = [];
  let cursor;
  do {
    const page = await env.GZ.list({ prefix: 'sub:', cursor });
    for (const k of page.keys) {
      const rec = await read(env, k.name);
      if (rec?.subscription?.endpoint) {
        all[await idFor(rec.subscription.endpoint)] = rec;
        legacy.push(k.name);
      }
    }
    cursor = page.cursor;
    if (page.list_complete) break;
  } while (cursor);
  await env.GZ.put(SUBS_KEY, JSON.stringify(all));
  for (const k of legacy) await env.GZ.delete(k);
  return all;
}

/* ------------------------------------------------------------- sign-ups */

// Alerts are for the owner's own devices, and the address is public, so a
// device the Worker has not seen needs the code in the secret SIGNUP_CODE.
// With no usable code set, no new device can sign up; devices already signed
// up keep working and can renew without it.
const MIN_CODE = 12;

export const signupCode = (env) => {
  const code = String(env.SIGNUP_CODE || '').trim();
  return code.length >= MIN_CODE ? code : null;
};

// Compare digests, so the time taken says nothing about how much matched.
async function codeMatches(given, env) {
  const want = signupCode(env);
  if (!want || typeof given !== 'string') return false;
  const digest = (s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [a, b] = await Promise.all([digest(given.trim()), digest(want)]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Always write, even when the record is empty: an absent key would send the
// next tick back into migrateSubs and its list().
const saveSubs = (env, all) => env.GZ.put(SUBS_KEY, JSON.stringify(all));

// The page owns the list, but may have been closed when a tick saw a game
// called off. Keep that tie only for the same bet and leg on this device.
function syncedBets(incoming, previous = []) {
  if (!Array.isArray(incoming)) return [];
  for (const bet of incoming) {
    if (!bet?.id || bet.settled || !Array.isArray(bet.legs)) continue;
    const old = previous.find((b) => b?.id === bet.id);
    if (!Array.isArray(old?.legs)) continue;
    for (const leg of bet.legs) {
      if (!leg?.id || leg.eventId) continue;
      const id = old.legs.find((l) => l?.id === leg.id)?.eventId;
      if (id) leg.eventId = id;
    }
  }
  return incoming;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });

    // A calendar app subscribes with GET, and has no endpoint to send.
    if (url.pathname === '/calendar.ics' && (request.method === 'GET' || request.method === 'HEAD')) {
      return calendarRoute(request, url, env, ctx);
    }

    if (url.pathname === '/health') {
      // Name what is missing. A half-configured Worker still answers every
      // route and still runs its cron; it just never gets a push accepted,
      // which is a miserable thing to debug from a phone.
      const missing = [
        !env.VAPID_PRIVATE_JWK && 'VAPID_PRIVATE_JWK',
        !env.VAPID_PUBLIC_KEY && 'VAPID_PUBLIC_KEY',
        !env.VAPID_SUBJECT && 'VAPID_SUBJECT',
        !env.GZ && 'GZ (KV namespace)',
        !signupCode(env) && `SIGNUP_CODE (${MIN_CODE} characters or more)`,
      ].filter(Boolean);
      // Matchup swing alerts have settings of their own. A threshold that is
      // set but unreadable turns them off, and is named here.
      const sw = swingConfig(env);
      // Lineup-lock reminders: the lead time in force, and what the last
      // check did. A check that could not load Sleeper or the scoreboard
      // pushed nothing - it says so here, so silence is never mistaken for a
      // clean lineup.
      const lk = lockConfig(env);
      const status = env.GZ ? await read(env, LOCK_STATUS_KEY) : null;
      const devices = env.GZ ? await read(env, SUBS_KEY) : null;
      const sbFail = env.GZ ? await read(env, SCOREBOARD_FAIL_KEY) : null;
      return json({
        ok: true,
        configured: missing.length === 0,
        missing,
        // New devices need the sign-up code; `code` says whether one is set.
        // `devices` is a count only, so a sign-up nobody expected shows.
        signups: { code: signupCode(env) !== null, devices: devices ? Object.keys(devices).length : 0 },
        swing: sw.cfg
          ? {
            on: true, lowPct: pctOf(sw.cfg.low), highPct: pctOf(sw.cfg.high),
            movePct: pctOf(sw.cfg.move), cooldownMin: sw.cfg.cooldownMin,
          }
          : { on: false, invalid: sw.invalid },
        lock: {
          ...(lk.cfg ? { on: true, leadMin: lk.cfg.leadMin } : { on: false, invalid: lk.invalid }),
          last: status,
          lastScoreboardFailure: sbFail,
        },
        // The weekly recap push: opt-in per device, checked only on these
        // days, every this many minutes (js/recapweek.js).
        recap: { days: RECAP_DAYS, tz: RECAP_TZ, everyMin: RECAP_EVERY_MIN },
        // gridiron's build trigger (src/gridiron.js): which workflow, when,
        // and what the last dispatch did. The token itself is never shown.
        gridiron: await gridironHealth(env),
        // gridiron's alerts on web push (src/gridiron-alerts.js): which
        // ledger, how often, and the last comment pushed or read failure.
        gridironAlerts: await alertsHealth(env),
      }, env);
    }

    if (request.method !== 'POST') return json({ error: 'POST only' }, env, 405);

    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'bad json' }, env, 400); }

    if (url.pathname === '/subscribe') {
      const sub = body.subscription;
      if (!sub?.endpoint) return json({ error: 'no subscription' }, env, 400);
      const invited = await codeMatches(body.code, env);
      const all = await loadSubs(env);
      const id = await idFor(sub.endpoint);
      if (!all[id] && !invited) return json({ error: 'sign-up code needed' }, env, 403);
      all[id] = {
        subscription: sub,
        bets: syncedBets(body.bets, all[id]?.bets),
        // Start from the current numbers, so switching alerts on does not
        // immediately announce everything that already happened today.
        lastSeen: {},
        primed: false,
        matchup: matchupRef(body.matchup),
        swing: null,
        lock: null,
        recap: { on: body.recap === true, sent: null },
        gridironAlerts: { on: body.gridironAlerts === true },
        updated: Date.now(),
      };
      await saveSubs(env, all);
      return json({ ok: true }, env);
    }

    // Which Sleeper matchup this device follows for swing alerts. The page
    // sends it whenever the connected league or roster changes; null unlinks.
    if (url.pathname === '/matchup') {
      const ref = matchupRef(body.matchup);
      if (body.matchup != null && !ref) return json({ error: 'bad matchup' }, env, 400);
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      const was = rec.matchup ? { leagueId: rec.matchup.leagueId, rosterId: rec.matchup.rosterId } : null;
      if (JSON.stringify(was) !== JSON.stringify(ref)) {
        rec.matchup = ref;
        rec.swing = null;                  // a new matchup starts a new baseline
        rec.lock = null;                   // and gets this window's reminder
        // and its own booked weeks: another league's last recap says nothing here
        if (rec.recap) rec.recap = { ...rec.recap, sent: null };
        rec.updated = Date.now();
        await saveSubs(env, all);
      }
      return json({ ok: true, linked: !!ref }, env);
    }

    // The weekly recap push is opt-in: the page's switch sends on/off here.
    // Turning it off keeps the last week sent, so switching it back on does
    // not repeat a recap already seen.
    if (url.pathname === '/recap') {
      if (typeof body.on !== 'boolean') return json({ error: 'on must be true or false' }, env, 400);
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      if (rec.recap?.on !== body.on) {
        rec.recap = { on: body.on, sent: rec.recap?.sent ?? null };
        rec.updated = Date.now();
        await saveSubs(env, all);
      }
      return json({ ok: true, on: body.on }, env);
    }

    // gridiron's alerts are opt-in too. Not tied to a league: the ledger is
    // gridiron's, and gridiron follows one league.
    if (url.pathname === '/gridiron-alerts') {
      if (typeof body.on !== 'boolean') return json({ error: 'on must be true or false' }, env, 400);
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      if (rec.gridironAlerts?.on !== body.on) {
        rec.gridironAlerts = { on: body.on };
        rec.updated = Date.now();
        await saveSubs(env, all);
      }
      return json({ ok: true, on: body.on }, env);
    }

    if (url.pathname === '/bets') {
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      rec.bets = syncedBets(body.bets, rec.bets);
      rec.updated = Date.now();
      await saveSubs(env, all);
      return json({ ok: true, bets: rec.bets.length }, env);
    }

    // Prove the whole chain - signature, push service, service worker,
    // notification - without waiting for a bet to move. It only ever sends to
    // an endpoint already in KV, so it cannot be pointed at a stranger.
    if (url.pathname === '/test') {
      const all = await loadSubs(env);
      const id = await idFor(body.endpoint || '');
      const rec = all[id];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      // With a matchup linked, the test also runs the swing chain for real -
      // Sleeper's live totals, the projections, the page's own model - and
      // puts the number it got on the lock screen, so one press proves the
      // whole path a swing alert takes. It never moves the swing baseline.
      const matchup = rec.matchup ? await testForecast(env, rec) : { linked: false };
      // And the lineup-lock check, run now against every starter whose game
      // has not started, whatever the clock says. It never marks a window as
      // reminded, so pressing the button cannot swallow a real reminder.
      const lineup = rec.matchup ? await testLineup(env, rec) : { linked: false };
      rec.pending = {
        title: 'GameZone test',
        body: 'Phone alerts are working. Real ones look like this.'
          + (matchup.text ? ` Matchup now: ${matchup.text}.` : '')
          + (matchup.reason ? ` Matchup alerts: ${matchup.reason}.` : '')
          + (lineup.text ? ` Lineup: ${lineup.text}` : ''),
        tag: 'gz-test',
      };
      await saveSubs(env, all);
      const out = await sendPush(rec.subscription.endpoint, env);
      if (out.state === 'gone') {
        delete all[id];
        await saveSubs(env, all);
      }
      return json({ ok: out.state === 'ok', state: out.state, detail: out.detail, matchup, lineup },
        env, out.state === 'ok' ? 200 : 502);
    }

    // The service worker asks for the message that belongs to this push.
    if (url.pathname === '/pending') {
      const all = await loadSubs(env);
      const rec = all[await idFor(body.endpoint || '')];
      if (!rec) return json({ error: 'unknown subscription' }, env, 404);
      const pending = rec.pending || null;
      if (pending) {
        rec.pending = null;
        await saveSubs(env, all);
      }
      return json(pending || { title: 'GameZone', body: 'Your bets moved.' }, env);
    }

    if (url.pathname === '/unsubscribe') {
      const all = await loadSubs(env);
      const id = await idFor(body.endpoint || '');
      // Write only for a device on record: a stranger must not cost a write.
      if (all[id]) {
        delete all[id];
        await saveSubs(env, all);
      }
      return json({ ok: true }, env);
    }

    return json({ error: 'no such route' }, env, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env));
  },
};

/* ------------------------------------------------------------ calendar */

// GET /calendar.ics?league=<id>&roster=<n>. No KV at all - not a read, not a
// write - so a calendar app polling it costs the daily budget nothing. Three
// upstream fetches (scoreboard, matchups, projections) per miss; Cloudflare's
// edge cache and the Cache-Control header absorb the repeats.
//
// A failure answers 502 and is never cached: an empty calendar sent in its
// place would make the calendar app delete every game it already shows.
async function calendarRoute(request, url, env, ctx) {
  const p = calendarParams(url.searchParams);
  const text = (body, status) => new Response(body, {
    status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
  if (p.error) return text(`${p.error}\n`, 400);

  // Cache by the normalised query, so ?roster=1&league=.. and ?league=..&roster=1
  // share one copy.
  const key = new Request(`${url.origin}/calendar.ics?league=${p.leagueId}&roster=${p.rosterId}`);
  const edge = globalThis.caches?.default || null;
  if (edge) {
    const hit = await edge.match(key);
    if (hit) return hit;
  }

  let body;
  try {
    const sb = await fetchJSON(`${ESPN}/scoreboard`);
    const wk = weekOf(sb);
    let built = { events: [], noGame: [], unplaced: [] };
    if (wk) {
      const { mine } = pairFor(await fetchJSON(`${SLEEPER_API}/league/${p.leagueId}/matchups/${wk.week}`), p.rosterId);
      if (!mine) return text(`roster ${p.rosterId} is not in week ${wk.week}'s matchups for this league\n`, 404);
      const pool = projectionPool(await fetchJSON(projectionsURL(wk)));
      built = startersByGame({ starters: mine.starters || [], pool, games: normalizeGames(sb) });
    }
    const lk = lockConfig(env);
    body = buildICS({
      ...built, now: Date.now(), leadMin: lk.cfg ? lk.cfg.leadMin : null,
      leagueId: p.leagueId, rosterId: p.rosterId, week: wk,
    });
  } catch (err) {
    console.log('calendar failed', String(err));
    return text(`calendar unavailable: ${String(err.message || err).slice(0, 200)}\n`, 502);
  }

  const res = new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'cache-control': `public, max-age=${CALENDAR_MAX_AGE_S}`,
      'content-disposition': 'inline; filename="gamezone.ics"',
    },
  });
  if (edge && request.method === 'GET') {
    const put = edge.put(key, res.clone());
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return res;
}

async function read(env, key) {
  const raw = await env.GZ.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

/* ------------------------------------------------------------------ tick */

// `at` is for tests: a tick decided as if at that moment (the recap slot is a
// clock rule, so a quiet-tick test must not land on one by chance).
export async function tick(env, at = null) {
  // The scoreboard comes FIRST, before any KV call. A tick on a Tuesday, or at
  // 3am on a Monday, has to cost nothing at all: the free plan allows 1,000
  // writes and 1,000 list requests a day, and this cron fires 1,440 times.
  const now = at ?? Date.now();
  let scoreboard;
  try {
    scoreboard = await fetchJSON(`${ESPN}/scoreboard`);
  } catch (err) {
    // No scoreboard means no lineup check either. Push nothing, and leave a
    // trace /health can show - written only when the error changes, so an
    // outage costs one write, not one a minute.
    await noteScoreboardFailure(env, err, Date.now());
    // gridiron's fixed slots (Wednesday waivers, Friday designations, Sunday
    // inactives) need no scoreboard, so an ESPN outage does not cost them.
    await gridironTick(env, null, now);
    throw err;
  }
  const games = normalizeGames(scoreboard);
  const week = weekOf(scoreboard);
  const live = games.filter((g) => g.state === 'in');

  // gridiron's build trigger. Clock and scoreboard decide; it needs no
  // subscription, so it runs before the early returns below.
  const gridiron = await gridironTick(env, games, now);

  // Is a lineup-lock reminder due? Decided from the scoreboard alone, so a
  // quiet minute still costs no KV.
  const lk = lockConfig(env);
  const lockWin = lk.cfg && !outOfSeason(scoreboard) ? dueWindow(kickoffWindows(games), now, lk.cfg.leadMin) : null;
  // Is this a minute to look for a newly booked week? Clock alone, no KV.
  const recapNow = recapSlot(now);
  // gridiron's alert ledger, every ALERTS_EVERY_MIN minutes (clock first, so
  // every other minute costs nothing). A look costs one KV read and two
  // GitHub reads; it writes only when the mark or the outcome changes.
  const look = await alertsLook(env, now);
  const alertsNew = look?.comments?.length ? look : null;
  const extra = { ...(gridiron ? { gridiron } : {}), ...(look ? { alerts: alertsSummary(look) } : {}) };

  // Nothing is moving, nothing is about to lock, no recap is to be looked
  // for and gridiron logged no new alert, so nothing can have changed.
  if (!live.length && !lockWin && !recapNow && !alertsNew) {
    if (look) await alertsFinish(env, look, now);
    return { skipped: 'no live games', ...extra };
  }

  const all = await loadSubs(env);
  const ids = Object.keys(all);
  if (!ids.length) {
    // Nobody to tell: the mark still moves, so a device that subscribes later
    // is not handed a backlog.
    if (look) await alertsFinish(env, look, now);
    return { skipped: 'no subscriptions', ...extra };
  }

  const before = JSON.stringify(all);
  const sending = [];
  const results = [];
  const swings = [];
  if (live.length) await liveTick(env, all, ids, games, live, week, now, sending, results, swings);

  // Lineup-lock reminder. Its own try, like the swing: a Sleeper outage at
  // 12:00 must not cost anyone a bet alert from the early window.
  let lock = null;
  if (lockWin) {
    try {
      lock = await lockTick(env, all, games, week, lockWin, now, new Set(sending));
      for (const s of lock.subs || []) if (s.push && !sending.includes(s.id)) sending.push(s.id);
    } catch (err) {
      console.log('lock failed', String(err));
      lock = {
        window: lockWin.key,
        status: { window: lockWin.key, outcome: 'failed', detail: String(err.message || err).slice(0, 300) },
      };
    }
    if (lock.status) await noteLockStatus(env, lock.status, now);
  }

  // Weekly recap. Its own try too: a Sleeper outage on a Tuesday sends
  // nothing and marks nothing, so the next slot tries again.
  let recap = null;
  if (recapNow) {
    try {
      recap = await recapTick(all, new Set(sending));
      for (const r of recap) if (r.push && !sending.includes(r.id)) sending.push(r.id);
    } catch (err) {
      console.log('recap failed', String(err));
      recap = [{ error: String(err.message || err).slice(0, 300) }];
    }
  }

  // gridiron's alerts: one message per opted-in device for every comment
  // logged since the last look, merged into anything already going.
  let alerts = look ? alertsSummary(look) : null;
  if (alertsNew) {
    const msg = alertMessage(alertsNew.comments, now);
    const to = [];
    if (msg) {
      for (const [id, rec] of Object.entries(all)) {
        if (!rec.gridironAlerts?.on) continue;
        rec.pending = sending.includes(id) && rec.pending
          ? { ...rec.pending, body: `${rec.pending.body} - ${msg.title}` }
          : msg;
        if (!sending.includes(id)) sending.push(id);
        to.push(id);
      }
    }
    alerts = { ...alerts, push: to.length, title: msg?.title ?? null };
  }

  // One write for every device, and only when a tracked number actually moved.
  // This used to be an unconditional put() per subscription per live minute,
  // which is what emptied the daily write quota.
  const wrote = JSON.stringify(all) !== before;
  if (wrote) await saveSubs(env, all);
  // The mark moves only now, with the messages stored: a failure before this
  // line leaves the comments to the next look.
  if (look) await alertsFinish(env, look, now);

  // The message has to be stored before the push goes out: the service worker
  // wakes and immediately asks for it.
  let dropped = false;
  for (const id of sending) {
    const out = await sendPush(all[id].subscription.endpoint, env);
    if (out.state === 'gone') {
      delete all[id];
      dropped = true;
    }
  }
  if (dropped) await saveSubs(env, all);

  return { live: live.length, subs: ids.length, wrote, results, swings, lock, recap, gridiron, alerts };
}

/* ------------------------------------------------- gridiron trigger */

const GRIDIRON_STATUS_KEY = 'gridiron:status';

// Dispatch gridiron's build when this minute is one of its moments. Returns
// null on every other minute, having touched neither KV nor the network. A
// dispatch writes one status for /health (at most ~50 a game day, against
// the free plan's 1,000 writes). Never throws: a GitHub failure must not cost
// anyone a bet alert, and the next moment simply tries again.
async function gridironTick(env, games, now) {
  const g = gridironConfig(env);
  if (!g.cfg) return null;
  const why = gridironDue(now, games);
  if (!why) return null;
  let status;
  try {
    const { url, init } = dispatchRequest(g.cfg);
    const res = await fetch(url, init);
    status = dispatchOutcome(res.status, res.ok ? '' : await res.text());
  } catch (err) {
    status = { outcome: 'failed', detail: String(err.message || err).slice(0, 300) };
  }
  status = { ...status, why, at: new Date(now).toISOString() };
  if (status.outcome !== 'sent') console.log('gridiron dispatch failed', status.detail);
  if (env.GZ) {
    try { await env.GZ.put(GRIDIRON_STATUS_KEY, JSON.stringify(status)); }
    catch (err) { console.log('could not record gridiron status', String(err)); }
  }
  return status;
}

async function gridironHealth(env) {
  const g = gridironConfig(env);
  const last = env.GZ ? await read(env, GRIDIRON_STATUS_KEY) : null;
  if (g.off) return { on: false, off: true, last };
  if (!g.cfg) return { on: false, invalid: g.invalid, last };
  return {
    on: true, workflow: g.cfg.spec, tz: GRIDIRON_TZ,
    slots: GRIDIRON_SLOTS.map((s) => `${s.day} ${s.at}`), gamedayEveryMin: GAMEDAY_EVERY_MIN, last,
  };
}

/* ------------------------------------------------- gridiron alerts */

const ALERTS_MARK_KEY = 'gridiron-alerts:mark';

// One GitHub read, with the token when there is one; a token GitHub refuses
// for reading falls back to an anonymous read (the issue is public).
async function ghRead(build, token) {
  let res = await fetch(...Object.values(build(token)));
  if (token && [401, 403, 404].includes(res.status)) res = await fetch(...Object.values(build('')));
  if (!res.ok) {
    const hint = readOutcome(res.status);
    throw new Error(`GitHub HTTP ${res.status}${hint ? ` (${hint})` : ''}`);
  }
  return res.json();
}

// Read the ledger. null when the feature is off or this is not a look
// minute. Never throws: a GitHub failure is recorded and moves nothing.
async function alertsLook(env, now) {
  const a = alertsConfig(env);
  if (!a.cfg || !env.GZ || !alertsSlot(now)) return null;
  const mark = await read(env, ALERTS_MARK_KEY);
  try {
    const issue = pickIssue(await ghRead((t) => issuesRequest(a.cfg, t), a.cfg.token));
    if (issue == null) return { mark, issue: null, comments: [], error: 'no open "Gridiron alerts" issue by github-actions[bot]' };
    // The very first look is a baseline: the history is not replayed.
    if (!mark?.since) return { mark, issue, comments: [], baseline: true };
    const from = mark.issue === issue ? mark : { lastId: 0, floorAt: mark.since };
    const rows = [];
    for (let page = 1; page <= ALERT_PAGES; page++) {
      const got = await ghRead((t) => commentsRequest(a.cfg, issue, from.since || from.floorAt, page, t), a.cfg.token);
      if (!Array.isArray(got)) throw new Error('comments: not a list');
      rows.push(...got);
      if (got.length < 100) break;
    }
    return { mark, issue, comments: newComments(rows, from) };
  } catch (err) {
    console.log('gridiron alerts read failed', String(err));
    return { mark, issue: null, comments: [], error: String(err.message || err).slice(0, 300) };
  }
}

function alertsSummary(look) {
  if (look.error) return { outcome: 'failed', detail: look.error };
  if (look.baseline) return { outcome: 'baseline', issue: look.issue };
  return { outcome: 'read', issue: look.issue, new: look.comments.length };
}

// Write the mark when it moved, or when the outcome changed (so a long outage
// costs one write, not one a look).
async function alertsFinish(env, look, now) {
  const prev = look.mark || null;
  let mark;
  if (look.error) {
    if (prev?.lastError === look.error) return;
    mark = { ...(prev || {}), lastError: look.error, lastErrorAt: new Date(now).toISOString() };
  } else {
    mark = { ...nextMark(prev, look.issue, look.comments, now), lastError: null };
    if (look.comments.length) mark.lastPushAt = new Date(now).toISOString();
    else if (prev?.lastPushAt) mark.lastPushAt = prev.lastPushAt;
    if (prev && JSON.stringify(prev) === JSON.stringify(mark)) return;
  }
  try { await env.GZ.put(ALERTS_MARK_KEY, JSON.stringify(mark)); }
  catch (err) { console.log('could not record gridiron alerts mark', String(err)); }
}

async function alertsHealth(env) {
  const a = alertsConfig(env);
  const mark = env.GZ ? await read(env, ALERTS_MARK_KEY) : null;
  if (a.off) return { on: false, off: true, mark };
  if (!a.cfg) return { on: false, invalid: a.invalid, mark };
  return { on: true, repo: a.cfg.spec, everyMin: ALERTS_EVERY_MIN, token: !!a.cfg.token, mark };
}

// Bet legs and matchup swings: everything that needs a game in progress.
async function liveTick(env, all, ids, games, live, week, now, sending, results, swings) {
  const stats = {};
  const eventOf = {};
  const box = {};       // event id -> 'live' | 'final', only for a box score read this tick
  const byId = Object.fromEntries(games.map((g) => [g.id, g]));
  const world = { stats, eventOf, box, byId, games };
  // Free plan allows 50 subrequests per invocation; a full slate is 16.
  for (const g of [...live, ...finalsDue(Object.values(all), world)].slice(0, 20)) {
    try {
      const summary = await fetchJSON(`${ESPN}/summary?event=${g.id}`);
      core.requireReplayBox(g, summary);
      const flat = core.statsFromSummary(summary, g.id);
      for (const [id, v] of Object.entries(flat)) {
        stats[id] = v.cats;
        eventOf[id] = g.id;
      }
      box[g.id] = g.state === 'post' ? 'final' : 'live';
    } catch (err) {
      // One bad game must not cost everyone their alerts.
      console.log('summary failed', g.id, String(err));
    }
  }

  for (const id of ids) {
    try {
      const out = evaluate(all[id], world);
      results.push(out);
      if (out.push) sending.push(id);
    } catch (err) {
      console.log('sub failed', id, String(err));
    }
  }

  // Matchup swing alerts. Their own try: a Sleeper outage must not cost
  // anyone the bet alerts decided above.
  try {
    for (const s of await swingTick(env, all, games, week, now, new Set(sending))) {
      swings.push(s);
      if (s.push && !sending.includes(s.id)) sending.push(s.id);
    }
  } catch (err) {
    console.log('swing failed', String(err));
    swings.push({ error: String(err) });
  }
}

/* --------------------------------------------------------- matchup swing */

const pctOf = (x) => Math.round(x * 1000) / 10;

// Only what the Worker needs to find one Sleeper matchup. League ids are
// digits; roster ids small integers. Anything else is refused, not stored.
function matchupRef(m) {
  if (!m || typeof m !== 'object') return null;
  const leagueId = String(m.leagueId ?? '');
  const rosterId = Number(m.rosterId);
  if (!/^\d{6,24}$/.test(leagueId) || !Number.isInteger(rosterId) || rosterId < 1) return null;
  return { leagueId, rosterId };
}

// The fantasy week the scoreboard is showing - the week whose games are live,
// which is the one a swing is about. Sleeper's own state.week is the
// transaction week and has already rolled over by Tuesday.
//
// Regular season only. ESPN numbers the postseason from 1 again, and Sleeper's
// /matchups/<n> counts the league's own weeks, so wild-card weekend read as
// "week 1" fetched September's lineups and warned about them.
export function weekOf(sb) {
  const week = Number(sb?.week?.number);
  const season = Number(sb?.season?.year);
  return Number.isInteger(week) && Number.isInteger(season) && Number(sb?.season?.type) === 2
    ? { week, season, type: 'regular' } : null;
}
const NO_WEEK = 'no regular-season week on the scoreboard';

// ESPN says outright that this is the pre-, post- or off-season. Not the same
// as a scoreboard whose week cannot be read, which is a failed lineup check.
const outOfSeason = (sb) => [1, 3, 4].includes(Number(sb?.season?.type));

// Projections move slowly (inactives land about 90 minutes before kickoff),
// so they are refetched at most every ten minutes - the page's cadence - and
// only the tracked starters' rows are kept, in one KV record. That is at most
// six writes an hour, and only while games are live.
const PROJ_KEY = 'wp:proj';
const PROJ_MAX_AGE = 10 * 60 * 1000;

async function projectionsFor(env, wk, wanted, now, { allowWrite = true } = {}) {
  const key = `${wk.season}:${wk.type}:${wk.week}`;
  const cached = await read(env, PROJ_KEY);
  const fresh = !!cached && cached.key === key && now - cached.at < PROJ_MAX_AGE;
  // A starter swapped in since the last fetch is missing from the cache, so
  // fetch again for him. One already known to have no row stays in `none`
  // until the cache expires, so a starter Sleeper does not project cannot turn
  // this into a 236 KB fetch every minute.
  const known = new Set([...Object.keys(cached?.rows || {}), ...(cached?.none || [])]);
  if (fresh && [...wanted].every((pid) => known.has(pid))) return cached.rows;

  const list = await fetchJSON(projectionsURL(wk));
  const want = new Set([...wanted, ...(fresh ? Object.keys(cached.rows) : [])]);
  const rows = slimProjections(list, want);
  if (allowWrite) {
    const none = [...want].filter((pid) => !rows[pid]);
    await env.GZ.put(PROJ_KEY, JSON.stringify({ key, at: now, rows, none }));
  }
  return rows;
}

// One week of Sleeper projections - the same endpoint the page uses, and the
// only one carrying each player's live injury_status.
function projectionsURL(wk) {
  const qs = new URLSearchParams({ season_type: wk.type });
  for (const pos of ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']) qs.append('position[]', pos);
  return `${SLEEPER_PROJ}/${wk.season}/${wk.week}?${qs}`;
}

// Every starter id a matchup pair names, empty slots excluded.
const startersOf = (...ms) => ms.flatMap((m) => (m?.starters || []).map(String))
  .filter((pid) => pid && pid !== '0');

// What one league's matchup needs this tick: the live totals, every tick, and
// the league's scoring settings once a week - kept on the subscription record,
// so that is one write a week, not one a minute.
async function leagueWeek(rec, wk, cache) {
  const { leagueId } = rec.matchup;
  if (!cache.has(leagueId)) {
    cache.set(leagueId, fetchJSON(`${SLEEPER_API}/league/${leagueId}/matchups/${wk.week}`));
  }
  const list = await cache.get(leagueId);
  const scoringKey = `${wk.season}:${wk.type}:${wk.week}`;
  if (rec.matchup.scoringKey !== scoringKey || !rec.matchup.scoring) {
    const league = await fetchJSON(`${SLEEPER_API}/league/${leagueId}`);
    rec.matchup = {
      ...rec.matchup, scoring: league?.scoring_settings || {}, slots: slotLabels(league?.roster_positions),
      irAllow: reserveAllowed(league?.settings), scoringKey,
    };
  }
  return pairFor(list, rec.matchup.rosterId);
}

// At most this many leagues a tick, so the run stays inside the free plan's
// 50 subrequests: 1 scoreboard + up to 20 summaries + 2 per league + 1
// projections for the swing, and in a due lineup-lock window 1 per league +
// 1 projections more, plus - only for a lineup with a hole to fix - 1 rosters
// per league (the league itself is the swing's weekly copy, already fetched
// when a game is live) - 43 at the worst, before the pushes themselves.
const MAX_LEAGUES = 5;

async function swingTick(env, all, games, wk, now, betPushes = new Set()) {
  const linked = Object.entries(all).filter(([, rec]) => rec.matchup);
  if (!linked.length) return [];
  const sw = swingConfig(env);
  if (!sw.cfg) return [{ off: sw.invalid }];
  if (!wk) return [{ skipped: NO_WEEK }];

  const leagues = [...new Set(linked.map(([, r]) => r.matchup.leagueId))].slice(0, MAX_LEAGUES);
  const cache = new Map();
  const pairs = [];
  for (const [id, rec] of linked) {
    if (!leagues.includes(rec.matchup.leagueId)) continue;
    try {
      pairs.push({ id, rec, ...(await leagueWeek(rec, wk, cache)) });
    } catch (err) {
      pairs.push({ id, rec, error: String(err) });
    }
  }

  const ready = pairs.filter((x) => !x.error);
  const wanted = new Set(ready.flatMap((x) => startersOf(x.mine, x.theirs)));
  const rows = wanted.size ? await projectionsFor(env, wk, wanted, now) : {};

  const out = [];
  for (const x of pairs) {
    if (x.error) { out.push({ id: x.id, error: x.error }); continue; }
    const fc = buildForecast({
      mine: x.mine, theirs: x.theirs, scoring: x.rec.matchup.scoring, rows, games,
    });
    if (fc.reason) { out.push({ id: x.id, reason: fc.reason }); continue; }
    const d = decideSwing({ p: fc.result.p, phase: fc.phase, week: `${wk.season}:${wk.type}:${wk.week}` },
      x.rec.swing, sw.cfg, now);
    // `next` is the stored object itself when nothing changed, so a quiet
    // minute leaves the record - and the KV write decision in tick() - alone.
    if (d.next !== x.rec.swing) x.rec.swing = d.next;
    if (d.push) {
      const msg = swingMessage({ p: fc.result.p, from: d.from, reason: d.reason }, sw.cfg);
      // One push a tick per device. If a bet leg also moved this minute, the
      // swing rides along in the same notification instead of replacing it.
      x.rec.pending = betPushes.has(x.id) && x.rec.pending
        ? { ...x.rec.pending, body: `${x.rec.pending.body} - ${msg.title}` }
        : msg;
    }
    out.push({ id: x.id, push: d.push, reason: d.reason, p: fc.result.p, phase: fc.phase });
  }
  return out;
}

/* -------------------------------------------------------- weekly recap */

// One push per opted-in device per booked week: "Week 13 recap: you beat X
// 120.40-98.20. Top score: Y." Tapping it opens the page's Recap view on that
// week. Which week, and when to look, are js/recapweek.js, shared with the
// page.
//
// Cost, on a look (every RECAP_EVERY_MIN minutes, Tuesday and Wednesday
// only): the one KV read every tick already makes, then one Sleeper fetch per
// opted-in league (the league, for last_scored_leg). Only a league with a
// newly booked week costs three more (matchups, rosters, users), once. A
// device is marked sent only when its message was built, so a failed fetch is
// retried at the next look and never announces a week it could not read.
async function recapTick(all, betPushes = new Set()) {
  const opted = Object.entries(all).filter(([, rec]) => rec.matchup && rec.recap?.on);
  if (!opted.length) return [];
  const leagues = [...new Set(opted.map(([, r]) => r.matchup.leagueId))].slice(0, MAX_LEAGUES);
  const booked = new Map();
  for (const lid of leagues) {
    try { booked.set(lid, bookedWeek(await fetchJSON(`${SLEEPER_API}/league/${lid}`))); }
    catch (err) { booked.set(lid, { error: String(err) }); }
  }
  const weekData = new Map();     // `${league}:${week}` -> Promise<{ matchups, names }>
  const dataFor = (lid, week) => {
    const key = `${lid}:${week}`;
    if (!weekData.has(key)) {
      weekData.set(key, (async () => {
        const [matchups, rosters, users] = await Promise.all([
          fetchJSON(`${SLEEPER_API}/league/${lid}/matchups/${week}`),
          fetchJSON(`${SLEEPER_API}/league/${lid}/rosters`),
          fetchJSON(`${SLEEPER_API}/league/${lid}/users`),
        ]);
        if (!Array.isArray(matchups) || !matchups.length) throw new Error(`no matchups for week ${week}`);
        const byUser = new Map((users || []).map((u) => [u.user_id, u]));
        const names = {};
        for (const r of rosters || []) {
          const u = byUser.get(r.owner_id);
          names[r.roster_id] = r.metadata?.team_name || u?.metadata?.team_name || u?.display_name || `Roster ${r.roster_id}`;
        }
        return { matchups, names };
      })());
    }
    return weekData.get(key);
  };

  const out = [];
  for (const [id, rec] of opted) {
    const lid = rec.matchup.leagueId;
    if (!booked.has(lid)) continue;
    const b = booked.get(lid);
    if (typeof b !== 'number') { out.push({ id, error: b.error }); continue; }
    const week = recapDue({ on: true, booked: b, sent: rec.recap.sent });
    if (!week) { out.push({ id, push: false, booked: b }); continue; }
    try {
      const { matchups, names } = await dataFor(lid, week);
      const msg = recapMessage({ week, matchups, myRosterId: rec.matchup.rosterId, names });
      rec.pending = betPushes.has(id) && rec.pending
        ? { ...rec.pending, body: `${rec.pending.body} - ${msg.title}` }
        : msg;
      rec.recap = { ...rec.recap, sent: week };
      out.push({ id, push: true, week });
    } catch (err) {
      out.push({ id, error: String(err) });
    }
  }
  return out;
}

/* ------------------------------------------------------ lineup lock */

const LOCK_STATUS_KEY = 'lock:status';
const SCOREBOARD_FAIL_KEY = 'lock:scoreboard-failure';

// One reminder per device per kickoff window. A device is marked done for a
// window only once its check SUCCEEDED - pushed or clean. A failure marks
// nothing, so the next minute tries again, and pushes nothing, so a lineup
// that could not be read is never reported as fine.
//
// Cost: the check fetches each linked league's matchups (one subrequest per
// league, at most MAX_LEAGUES) and the week's projections once - FRESH, not
// the swing alert's ten-minute cache, because an inactive tag that landed five
// minutes ago is the whole point - and the league's rosters (once per league),
// for the IR slot (irCheck()) and the best fix. A lineup with a hole to fix,
// or a player in the IR slot, also costs the league itself, unless the swing
// alert already keeps this week's copy - see leagueRules(). Once every
// device is done the rest of the window costs one KV read a minute and no
// fetches.
async function lockTick(env, all, games, wk, win, now, betPushes = new Set()) {
  const due = Object.entries(all).filter(([, rec]) => rec.matchup && rec.lock?.window !== win.key);
  if (!due.length) return { window: win.key, skipped: 'every linked device already checked' };
  if (!wk) {
    return {
      window: win.key,
      status: { window: win.key, outcome: 'failed', detail: NO_WEEK },
    };
  }

  const leagues = [...new Set(due.map(([, r]) => r.matchup.leagueId))].slice(0, MAX_LEAGUES);
  const lists = new Map();
  for (const leagueId of leagues) {
    try {
      lists.set(leagueId, await fetchJSON(`${SLEEPER_API}/league/${leagueId}/matchups/${wk.week}`));
    } catch (err) {
      lists.set(leagueId, err);
    }
  }

  const mineOf = new Map();
  for (const [id, rec] of due) {
    const list = lists.get(rec.matchup.leagueId);
    if (!list) { mineOf.set(id, new Error('league over the per-tick cap; next minute')); continue; }
    if (list instanceof Error) { mineOf.set(id, list); continue; }
    try {
      const { mine } = pairFor(list, rec.matchup.rosterId);
      mineOf.set(id, mine || new Error('your roster is not in this week\'s matchups'));
    } catch (err) {
      mineOf.set(id, err);
    }
  }

  // The rosters, once per league: who is in my IR slot, and (for the best
  // fix) who is owned. Kept settled - an Error stands in for a failed fetch -
  // so a failure here costs the IR check and the fix, never the reminder.
  const rosterLists = new Map();
  for (const leagueId of leagues) {
    try {
      rosterLists.set(leagueId, await fetchJSON(`${SLEEPER_API}/league/${leagueId}/rosters`));
    } catch (err) {
      rosterLists.set(leagueId, err);
    }
  }
  const reserveOf = new Map();
  for (const [id, rec] of due) {
    try {
      reserveOf.set(id, myReserve(rosterLists.get(rec.matchup.leagueId), rec.matchup.rosterId));
    } catch (err) {
      reserveOf.set(id, err);
    }
  }

  const wanted = new Set();
  for (const m of mineOf.values()) {
    if (!(m instanceof Error)) for (const pid of m.starters || []) wanted.add(String(pid));
  }
  for (const r of reserveOf.values()) if (Array.isArray(r)) for (const pid of r) wanted.add(pid);

  let rows = null;
  let projList = null;
  let projErr = null;
  if (wanted.size) {
    try {
      projList = await fetchJSON(projectionsURL(wk));
      rows = lineupRows(projList, wanted);
    } catch (err) {
      projErr = err;
    }
  }

  // The best fix needs the whole league's rosters, fetched once per league
  // and only for a lineup that has a hole to fix.
  const fixCtx = {
    wk, games, list: projList, pool: null, rosters: new Map([...rosterLists].map(([k, v]) => [k, Promise.resolve(v)])),
    leagues: new Map(),
  };

  const subs = [];
  for (const [id, rec] of due) {
    const mine = mineOf.get(id);
    const fail = mine instanceof Error ? mine : projErr;
    if (fail) { subs.push({ id, error: String(fail.message || fail) }); continue; }
    const { issues, checked } = checkLineup({ starters: mine.starters || [], rows: rows || {}, games, window: win });
    // A fix that cannot be worked out costs the reminder nothing: it goes
    // without one, and the reason reaches /health.
    const fix = hasFixable(issues) ? await lineupFix(rec, mine, issues, fixCtx) : null;
    // So does an IR check that cannot run: /health names it.
    const ir = await irCheck(rec, reserveOf.get(id), rows || {}, games, wk, fixCtx.leagues);
    const msg = lockMessage(issues, (win.start - now) / 60000, fix?.text || '', ir.traps);
    rec.lock = { window: win.key, at: now, issues: issues.length + ir.traps.length };
    if (msg) {
      // One push a tick per device: anything already queued this minute
      // carries the reminder along instead of being replaced by it.
      rec.pending = betPushes.has(id) && rec.pending
        ? { ...rec.pending, body: `${rec.pending.body} - ${msg.title}: ${msg.body}` }
        : msg;
    }
    subs.push({
      id, push: !!msg, issues: issues.length, checked, ...(fix ? { fix: fix.note } : {}),
      ...(ir.traps.length ? { irTraps: ir.traps.length } : {}), ...(ir.note ? { ir: ir.note } : {}),
    });
  }

  const failed = subs.filter((s) => s.error);
  const pushed = subs.filter((s) => s.push).length;
  const fixNotes = [...new Set(subs.filter((s) => s.fix).map((s) => s.fix))];
  const irNotes = [...new Set(subs.filter((s) => s.ir).map((s) => s.ir))];
  const status = {
    ...(failed.length
      ? { window: win.key, outcome: 'failed', detail: [...new Set(failed.map((s) => s.error))].join('; ').slice(0, 300) }
      : { window: win.key, outcome: pushed ? 'sent' : 'clean', devices: subs.length, pushed }),
    // Kept on a mixed outcome too: one device failing must not hide why
    // another's reminder went without a fix.
    ...(fixNotes.length ? { fix: fixNotes.join('; ').slice(0, 300) } : {}),
    ...(irNotes.length ? { ir: irNotes.join('; ').slice(0, 300) } : {}),
  };
  return { window: win.key, subs, status };
}

// My roster's IR slot, from /league/<id>/rosters: a list of ids, [] for an
// empty slot. Throws on a list it cannot read, or a roster not in it - never
// read as "nobody in the slot".
function myReserve(rosterList, rosterId) {
  if (rosterList instanceof Error) throw rosterList;
  const { mine } = leagueRosters(rosterList, rosterId);
  return (mine.reserve || []).map(String).filter((pid) => pid && pid !== '0');
}

// The IR-slot check for one lineup: { traps, note }. `reserve` is
// myReserve()'s result or the Error it threw. The league is fetched only
// when someone is in the slot. `note` is what /health shows when the check
// could not run ("not checked: <why>"); the reminder still goes on what was
// checked, because a missing roster list must not cost the lineup reminder.
async function irCheck(rec, reserve, rows, games, wk, leagues) {
  try {
    if (reserve instanceof Error) throw reserve;
    if (!Array.isArray(reserve)) throw new Error('no roster read');
    if (!reserve.length) return { traps: [], note: '' };
    const { irAllow } = await leagueRules(rec, wk, leagues);
    return { traps: irTraps({ reserve, rows, allowed: irAllow, games }), note: '' };
  } catch (err) {
    return { traps: [], note: `not checked: ${String(err.message || err).slice(0, 200)}` };
  }
}

// The league's slot labels and scoring rules for this week. The swing alert
// keeps a weekly copy on the record (leagueWeek); reuse it when it is this
// week's and carries the slots, else fetch the league once and keep it there
// the same way. `rec` may be a scratch copy (the test route). `leagues` is
// the tick's per-league fetch cache, so several devices in one league cost
// one league fetch between them, not one each.
async function leagueRules(rec, wk, leagues) {
  const scoringKey = `${wk.season}:${wk.type}:${wk.week}`;
  const m = rec.matchup;
  if (m.scoringKey === scoringKey && m.scoring && Array.isArray(m.slots) && 'irAllow' in m) {
    return { scoring: m.scoring, slots: m.slots, irAllow: m.irAllow };
  }
  if (!leagues.has(m.leagueId)) leagues.set(m.leagueId, fetchJSON(`${SLEEPER_API}/league/${m.leagueId}`));
  const league = await leagues.get(m.leagueId);
  rec.matchup = {
    ...m, scoring: league?.scoring_settings || {}, slots: slotLabels(league?.roster_positions),
    irAllow: reserveAllowed(league?.settings), scoringKey,
  };
  return { scoring: rec.matchup.scoring, slots: rec.matchup.slots, irAllow: rec.matchup.irAllow };
}

// The best fix for one lineup, as { text, note, fixes }. `note` is what
// /health shows: "suggested", "none helps", or "not checked: <why>" - never
// a fix that could not be checked.
async function lineupFix(rec, mine, issues, ctx) {
  try {
    if (!ctx.list) throw new Error('no projections');
    ctx.pool ||= projectionPool(ctx.list);
    const { leagueId, rosterId } = rec.matchup;
    if (!ctx.rosters.has(leagueId)) {
      ctx.rosters.set(leagueId, fetchJSON(`${SLEEPER_API}/league/${leagueId}/rosters`));
    }
    const rosterList = await ctx.rosters.get(leagueId);
    if (rosterList instanceof Error) throw rosterList;
    const { scoring, slots } = await leagueRules(rec, ctx.wk, ctx.leagues);
    const { fixes, reason } = bestFixes({
      issues, starters: (mine.starters || []).map(String), slots, scoring,
      pool: ctx.pool, rosters: leagueRosters(rosterList, rosterId), games: ctx.games,
    });
    if (reason) return { text: '', note: `not checked: ${reason}`, fixes: [] };
    return { text: fixText(fixes), note: fixes.length ? 'suggested' : 'none helps', fixes };
  } catch (err) {
    return { text: '', note: `not checked: ${String(err.message || err).slice(0, 200)}`, fixes: [] };
  }
}

// The last lock check's outcome, for /health. Written only when it differs
// from what is stored (ignoring the time), so a failure that repeats every
// minute for an hour is one write.
async function noteLockStatus(env, status, now) {
  const stored = await read(env, LOCK_STATUS_KEY);
  const { since, ...prev } = stored || {};
  if (JSON.stringify(prev) === JSON.stringify(status)) return;
  await env.GZ.put(LOCK_STATUS_KEY, JSON.stringify({ ...status, since: new Date(now).toISOString() }));
}

// A scoreboard that would not load, for /health. Kept until a different
// failure replaces it - it is history with a time on it, not current state.
async function noteScoreboardFailure(env, err, now) {
  if (!env.GZ) return;
  try {
    const error = String(err?.message || err).slice(0, 300);
    const stored = await read(env, SCOREBOARD_FAIL_KEY);
    if (stored?.error === error) return;
    await env.GZ.put(SCOREBOARD_FAIL_KEY, JSON.stringify({ error, at: new Date(now).toISOString() }));
  } catch (e) {
    console.log('could not record scoreboard failure', String(e));
  }
}

// The lineup check for the test route: every starter whose game has not
// kicked off, now. It reads, never writes: no window is marked reminded.
// A failure says so in the notification instead of reading as clean.
async function testLineup(env, rec) {
  try {
    const sb = await fetchJSON(`${ESPN}/scoreboard`);
    const wk = weekOf(sb);
    if (!wk) return { linked: true, text: `check skipped, ${NO_WEEK}.` };
    const games = normalizeGames(sb);
    const list = await fetchJSON(`${SLEEPER_API}/league/${rec.matchup.leagueId}/matchups/${wk.week}`);
    const { mine } = pairFor(list, rec.matchup.rosterId);
    if (!mine) return { linked: true, text: 'check failed, your roster is not in this week\'s matchups.' };
    let rosterList;
    try {
      rosterList = await fetchJSON(`${SLEEPER_API}/league/${rec.matchup.leagueId}/rosters`);
    } catch (err) {
      rosterList = err;
    }
    let reserve;
    try { reserve = myReserve(rosterList, rec.matchup.rosterId); } catch (err) { reserve = err; }
    const projList = await fetchJSON(projectionsURL(wk));
    const rows = lineupRows(projList, new Set([
      ...(mine.starters || []).map(String), ...(Array.isArray(reserve) ? reserve : []),
    ]));
    const { issues, checked } = checkLineup({ starters: mine.starters || [], rows, games, window: null });
    const scratch = { ...rec, matchup: { ...rec.matchup } };
    const ir = await irCheck(scratch, reserve, rows, games, wk, new Map());
    const next = nextWindow(kickoffWindows(games), Date.now());
    // The same fix the cron would suggest, worked out on a scratch copy so the
    // test never writes the league's rules onto the stored record.
    const fix = hasFixable(issues)
      ? await lineupFix(scratch, mine, issues, {
        wk, games, list: projList, pool: null, leagues: new Map(),
        rosters: new Map([[rec.matchup.leagueId, Promise.resolve(rosterList)]]),
      })
      : null;
    const msg = lockMessage(issues, null, fix?.text || '', ir.traps);
    return {
      linked: true,
      week: wk.week,
      nextWindow: next?.key || null,
      checked,
      issues: issues.map(({ name, kind, tag }) => ({ name, kind, tag })),
      ...(fix ? { fix: fix.note, fixes: fix.fixes } : {}),
      irTraps: ir.traps.map(({ name, kind, tag, locked }) => ({ name, kind, tag, locked })),
      ...(ir.note ? { ir: ir.note } : {}),
      text: (msg
        ? `${msg.title}. ${msg.body}${fix && !fix.fixes.length ? ` (No fix: ${fix.note}.)` : ''}`
        : `nothing to fix (${checked} unlocked starters checked).`)
        + (ir.note ? ` (IR slot ${ir.note}.)` : ''),
    };
  } catch (err) {
    return { linked: true, text: `check failed, ${String(err.message || err)}.` };
  }
}

// The forecast for the test route: the cron's chain, on demand, whatever the
// scoreboard says. It works on a copy of the record and never writes the
// projections cache, so pressing the button cannot move the swing baseline.
async function testForecast(env, rec) {
  try {
    const sb = await fetchJSON(`${ESPN}/scoreboard`);
    const wk = weekOf(sb);
    if (!wk) return { linked: true, reason: NO_WEEK };
    const scratch = { ...rec, matchup: { ...rec.matchup } };
    const { mine, theirs } = await leagueWeek(scratch, wk, new Map());
    const rows = await projectionsFor(env, wk, new Set(startersOf(mine, theirs)), Date.now(),
      { allowWrite: false });
    const fc = buildForecast({
      mine, theirs, scoring: scratch.matchup.scoring, rows, games: normalizeGames(sb),
    });
    if (fc.reason) return { linked: true, week: wk.week, reason: fc.reason };
    return { linked: true, week: wk.week, phase: fc.phase, p: fc.result.p, text: fc.text };
  } catch (err) {
    return { linked: true, reason: `forecast failed: ${String(err.message || err)}` };
  }
}

// The game a leg is about: by event id, by the box score its player is in, or
// by his team.
function legGame(leg, world) {
  if (leg.eventId) {
    const game = world.byId[String(leg.eventId)];
    return game?.replayId ? world.byId[game.replayId] : game || null;
  }
  if (leg.athleteId) {
    const ev = world.eventOf[String(leg.athleteId)];
    if (ev) return world.byId[ev] || null;
  }
  const abbr = (leg.teamAbbr || leg.team || '').toUpperCase();
  if (!abbr) return null;
  // A game moved within the week can be a second event: follow that one.
  const his = world.games.filter((g) => g.home.abbr === abbr || g.away.abbr === abbr);
  return his.find((g) => !g.noResult) || his[0] || null;
}

// Finished games whose final box score some device's player leg still needs.
// Each is read once per device: evaluate() leaves `final:<event id>` beside
// the leg baselines, so a finished game costs one KV write, not a fetch every
// minute for the rest of the slate.
const finalMark = (id) => `final:${id}`;
function playerGames(rec, world) {
  return (rec.bets || []).filter((b) => !b.settled)
    .flatMap((b) => (b.legs || []).filter((l) => l.athleteId && !core.isGameMarket(l.market)))
    .map((l) => legGame(l, world)).filter(Boolean);
}
function finalsDue(recs, world) {
  const due = new Set();
  for (const rec of recs) {
    for (const g of playerGames(rec, world)) {
      if (g.state === 'post' && !g.noResult && !rec.lastSeen?.[finalMark(g.id)]) due.add(g);
    }
  }
  return [...due];
}

// Decides what this subscription should be told and moves its baseline on.
// Deliberately free of KV: every operation for the whole tick lives in tick(),
// so the per-day budget can be read off one function.
function evaluate(rec, world) {
  const ctx = {
    statsFor: (athleteId) => world.stats[String(athleteId)] || null,
    boxFor: (game) => world.box[game.id] || null,
    gameFor: (leg) => legGame(leg, world),
  };

  core.pinCalledOff(rec.bets, ctx);
  const { events, next } = core.diffLegs(rec.bets || [], ctx, rec.lastSeen || {});
  rec.lastSeen = next;
  for (const g of playerGames(rec, world)) if (world.box[g.id] === 'final') next[finalMark(g.id)] = 1;

  // The first run after subscribing only records where things stand.
  if (!rec.primed) {
    rec.primed = true;
    return { primed: true };
  }

  const worth = events.filter((e) => e.priority >= 1);
  if (!worth.length) return { events: events.length, sent: false };

  worth.sort((a, b) => b.priority - a.priority);
  const top = worth[0];
  const more = worth.length > 1 ? ` (+${worth.length - 1} more)` : '';

  rec.pending = {
    title: core.eventTitle(top),
    body: core.describeEvent(top) + more,
    tag: `gz-${top.betId}`,
  };
  return { push: true, body: rec.pending.body };
}

/* ------------------------------------------------------------------ espn */

async function fetchJSON(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// Only the fields the bet engine and the win probability read.
export function normalizeGames(sb) {
  const out = [];
  for (const ev of sb?.events || []) {
    const comp = (ev.competitions || [])[0] || {};
    const cs = comp.competitors || [];
    const side = (ha) => {
      const t = cs.find((c) => c.homeAway === ha) || {};
      return { abbr: (t.team || {}).abbreviation || '??', score: Number(t.score) || 0 };
    };
    out.push({
      id: String(ev.id),
      state: (ev.status?.type || {}).state || 'pre',
      ...core.offStatus(ev.status),
      date: ev.date,
      // How much of each game is left, for the win probability.
      period: ev.status?.period ?? null,
      clock: ev.status?.displayClock ?? null,
      home: side('home'),
      away: side('away'),
    });
  }
  core.linkReplays(out);
  return out;
}
