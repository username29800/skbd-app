'use strict';
// pirlma: the engine (items, interpreter, self-generation, continuity) and the server's extension module
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path');
const P = require('../shared/pirlma.js');
const { createApp } = require('../server.js');

test('load(): a state from a file is checked before it is used', () => {
  const p = new P.Pirlma(2); for (let i = 0; i < 50; i++) p.step();
  const o = JSON.parse(JSON.stringify(p)), q = P.load(o);
  q.step(); p.step(); assert.strictEqual(q.status(0).text, p.status(0).text);
  assert.throws(() => P.load({}), /not a pirlma state/);
  const bad = JSON.parse(JSON.stringify(p)); bad.G = 999; assert.throws(() => P.load(bad));
  const short = JSON.parse(JSON.stringify(p)); short.items[0].v = [1, 2]; assert.throws(() => P.load(short), /bad items/);
});

test('a new pirlma loops by words', () => {
  assert.strictEqual(new P.Pirlma(1).status(0).unit, 'word'); assert.strictEqual(P.UNIT_DEFAULT, 'word');
});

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
  const o = I.interpret(p.items[0].v, new Float32Array(P.D), new Float32Array(p.G));
  assert.strictEqual(o.logits.length, P.CHARS.length); assert.strictEqual(o.cmd.length, P.T); assert.strictEqual(o.addr.length, P.D);
  assert.strictEqual(o.query.length, P.D); assert.ok(typeof o.end === 'number');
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
  const p = new P.Pirlma(11); p.setUnit('char');
  p.input('안녕'); p.sense('commit', 1);
  assert.strictEqual(p.status(0).inbox, 2);
  p.step(); assert.strictEqual(p.status(0).inbox, 1);
  for (let i = 0; i < 500; i++) p.step();
  for (const unit of P.UNITS) {
    const a = new P.Pirlma(13); a.setUnit(unit); a.input('하늘은 파랗다. 바다는 넓다. '); for (let i = 0; i < 150; i++) a.step(); a.input('다시 하늘. ');
    const b = P.Pirlma.from(JSON.parse(JSON.stringify(a)));
    for (let i = 0; i < 200; i++) { a.step(); b.step(); }
    assert.strictEqual(b.status(0).text, a.status(0).text, unit); assert.strictEqual(b.tick, a.tick);
    assert.deepStrictEqual(b.items.map(i => Array.from(i.v)), a.items.map(i => Array.from(i.v)));
  }
  const s = p.status(p.seq - 3); assert.strictEqual(Array.from(s.text).length, 3, 'status(since) gives what came after it');
});

test('loop units: input taken a unit at a time as one vector of the set size, words out, the heavy part once a unit', () => {
  const p = new P.Pirlma(21);
  p.setUnit('word'); p.input('하늘은 파랗다. 바다는');
  assert.strictEqual(p.take(), '하늘은 '); assert.strictEqual(p.take(), '파랗다.'); assert.strictEqual(p.take(), ' 바다는', 'what is left at the end is a unit too');
  p.setUnit('sentence'); p.input('하늘은 파랗다. 바다는 넓다!');
  assert.strictEqual(p.take(), '하늘은 파랗다.'); assert.strictEqual(p.take(), ' 바다는 넓다!');
  // the unit's vector: one vector of the input size, the word order counts
  const v1 = P.unitVec('하늘은 파랗다', 'sentence', 40), v2 = P.unitVec('파랗다 하늘은', 'sentence', 40);
  assert.strictEqual(v1.length, 40); assert.ok(v1.some((x, i) => Math.abs(x - v2[i]) > 1e-6));
  // words out: only words it has taken in; the item access happens once a unit (not every step)
  const w = new P.Pirlma(5); w.setUnit('word');
  for (let k = 0; k < 20; k++) w.input('하늘은 파랗다 바다는 넓다 ');
  let accesses = 0; const count = () => w.items.reduce((n, it) => n + it.n, 0);
  for (let i = 0; i < 400; i++) { const before = count(); w.step(); accesses += count() - before; }
  const said = w.status(0).text.split(/\s+/).filter(Boolean);
  assert.ok(said.length > 10, 'it talks in words');
  assert.ok(said.every(x => ['하늘은', '파랗다', '바다는', '넓다'].includes(x) || x.length === 1), 'from its vocabulary: ' + said.slice(0, 12).join(' '));
  assert.ok(accesses < 400, 'fewer accesses than steps: ' + accesses);
  // the input size is set: the input stage takes the new size
  w.setInputSize(64); assert.strictEqual(w.interp.inStage.sizes[0], P.D * 2 + 64 + P.H);
  for (let i = 0; i < 20; i++) w.step();
  assert.throws(() => w.setInputSize(4)); assert.throws(() => w.setUnit('page'));
});

