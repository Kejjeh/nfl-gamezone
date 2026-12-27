// Next up: the view (the Players view's "Next up" mode) and the notification.
// The logic is nextup.js; this file gathers its inputs from state.
//
// It fetches nothing of its own: the injury tags ride on the header's
// projection rows (projections.js, every ten minutes), the depth chart on the
// slim player dictionary (sleeper.js, daily), usage on the season's weekly
// files (season.js, loaded in the background once a league connects) and the
// playoff-week points on the ROS view's numbers (ros-ui.js values()).
import * as rec from './projrecord-ui.js';
import { state } from './state.js';
import { warning } from './freshness-ui.js';
import * as store from './store.js';
import * as sleeper from './sleeper.js';
import * as season from './season.js';
import * as rosUi from './ros-ui.js';
import { notify, notifyEnabled } from './alerts.js';
import { SEASON } from './config.js';
import { ownerIndex } from './handcuffs.js';
import { nextUp, fresh, markOf, NEXTUP_RULE } from './nextup.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : v.toFixed(1));
const TTL = 200 * 24 * 3600 * 1000;   // the season

const week = () => state.sleeperWeek || state.week;

// The last NEXTUP_RULE.recentWeeks completed weeks' usage tables, or null
// when the season is not loaded (then only the chart's starters count).
function recentUsage() {
  const s = state.season;
  if (!s.loaded || !s.usage) return null;
  const done = season.completedWeeks(s);
  return done.slice(-NEXTUP_RULE.recentWeeks).map((w) => s.usage.get(w)).filter(Boolean);
}

// Returns { ok: true, res, usage, ros } or { ok: false, why }.
function compute({ fetchRos = false } = {}) {
  const s = state.sleeper;
  const pr = state.projections;
  if (!s.leagueId || !s.rosters) return { ok: false, why: 'Connect a Sleeper league to see free backups behind injured starters.' };
  if (state.playoffs) return { ok: false, why: 'The fantasy season is over: there is no week left to pick anyone up for.' };
  if (pr.error && !pr.rows) return { ok: false, why: `No projections this week, so no injury tags.<br><span class="pl-sub">${esc(pr.error)}</span>` };
  if (!pr.rows || pr.week !== week()) return { ok: false, why: 'Loading this week’s projections and injury tags…' };
  if (!s.players || !s.depth || !s.spots) return { ok: false, why: 'Waiting for the player list and depth charts…' };
  const usage = recentUsage();
  const ros = rosUi.values({ fetch: fetchRos });
  const res = nextUp({
    players: s.players, depth: s.depth, spots: s.spots, rows: pr.rows, usage,
    ownerOf: ownerIndex(s.rosters), me: s.myRosterId, scoring: season.settings(),
    playoff: ros.status === 'ready' && ros.playoffWeeks?.length ? ros.playoff : null,
  });
  return { ok: true, res, usage, ros };
}

const seenKey = () => `nextUpSeen:${SEASON}:${state.sleeper.leagueId}`;

// Called after each projections refresh (main.js pollMatchups). One
// notification per free backup and the starters he is behind, for the
// season, recorded only once it was shown.
export function check() {
  if (!notifyEnabled()) return [];
  const c = compute();
  if (!c.ok) return [];
  const seen = store.get(seenKey()) || [];
  const news = fresh(c.res.free, seen);
  if (!news.length) return [];
  const name = (pid) => sleeper.playerName(pid);
  const lines = news.slice(0, 3).map((b) => `${name(b.pid)} (${b.pos}, ${b.team}) behind ${b.behind.map(name).join(', ')}`);
  const more = news.length > 3 ? ` and ${news.length - 3} more` : '';
  if (notify('Starter down: free backup', `${lines.join('; ')}${more}. Players → Next up.`)) {
    store.set(seenKey(), [...seen, ...news.map(markOf)].slice(-300), TTL);
  }
  return news;
}

// Count of free backups, for the mode button; null while unknown.
export function count() {
  const c = compute();
  return c.ok ? c.res.free.length : null;
}

function message(html) {
  return `<p class="pl-msg">${html}</p>`;
}

