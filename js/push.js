// Home Screen install and Web Push.
//
// What is and is not possible here, measured rather than assumed:
//
// - iOS only allows web push for a web app added to the Home Screen, from iOS
//   16.4. A page open in a Safari tab cannot receive push at all.
// - Web Push is server-initiated by definition. Something has to hold a VAPID
//   private key and send to *.push.apple.com. GitHub Pages serves static files
//   and cannot send anything, so the site alone can never push.
// - iOS supports neither Background Sync nor Periodic Background Sync, so an
//   installed web app cannot wake itself up to check scores either.
//
// Hence worker/: a tiny Cloudflare Worker on a cron that does the polling and
// the sending. Until it is deployed and push-config.json filled in, everything
// here stays switched off and says so, rather than pretending to work.
import { state } from './state.js';
import * as bets from './bets.js';

let config = null;
let registration = null;

export const installed = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

export async function loadConfig() {
  if (config !== null) return config;
  try {
    const res = await fetch('./push-config.json', { cache: 'no-store' });
    config = res.ok ? await res.json() : {};
  } catch (e) {
    config = {};
  }
  return config;
}

export const configured = () => !!(config && config.api && config.vapidPublicKey);

export async function registerWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    registration = await navigator.serviceWorker.register('sw.js');
    watchMatchup();
    return registration;
  } catch (err) {
    console.warn('[push] service worker registration failed', err);
    return null;
  }
}

/* --------------------------------------------------------------- state */

// What the settings panel needs to say, in one call.
export async function status() {
  await loadConfig();
  const supported = 'serviceWorker' in navigator && 'PushManager' in window;
  const sub = await current();
  return {
    supported,
    configured: configured(),
    installed: installed(),
    permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
    subscribed: !!sub,
    hasCode: !!savedCode(),
    // iOS refuses push outright unless the app was added to the Home Screen,
    // which is the single most confusing part of this for anyone setting it up.
    needsInstall: isIOS() && !installed(),
  };
}

const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function current() {
  if (!registration) {
    if (!('serviceWorker' in navigator)) return null;
    registration = await navigator.serviceWorker.getRegistration() || null;
  }
  if (!registration?.pushManager) return null;
  try {
    return await registration.pushManager.getSubscription();
  } catch (e) {
    return null;
  }
}

/* ----------------------------------------------------------- subscribe */

// A new device needs the sender's sign-up code (worker/README.md). It is kept
// on this device, so switching alerts off and on again does not ask twice.
const CODE_KEY = 'gz.signupCode';
const savedCode = () => { try { return localStorage.getItem(CODE_KEY) || ''; } catch (e) { return ''; } };
const saveCode = (c) => {
  try { if (c) localStorage.setItem(CODE_KEY, c); else localStorage.removeItem(CODE_KEY); } catch (e) { /* private mode */ }
};

export async function enable(code = '') {
  await loadConfig();
  if (!configured()) throw new Error('Push is not set up yet - see worker/README.md.');
  if (typeof Notification === 'undefined') throw new Error('This browser has no notifications.');
  if (isIOS() && !installed()) {
    throw new Error('On iPhone, add this to your Home Screen first - Safari will not deliver push to a tab.');
  }

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(`Notifications are ${perm}.`);

  const reg = registration || await registerWorker();
  if (!reg) throw new Error('Service worker would not register.');
  await navigator.serviceWorker.ready;

  const had = await current();
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
  });

  const typed = String(code || '').trim() || savedCode();
  try {
    await post('/subscribe', {
      subscription: sub.toJSON(), bets: state.bets, matchup: matchupRef(), recap: !!state.settings.recapPush,
      gridironAlerts: !!state.settings.gridironPush, code: typed,
    });
  } catch (err) {
    // The sender does not know this device, so the switch must not read On.
    if (!had) await sub.unsubscribe().catch(() => {});
    if (/returned 403/.test(String(err?.message))) {
      saveCode('');
      throw new Error(typed ? 'That sign-up code is not right.' : 'New devices need the sign-up code.');
    }
    throw err;
  }
  if (typed) saveCode(typed);
  sentMatchup = JSON.stringify(matchupRef());
  return sub;
}

export async function disable() {
  const sub = await current();
  if (!sub) return;
  try { await post('/unsubscribe', { endpoint: sub.endpoint }); } catch (e) { /* best effort */ }
  await sub.unsubscribe();
}

// Whenever the bet list changes, the sender needs the new one - it evaluates
// them itself, with the same bets-core this page uses.
export async function syncBets() {
  if (!configured()) return;
  const sub = await current();
  if (!sub) return;
  try {
    await post('/bets', { endpoint: sub.endpoint, bets: state.bets });
  } catch (err) {
    console.warn('[push] bet sync failed', err);
  }
}