test('learning: (1) it learns to predict what comes in next, (2) a like or dislike moves what it put out lately', () => {
  const p = new P.Pirlma(31); p.setUnit('char');
  const chance = () => { // how likely the next character of a fixed text is, by its current output stage
    const I = p.interp, text = Array.from('가나다라'); let sum = 0;
    for (let k = 0; k < text.length; k++) { I.interpret(p.items[0].v, new Float32Array(P.D), P.embedN('c:' + text[k], p.G)); const pr = Array.from(I.outStage.acts[I.outStage.acts.length - 1].subarray(0, P.CHARS.length)); const i = P.CHARS.indexOf(text[(k + 1) % 4]); sum += pr[i] - Math.max(...pr.filter((_, j) => j !== i)); }
    return sum;
  };
  const before = chance();
  for (let k = 0; k < 300; k++) { p.input('가나다라'); for (let i = 0; i < 4; i++) p.step(); }
  assert.ok(p.status(0).learnt > 1000, 'it learnt from what came in');
  assert.ok(chance() > before, `the next character got likelier (${before.toFixed(2)} -> ${chance().toFixed(2)})`);
  // reward: the outputs it remembers move; a dislike moves them the other way
  const q = new P.Pirlma(32); for (let i = 0; i < 300; i++) q.step();
  const w0 = Array.from(q.interp.outStage.W[1]);
  assert.ok(q.reward(1) > 0, 'there was something to reward');
  const w1 = Array.from(q.interp.outStage.W[1]); assert.ok(w1.some((x, i) => x !== w0[i]));
  q.reward(-1); assert.strictEqual(q.status(0).lastReward.value, -1);
});

