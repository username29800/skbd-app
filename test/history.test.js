'use strict';
const { test, run, assert } = require('./_lib.js');
const H = require('../shared/history.js'), R = require('../shared/raster.js'), C = require('../shared/codec.js');
const dot = (x, y, rgba) => { const s = R.strokeRaster([[[x, y]]], 4, 0, rgba || [0, 0, 0, 255]); return `${s.x},${s.y},${s.r.w},${s.r.h},${C.encodeSource(s.r)}`; };

test('line format round trip', () => {
  const e = H.parseLine('3:17 = seg1+MRG:a,b');
  assert.deepStrictEqual([e.c, e.i, e.seg, e.op, e.params], [3, 17, 'seg1', 'MRG', ['a', 'b']]);
  assert.strictEqual(H.formatLine(e), '3:17 = seg1+MRG:a,b');
  assert.throws(() => H.parseLine('0:0 = a+XYZ:1'));
});

test('RLE codec round trip and compression of empty space', () => {
  const r = R.strokeRaster([[[0, 0], [50, 30]]], 5, 2, [10, 20, 30, 200]).r;
  const enc = C.rleEncode(r), dec = C.rleDecode(enc);
  assert.deepStrictEqual(Array.from(dec.data), Array.from(r.data));
  assert.ok(enc.length < r.data.length / 2);
  const b = R.blank(300, 300); assert.ok(C.rleEncode(b).length < 32);
});

test('merge / subtract / capture / resize / order / canvas resize', () => {
  const c = new H.Canvas({ w: 200, h: 100 });
  c.append('a+NEW:' + dot(20, 20)); c.append('b+NEW:' + dot(40, 20, [255, 0, 0, 255]));
  c.append('a+MRG:b');
  let st = c.state();
  assert.deepStrictEqual(st.order, ['a']); assert.ok(!st.segs.b);
  const m = c.sources.get(st.segs.a.src); assert.strictEqual(m.w, st.segs.a.w);
  c.append('e+NEW:' + dot(40, 20)); c.append('a+SUB:e');
  const cut = c.sources.get(c.state().segs.a.src);
  const at = (r, g, x, y) => r.data[((y - g.y) * r.w + (x - g.x)) * 4 + 3];
  st = c.state(); assert.strictEqual(at(cut, st.segs.a, 40, 20), 0); assert.ok(at(cut, st.segs.a, 20, 20) > 0);
  c.append('m+NEW:' + dot(20, 20)); c.append('k+CAP:m,a');
  st = c.state(); assert.deepStrictEqual(st.order.slice(-1), ['k']); assert.ok(st.segs.m && st.segs.a);
  c.append('a+RSZ:5,5'); assert.strictEqual(c.sources.get(c.state().segs.a.src).w, 5);
  c.append('a+ORD:top'); assert.strictEqual(c.state().order.slice(-1)[0], 'a');
  c.append('tmp1+CSZ:640,480'); assert.deepStrictEqual([c.state().w, c.state().h], [640, 480]); assert.ok(!c.state().segs.tmp1);
  assert.strictEqual(c.state().last, 'CSZ');
});

test('undo / redo moves the cursor; a new entry drops the undone tail', () => {
  const c = new H.Canvas({});
  c.append('a+NEW:' + dot(5, 5)); c.append('a+POS:1,1'); c.append('a+POS:2,2');
  c.undo(); assert.strictEqual(c.state().segs.a.x, 1);
  c.redo(); assert.strictEqual(c.state().segs.a.x, 2);
  c.undo(); c.undo(); c.append('a+POS:9,9');
  assert.strictEqual(c.length, 2); assert.strictEqual(c.state().segs.a.x, 9);
});

test('compaction: 1024 entries, keep 32 in backup, steps in order, base before them', () => {
  const c = new H.Canvas({}), steps = [];
  c.append('a+NEW:' + dot(5, 5));
  for (let i = 1; i < 1024; i++) c.append(`a+POS:${i},0`);
  assert.strictEqual(c.history.length, 1024); assert.strictEqual(H.parseLine(c.history[1023]).i, 1023);
  c.append('a+POS:5000,0', n => steps.push(n));
  assert.deepStrictEqual(steps, [1, 2, 3, 4, 5, 6]);
  assert.strictEqual(c.compressCount, 1); assert.strictEqual(c.backup.length, 32); assert.strictEqual(c.history.length, 1);
  assert.strictEqual(c.base.segs.a.x, 1023 - 32); assert.ok(c.history[0].startsWith('1:0 = '));
  assert.strictEqual(c.state().segs.a.x, 5000);
  c.setCursor(0); assert.strictEqual(c.state().segs.a.x, 1023 - 32);
});

test('canvas full after 65535 compactions -> continue in a new canvas', () => {
  const c = new H.Canvas({});
  c.append('a+NEW:' + dot(5, 5));
  c.compressCount = H.LIMITS.MAX_COMPRESS;
  for (let i = c.history.length; i < 1024; i++) c.append(`a+POS:${i},0`);
  assert.throws(() => c.append('a+POS:1,1'), e => e.code === 'canvas-full');
  const n = c.migrate({ id: 'next' });
  assert.strictEqual(n.compressCount, 0); assert.strictEqual(n.backup.length, 32); assert.strictEqual(n.history.length, 0);
  assert.strictEqual(n.state().segs.a.x, 1023); assert.strictEqual(n.migratedFrom, c.id);
});

test('object segments refuse raster operations; derived ids agree across ends', () => {
  const src = C.encodeSource({ t: 'o', mime: 'text/plain', name: 'a.txt', role: 'segobj', data: C.utf8.encode('hi') });
  const c = new H.Canvas({}); c.append('t+NEW:0,0,64,64,' + src); c.append('a+NEW:' + dot(5, 5));
  assert.strictEqual(c.state().segs.t.k, 'o');
  assert.throws(() => c.append('a+MRG:t'), e => e.code === 'object');
  const d = new H.Canvas({}); d.append('a+NEW:' + dot(5, 5)); d.append('b+NEW:' + dot(9, 5)); d.append('a+MRG:b');
  const e = new H.Canvas({}); e.append('a+NEW:' + dot(5, 5)); e.append('b+NEW:' + dot(9, 5)); e.append('a+MRG:b');
  assert.strictEqual(d.state().segs.a.src, e.state().segs.a.src);
});

test('background colour: advas canvases keep theirs, every other canvas is white', () => {
  const a = new H.Canvas({ kind: 'advas', bg: '#102030' }), n = new H.Canvas({ kind: 'canvas', bg: '#102030' });
  assert.strictEqual(a.background(), '#102030'); assert.strictEqual(n.background(), '#ffffff'); assert.strictEqual(n.bg, null);
  assert.strictEqual(H.Canvas.fromJSON(a.toJSON()).background(), '#102030');
  assert.strictEqual(a.migrate({ id: 'x' }).background(), '#102030');
  for (const ok of ['#fff', '#a1b2c3', '#a1b2c3cc', 'teal', 'rgb(10, 20, 30)', 'hsla(120deg 50% 50% / 0.5)']) assert.ok(H.COLOR_RE.test(ok), ok);
  for (const bad of ['', 'url(x)', '#12', 'red;x', 'expression(1)']) assert.ok(!H.COLOR_RE.test(bad), bad);
});

run(__filename);
