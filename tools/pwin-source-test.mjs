// The win-probability constants are the ones gridiron fitted.
//
// js/winprob-consts.js is a hand copy of Kejjeh/gridiron's
// data/reference/live_pwin_v1.json, whose unmodified file is kept at
// docs/live_pwin_v1.json. Nothing checked the two against each other, so an
// edit to either - or a refit copied into one and not the other - would have
// changed every percentage in the header with all tests green. The live half
// (this repo's copy against gridiron's main) is in tools/upstream-check.mjs.
//
// Offline and deterministic.
import { readFileSync } from 'node:fs';
import { CONSTS } from '../js/winprob-consts.js';
import { MODEL } from './live-pwin-fixtures.mjs';
import { compareToSource, MODEL_FIELDS } from './pwin-source.mjs';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; }
  else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

const source = JSON.parse(readFileSync(new URL('../docs/live_pwin_v1.json', import.meta.url), 'utf8'));

const diff = compareToSource(source, CONSTS);
check('js/winprob-consts.js matches docs/live_pwin_v1.json', diff.length === 0, diff.join('; '));
check('the held-out fixtures are for the same model', MODEL === source.version, `${MODEL} vs ${source.version}`);
check('the source carries all six positions', ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
  .every((p) => Number.isFinite(source.a?.[p]) && Number.isFinite(source.b?.[p])));

// The comparison itself must catch a change, or the check above proves nothing.
const bump = (o, path, v) => {
  const c = structuredClone(o);
  if (path.length === 1) c[path[0]] = v; else c[path[0]][path[1]] = v;
  return c;
};
for (const f of MODEL_FIELDS) {
  const path = f === 'a' || f === 'b' ? [f, 'RB'] : [f];
  const changed = bump(source, path, f === 'version' ? 'live_pwin_v2' : 0.123);
  check(`a changed ${path.join('.')} is caught`, compareToSource(changed, CONSTS).length === 1,
    compareToSource(changed, CONSTS).join('; '));
}
const extra = bump(source, ['a', 'FB'], 1);
check('a position only in the source is caught', compareToSource(extra, CONSTS).some((l) => l.includes('a.FB')));
const missing = structuredClone(source); delete missing.g;
check('a field missing from the source is caught', compareToSource(missing, CONSTS).some((l) => l.startsWith('g:')));
check('a near miss is not rounded away', compareToSource(bump(source, ['g'], source.g + 1e-12), CONSTS).length === 1);
check('not an object is refused', compareToSource(null, CONSTS).length === 1);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