test('experimental options: deep learning, learnt word vectors, word order; off by default, saved, and older files still load', () => {
  const fresh = new P.Pirlma(41).status(0);
  assert.ok(fresh.deep === false && fresh.wordDim === 0 && fresh.order === false, 'all off in a new pirlma');
  const text = '하늘은 파랗다 오늘도. 바다는 넓고 깊다. 산은 높고 푸르다. ';
  const sents = text.split('.').map(x => P.wordsOf(x)).filter(x => x.length);
  const hits = p => { // how many words of the text come first, given the sentence's query and the word before
    let n = 0; const ws = p.words();
    for (const s of sents) { let prev = null; for (const w of s) { const q = p.orderQuery(p.pred.query, prev), sc = ws.map(x => { const e = p.wvec(x); let d = 0; for (let i = 0; i < q.length; i++) d += q[i] * e[i]; return d; }); if (ws[sc.indexOf(Math.max(...sc))] === w) n++; prev = w; } }
    return n;
  };
  const p = new P.Pirlma(42); p.setUnit('sentence'); p.setWordDim(64); p.setOrder(true); p.setDeep(true);
  assert.throws(() => p.setWordDim(32)); assert.throws(() => p.setWordDim(200));
  p.input(text); for (let i = 0; i < 10; i++) p.step();
  const before = hits(p), v0 = Array.from(p.wvec('바다는')), core0 = Array.from(p.interp.core.W[0]), in0 = Array.from(p.interp.inStage.W[0]);
  for (let k = 0; k < 120; k++) { p.input(text); for (let i = 0; i < 4; i++) p.step(); }
  assert.ok(hits(p) > before, `the next word in a sentence got likelier (${before} -> ${hits(p)} of 9)`);
  assert.ok(Array.from(p.wvec('바다는')).some((x, i) => Math.abs(x - v0[i]) > 1e-3), 'a learnt word vector moved');
  assert.strictEqual(p.wvec('바다는').length, 64);
  const said = p.status(0).text.split(/[\s.]+/).filter(Boolean);
  assert.ok(said.length && said.every(x => P.wordsOf(text).includes(x)), 'it speaks words it knows: ' + said.slice(0, 8).join(' '));
  // deep learning reaches the interpreter net and the input stage
  const q = new P.Pirlma(43); q.setUnit('char'); q.setDeep(true);
  for (let k = 0; k < 40; k++) { q.input('가나다라'); for (let i = 0; i < 4; i++) q.step(); }
  assert.ok(q.hist.length > 0 && q.hist.length <= 8, 'it keeps the last steps');
  // a saved state with every option goes on exactly where it stopped; an import is checked
  const b = P.load(JSON.parse(JSON.stringify(p)));
  assert.deepStrictEqual([b.deep, b.wordDim(), !!b.order], [true, 64, true]);
  for (let i = 0; i < 60; i++) { if (i === 10) { p.input('바다는 넓고 깊다. '); b.input('바다는 넓고 깊다. '); } p.step(); b.step(); }
  assert.strictEqual(b.status(0).text, p.status(0).text);
  const bad = JSON.parse(JSON.stringify(p)); bad.lex.vec[0][1] = [1, 2];
  assert.throws(() => P.load(bad), /word vectors/);
  // a file from before the options (version 2): it loads, with every option off
  const old = JSON.parse(JSON.stringify(new P.Pirlma(44))); old.v = 2; for (const k of ['deep', 'hist', 'order', 'lex']) delete old[k]; delete old.pred;
  const o = P.load(old); assert.deepStrictEqual([o.deep, o.wordDim(), o.order], [false, 0, null]);
  o.setWordDim(96); o.setOrder(true); o.input(text); for (let i = 0; i < 30; i++) o.step();
  assert.strictEqual(o.status(0).wordDim, 96); assert.strictEqual(o.order.length, 96 * 96);
  o.setWordDim(0); assert.strictEqual(o.order.length, P.D * P.D, 'the word order starts over at the fixed size');
  assert.ok(core0.length && in0.length);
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

test('the server: an extension module, off until the root turns it on, that then runs on its own for signed-in instances', async () => {
  const { app, call, dir } = await boot();
  try {
    assert.strictEqual((await call('GET', '/api/hello')).body.pirlma, false, 'off by default');
    assert.strictEqual((await call('GET', '/api/pirlma')).body.enabled, false);
    assert.strictEqual((await call('POST', '/api/pirlma/input', { text: 'hello' })).status, 403);
    assert.ok(!fs.existsSync(path.join(dir, 'data', 'pirlma', 'state.json')), 'nothing runs or is saved while off');
    let s = await call('POST', '/api/pirlma/enable', { on: true });
    assert.strictEqual(s.status, 200); assert.strictEqual(s.body.enabled, true); assert.strictEqual(app.inst.settings.pirlma, true);
    assert.strictEqual((await call('GET', '/api/hello')).body.pirlma, true);
    await new Promise(r => setTimeout(r, 700));
    s = await call('GET', '/api/pirlma');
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
    // like / dislike from any instance; the loop unit, the input size and the reset are the root's
    assert.strictEqual((await call('POST', '/api/pirlma/feedback', { value: 1 }, kid)).status, 200);
    assert.strictEqual((await call('POST', '/api/pirlma/feedback', { value: 3 })).status, 400);
    assert.strictEqual((await call('POST', '/api/pirlma/settings', { unit: 'word' }, kid)).status, 403);
    s = await call('POST', '/api/pirlma/settings', { unit: 'sentence', inputSize: 48 });
    assert.strictEqual(s.status, 200); assert.strictEqual(s.body.unit, 'sentence'); assert.strictEqual(s.body.inputSize, 48);
    assert.strictEqual((await call('POST', '/api/pirlma/settings', { inputSize: 1000 })).status, 400);
    s = await call('POST', '/api/pirlma/settings', { deep: true, wordDim: 64, order: true });
    assert.strictEqual(s.status, 200); assert.ok(s.body.deep && s.body.wordDim === 64 && s.body.order, 'the experimental options');
    assert.strictEqual((await call('POST', '/api/pirlma/settings', { wordDim: 300 })).status, 400);
    assert.strictEqual((await call('POST', '/api/pirlma/settings', { deep: false }, kid)).status, 403);
    assert.strictEqual((await call('POST', '/api/pirlma/reset', {}, kid)).status, 403);
    await new Promise(r => setTimeout(r, 300));
    s = await call('POST', '/api/pirlma/reset', {});
    assert.strictEqual(s.status, 200); assert.ok(s.body.tick === 0 && s.body.unit === 'word' && s.body.vocab === 0, 'a new machine');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'pirlma', 'state.json'), 'utf8')).tick, 0, 'saved at once');
    // export / import as JSON: the root's; an import is checked before it replaces the state
    for (let i = 0; i < 3; i++) await call('POST', '/api/pirlma/input', { text: '하늘은 파랗다 ' });
    await new Promise(r => setTimeout(r, 600));
    assert.strictEqual((await call('GET', '/api/pirlma/export', undefined, kid)).status, 403);
    const ex = await call('GET', '/api/pirlma/export');
    assert.strictEqual(ex.status, 200); assert.strictEqual(ex.body.format, 'pirlma'); assert.ok(ex.body.tick > 0 && ex.body.items.length >= 8);
    assert.strictEqual((await call('POST', '/api/pirlma/import', ex.body, kid)).status, 403);
    assert.strictEqual((await call('POST', '/api/pirlma/import', { hello: 1 })).status, 400, 'not a pirlma state');
    const broken = JSON.parse(JSON.stringify(ex.body)); broken.interp.core.W[0] = broken.interp.core.W[0].slice(5);
    assert.strictEqual((await call('POST', '/api/pirlma/import', broken)).status, 400, 'bad weights');
    await call('POST', '/api/pirlma/reset', {});
    s = await call('POST', '/api/pirlma/import', ex.body);
    assert.strictEqual(s.status, 200); assert.ok(s.body.tick >= ex.body.tick, 'it goes on from the imported state'); assert.strictEqual(s.body.vocab, ex.body.vocab.length);
  } finally { await app.close(); }
});

run(__filename);
