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

test('advas soft / soft-pastel: one monolithic stroke weighted by the distance to the sampled path', () => {
  const pts = [[10, 10], [60, 10], [60, 40]];
  const f = R.strokeWeights(pts, 8, 2);
  const at = (x, y) => f.weight[(y - f.y) * f.w + (x - f.x)];
  assert.ok(at(30, 10) > 0.9); assert.ok(at(30, 14) > 0.4 && at(30, 14) < 0.6); assert.strictEqual(at(30, 19), 0);
  assert.ok(Math.abs(at(30, 14) - at(60, 25 - 0) + at(60, 25) - at(64, 25)) < 0.15); // the same falloff all along the stroke
  const soft = R.softStroke(pts, 8, [255, 0, 0], [255, 255, 255], 'soft', 2), pastel = R.softStroke(pts, 8, [255, 0, 0], [255, 255, 255], 'soft-pastel', 2);
  const px = (s, x, y) => Array.from(s.r.data.slice(((y - s.y) * s.r.w + (x - s.x)) * 4, ((y - s.y) * s.r.w + (x - s.x)) * 4 + 4));
  const edge = px(soft, 30, 15), mid = px(soft, 30, 10);
  assert.ok(mid[3] > 230 && mid[1] < 30);           // the path: full colour, opaque
  assert.ok(edge[3] < 120 && edge[1] > 120);         // toward the edge: paler (toward the white background) and more transparent
  assert.strictEqual(px(pastel, 30, 15)[3], 255);    // soft-pastel keeps alpha
  assert.ok(px(pastel, 30, 15)[1] > 120);
  // a stroke that crosses itself is not darker where it crosses (no dabs piling up)
  const x = R.softStroke([[0, 20], [40, 20], [20, 0], [20, 40]], 6, [0, 0, 255], [255, 255, 255], 'soft', 1);
  assert.ok(px(x, 20, 20)[3] <= 255 && px(x, 20, 20)[3] >= px(x, 10, 20)[3] - 5);
});

test('scribe radius: grows with time (log), shrinks with distance (rational), coefficients set the speed', () => {
  const r = (t, d, g, s) => R.scribeRadius(10, t, d, g, s);
  assert.strictEqual(r(0, 0), 0); assert.ok(r(100, 0) < r(300, 0)); assert.strictEqual(r(60000, 0), 10);
  assert.ok(r(600, 200) < r(600, 0)); assert.ok(r(200, 0, 3) > r(200, 0, 1)); assert.ok(r(600, 200, 1, 3) < r(600, 200, 1, 1));
  assert.ok(r(600, 1e9) < 0.001);
});

test('scribe radius per short stroke: the new one and the k before it, not the whole stroke', () => {
  // 16 ms between samples: slow (2 px), then fast (20 px), then slow again
  const pts = []; let t = 0, x = 0;
  for (let i = 0; i < 40; i++) { pts.push([x, 0, t]); t += 16; x += i < 10 ? 2 : i < 20 ? 20 : 2; }
  const r = R.scribeRadii(pts, 10, 1, 1, 8);
  assert.strictEqual(r.length, pts.length); assert.strictEqual(r[0], 0, 'from 0 at pen down');
  assert.ok(r.every(v => v >= 0 && v <= 10), 'between 0 and the brush radius');
  assert.ok(r[19] < r[9], 'the quick part is thinner');
  assert.ok(r[39] > r[19] + 2, 'and it thickens again once slow: a long stroke does not thin out for good');
  // the whole-stroke reckoning would keep thinning: the distance only grows
  assert.ok(r[39] > R.scribeRadius(10, pts[39][2], 2 * 20 + 20 * 10, 1, 1));
  // a pause (a long gap before the next sample) makes the next short strokes thick
  const p2 = [[0, 0, 0], [2, 0, 16], [4, 0, 32], [6, 0, 2000], [8, 0, 2016]];
  assert.ok(R.scribeRadii(p2, 10, 1, 1, 8)[3] > 9);
  // k: how many short strokes before the new one count (0: the new one alone)
  const k0 = R.scribeRadii(pts, 10, 1, 1, 0), k20 = R.scribeRadii(pts, 10, 1, 1, 20);
  assert.ok(k0[30] !== k20[30]);
  assert.deepStrictEqual(R.scribeRadii(pts, 10, 1, 1), R.scribeRadii(pts, 10, 1, 1, 42), 'k is 42 by default');
  assert.notDeepStrictEqual(R.scribeRadii(pts, 10, 1, 1), r);
});