export function render(host = $('#pl-tool')) {
  if (!host || state.players.mode !== 'nextup') return;
  const meta = $('#pl-meta');
  if (meta) meta.textContent = '';
  const c = compute({ fetchRos: true });
  rec.ensure();
  if (!c.ok) { host.innerHTML = message(c.why); return; }
  const { res, usage, ros } = c;
  const name = (pid) => sleeper.playerName(pid);
  const byPlayoff = ros.status === 'ready' && ros.playoffWeeks?.length;
  const pw = byPlayoff ? ros.playoffWeeks : [];
  const pwLabel = pw.length ? `wk ${pw[0]}${pw.length > 1 ? `-${pw[pw.length - 1]}` : ''}` : '';
  const q = (state.players.q || '').trim().toLowerCase();
  const posF = state.players.pos;
  const POSF = { QB: ['QB'], RB: ['RB'], WR: ['WR'], TE: ['TE'], FLEX: ['RB', 'WR', 'TE'] };
  const rooms = res.rooms.filter((r) => (posF === 'all' || (POSF[posF] || []).includes(r.pos))
    && (!q || r.team.toLowerCase().includes(q)
      || [...r.down.map((d) => d.pid), ...r.backups.map((b) => b.pid)].some((pid) => name(pid).toLowerCase().includes(q))));
  const withFree = rooms.filter((r) => r.backups.some((b) => b.free));

  if (!rooms.length) {
    host.innerHTML = message('No NFL starter is tagged out, doubtful or with a concussion right now.');
  } else {
    const who = (b) => (b.free ? '<span class="nu-free">free agent</span>'
      : b.mine ? 'yours' : esc(sleeper.rosterLabel(b.owner)));
    const room = (r) => `<div class="nu-room${r.backups.some((b) => b.free) ? ' nu-has-free' : ''}">
      <div class="nu-head"><b>${esc(r.team)} ${esc(r.pos)}${r.spot ? ` (${esc(r.spot)})` : ''}</b>:
        ${r.down.map((d) => `${esc(name(d.pid))} <span class="st-tag">${esc(d.tag)}</span>${d.why === 'usage' ? ` <span class="pl-sub">${n1(d.opps)} opps/g, chart #${d.order}</span>` : ''}`).join(', ')}</div>
      <table class="pl-table nu-table"><thead><tr><th>Next on the chart</th><th>Held by</th>
        <th class="pl-c-num" title="Sleeper's projection for this week, under your league's rules">Wk ${esc(week())}</th>
        ${byPlayoff ? `<th class="pl-c-num" title="Sleeper's projections summed over the fantasy playoff weeks still to come">${esc(pwLabel.replace('wk', 'Wk'))}</th>` : ''}
        <th title="${esc(rec.ruleText())}">vs proj</th></tr></thead><tbody>${r.backups.map((b) => `<tr class="${b.free ? 'nu-row-free' : ''}">
        <td class="pl-c-name">#${b.order} ${esc(name(b.pid))}</td>
        <td>${who(b)}</td>
        <td class="pl-c-num">${n1(b.proj)}</td>
        ${byPlayoff ? `<td class="pl-c-num">${n1(b.playoff)}</td>` : ''}
        <td>${rec.badge(b.pid, { compact: true }) || '<span class="pl-sub">·</span>'}</td>
      </tr>`).join('')}</tbody></table>
    </div>`;
    host.innerHTML = `<div class="nu-list">${withFree.map(room).join('')}${
      rooms.length > withFree.length ? `<details class="nu-taken"><summary>${rooms.length - withFree.length} more with every backup taken</summary>${
        rooms.filter((r) => !withFree.includes(r)).map(room).join('')}</details>` : ''}</div>`;
  }

  if (meta) {
    const r = NEXTUP_RULE;
    meta.textContent = [
      warning(['tags', 'rosters']),
      `Week ${week()}: Sleeper's live injury tags (out, doubtful, IR or a concussion) and depth charts`,
      `a starter is the top of his room on the chart${usage ? `, or ${r.minOpps.RB}+ targets and carries a game (RB; WR ${r.minOpps.WR}, TE ${r.minOpps.TE}) over his last ${r.recentWeeks} completed weeks` : ' (usage not loaded yet, so a starter Sleeper has moved down the chart is missed)'}`,
      `${res.free.length} free backup${res.free.length === 1 ? '' : 's'}`,
      byPlayoff ? `ranked by Sleeper's playoff-week projection (${pwLabel})` : `ranked by this week's projection${ros.status === 'loading' ? ' (playoff weeks loading)' : ''}`,
      'next week’s projections may not yet price in the injury',
    ].filter(Boolean).join(' · ');
  }
}
