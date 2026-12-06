// Flatten the Worker's ES modules into one file.
//
//   node tools/bundle-worker.mjs
//
// The Cloudflare dashboard editor takes a single file, so deploying by
// browser instead of by wrangler needs the imports resolved up front. There
// are a handful of modules and no npm dependencies, so this does it by hand
// rather than pulling in esbuild - and it fails loudly on anything it cannot
// prove safe, because a bundler that quietly drops a function would be worse
// than no bundler at all.
//
// Every import in every listed module is resolved against the modules listed
// here, or the run stops: a named import must be a name the target exports,
// a namespace import (`import * as core`) is rebuilt as an object of the
// target's exports, and every `core.x` the importer uses must be one of them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const DECL = /^(?:export\s+)?(?:async\s+function|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/;
const EXPORTED = /^export\s+(?:async\s+function|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/;
// Whole import statements, including ones that wrap over several lines.
const IMPORT = /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;

const names = (src, re) =>
  src.split('\n').map((l) => (l.match(re) || [])[1]).filter(Boolean);

const fail = (lines) => {
  for (const l of [].concat(lines)) console.error(l);
  process.exit(1);
};

// Pull one top-level `export function name(...) { ... }` out of a module that
// cannot be bundled whole. js/season.js carries the page's state, storage and
// fetches; js/winprob.js needs only its scoreWith, a pure dot product.
function extractFunction(src, name, file) {
  const lines = src.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`export function ${name}(`));
  if (start < 0) fail(`${file} has no top-level "export function ${name}(" to extract.`);
  const end = lines.findIndex((l, i) => i > start && l === '}');
  if (end < 0) fail(`${file}: could not find the end of ${name}().`);
  const body = lines.slice(start, end + 1).join('\n');
  // A pure function only: anything it calls must be a built-in, or the copy
  // would reference a name the bundle does not have.
  if (/\b(state|store|fetch|localStorage)\b/.test(body)) {
    fail(`${file}: ${name}() now touches page state or the network; it cannot be extracted.`);
  }
  return body;
}

// In dependency order. `only` takes a single pure function from a module the
// Worker must not load whole.
const MODULES = [
  { file: 'js/bets-core.js' },
  { file: 'js/config.js' },
  { file: 'js/winprob-consts.js' },
  { file: 'js/season.js', only: 'scoreWith' },
  { file: 'js/winprob.js' },
  { file: 'js/streamers.js' },
  { file: 'js/recapweek.js' },
  { file: 'worker/src/vapid.js' },
  { file: 'worker/src/swing.js' },
  { file: 'worker/src/lineup.js' },
  { file: 'worker/src/fix.js' },
  { file: 'worker/src/calendar.js' },
  { file: 'worker/src/gridiron.js' },
  { file: 'worker/src/gridiron-alerts.js' },
  { file: 'worker/src/index.js' },
];

for (const m of MODULES) {
  const raw = read(m.file);
  m.src = m.only ? extractFunction(raw, m.only, m.file) : raw;
  m.exports = names(m.src, EXPORTED);
  m.imports = [...m.src.matchAll(IMPORT)].map(([, what, from]) => ({
    what: what.trim(),
    target: path.posix.normalize(path.posix.join(path.posix.dirname(m.file), from)),
  }));
}
const byFile = Object.fromEntries(MODULES.map((m) => [m.file, m]));

