// Node self-test: node tests/selftest.mjs
import { runSelfTests } from '../game/src/selftest.js';
const results = runSelfTests();
let failed = 0;
for (const r of results) { console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`); if (!r.ok) failed++; }
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
