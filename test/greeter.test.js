'use strict';
// gas2-mdl (the greeter) against a real server, drawn into a minimal DOM: what the start screen holds.
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { createApp } = require('../server.js');
const { makeDocument } = require('./_minidom.js');
let app, SB, doc, pwInst, openInst, clock = Date.now();
// the gas2 login limit (2 tries per 10 s window) runs on its own clock here: later() moves past it between tests
const later = () => { clock += 60e3; };

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbg-'));
  app = createApp({ dataDir: path.join(dir, 'data'), htmlFile: __filename, finalDelay: 30, pollWait: 100, rootPassword: 'rootpw' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  app.inst.gate.now = () => clock;
  pwInst = app.inst.create({}).id; await app.inst.setPassword(pwInst, 'pw1234');
  openInst = app.inst.create({}).id;
  SB = require('./_dom.js').setup(`http://127.0.0.1:${app.server.address().port}`);
  doc = makeDocument(['greeter', 'pad', 'toast', 'display', 'dialog']);
  doc.readyState = 'loading'; // boot.js waits for DOMContentLoaded: the tests drive the greeter themselves
  global.document = doc;
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'client', 'boot.js'), 'utf8'), { filename: 'boot.js' });
}
const greeter = () => doc.byId.greeter;
const find = (pred) => greeter().all().find(pred);
const form = () => find(e => e.tagName === 'FORM');
const pwBox = () => find(e => e.tagName === 'INPUT' && e.type === 'password');
const pwBoxes = () => greeter().all().filter(e => e.tagName === 'INPUT' && e.type === 'password');
const button = text => find(e => e.tagName === 'BUTTON' && e.textContent === text);
const settle = () => new Promise(r => setTimeout(r, 30));
// the login is scrypt on the server: wait until the greeter shows an answer (an error, or it closed) or 3 s pass
async function signIn(pw) {
  pwBox().value = pw; form().dispatch('submit', {});
  for (let i = 0; i < 100; i++) { await settle(); const e = find(x => x.className === 'err'); if (greeter().classList.contains('hidden') || (e && e.textContent)) return; }
}

test('an instance without a password: turned away, or gas2 asks the root session to set it', async () => {
  await start();
  SB.Net.inst = openInst;
  const denied = await SB.Net.get('/hello').then(() => null, e => e);
  assert.ok(denied && denied.status === 403 && denied.code === 'no-password', 'no root session: 403');
  SB.Greeter.show(null, { denied });
  assert.ok(greeter().textContent.includes('아직 비밀번호가 없습니다'), 'gas2 says why');
  assert.ok(!form(), 'no way in');
  // the root signs in in this browser; the same address now asks for the instance's password
  SB.Net.inst = 'root'; await SB.Net.post('/login', { inst: 'root', password: 'rootpw' });
  SB.Net.inst = openInst;
  const hello = await SB.Net.get('/hello'); assert.strictEqual(hello.needsPassword, true);
  let done = false; SB.Greeter.show(hello).then(() => { done = true; });
  assert.ok(greeter().textContent.includes('비밀번호를 정하세요'));
  const [a, b] = pwBoxes(); a.value = 'open1234'; b.value = 'other';
  form().dispatch('submit', {}); await settle();
  assert.ok(greeter().textContent.includes('두 비밀번호가 다릅니다'));
  b.value = 'open1234'; form().dispatch('submit', {});
  for (let i = 0; i < 100 && !done; i++) await settle();
  assert.ok(done, 'set, and in');
  assert.strictEqual((await SB.Net.get('/hello')).authed, true);
  assert.ok(app.inst.hasPassword(openInst));
});

test('no root password yet: gas2 sends to the server console', async () => {
  SB.Greeter.show({ instance: { id: 'root', name: 'root', password: false }, rootReady: false });
  assert.ok(greeter().textContent.includes('서버 콘솔에서 루트 비밀번호를'));
  assert.ok(!form());
});

test('a password instance shows the password form, even while this browser is still signed in', async () => {
  later();
  SB.Net.inst = pwInst;
  let hello = await SB.Net.get('/hello');
  assert.strictEqual(hello.instance.password, true); assert.strictEqual(hello.authed, false);
  let done = false; SB.Greeter.show(hello).then(() => { done = true; });
  assert.ok(form() && pwBox(), 'the password form is on the greeter');
  assert.ok(!button('시작하기'), 'no plain start button');
  await signIn('wrong'); assert.ok(!done, 'a wrong password does not get in');
  assert.ok(greeter().textContent.includes('비밀번호가 맞지 않습니다'));
  await signIn('pw1234'); assert.ok(done, 'the right one does');
  assert.ok(greeter().classList.contains('hidden'));
  // the page again, in the same browser session: the cookie still signs in, the greeter still asks
  hello = await SB.Net.get('/hello'); assert.strictEqual(hello.authed, true);
  greeter().classList.remove('hidden');
  SB.Greeter.show(hello);
  assert.ok(form() && pwBox(), 'still asked for the password (the bug: only 시작하기 until the browser restarted)');
});

test('a pad that lost its sign-in is asked for the password again (not sent to an end screen)', async () => {
  later();
  SB.Net.inst = pwInst;
  await app.inst.setPassword(pwInst, 'new-pw'); // e.g. changed from the root: every sign-in of the instance ends
  const hello = await SB.Net.get('/hello'); assert.strictEqual(hello.authed, false);
  let r = null; SB.Greeter.signInAgain(hello).then(x => { r = x; });
  assert.ok(form() && pwBox(), 'the password form');
  assert.ok(greeter().textContent.includes('다시 로그인'), 'with a word on why');
  await signIn('new-pw'); await settle();
  assert.ok(r && r.authed, 'signed in again');
});

test('changing its own password keeps the pad signed in (the reply carries the new sign-in)', async () => {
  later();
  SB.Net.inst = pwInst;
  await SB.Net.post(`/instances/${pwInst}`, { password: 'third', oldPassword: 'new-pw' });
  assert.strictEqual((await SB.Net.get('/hello')).authed, true);
});

test('past 2 tries in 10 s the form waits, with a countdown, and opens again after it', async () => {
  later();
  SB.Net.inst = pwInst;
  const hello = await SB.Net.get('/hello');
  SB.Greeter.show(hello);
  await signIn('a'); await signIn('b');
  assert.ok(greeter().textContent.includes('비밀번호가 맞지 않습니다'), 'two wrong tries: just wrong');
  await signIn('c');
  const msg = find(x => x.className === 'err').textContent;
  assert.ok(/로그인 시도가 너무 많습니다\. \d+초 뒤에/.test(msg), msg);
  const btn = button('들어가기'); assert.ok(btn.disabled, 'the button waits');
  const realNow = Date.now; Date.now = () => realNow() + 60e3; // the countdown ends
  try { await new Promise(r => setTimeout(r, 600)); } finally { Date.now = realNow; }
  assert.ok(greeter().textContent.includes('다시 시도할 수 있습니다')); assert.ok(!btn.disabled);
  later(); await signIn('third'); assert.ok(greeter().classList.contains('hidden'), 'and the right password gets in');
  await app.close();
});

run(__filename);
