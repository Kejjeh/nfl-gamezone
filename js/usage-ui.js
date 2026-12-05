// The Usage mode of the Players view: free agents whose targets, carries or
// red-zone touches jumped in the latest completed week against their own
// earlier games. The rule is usage.js; this file picks the inputs from state
// and draws.
//
// It fetches nothing: the counts were read out of the same weekly stat files
// the season table loads (season.js loadWeek -> state.season.usage). Usage is
// never a ranking input anywhere else - the waiver alerts stay Compare mode
// summarised, and only gain a line of context from here.
import { state } from './state.js';
import * as season from './season.js';
import { usageSpikes, USAGE_RULE, USAGE_POS, describe } from './usage.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (v == null ? '·' : (Math.round(v * 10) / 10).toFixed(1));
const signed = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(1);

// The latest week the whole slate has finished. A week in play would read as
// a collapse in usage for every Monday-night player.
export function latestWeek() {
  const s = state.season;
  const done = season.completedWeeks({ through: s.through, nflWeek: s.nflWeek, weeks: s.weeks });
  return done.length ? done[done.length - 1] : null;
}

// Rule in words, for the meta line. Every number is USAGE_RULE's.
export function ruleText(r = USAGE_RULE) {
  return `flagged when targets+carries reach ${r.minOpps} and beat his earlier per-game average by ${r.minJump}, `
    + `or red-zone touches reach ${r.minRz} and beat it by ${r.minRzJump}`;
}

// Weeks the usage counts exist for, cut to completed weeks: the baseline must
// not include the week in play either.
function usageWeeks() {
  const latest = latestWeek();
  const out = new Map();
  for (const [w, m] of state.season.usage || []) if (latest != null && w <= latest) out.set(w, m);
  return out;
}

// Spikes over the given season rows (season.buildRows). null when there is
// nothing to compute yet - must never read as "nobody".
export function spikesFor(rows) {
  if (!state.season.loaded) return null;
  const latest = latestWeek();
  if (latest == null) return null;
  return usageSpikes({ weeks: usageWeeks(), latest, candidates: rows });
}

// Map(player id -> spike) over the free agents, for the waiver strip's
// context lines. Empty when there is no league (no one is a free agent then).
export function spikeIndex(rows) {
  if (!state.sleeper.leagueId) return new Map();
  const list = spikesFor(rows.filter((r) => !r.owner));
  return new Map((list || []).map((s) => [String(s.player.id), s]));
}
export { describe };

function message(html) { return `<p class="pl-msg">${html}</p>`; }

export function render(host, rows) {
  const meta = $('#pl-meta');
  if (meta) meta.textContent = '';
  const latest = latestWeek();
  if (latest == null) {
    host.innerHTML = message('No completed week yet.');
    return;
  }
  if (!state.season.usage?.has(latest)) {
    host.innerHTML = message(`Week ${latest}’s usage counts could not be read.
      <span class="pl-sub">The points for that week are unaffected.</span>`);
    return;
  }
  const league = !!state.sleeper.leagueId;
  const p = state.players;
  const needle = (p.q || '').trim().toLowerCase();
  const pool = rows.filter((r) => (!league || !r.owner)
    && (p.pos === 'all' || p.pos === 'FLEX' ? true : r.pos === p.pos)
    && (!needle || r.name.toLowerCase().includes(needle) || r.team.toLowerCase().includes(needle)));
  const list = spikesFor(pool) || [];

  if (!USAGE_POS.has(p.pos) && p.pos !== 'all' && p.pos !== 'FLEX') {
    host.innerHTML = message('Usage is read for running backs, receivers and tight ends only: a quarterback’s opportunity is his pass attempts, which this does not count.');
  } else if (!list.length) {
    host.innerHTML = message(`No ${league ? 'free agent' : 'player'} matches the rule for week ${latest}.`);
  } else {
    // The phone rule on .pl-table hides columns 6 and 8, so the split of
    // targets and carries - the detail a phone can best do without - is 6th.
    host.innerHTML = `<table class="pl-table us-table">
      <thead><tr>
        <th>Player</th>
        <th>Pos</th>
        <th class="pl-c-num" title="Targets plus carries in week ${latest}">Wk ${latest}</th>
        <th class="pl-c-num" title="His targets plus carries per game in earlier weeks he played">Before</th>
        <th class="pl-c-num" title="Red-zone targets plus carries: week ${latest} / per game before">RZ</th>
        <th class="pl-c-num" title="Week ${latest}: targets / carries">Tgt/Car</th>
      </tr></thead>
      <tbody>${list.map((s) => {
        const r = s.player;
        const hot = (k) => (s.why.includes(k) ? ' st-up' : '');
        return `<tr title="${esc(describe(s))}">
          <td class="pl-c-name">${esc(r.name)} <span class="cm-sub">${esc(r.team)}</span></td>
          <td>${esc(r.pos)}</td>
          <td class="pl-c-num${hot('opps')}">${s.cur.opps} <span class="cm-sub">${signed(s.jump)}</span></td>
          <td class="pl-c-num">${s.prior.games ? `${n1(s.prior.opps)}<span class="cm-sub"> ×${s.prior.games}</span>` : '<span class="cm-sub">first</span>'}</td>
          <td class="pl-c-num${hot('rz')}">${s.cur.rz}<span class="cm-sub"> / ${n1(s.prior.rz)}</span></td>
          <td class="pl-c-num">${s.cur.tgt} / ${s.cur.att}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  }
  if (meta) {
    meta.textContent = [
      `Week ${latest} against each player's earlier games`,
      `${list.length} ${league ? 'free agent' : 'player'}${list.length === 1 ? '' : 's'} ${ruleText()}`,
      league ? null : 'no league connected, so everyone is listed',
      'RB, WR and TE only',
      'the rule is a default, not a fit: it is the owner’s call',
      'context only: it never ranks the waiver alerts',
    ].filter(Boolean).join(' · ');
  }
}