// Fire one on demand. The only way to find out whether a phone actually
// buzzes is to make it buzz.
export async function sendTest() {
  await loadConfig();
  const sub = await current();
  if (!sub) throw new Error('Turn phone alerts on first.');
  sentMatchup = undefined;      // always relink: a cron tick may have overwritten it
  await syncMatchup();
  return post('/test', { endpoint: sub.endpoint });
}

/* ------------------------------------------------------ weekly recap */

// The weekly recap push is opt-in (Settings -> Weekly recap). The Worker
// keeps the choice per device; this tells it. Throws so the switch can say
// why it did not take - a Worker that predates the route answers 404.
export async function syncRecap(on) {
  await loadConfig();
  if (!configured()) throw new Error('Push is not set up yet - see worker/README.md.');
  const sub = await current();
  if (!sub) throw new Error('Turn phone alerts on first.');
  try {
    await post('/recap', { endpoint: sub.endpoint, on: !!on });
  } catch (err) {
    if (/returned 404/.test(String(err?.message))) {
      throw new Error('The deployed sender is older than the recap push: redeploy worker/ first.');
    }
    throw err;
  }
}

/* --------------------------------------------------- gridiron alerts */

// gridiron's alerts on this phone (Settings -> gridiron alerts): the Worker
// reads gridiron's "Gridiron alerts" issue and pushes each new comment to the
// devices that opted in. Same shape as syncRecap().
export async function syncGridironAlerts(on) {
  await loadConfig();
  if (!configured()) throw new Error('Push is not set up yet - see worker/README.md.');
  const sub = await current();
  if (!sub) throw new Error('Turn phone alerts on first.');
  try {
    await post('/gridiron-alerts', { endpoint: sub.endpoint, on: !!on });
  } catch (err) {
    if (/returned 404/.test(String(err?.message))) {
      throw new Error('The deployed sender is older than gridiron alerts: redeploy worker/ first.');
    }
    throw err;
  }
}

// A tap on the recap push, with the app already open, arrives here from the
// service worker when it could not move the window itself.
if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    const m = e.data;
    if (m?.type !== 'gz-open' || typeof m.url !== 'string') return;
    const to = new URL(m.url, location.href);
    if (to.origin === location.origin && to.href !== location.href) location.href = to.href;
  });
}

/* ------------------------------------------------------ matchup swing */

// The sender also pushes when your live chance of winning swings (worker/
// src/swing.js). To do that it needs to know which Sleeper matchup is yours:
// the league id and your roster id, nothing else - no username.
const matchupRef = () => {
  const s = state.sleeper;
  return s.leagueId && s.myRosterId ? { leagueId: String(s.leagueId), rosterId: s.myRosterId } : null;
};

// The sender's calendar feed of this week's kickoffs for my starters
// (worker/src/calendar.js), as a webcal:// link a calendar app subscribes to.
// It names the league and roster in the query string - public Sleeper ids,
// no username - so it works with or without phone alerts. null until the
// sender is configured and a league is connected.
export function calendarURL() {
  const ref = matchupRef();
  const api = String(config?.api || '').replace(/\/$/, '');
  if (!ref || !/^https?:\/\//.test(api)) return null;
  const qs = new URLSearchParams({ league: ref.leagueId, roster: String(ref.rosterId) });
  return `${api.replace(/^https?:/, 'webcal:')}/calendar.ics?${qs}`;
}

let sentMatchup;          // JSON of the last ref the Worker accepted
let watching = false;

// Tell the Worker when the connected league or roster changes. Sends only
// on a change, so this is no traffic at all once it has caught up.
export async function syncMatchup() {
  if (!configured()) return;
  const ref = matchupRef();
  const key = JSON.stringify(ref);
  if (key === sentMatchup) return;
  const sub = await current();
  if (!sub) return;
  // Before a league connects there is nothing to say, and saying null would
  // unlink a device whose league simply has not loaded yet this session.
  if (!ref) return;
  try {
    await post('/matchup', { endpoint: sub.endpoint, matchup: ref });
    sentMatchup = key;
  } catch (err) {
    // A Worker that predates swing alerts answers 404, and one that refuses
    // the ids answers 400; neither changes by asking again. Do not ask
    // every 30 s; the next league change or test press will.
    if (/returned 40[04]/.test(String(err?.message))) sentMatchup = key;
    console.warn('[push] matchup sync failed', err);
  }
}

// The league connects some seconds after boot, and can be switched in
// Settings, and nothing announces either. A cheap local check every 30 s
// catches both without touching the page's other modules.
function watchMatchup() {
  if (watching) return;
  watching = true;
  loadConfig().then(syncMatchup);
  setInterval(syncMatchup, 30000);
}

async function post(path, body) {
  const base = String(config.api || '').replace(/\/$/, '');
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

// The VAPID public key travels as base64url; subscribe() wants bytes.
function urlBase64ToUint8Array(base64) {
  const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`
    .replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export { bets };