test('smooth viewport: antialiased from the edge points at screen resolution, the colour diffused, soft gradients kept', () => {
  // a hard edge with canvas-style coverage (a slanted half-plane), red ink
  const W = 8, Hh = 8, d = new Uint8ClampedArray(W * Hh * 4);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const c = Math.min(1, Math.max(0, x + 0.5 - (y + 0.5) * 0.5 - 1.5)), k = (y * W + x) * 4;
    d[k] = 200; d[k + 1] = 20; d[k + 2] = 20; d[k + 3] = Math.round(c * 255);
  }
  const s = 8, o = R.aaUpscale({ w: W, h: Hh, data: d }, s, W * s, Hh * s);
  assert.strictEqual(o.length, W * s * Hh * s * 4);
  for (const row of [10, 30, 50]) { // every row: the edge is about one screen pixel wide (bilinear alone: about eight)
    let partial = 0; for (let i = 0; i < W * s; i++) { const a = o[(row * W * s + i) * 4 + 3]; if (a > 0 && a < 255) partial++; }
    assert.ok(partial >= 1 && partial <= 2, 'row ' + row + ': ' + partial + ' partial pixels');
  }
  for (let k = 0; k < o.length; k += 4) if (o[k + 3]) assert.deepStrictEqual([o[k], o[k + 1], o[k + 2]], [200, 20, 20], 'no dark fringe');
  // a soft brush: alpha falling slowly over many pixels stays a gradient
  const g = new Uint8ClampedArray(16 * 1 * 4);
  for (let x = 0; x < 16; x++) { g[x * 4] = 10; g[x * 4 + 3] = Math.round(255 * (1 - x / 15)); }
  const og = R.aaUpscale({ w: 16, h: 1, data: g }, 4, 64, 4), levels = new Set();
  for (let i = 0; i < 64; i++) levels.add(og[(64 + i) * 4 + 3]);
  assert.ok(levels.size > 30, 'many alpha levels: ' + levels.size);
  // the AA distance (screen px) sets how wide the edge is, up to one canvas pixel
  const width = dist => { const q = R.aaUpscale({ w: W, h: Hh, data: d }, s, W * s, Hh * s, dist); let p = 0; for (let i = 0; i < W * s; i++) { const a = q[(30 * W * s + i) * 4 + 3]; if (a > 0 && a < 255) p++; } return p; };
  assert.ok(width(4) > width(1) + 3 && width(8) > width(4), 'wider with a longer distance');
  assert.deepStrictEqual(Array.from(R.aaUpscale({ w: W, h: Hh, data: d }, s, W * s, Hh * s, 1)), Array.from(o), 'default 1');
  // the same work in slices: it yields after every row, and ends with the same picture
  const it = R.aaSteps({ w: W, h: Hh, data: d }, s, W * s, Hh * s); let n = 0, step;
  while (!(step = it.next()).done) n++;
  assert.strictEqual(n, 3 * Hh + Hh * s, 'two diffusion passes and the edge pass over the canvas rows, then every screen row');
  assert.deepStrictEqual(Array.from(step.value), Array.from(o));
});

test('display order: segObj segments always on top, their own order kept; ORD still orders within each group', () => {
  const st = { order: ['a', 'o1', 'b', 'o2', 'c'], segs: { a: {}, o1: { k: 'o' }, b: {}, o2: { k: 'o' }, c: {} } };
  const top = (id, g) => g.k === 'o';
  assert.deepStrictEqual(H.displayOrder(st, top), ['a', 'b', 'c', 'o1', 'o2']);
  const c = new H.Canvas({});
  const obj = C.encodeSource({ t: 'o', mime: 'text/plain', name: 'n.txt', role: 'segobj', data: C.utf8.encode('x') });
  c.append('o1+NEW:0,0,64,64,' + obj); c.append('o2+NEW:10,10,64,64,' + obj); c.append('r+NEW:' + dot(5, 5));
  c.append('o1+ORD:top'); c.append('r+ORD:bottom');
  assert.deepStrictEqual(H.displayOrder(c.state(), top), ['r', 'o2', 'o1']);
  c.append('r+ORD:top'); // a raster put on top stays below every segObj
  assert.deepStrictEqual(H.displayOrder(c.state(), top), ['r', 'o2', 'o1']);
});

test('softStroke keeps to the clip (the canvas): the box is cut, a stroke wholly outside gives nothing', () => {
  const R = require('../shared/raster.js');
  const pts = [[90, 50], [5000, 50]], clip = { x: 0, y: 0, w: 100, h: 100 };
  const s = R.softStroke(pts, 10, [0, 0, 0], [255, 255, 255], 'soft', 2.5, clip);
  assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.r.w <= 100 && s.y + s.r.h <= 100, JSON.stringify([s.x, s.y, s.r.w, s.r.h]));
  const full = R.softStroke(pts, 10, [0, 0, 0], [255, 255, 255], 'soft', 2.5); // the same stroke, not cut
  const px = (o, x, y) => o.r.data[((y - o.y) * o.r.w + (x - o.x)) * 4 + 3];
  for (const [x, y] of [[95, 50], [99, 45], [85, 58], [92, 41]]) assert.strictEqual(px(s, x, y), px(full, x, y), `same pixel at ${x},${y}`);
  assert.strictEqual(R.softStroke([[500, 500], [600, 600]], 10, [0, 0, 0], [255, 255, 255], 'soft', 2.5, clip).r, null);
});

test('deflateRuns makes a valid zlib stream (runs as matches), so the pad can write a PNG without a deflate', () => {
  const zlib = require('zlib'), R = require('../shared/raster.js');
  const cases = [new Uint8Array(0), Uint8Array.from([1, 2, 3]), new Uint8Array(100000).fill(255), Uint8Array.from({ length: 70000 }, (_, i) => (i * 7) % 251), Uint8Array.from({ length: 5000 }, (_, i) => i % 300 < 150 ? 9 : i & 255)];
  for (const u of cases) assert.ok(Buffer.from(zlib.inflateSync(Buffer.from(R.deflateRuns(u)))).equals(Buffer.from(u)), 'round trip ' + u.length);
  assert.ok(R.deflateRuns(new Uint8Array(100000).fill(255)).length < 1000, 'a flat run stays small');
  const png = R.encodePNG(R.filled(256, 256, [255, 255, 255, 255])); // no deflate given: deflateRuns
  assert.deepStrictEqual(Array.from(png.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(png.length < 4096, 'a blank 256×256 image is small: ' + png.length);
});

run(__filename);
