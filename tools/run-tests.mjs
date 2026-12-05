// Runs every offline test: each tools/*-test.mjs, in name order, one process
// each. Adding a test is adding a file named that way; nothing else lists them.
// A test that needs the network is named otherwise (tools/worker-live.mjs) so
// this pattern leaves it out. Exit 1 if any suite fails or crashes.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const suites = readdirSync(dir).filter((f) => f.endsWith('-test.mjs')).sort();
if (!suites.length) {
  console.error('run-tests: no tools/*-test.mjs found');
  process.exit(1);
}

const failed = [];
for (const f of suites) {
  console.log(`\n=== ${f}`);
  const r = spawnSync(process.execPath, [join(dir, f)], { stdio: 'inherit' });
  if (r.status !== 0) failed.push(`${f} (exit ${r.status ?? r.signal})`);
}

console.log(`\n${suites.length} suites, ${suites.length - failed.length} passed, ${failed.length} failed`);
for (const f of failed) console.log(`  FAIL  ${f}`);
process.exitCode = failed.length ? 1 : 0;
