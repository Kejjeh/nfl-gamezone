// Is js/winprob-consts.js still the model gridiron fitted?
//
// The live win probability's constants were copied by hand from
// Kejjeh/gridiron `data/reference/live_pwin_v1.json`. Two checks keep that
// copy honest, and both call compareToSource() below:
//
//   tools/pwin-source-test.mjs  offline: the module against the unmodified
//                               copy kept here at docs/live_pwin_v1.json
//   tools/upstream-check.mjs    live: that copy against the file on
//                               gridiron's main branch, so a refit there
//                               opens the drift issue instead of passing
//                               unnoticed
//
// Only the fields the model reads are compared, exactly (no tolerance): a
// copy is either the fitted number or it is not.

export const MODEL_FIELDS = ['version', 'a', 'b', 'g', 'k'];

// Every difference between two objects over MODEL_FIELDS, as readable lines.
// Empty means they agree. A position present on one side only is a
// difference, never skipped.
export function compareToSource(source, consts) {
  const out = [];
  if (!source || typeof source !== 'object') return ['source: not an object'];
  if (!consts || typeof consts !== 'object') return ['consts: not an object'];
  for (const f of MODEL_FIELDS) {
    const s = source[f], c = consts[f];
    if (f === 'a' || f === 'b') {
      if (!s || typeof s !== 'object' || !c || typeof c !== 'object') {
        out.push(`${f}: missing on ${!s || typeof s !== 'object' ? 'source' : 'copy'}`);
        continue;
      }
      for (const pos of new Set([...Object.keys(s), ...Object.keys(c)])) {
        if (!(pos in s)) out.push(`${f}.${pos}: only in the copy`);
        else if (!(pos in c)) out.push(`${f}.${pos}: missing from the copy`);
        else if (s[pos] !== c[pos]) out.push(`${f}.${pos}: source ${s[pos]}, copy ${c[pos]}`);
      }
    } else if (s === undefined) out.push(`${f}: missing on source`);
    else if (s !== c) out.push(`${f}: source ${s}, copy ${c}`);
  }
  return out;
}
