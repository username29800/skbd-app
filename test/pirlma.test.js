'use strict';
// pirlma: the engine (items, interpreter, self-generation, continuity) and the server's extension module
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path');
const P = require('../shared/pirlma.js');
const { createApp } = require('../server.js');

test('an item is one vector and its own net; an access reads and writes it in one operation', () => {
  const p = new P.Pirlma(3), it = p.items[0];
  assert.ok(it.v instanceof Float32Array && it.v.length === P.D, 'A0: a single vector');
  assert.ok(it.net instanceof P.Net, 'I2a: with its own net');
  const before = Array.from(it.v), w = Array.from(it.net.W[1]);
  const moved = it.access(new Float32Array(P.H).fill(0.3), 0.2);
  assert.ok(moved > 0 && Array.from(it.v).some((x, i) => x !== before[i]), 'the access wrote the vector');
  assert.ok(Array.from(it.net.W[1]).some((x, i) => x !== w[i]), 'and changed the item\'s own net (its method)');
  assert.strictEqual(it.n, 1);
});

test('the interpreter: input stage, net, output stage; its output changes it, a zero command leaves it as it was', () => {
  const p = new P.Pirlma(5), I = p.interp;
  const o = I.interpret(p.items[0].v, new Float32Array(P.D));
  assert.strictEqual(o.logits.length, P.CHARS.length); assert.strictEqual(o.cmd.length, P.T); assert.strictEqual(o.addr.length, P.D);
  const core = Array.from(I.core.W[0]), params = Object.assign({}, I.params);
  I.avg.cmd = [0, 0, 0, 0]; I.params = { temperature: 1, tempo: 1, rate: 0.2 };
  I.transition([0, 0, 0, 0]);
  assert.deepStrictEqual(Array.from(I.core.W[0]), core, 'D1: nothing changed');
  assert.deepStrictEqual(I.params, { temperature: 1, tempo: 1, rate: 0.2 });
  I.transition([1, 1, 1, 1]);
  assert.ok(Array.from(I.core.W[0]).some((x, i) => x !== core[i]), 'T1: the output changed the interpreter');
  assert.ok(I.params.temperature > 1 && I.params.tempo > 1, 'T0: and its parts that do not interpret');
  void params;
});

test('it runs on its own: output comes and goes, items are made up to a finite number, it never settles', () => {
  for (const seed of [1, 7, 25, 42]) {
    const p = new P.Pirlma(seed);
    for (let i = 0; i < 3000; i++) p.step();
    const s = p.status(0);
    assert.ok(s.seq > 100, `seed ${seed}: it writes (${s.seq})`);
    assert.ok(s.items >= 8 && s.items <= P.MAX_ITEMS, 'C0: finitely many items');
    assert.ok(s.params.tempo >= 0.25 && s.params.tempo <= 4 && s.params.temperature >= 0.2 && s.params.temperature <= 3);
    assert.ok(s.color.every(c => c >= 0 && c <= 255), 'I4: the extension output');
  }
  const p = new P.Pirlma(9); while (p.items.length < P.MAX_ITEMS) { p.items[0].v.fill(0); p.spawn(Array.from({ length: P.D }, (_, i) => (i === p.items.length % P.D ? 1 : 0))); }
  for (let i = 0; i < 300; i++) p.step();
  assert.strictEqual(p.items.length, P.MAX_ITEMS, 'never past the limit');
});

test('input enters as environment and is used up a character a step; a saved state goes on exactly where it stopped', () => {
  const p = new P.Pirlma(11);
  p.input('안녕'); p.sense('commit', 1);
  assert.strictEqual(p.status(0).inbox, 2);
  p.step(); assert.strictEqual(p.status(0).inbox, 1);
  for (let i = 0; i < 500; i++) p.step();
  const q = P.Pirlma.from(JSON.parse(JSON.stringify(p)));
  for (let i = 0; i < 200; i++) { p.step(); q.step(); }
  assert.strictEqual(q.status(0).text, p.status(0).text); assert.strictEqual(q.tick, p.tick);
  assert.deepStrictEqual(q.items.map(i => Array.from(i.v)), p.items.map(i => Array.from(i.v)));
  const s = p.status(p.seq - 3); assert.strictEqual(Array.from(s.text).length, 3, 'status(since) gives what came after it');
});

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbp-'));
  const html = path.join(dir, 'index.html'); fs.writeFileSync(html, '<!doctype html><title>pad</title>');
  const app = createApp({ dataDir: path.join(dir, 'data'), htmlFile: html, rootPassword: 'rootpw' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`, jar = {};
  const call = async (method, p, body, inst) => {
    const headers = { 'x-sb-instance': inst || 'root' }, ck = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (ck) headers.cookie = ck;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const [k, v] = sc.split(';')[0].split('='); jar[k] = v; }
    return { status: r.status, body: await r.json() };
  };
  await call('POST', '/api/login', { inst: 'root', password: 'rootpw' });
  return { app, call, dir };
}

test('the server: an extension module that runs on its own, reachable by signed-in instances, turned off by the root', async () => {
  const { app, call, dir } = await boot();
  try {
    assert.strictEqual((await call('GET', '/api/hello')).body.pirlma, true, 'on by default');
    await new Promise(r => setTimeout(r, 700));
    let s = await call('GET', '/api/pirlma');
    assert.strictEqual(s.status, 200); assert.ok(s.body.enabled && s.body.tick > 0, 'it stepped by itself');
    assert.strictEqual((await call('POST', '/api/pirlma/input', { text: 'hello' })).status, 200);
    // another instance reads and types, but cannot turn it off
    await app.inst.createChild('root', { name: 'kid' }); const kid = Object.keys(app.inst.list).find(k => k !== 'root');
    await app.inst.setPassword(kid, 'kidpw'); await call('POST', '/api/login', { inst: kid, password: 'kidpw' });
    assert.strictEqual((await call('GET', '/api/pirlma', undefined, kid)).status, 200);
    assert.strictEqual((await call('POST', '/api/pirlma/enable', { on: false }, kid)).status, 403);
    // the root turns it off: it stops, keeps its state, refuses input
    s = await call('POST', '/api/pirlma/enable', { on: false });
    assert.strictEqual(s.status, 200); assert.strictEqual(s.body.enabled, false);
    assert.ok(fs.existsSync(path.join(dir, 'data', 'pirlma', 'state.json')), 'its state is saved');
    const t1 = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'pirlma', 'state.json'), 'utf8')).tick;
    assert.strictEqual((await call('POST', '/api/pirlma/input', { text: 'x' })).status, 403);
    assert.strictEqual((await call('GET', '/api/hello')).body.pirlma, false);
    assert.strictEqual(app.inst.settings.pirlma, false, 'the setting is kept');
    // on again: it goes on from where it stopped
    s = await call('POST', '/api/pirlma/enable', { on: true });
    assert.ok(s.body.enabled && s.body.tick >= t1);
  } finally { await app.close(); }
});

run(__filename);
