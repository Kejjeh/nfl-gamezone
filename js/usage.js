// Usage spikes: free agents whose opportunity jumped in the latest completed
// week against their own earlier games. Pure - tested by tools/usage-test.mjs
// on real Sleeper weekly stat rows (tools/usage-fixtures.mjs).
//
// The counts come from the same weekly stat files the season table already
// fetches (season.js loadWeek); this module only reads them. Measured
// 2026-12-04 over weeks 1-12 of 2026, on the 25,956 player rows (each file
// also carries a row per team defence, keyed by abbreviation, and a team
// aggregate keyed `TEAM_<abbr>` that has targets and carries of its own -
// 358 of each; both are skipped here):
//   - `rec_tgt` is on every row with a catch (2,538 of 2,538) and never below
//     `rec`; `rush_att` is on every row with rushing yards or a rushing
//     touchdown (1,397 of 1,397).
//   - `rec_rz_tgt` and `rush_rz_att` are on every row that scored a receiving
//     (314 of 314) or rushing (235 of 235) touchdown from inside the 20, and
//     never exceed `rec_tgt` / `rush_att`.
//   - A zero is never written: every one of these keys is absent, not 0, when
//     the count is zero. So absent reads as 0.
//   - 9,360 of the 25,956 rows (36%) are players who did not play: team snap
//     counts and `gms_active` only. So a row is not a game. `off_snp` is
//     missing on 17 of 3,453 rows with a target or a carry, so a game is an
//     offensive snap OR an opportunity.
// Snap share would be measurable (`off_snp` / `tm_off_snp`) but is not part
// of the task's rule; left out.

export const FIELDS = Object.freeze({
  tgt: 'rec_tgt', att: 'rush_att', rzTgt: 'rec_rz_tgt', rzAtt: 'rush_rz_att',
});

// The rule. Every number here is the owner's call, not a fitted constant, and
// the view states it. Opportunities are targets plus carries; red-zone touches
// are red-zone targets plus red-zone carries.
export const USAGE_RULE = Object.freeze({
  minOpps: 8,       // latest week: at least this many opportunities...
  minJump: 5,       // ...and at least this many above his earlier per-game average
  minRz: 3,         // or: at least this many red-zone touches...
  minRzJump: 2,     // ...and this many above his earlier red-zone average
});

// Targets and carries are a running back's, receiver's or tight end's
// opportunity. A quarterback's is his pass attempts, which this does not
// measure, so quarterbacks are left out rather than judged on scrambles.
export const USAGE_POS = new Set(['RB', 'WR', 'TE']);

// A team defence's row is keyed by its abbreviation (season.js isTeamId).
const TEAM_ID = /^[A-Z]{2,3}$/;

const KEYS = [FIELDS.tgt, FIELDS.att, FIELDS.rzTgt, FIELDS.rzAtt];

// A count: absent is 0 (Sleeper never writes a zero), anything else must be
// a non-negative finite number.
function count(s, k) {
  const v = s[k];
  if (v == null) return 0;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return NaN;
  return v;
}

// One weekly stat file -> { usage: { pid: 0 | [tgt, att, rzTgt, rzAtt] }, bad }.
// Only players who took an offensive snap or had an opportunity are kept: a
// row with team snap counts and nothing else is a player who did not play,
// and counting it as a game would drag his earlier average down and invent a
// spike. 0 is "played, no opportunity" - kept short because about half the
// rows are offensive linemen. A row with an unreadable count is left out and
// counted in `bad`, never read as zero.
export function extractUsage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Sleeper weekly stats were not an object keyed by player id');
  }
  const usage = {};
  let bad = 0;
  for (const pid in raw) {
    if (pid.startsWith('TEAM_') || TEAM_ID.test(pid)) continue;   // team rows
    const s = raw[pid];
    if (!s || typeof s !== 'object') { bad += 1; continue; }
    const v = KEYS.map((k) => count(s, k));
    if (v.some(Number.isNaN)) { bad += 1; continue; }
    const snaps = typeof s.off_snp === 'number' && s.off_snp > 0;
    if (!snaps && v[0] + v[1] === 0) continue;
    // A red-zone count above its total means the fields mean something else.
    if (v[2] > v[0] || v[3] > v[1]) { bad += 1; continue; }
    usage[pid] = v.every((x) => x === 0) ? 0 : v;
  }
  return { usage, bad };
}

// One stored entry -> named counts. 0 is a game with no opportunity.
export function decode(e) {
  if (e === 0) return { tgt: 0, att: 0, rzTgt: 0, rzAtt: 0, opps: 0, rz: 0 };
  if (!Array.isArray(e) || e.length !== 4) return null;
  const [tgt, att, rzTgt, rzAtt] = e;
  return { tgt, att, rzTgt, rzAtt, opps: tgt + att, rz: rzTgt + rzAtt };
}

const r1 = (v) => Math.round(v * 10) / 10;

// Free agents (or every candidate given) whose latest-week usage jumped.
//   weeks:      Map(week -> { pid: entry }) from extractUsage
//   latest:     the latest completed week; earlier weeks are the baseline
//   candidates: [{ id, pos, ... }] - season.buildRows() rows, already
//               filtered to whoever may be flagged
// Returns null when `latest` has not been loaded, which must not read as
// "nobody spiked".
export function usageSpikes({ weeks, latest, candidates, rule = USAGE_RULE }) {
  const now = weeks?.get(latest);
  if (!now) return null;
  const before = [...weeks.keys()].filter((w) => w < latest).sort((a, b) => a - b);

  const out = [];
  for (const c of candidates) {
    if (!USAGE_POS.has(c.pos)) continue;
    const id = String(c.id);
    if (!(id in now)) continue;                 // did not play in the latest week
    const cur = decode(now[id]);
    if (!cur) continue;

    let games = 0; let opps = 0; let rz = 0; let tgt = 0; let att = 0;
    for (const w of before) {
      const e = weeks.get(w)?.[id];
      if (e === undefined) continue;
      const d = decode(e);
      if (!d) continue;
      games += 1; opps += d.opps; rz += d.rz; tgt += d.tgt; att += d.att;
    }
    // No earlier game: the baseline is zero, and the row says so.
    const prior = games
      ? { games, opps: r1(opps / games), rz: r1(rz / games), tgt: r1(tgt / games), att: r1(att / games) }
      : { games: 0, opps: 0, rz: 0, tgt: 0, att: 0 };

    const jump = r1(cur.opps - prior.opps);
    const rzJump = r1(cur.rz - prior.rz);
    const why = [];
    if (cur.opps >= rule.minOpps && jump >= rule.minJump) why.push('opps');
    if (cur.rz >= rule.minRz && rzJump >= rule.minRzJump) why.push('rz');
    if (!why.length) continue;

    out.push({ player: c, week: latest, cur, prior, jump, rzJump, why });
  }
  out.sort((a, b) => b.jump - a.jump || b.rzJump - a.rzJump
    || String(a.player.id).localeCompare(String(b.player.id)));
  return out;
}

// Short words for one spike, for the waiver strip and the table's title text.
export function describe(s) {
  const base = s.prior.games
    ? `${s.prior.opps}/g over ${s.prior.games} earlier game${s.prior.games === 1 ? '' : 's'}`
    : 'no earlier game';
  const rz = s.cur.rz ? `, ${s.cur.rz} in the red zone` : '';
  return `${s.cur.opps} targets+carries in week ${s.week}${rz} (${base})`;
}
