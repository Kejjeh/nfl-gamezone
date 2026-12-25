// One poller is one loop, however often it is started or kicked (js/poller.js).
//
//   node tools/poller-test.mjs        expect: 8 passed, 0 failed
//
// Offline and deterministic: timers are a list, run by hand.
import { createPoller } from '../js/poller.js';

let passed = 0, failed = 0;
const eq = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed++; return; }
  failed++;
  console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

let id = 0;
const timers = new Map();
globalThis.setTimeout = (fn, ms) => { timers.set(++id, { fn, ms }); return id; };
globalThis.clearTimeout = (t) => timers.delete(t);
const settle = async () => { for (let i = 0; i < 10; i++) await null; };
// Every timer waiting now goes off once.
const pass = async () => { for (const [t, { fn }] of [...timers]) { timers.delete(t); fn(); } await settle(); };

let polls = 0;
let bad = false;
const p = createPoller('test', async () => { polls++; if (bad) throw new Error('no'); }, () => 100);

p.kick(); await settle();        // back to the page before the poller was started
p.start(); await settle();       // then the start itself
p.start(); await settle();       // and another league connected
eq('started three ways, one timer waits', timers.size, 1);
polls = 0;
for (let i = 0; i < 5; i++) await pass();
eq('and five intervals are five polls', polls, 5);

const warn = console.warn; console.warn = () => {};
bad = true;
await pass(); await pass();
eq('a failing poll backs off', [...timers.values()].map((t) => t.ms), [400]);
bad = false;
p.kick(); await settle();
eq('a kick asks at once and ends the back-off', [...timers.values()].map((t) => t.ms), [100]);
console.warn = warn;

p.stop();
eq('stopped, nothing waits', timers.size, 0);

polls = 0;
p.start({ wait: true }); await settle();
eq('told to wait, it does not ask at once', [polls, [...timers.values()].map((t) => t.ms)], [0, [100]]);
p.kick(); p.start({ wait: true }); await settle();   // the start lands on a call already running
eq('nor add a second loop beside a call that is running', [polls, timers.size], [1, 1]);
await pass();
eq('and one interval on it asks', polls, 2);
p.stop();

console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
