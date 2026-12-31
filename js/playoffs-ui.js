// The Playoffs tab: loads what js/playoffs.js needs from Sleeper and draws
// the odds. All the arithmetic is in playoffs.js; this file only fetches,
// caches and prints, and says out loud whenever it cannot.
import { state } from './state.js';
import * as sleeper from './sleeper.js';
import * as po from './playoffs.js';
import * as corrections from './corrections-ui.js';

// The owner's four modelling choices (dist, tiebreak, sims, week in progress)
// were decided on issue #9 and are stated under the table.
const DECISIONS_URL = 'https://github.com/Kejjeh/nfl-gamezone/issues/9';

// One result per league. Odds only move when Sleeper books a week (once,
// early in the week), so an hour is plenty; the tab's Refresh button forces it.
const MAX_AGE = 60 * 60 * 1000;
// A read that failed is tried again sooner than one that cannot be answered:
// after 5 minutes, then 15, then 45.
const RETRY = 5 * 60 * 1000;
export const readFailed = (e) => /Sleeper HTTP|fetch|load failed|abort|timed? ?out|network/i.test(e || '');
const lost = () => readFailed(cur.error) || readFailed(cur.titleError);
let cur = { leagueId: null, me: null, fails: 0, at: 0, loading: false, error: null, fmt: null, season: null, odds: null };

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Marks the load as started synchronously, so a second render in the same
// tick sees `loading` and does not start another one.
// Each start takes a new token and only the latest may write its result:
// a Refresh pressed mid-load, or A -> B -> A, would otherwise let an older
// load for the same league land last and overwrite the newer answer.
let seq = 0;
// Every view that asked while a load was under way: the header's background
// look at the season (adds-ui.js) must not leave the Playoffs tab waiting.
const waiting = new Set();
function tell() {
  const list = [...waiting];
  waiting.clear();
  for (const fn of list) { try { fn(); } catch (e) { console.error(e); } }
}

function start(leagueId, onChange) {
  const token = ++seq;
  if (onChange) waiting.add(onChange);
  const me = state.sleeper.myRosterId ?? null;
  const fails = cur.leagueId === leagueId && cur.me === me && lost() ? cur.fails + 1 : 0;
  cur = { token, leagueId, me, fails, at: Date.now(), loading: true, error: null, fmt: null, season: null, odds: null };
  queueMicrotask(() => load(leagueId, token, onChange));
}

// Another league, another team in it (the path to the title is one team's), or
// old. Every view asks through this.
function stale() {
  const s = state.sleeper;
  if (cur.leagueId !== s.leagueId || cur.me !== (s.myRosterId ?? null)) return true;
  return !cur.loading && Date.now() - cur.at > (lost() ? Math.min(MAX_AGE, RETRY * 3 ** cur.fails) : MAX_AGE);
}

async function load(leagueId, token, onChange) {
  onChange?.();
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
    let title = null, titleError = null, bracket = null, playoffWeeks = new Map();
    try {
      bracket = await bracketFor(leagueId, league, fmt);
      title = po.simulateTitle(fmt, season, bracket, { focus: cur.me });
      // Sleeper's points for the playoff weeks played or under way, for the
      // drawn bracket. Only a live bracket's, and only one-week rounds.
      if (bracket.live && oneWeekRounds(league)) {
        const now = Number(league.settings?.leg) || 0;
        const weeks = [];
        for (let r = 1; r <= bracket.finalRound; r++) if (fmt.regEnd + r <= now) weeks.push(fmt.regEnd + r);
        const got = await Promise.all(weeks.map((w) => sleeper.getMatchups(leagueId, w).catch(() => null)));
        playoffWeeks = new Map(weeks.map((w, i) => [w, got[i] || []]));
      }
    } catch (e) {
      console.warn('title odds:', e);
      titleError = e.message || String(e);
    }
    if (cur.token !== token) return;                // superseded meanwhile
    cur = { ...cur, loading: false, fmt, season, odds, rosters, title, titleError, bracket, league, playoffWeeks };
  } catch (e) {
    if (cur.token !== token) return;
    console.warn('playoff odds:', e);
    cur = { ...cur, loading: false, error: e.message || String(e) };
  }
  tell();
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

