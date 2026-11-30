// Run js/history.js against a live Sleeper league chain and check it.
//
//   node tools/history-audit.mjs <league_id> [<league_id> ...]
//
// Calls the LIVE Sleeper API (free, unauthenticated), so it is not in CI.
// Prints counts only - no names, no ids - so its output can be pasted into a
// PR. Pass a league's id; the walk starts at that league's previous season,
// exactly as the History tab does.
//
// Checks, per finished season:
// - W/L/T rebuilt from the regular-season games equals Sleeper's standings
//   (skipped for median leagues, whose extra game is against no manager)
// - every bracket game was paired, and the season names a champion
// and reports the bytes the walk downloaded against what the cache keeps.
import { loadHistory, aggregate } from '../js/history.js';
import zlib from 'node:zlib';

const SLEEPER = 'https://api.sleeper.app/v1';
let calls = 0, raw = 0, gz = 0;
async function get(path) {
  const r = await fetch(SLEEPER + path);
  calls += 1;
  const t = await r.text();
  raw += t.length; gz += zlib.gzipSync(t).length;
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${path}`);
  return JSON.parse(t);
}

const ids = process.argv.slice(2);
if (!ids.length) { console.error('usage: node tools/history-audit.mjs <league_id> ...'); process.exit(2); }

let seasons = 0, wlExact = 0, wlOff = 0, medianSkipped = 0, noChamp = 0, games = 0, cached = 0, failed = 0;
const notes = [];
for (const id of ids) {
  const league = await get(`/league/${id}`);
  const store = new Map();
  const cache = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) };
  const { seasons: ss, problems } = await loadHistory(league.previous_league_id, { get, cache });
  failed += problems.filter((p) => /failed/.test(p)).length;
  notes.push(...problems);
  for (const s of ss) {
    seasons += 1;
    games += s.games.length;
    if (!s.champion) noChamp += 1;
    notes.push(...s.notes);
    if (s.median) { medianSkipped += s.teams.length; continue; }
    for (const t of s.teams) {
      let w = 0, l = 0, tt = 0;
      for (const g of s.games) {
        if (g.kind !== 'reg') continue;
        if (g.a === t.key) { if (g.pa > g.pb) w++; else if (g.pa < g.pb) l++; else tt++; }
        if (g.b === t.key) { if (g.pb > g.pa) w++; else if (g.pb < g.pa) l++; else tt++; }
      }
      if (w === t.wins && l === t.losses && tt === t.ties) wlExact++; else wlOff++;
    }
  }
  cached += JSON.stringify([...store.values()]).length;
  aggregate(ss); // must not throw
}

console.log(`${ids.length} chains, ${seasons} finished seasons, ${games} games, ${calls} calls`);
console.log(`downloaded ${(raw / 1024).toFixed(0)} KB raw, ${(gz / 1024).toFixed(0)} KB gzipped; cache keeps ${(cached / 1024).toFixed(1)} KB`);
console.log(`W/L/T rebuilt from games vs Sleeper standings: ${wlExact}/${wlExact + wlOff} exact (${medianSkipped} team-seasons in median leagues not checked)`);
console.log(`seasons with no champion: ${noChamp}; seasons that failed to load: ${failed}`);
for (const n of notes) console.log(`  note: ${n}`);
if (wlOff || noChamp || failed) process.exit(1);
