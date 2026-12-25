// TEMPORARY: dumps fumble, blocked-kick and return plays beside Sleeper's DEF rows. Removed before merge.
import { TEAM_ALIASES } from '../js/config.js';
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); };
const S = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
for (let week = 1; week <= 16; week++) {
  const [sb, sl] = await Promise.all([
    get(`${S}/scoreboard?dates=2026&seasontype=2&week=${week}`),
    get(`https://api.sleeper.app/v1/stats/nfl/regular/2026/${week}`)]);
  for (const e of sb.events || []) {
    if (e.competitions?.[0]?.status?.type?.state !== 'post') continue;
    const d = await get(`${S}/summary?event=${e.id}`);
    const teams = d.header.competitions[0].competitors.map((c) => {
      const a = c.team.abbreviation, row = sl[a] || sl[TEAM_ALIASES[a]] || null;
      return { id: String(c.team.id), a, s: row && Object.fromEntries(Object.entries(row).filter(([k]) => /ff|fum|_st_|^st_|blk|td|safe|^int$|^sack$/.test(k))) };
    });
    const drives = [...(d.drives?.previous || []), ...(d.drives?.current ? [d.drives.current] : [])];
    const plays = drives.flatMap((x) => x.plays || [])
      .filter((p) => /fumble|muff|block|touchdown/i.test(`${p.type?.text} ${p.text}`) && /fumble|muff|blocked|return|kicks|punts/i.test(`${p.type?.text} ${p.text}`))
      .map((p) => ({ i: p.id, t: p.type?.text, f: String(p.start?.team?.id ?? ''), n: String(p.end?.team?.id ?? ''), x: p.text }));
    console.log('@@' + JSON.stringify({ g: e.id, week, teams, plays }));
  }
}
