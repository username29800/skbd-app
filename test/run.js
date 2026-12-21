'use strict';
// runs every test/*.test.js in its own node process
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
let failed = 0;
for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort()) {
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
if (failed) { console.log(`${failed} test file(s) failed`); process.exit(1); }
console.log('all tests passed');
