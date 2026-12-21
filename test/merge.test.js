'use strict';
// segment merge: the merge makes a new segment source (its own pixels); the sources it took in are reached only from
// history entries, and once compaction drops those (outside the latest 32 changes) the source GC removes them
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path');
const H = require('../shared/history.js'), R = require('../shared/raster.js'), C = require('../shared/codec.js');
const { Store } = require('../server/store.js');

const dot = (x, y, rgba) => { const s = R.strokeRaster([[[x, y], [x + 30, y + 12]]], 6, 0, rgba || [0, 0, 0, 255]); return `${s.x},${s.y},${s.r.w},${s.r.h},${C.encodeSource(s.r)}`; };
const onStep = store => (n, cv, parts) => store.compactStep(n, cv, parts);
const files = store => fs.readdirSync(store.p('sources')).filter(f => !f.includes('.tmp-'));
const same = (a, b) => a && b && a.w === b.w && a.h === b.h && Buffer.from(a.data).equals(Buffer.from(b.data));

function fresh(o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbm-'));
  const store = new Store(dir, o);
  const c = new H.Canvas({ id: 'c1', w: 300, h: 200 }, store.sources); c.gen = 1;
  store.canvases.set(c.id, c);
  return { dir, store, c };
}
/** a, b, and a merged into b's z-order; -> the merged source id and its pixels */
function mergeTwo(store, c) {
  c.append('a+NEW:' + dot(10, 10, [200, 0, 0, 255]), onStep(store));
  c.append('b+NEW:' + dot(40, 30, [0, 0, 200, 255]), onStep(store));
  const st0 = c.state(), ins = ['a', 'b'].map(id => st0.segs[id].src);
  c.append('a+MRG:b', onStep(store));
  store.saveCanvas(c);
  const g = c.state().segs.a;
  return { ins, did: g.src, pixels: R.merge({ x: g.x, y: g.y, w: g.w, h: g.h }, ['a', 'b'].map(id => ({ r: store.sources.get(st0.segs[id].src), x: st0.segs[id].x, y: st0.segs[id].y }))) };
}
/** 1050 moves: one compaction, the merge falls outside the latest 32 changes */
function fill(store, c) { for (let k = 0; k < 1050; k++) c.append(`a+POS:${k % 7},${k % 5}`, onStep(store)); store.saveCanvas(c); }

test('the merge is stored as a new source of its own (in a worker thread), its recipe dropped', async () => {
  const { store, c } = fresh();
  const { ins, did, pixels } = mergeTwo(store, c);
  assert.ok(/^d/.test(did), 'the same id as before (the pads name it the same)');
  await store.deriver.idle();
  assert.ok(files(store).includes(did), 'the pixels are a source file');
  assert.ok(!files(store).includes(did + '.recipe'), 'no recipe left');
  assert.ok(same(C.decodeSource(fs.readFileSync(store.p('sources', did), 'utf8')), pixels), 'the right pixels');
  assert.strictEqual(store.gc(), 0, 'the inputs stay while the history reaches them');
  for (const id of ins) assert.ok(files(store).includes(id));
  store.deriver.close();
});

test('after compaction the inputs are isolated: the GC removes them, the merged segment keeps its pixels (also after a restart)', async () => {
  const { dir, store, c } = fresh();
  const { ins, did, pixels } = mergeTwo(store, c);
  await store.deriver.idle();
  fill(store, c);
  assert.strictEqual(c.compressCount, 1);
  const again = new Store(dir, { deriveSync: true }); // a restart
  assert.strictEqual(again.gc(), 2, 'the two sources the merge took in');
  for (const id of ins) assert.ok(!files(again).includes(id));
  const g = again.canvases.get('c1').state().segs.a;
  assert.strictEqual(g.src, did);
  assert.ok(same(again.sources.get(did), pixels), 'the merged segment still draws');
  store.deriver.close();
});

test('before its pixels are stored, a merge keeps its inputs (the recipe on disk counts after a restart too)', () => {
  const { dir, store, c } = fresh();
  store.deriver.enqueue = () => {}; // the pixels never get stored here
  const { ins, did, pixels } = mergeTwo(store, c);
  fill(store, c);
  assert.ok(files(store).includes(did + '.recipe'));
  const again = new Store(dir, { deriveSync: true });
  again.deriver.enqueue = () => {}; // (and not at start either)
  assert.strictEqual(again.gc(), 0, 'the recipe still needs them');
  for (const id of ins) assert.ok(files(again).includes(id));
  assert.ok(same(again.sources.get(did), pixels));
});

test('transforms from before (only recipes on disk) are stored as pixels once at start, then their inputs can go', async () => {
  const { dir, store, c } = fresh();
  store.deriver.enqueue = () => {}; // the old behaviour: recipes only
  const { ins, did } = mergeTwo(store, c);
  c.append('a+RSZ:40,40', onStep(store)); // a resize of the merge: a recipe on a recipe
  const rid = c.state().segs.a.src, resized = store.sources.get(rid);
  fill(store, c);
  const again = new Store(dir); // start: the old recipes are stored as pixels
  await again.deriver.idle();
  for (const id of [did, rid]) assert.ok(files(again).includes(id) && !files(again).includes(id + '.recipe'));
  assert.strictEqual(again.gc(), 3, 'the two merge inputs, and the merge itself (only the resize is in the state)');
  for (const id of ins.concat(did)) assert.ok(!files(again).includes(id));
  const third = new Store(dir, { deriveSync: true });
  assert.ok(same(third.sources.get(rid), resized));
  again.deriver.close();
});

run(__filename);
