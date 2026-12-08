// Game-day weather: the pure part. ESPN's scoreboard carries a forecast on
// each outdoor game (`event.weather`: displayValue, temperature) and whether
// the venue is indoors (`competitions[0].venue.indoor`); espn.js keeps both
// on the game. This turns them into a few words and a flag for weather that
// tends to cost fantasy points - snow, rain, or hard cold - for the game
// tiles and the matchup preview.
//
// A dome has no weather. A game ESPN gives no forecast for says nothing,
// never "clear". The flag is a nudge to look, not an adjustment: nothing
// ranks or projects on it.

const SNOW = /snow|flurr|sleet|blizzard|\bice\b|wintry/i;
const RAIN = /rain|shower|storm|thunder|drizzle/i;
export const COLD_F = 25;

// { indoor, temp, text, flag: 'snow' | 'rain' | 'cold' | null } or null.
export function conditions(w, indoor) {
  if (indoor === true) return { indoor: true, temp: null, text: 'Indoors', flag: null };
  if (!w) return null;
  const temp = Number.isFinite(Number(w.temperature)) && w.temperature !== null ? Number(w.temperature) : null;
  const text = typeof w.displayValue === 'string' && w.displayValue.trim() ? w.displayValue.trim() : null;
  if (temp == null && !text) return null;
  const flag = text && SNOW.test(text) ? 'snow'
    : text && RAIN.test(text) ? 'rain'
      : temp != null && temp <= COLD_F ? 'cold' : null;
  return { indoor: false, temp, text, flag };
}

// "28° Snow", "Indoors", or ''.
export function weatherText(c) {
  if (!c) return '';
  if (c.indoor) return 'Indoors';
  return [c.temp == null ? null : `${Math.round(c.temp)}°`, c.text].filter(Boolean).join(' ');
}
