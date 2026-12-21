'use strict';
// tiny test harness (no dependencies)
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
async function run(file) {
  let fail = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('  ok   ' + t.name); } catch (e) { fail++; console.log('  FAIL ' + t.name + '\n       ' + (e && e.stack || e).toString().split('\n').slice(0, 4).join('\n       ')); }
  }
  console.log(`${file}: ${tests.length - fail}/${tests.length} passed`);
  if (fail) process.exitCode = 1;
}
module.exports = { test, run, assert: require('assert') };