const oneWeekRounds = (league) => Number(league?.settings?.playoff_round_type ?? 0) === 0
  && Number.isInteger(Number(league?.settings?.playoff_week_start));

// The bracket and title odds the tab last loaded, for the bracket view and
// the path to the title. null while loading or without a league.
export const current = () => (cur.loading || cur.error ? null : cur);

// The odds for the connected league, for the recap's playoff line: the same
// load and the same result the Playoffs tab shows, started here if neither
// has run. { loading, error, fmt, odds }.
export function oddsFor(onChange) {
  const s = state.sleeper;
  if (!s.leagueId) return { loading: false, error: 'no league' };
  if (stale()) start(s.leagueId, onChange);
  else if (cur.loading && onChange) waiting.add(onChange);
  return { loading: cur.loading, error: cur.error, fmt: cur.fmt, odds: cur.odds };
}

// The percentage rule is shared with the recap's playoff line (playoffs.js).
const pct = po.pct;

const weeksLabel = (a, b) => (a === b ? `week ${a}` : `weeks ${a}–${b}`);

export function render(onChange) {
  const s = state.sleeper;
  if (!s.leagueId) return `<div class="panel-empty">Connect Sleeper to see playoff odds.</div>`;
  if (stale()) {
    start(s.leagueId, onChange);
    return `<div class="panel-empty">Loading the league&rsquo;s schedule&hellip;</div>`;
  }
  if (cur.loading) {
    if (onChange) waiting.add(onChange);
    return `<div class="panel-empty">Loading the league&rsquo;s schedule&hellip;</div>`;
  }
  if (cur.error) {
    return `<div class="panel-empty">No playoff odds.<br>${esc(cur.error)}
      <br><button type="button" class="chip" data-po-refresh>Try again</button></div>`;
  }

  const { fmt, season, odds, title, titleError, bracket, league } = cur;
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

  const drawn = bracket ? bracketHtml(cur, name, s.myRosterId) : '';
  const path = title?.path && s.myRosterId != null ? pathHtml(title, bracket, league, s.myRosterId, name) : '';

  return `<section class="po">
      <div class="po-head"><h3>Playoff odds</h3>
        <button type="button" class="chip" data-po-refresh>Refresh</button></div>
      <table class="po-table${title ? ' po-has-title' : ''}">
        <thead><tr>
          <th class="po-rank"></th><th class="po-team">Team</th><th class="po-rec">W-L</th><th class="po-rec po-pf">PF</th>
          <th class="po-p" title="Makes the playoffs">Playoffs</th>${showBye ? '<th class="po-p" title="Gets a first-round bye">Bye</th>' : ''}<th class="po-p po-top" title="Finishes the regular season first">#1</th>${title ? '<th class="po-p" title="Plays in the championship game">Final</th><th class="po-p" title="Wins the championship">Title</th>' : ''}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${drawn}
      ${path}
      ${correctionsHtml()}
      <p class="ld-note">${notes.join(' ')}</p>
    </section>`;
}

