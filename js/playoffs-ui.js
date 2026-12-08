// The Playoffs tab: loads what js/playoffs.js needs from Sleeper and draws
// the odds. All the arithmetic is in playoffs.js; this file only fetches,
// caches and prints, and says out loud whenever it cannot.
import { state } from './state.js';
import * as sleeper from './sleeper.js';
import * as po from './playoffs.js';

// The owner's four modelling choices (dist, tiebreak, sims, week in progress)
// were decided on issue #9 and are stated under the table.
const DECISIONS_URL = 'https://github.com/Kejjeh/nfl-gamezone/issues/9';

// One result per league. Odds only move when Sleeper books a week (once,
// early in the week), so an hour is plenty; the tab's Refresh button forces it.
const MAX_AGE = 60 * 60 * 1000;
let cur = { leagueId: null, at: 0, loading: false, error: null, fmt: null, season: null, odds: null };

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Marks the load as started synchronously, so a second render in the same
// tick sees `loading` and does not start another one.
// Each start takes a new token and only the latest may write its result:
// a Refresh pressed mid-load, or A -> B -> A, would otherwise let an older
// load for the same league land last and overwrite the newer answer.
let seq = 0;
function start(leagueId, onChange) {
  const token = ++seq;
  cur = { token, leagueId, at: Date.now(), loading: true, error: null, fmt: null, season: null, odds: null };
  queueMicrotask(() => load(leagueId, token, onChange));
}

async function load(leagueId, token, onChange) {
  onChange();
  try {
    // Fresh league and rosters, not the copies taken at connect: the booked
    // week and the record both move on Tuesday, and a stale pair would fail
    // the record check for a reason that is not a bug.
    const [league, rosters] = await Promise.all([sleeper.getLeague(leagueId), sleeper.getRosters(leagueId)]);
    const fmt = po.readFormat(league);
    if (!fmt.ok) throw new Error(`Sleeper's settings do not give a playoff format we can use: ${fmt.reason}.`);
    const weeks = [];
    for (let w = fmt.firstWeek; w <= fmt.regEnd; w++) weeks.push(w);
    const rows = await Promise.all(weeks.map((w) => sleeper.getMatchups(leagueId, w)));
    const season = po.buildSeason(fmt, new Map(weeks.map((w, i) => [w, rows[i]])), rosters);
    const odds = po.simulate(fmt, season);
    // Title odds need a bracket. A failure here costs those columns only,
    // and the caption says why.
    let title = null, titleError = null, bracket = null;
    try {
      bracket = await bracketFor(leagueId, league, fmt);
      title = po.simulateTitle(fmt, season, bracket);
    } catch (e) {
      console.warn('title odds:', e);
      titleError = e.message || String(e);
    }
    if (cur.token !== token) return;                // superseded meanwhile
    cur = { ...cur, loading: false, fmt, season, odds, rosters, title, titleError, bracket, league };
  } catch (e) {
    if (cur.token !== token) return;
    console.warn('playoff odds:', e);
    cur = { ...cur, loading: false, error: e.message || String(e) };
  }
  onChange();
}

// The league's own bracket once the regular season is booked (Sleeper's
// may show provisional teams before that); until then, the shape of this
// league's last finished bracket, as seeds. Never a typed-in format.
async function bracketFor(leagueId, league, fmt) {
  if (fmt.lastScored >= fmt.regEnd) {
    return po.liveBracket(await sleeper.getWinnersBracket(leagueId), fmt.playoffTeams);
  }
  const prevId = league.previous_league_id;
  if (!prevId) throw new Error('this league has no earlier season, so its bracket shape is not known until Sleeper draws this one');
  const [prev, prevRosters, prevRows] = await Promise.all([
    sleeper.getLeague(prevId), sleeper.getRosters(prevId), sleeper.getWinnersBracket(prevId),
  ]);
  return po.templateBracket(fmt, prev, prevRosters, prevRows);
}

// The bracket and title odds the tab last loaded, for the bracket view and
// the path to the title. null while loading or without a league.
export const current = () => (cur.loading || cur.error ? null : cur);

// The odds for the connected league, for the recap's playoff line: the same
// load and the same result the Playoffs tab shows, started here if neither
// has run. { loading, error, fmt, odds }.
export function oddsFor(onChange) {
  const s = state.sleeper;
  if (!s.leagueId) return { loading: false, error: 'no league' };
  if (cur.leagueId !== s.leagueId || (!cur.loading && Date.now() - cur.at > MAX_AGE)) start(s.leagueId, onChange);
  return { loading: cur.loading, error: cur.error, fmt: cur.fmt, odds: cur.odds };
}

// The percentage rule is shared with the recap's playoff line (playoffs.js).
const pct = po.pct;

const weeksLabel = (a, b) => (a === b ? `week ${a}` : `weeks ${a}–${b}`);

