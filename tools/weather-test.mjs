// Tests for js/weather.js.  node tools/weather-test.mjs
import { conditions, weatherText } from '../js/weather.js';

let pass = 0;
const failures = [];
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass += 1; return; }
  failures.push(`${name}\n      got  ${g}\n      want ${w}`);
}

check('a dome has no weather, whatever ESPN says', conditions({ displayValue: 'Snow', temperature: 20 }, true),
  { indoor: true, temp: null, text: 'Indoors', flag: null });
check('snow flags', conditions({ displayValue: 'Light Snow', temperature: 30 }, false).flag, 'snow');
check('flurries flag as snow', conditions({ displayValue: 'Flurries', temperature: 33 }, false).flag, 'snow');
check('rain flags', conditions({ displayValue: 'Showers', temperature: 50 }, false).flag, 'rain');
check('thunderstorms flag as rain', conditions({ displayValue: 'Thunderstorms', temperature: 70 }, false).flag, 'rain');
check('hard cold flags', conditions({ displayValue: 'Clear', temperature: 18 }, false).flag, 'cold');
check('25° is cold, 26° is not', [conditions({ temperature: 25 }, false).flag, conditions({ temperature: 26 }, false).flag], ['cold', null]);
check('snow beats cold', conditions({ displayValue: 'Snow', temperature: 10 }, false).flag, 'snow');
check('clear and mild: no flag', conditions({ displayValue: 'Partly Cloudy', temperature: 55 }, undefined).flag, null);
check('no forecast: nothing, not clear', conditions(undefined, false), null);
check('an empty forecast: nothing', conditions({ displayValue: ' ', temperature: null }, false), null);
check('temperature as a string is read', conditions({ temperature: '19' }, false), { indoor: false, temp: 19, text: null, flag: 'cold' });
check('words', weatherText(conditions({ displayValue: 'Snow', temperature: 28.4 }, false)), '28° Snow');
check('words, indoors', weatherText(conditions(null, true)), 'Indoors');
check('words, nothing', weatherText(null), '');

console.log(`${pass} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAIL  ${f}`); process.exit(1); }