// The winners' bracket, round by round. A live bracket shows Sleeper's points
// for each game's week and its booked winners; a template shows where today's
// standings would put everyone, and says so.
function bracketHtml(c, name, me) {
  const { bracket, odds, fmt, league, playoffWeeks } = c;
  const weekOf = (r) => (oneWeekRounds(league) ? fmt.regEnd + r : null);
  const view = po.bracketView(bracket, odds, bracket.live ? weekOf : () => null, playoffWeeks);
  const last = bracket.finalRound;
  const roundName = (r) => (r === last ? 'Final' : r === last - 1 ? 'Semis' : r === last - 2 ? 'Quarters' : `Round ${r}`);
  const side = (x, g) => {
    if (!x) return `<div class="po-br-team po-br-tbd" title="Not decided yet">&mdash;</div>`;
    const cls = [x.id === me ? 'po-br-mine' : '', g.winner != null ? (g.winner === x.id ? 'po-br-won' : 'po-br-lost') : ''].join(' ');
    return `<div class="po-br-team ${cls}"><span class="po-br-seed">${x.seed ?? ''}</span>
      <span class="po-br-name">${esc(name(x.id))}</span>
      <span class="num">${x.pts == null ? '' : x.pts.toFixed(2)}</span></div>`;
  };
  const cols = view.map((rd) => `<div class="po-br-round">
      <div class="po-br-head">${roundName(rd.round)}${weekOf(rd.round) ? ` · wk ${weekOf(rd.round)}` : ''}</div>
      ${rd.games.map((g) => `<div class="po-br-game">${side(g.a, g)}${side(g.b, g)}</div>`).join('')}
    </div>`).join('');
  const note = bracket.live
    ? 'Sleeper&rsquo;s bracket and points; a winner is marked only once Sleeper books it.'
    : 'If the season ended today: today&rsquo;s standings placed in the shape of this league&rsquo;s last bracket.';
  return `<div class="po-br"><h4>Bracket</h4><div class="po-br-rounds">${cols}</div><p class="ld-note">${note}</p></div>`;
}

// Stat corrections Sleeper made after booking a week (corrections-ui.js).
function correctionsHtml() {
  const log = corrections.recent().slice(0, 8);
  if (!log.length) return '';
  return `<div class="po-fix"><h4>Stat corrections</h4><ul>${log.map((d) =>
    `<li class="${d.flipped ? 'po-fix-flip' : ''}">${esc(corrections.describe(d))}</li>`).join('')}</ul>
    <p class="ld-note">Sleeper's matchup points re-read hourly for the newest two booked weeks, compared with the last read.</p></div>`;
}

// Your path to the title: per round of the winners' path, how often you play
// it, the opponents you meet most, and how often you beat each in the sim.
function pathHtml(title, bracket, league, me, name) {
  const sims = po.DEFAULTS.sims;
  const last = bracket.finalRound;
  const roundName = (r) => (r === last ? 'Final' : r === last - 1 ? 'Semifinal' : r === last - 2 ? 'Quarterfinal' : `Round ${r}`);
  // Week numbers only where one round is one week (playoff_round_type 0).
  const start = Number(league?.settings?.playoff_week_start);
  const oneWeek = Number(league?.settings?.playoff_round_type ?? 0) === 0 && Number.isInteger(start);
  const rows = title.path.filter((rd) => rd.sims > 0).map((rd) => {
    const opps = rd.opps.slice(0, 3).map((o) =>
      `<li><span class="po-path-opp">${esc(name(o.id))}</span> <span class="num">${pct(o.n / sims)}</span>
        <span class="po-path-win">you win ${pct(o.won / o.n)}</span></li>`).join('');
    const more = rd.opps.length > 3 ? `<li class="po-path-more">${rd.opps.length - 3} more</li>` : '';
    return `<div class="po-path-round">
        <div class="po-path-head"><b>${roundName(rd.round)}</b>${oneWeek ? ` · week ${start + rd.round - 1}` : ''}
          <span class="num">you play it in ${pct(rd.sims / sims)}</span></div>
        <ul>${opps}${more}</ul>
      </div>`;
  }).join('');
  if (!rows) return `<p class="ld-note">Your team reaches no playoff game in any simulation.</p>`;
  return `<div class="po-path"><h4>Your path to the title · ${pct(title.get(me)?.title)}</h4>${rows}
    <p class="ld-note">Share of all simulations. &ldquo;You win&rdquo; is how often you won that meeting in the simulations where it happened.</p></div>`;
}

export function wire(el, onChange) {
  el.addEventListener('click', (e) => {
    if (!e.target.closest('[data-po-refresh]')) return;
    if (state.sleeper.leagueId) start(state.sleeper.leagueId, onChange);
  });
}