// Resolve every import, or stop.
const namespaces = [];          // { alias, target, after }
const problems = [];
for (const m of MODULES) {
  for (const imp of m.imports) {
    const t = byFile[imp.target];
    if (!t) { problems.push(`${m.file} imports ${imp.target}, which is not in MODULES.`); continue; }
    if (MODULES.indexOf(t) > MODULES.indexOf(m)) {
      problems.push(`${m.file} imports ${imp.target}, which is listed after it.`);
    }
    const ns = imp.what.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
    if (ns) {
      const alias = ns[1];
      const used = [...new Set(
        [...m.src.matchAll(new RegExp(`\\b${alias}\\.([A-Za-z_$][\\w$]*)`, 'g'))].map((x) => x[1]),
      )].filter((n) => n !== 'js');                // 'bets-core.js' in a comment
      const missing = used.filter((n) => !t.exports.includes(n));
      if (missing.length) problems.push(`${m.file} uses ${alias}.${missing.join(`, ${alias}.`)} which ${t.file} does not export.`);
      namespaces.push({ alias, target: t.file });
      continue;
    }
    const named = imp.what.match(/^\{([\s\S]*)\}$/);
    if (!named) { problems.push(`${m.file}: cannot flatten "import ${imp.what}".`); continue; }
    for (const n of named[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      if (/\sas\s/.test(n)) problems.push(`${m.file}: renamed import "${n}" is not supported.`);
      else if (!t.exports.includes(n)) problems.push(`${m.file} imports ${n} from ${t.file}, which does not export it.`);
    }
  }
}
if (problems.length) fail(['Cannot resolve the Worker\'s imports:', ...problems.map((p) => `  ${p}`)]);

// A name defined twice would silently shadow. Refuse rather than guess.
const seen = new Map();
const clashes = [];
const claim = (n, where) => {
  if (seen.has(n)) clashes.push(`${n}  (${seen.get(n)} and ${where})`);
  else seen.set(n, where);
};
for (const m of MODULES) for (const n of names(m.src, DECL)) claim(n, m.file);
for (const ns of namespaces) claim(ns.alias, `namespace of ${ns.target}`);
if (clashes.length) fail(['Top-level name collisions - cannot flatten safely:', ...clashes.map((c) => `  ${c}`)]);

// Strip imports and `export ` from declarations. `export default` stays.
const flatten = (src) => src
  .replace(IMPORT, '')
  .split('\n')
  .map((l) => (/^export\s+default\b/.test(l) ? l : l.replace(/^export\s+/, '')))
  .join('\n')
  .trim();

// Everything the Worker modules exported has to come back out, or the test
// harness - and anything else importing the bundle - loses it silently.
const reExport = MODULES.filter((m) => m.file.startsWith('worker/')).flatMap((m) => m.exports);

const sections = MODULES.map((m) => {
  const head = `/* ${'-'.repeat(Math.max(4, 66 - m.file.length - (m.only ? m.only.length + 8 : 0)))} ${m.file}${m.only ? ` (${m.only} only)` : ''} */`;
  const ns = namespaces.filter((n) => n.target === m.file)
    .map((n) => `\n\n// The namespace ${n.alias} was imported as.\nconst ${n.alias} = { ${m.exports.join(', ')} };`)
    .join('');
  return `${head}\n\n${flatten(m.src)}${ns}`;
});

// No build date in the header: the bundle must be a pure function of the
// sources, or CI's freshness check (bundle-fresh.yml) goes red on every PR
// the day after the last rebuild.
const out = `// GENERATED FILE - do not edit. Regenerate with:
//
//   node tools/bundle-worker.mjs
//
// ${MODULES.map((m) => m.file + (m.only ? ` (${m.only})` : '')).join(' + ')},
// flattened into one module so it can be pasted into the Cloudflare dashboard
// editor, which takes a single file. Deploying with wrangler does NOT need
// this - wrangler bundles the modules itself. Edit the sources, never this.

${sections.join('\n\n')}

export { ${reExport.join(', ')} };
`;

// Nothing may remain that a single-file environment cannot resolve.
const bad = out.split('\n').filter((l) => /^import\s/.test(l) || /^export\s+\{[^}]*\}\s+from/.test(l)
  || /^\s*\}\s+from\s+['"]/.test(l));
if (bad.length) fail(['Unresolved module syntax left in the bundle:', ...bad.map((l) => `  ${l}`)]);

const dest = path.join(root, 'worker', 'dist', 'gamezone-push.bundle.js');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out);

const kb = (fs.statSync(dest).size / 1024).toFixed(1);
console.log(`wrote worker/dist/gamezone-push.bundle.js  ${kb} KB`);
console.log(`  ${MODULES.length} modules; namespaces: ${namespaces.map((n) => `${n.alias} <- ${n.target}`).join(', ')}`);
console.log(`  ${seen.size} top-level names, no collisions`);
console.log(`  re-exported: ${reExport.join(', ')}`);