export function render(onChange) {
  const s = state.sleeper;
  if (!s.leagueId) return `<div class="panel-empty">Connect Sleeper to see playoff odds.</div>`;
  if (cur.leagueId !== s.leagueId || (!cur.loading && Date.now() - cur.at > MAX_AGE)) {
    start(s.leagueId, onChange);
    return `<div class="panel-empty">Loading the league&rsquo;s schedule&hellip;</div>`;
  }
  if (cur.loading) return `<div class="panel-empty">Loading the league&rsquo;s schedule&hellip;</div>`;
  if (cur.error) {
    return `<div class="panel-empty">No playoff odds.<br>${esc(cur.error)}
      <br><button type="button" class="chip" data-po-refresh>Try again</button></div>`;
  }

  const { fmt, season, odds, title, titleError, bracket } = cur;
  const showBye = fmt.byes != null && fmt.byes > 0;
  const name = (id) => sleeper.rosterLabel(id);
  const rows = odds.map((r, i) => `
    <tr class="${r.id === s.myRosterId ? 'po-mine' : ''}${i === fmt.playoffTeams - 1 ? ' po-cut' : ''}">
      <td class="po-rank num">${i + 1}</td>
      <td class="po-team" title="${esc(name(r.id))}">${esc(name(r.id))}</td>
      <td class="num">${r.w}-${r.l}${r.t ? `-${r.t}` : ''}</td>
      <td class="num po-pf">${r.pf.toFixed(0)}</td>
      <td class="num po-p">${pct(r.make)}</td>
      ${showBye ? `<td class="num po-p">${pct(r.bye)}</td>` : ''}
      <td class="num po-p po-top">${pct(r.top)}</td>
      ${title ? `<td class="num po-p">${pct(title.get(r.id)?.final)}</td><td class="num po-p po-title">${pct(title.get(r.id)?.title)}</td>` : ''}
    </tr>`).join('');

  const left = season.remaining;
  const booked = fmt.lastScored >= fmt.firstWeek ? weeksLabel(fmt.firstWeek, fmt.lastScored) : 'no weeks';
  const what = left.length
    ? `${po.DEFAULTS.sims.toLocaleString()} simulations of ${weeksLabel(left[0].week, left.at(-1).week)}.
       Each team&rsquo;s weekly score is drawn from a normal curve built from ${booked}
       (Sleeper&rsquo;s booked points; no projections): its average pulled
       ${Math.round((1 - season.pooled.weight) * 100)}% of the way toward the league&rsquo;s,
       because a few weeks are part luck, and the league&rsquo;s shared spread.
       ${fmt.current === left[0].week ? `Week ${left[0].week} is simulated whole until Sleeper books it; its points so far are not used.` : ''}`
    : `The regular season is over: this is the final table, not a forecast.`;
  const notes = [
    what,
    `Ties on record are broken on points for, as Sleeper&rsquo;s own brackets do.`,
    `Top ${fmt.playoffTeams} make it${fmt.median ? '; the weekly median game counts as a second result, as it does on Sleeper' : ''}.`,
    showBye ? `Seeds 1–${fmt.byes} get a bye.`
      : fmt.byes == null ? `No bye column: a ${fmt.playoffTeams}-team Sleeper bracket&rsquo;s byes have not been measured.` : '',
    title
      ? `Final and Title play the bracket out in every simulation: ${bracket.live
        ? 'Sleeper&rsquo;s own bracket for this league, with its finished games as booked'
        : 'the shape of this league&rsquo;s last bracket, seeded by the simulated standings'}.
         Each playoff score is drawn from the same team curve, and a tie goes to the better seed, as on Sleeper.`
      : `No title odds: ${esc(titleError)}.`,
    `100% and 0% mean every simulation, not a mathematical clinch.`,
    `The score model, tiebreak, simulation count and in-progress week were chosen by the owner
     (<a href="${DECISIONS_URL}" target="_blank" rel="noopener">decisions</a>).`,
  ].filter(Boolean);

  return `<section class="po">
      <div class="po-head"><h3>Playoff odds</h3>
        <button type="button" class="chip" data-po-refresh>Refresh</button></div>
      <table class="po-table">
        <thead><tr>
          <th class="po-rank"></th><th class="po-team">Team</th><th class="po-rec">W-L</th><th class="po-rec po-pf">PF</th>
          <th class="po-p" title="Makes the playoffs">Playoffs</th>${showBye ? '<th class="po-p" title="Gets a first-round bye">Bye</th>' : ''}<th class="po-p po-top" title="Finishes the regular season first">#1</th>${title ? '<th class="po-p" title="Plays in the championship game">Final</th><th class="po-p" title="Wins the championship">Title</th>' : ''}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="ld-note">${notes.join(' ')}</p>
    </section>`;
}

export function wire(el, onChange) {
  el.addEventListener('click', (e) => {
    if (!e.target.closest('[data-po-refresh]')) return;
    if (state.sleeper.leagueId) start(state.sleeper.leagueId, onChange);
  });
}
