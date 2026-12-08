// Vegas lines: the pure part. ESPN's scoreboard carries a betting line on
// each game it has priced (`competitions[0].odds[0]`), which espn.js keeps
// as `game.odds = { details, overUnder }`. This turns that into each team's
// implied points: the favourite's (total + spread) / 2, the underdog's
// (total - spread) / 2.
//
// `details` is the text ESPN shows, "DET -7.5" or "EVEN" / "PK", and it is
// what this reads, because it names the favourite. The numeric `spread`
// field's sign has changed sides between ESPN versions; the text has not.
// Anything that does not parse gives null, never a guessed line.

// { fav: 'DET' | null (pick'em), line: 7.5, total: 48.5 } or null.
export function readLine(odds, home, away) {
  if (!odds) return null;
  const total = Number(odds.overUnder);
  if (!Number.isFinite(total) || total <= 0) return null;
  const d = String(odds.details ?? '').trim();
  if (/^(even|pk|pick|pick'?em)$/i.test(d)) return { fav: null, line: 0, total };
  const m = d.match(/^([A-Z]{2,4})\s+(-\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const fav = m[1];
  const ok = (abbr) => abbr && (abbr === fav || alias(abbr) === alias(fav));
  if (!ok(home) && !ok(away)) return null;
  return { fav: ok(home) ? home : away, line: -Number(m[2]), total };
}

// ESPN's own code for Washington moved between WSH and WAS; nothing else is
// needed for a name the same feed wrote.
const alias = (a) => (a === 'WAS' ? 'WSH' : a);

// Implied points for one team of the game, or null.
export function impliedFor(line, team) {
  if (!line || !team) return null;
  const half = line.total / 2, edge = line.line / 2;
  if (line.fav == null) return half;
  return alias(team) === alias(line.fav) ? half + edge : half - edge;
}

// "DET -7.5 · 48.5" for a tile, or '' with no line.
export function lineText(line) {
  if (!line) return '';
  const num = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
  return `${line.fav ? `${line.fav} -${num(line.line)}` : 'Even'} · ${num(line.total)}`;
}
