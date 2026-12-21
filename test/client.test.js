'use strict';
// The pad's logic against a real output server: dynamics (default segment, pre-merge), erase, commit / flip, undo.
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require('../server.js');
let app, base, SB;

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbc-'));
  app = createApp({ dataDir: path.join(dir, 'data'), htmlFile: __filename, finalDelay: 30, pollWait: 100 });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  SB = require('./_dom.js').setup(base);
  const hello = await SB.Net.get('/hello');
  SB.S.info = hello; SB.S.canvases = hello.canvases;
  await SB.App.openCanvas(hello.rootCanvas);
}
const ink = (x, y) => { const s = global.SBRaster.strokeRaster([[[x, y], [x + 30, y + 10]]], 3, 0, [0, 0, 0, 255]); return s; };

test('ink goes to the pre-merge-default buffer and into the default segment at commit', async () => {
  await start();
  const S = SB.S, App = SB.App;
  const a = ink(10, 10), b = ink(60, 40);
  const ia = App.newInk(a.r, a.x, a.y), ib = App.newInk(b.r, b.x, b.y);
  assert.deepStrictEqual(S.premerge.main.default, [ia, ib]);
  assert.ok(await App.commit(true));
  const doc = await SB.Net.get(`/canvases/${S.cid}`);
  const ops = doc.history.map(l => l.split(' = ')[1].split(':')[0]);
  assert.deepStrictEqual(ops, [ia + '+NEW', ib + '+NEW', 'default+NEW', 'default+MRG']);
  assert.deepStrictEqual(Object.keys(App.state().segs), ['default']);
  assert.strictEqual(S.actions.length, 0); assert.strictEqual(S.rev, 1);
});

test('ink with a segment selected is select-added and merged into it', async () => {
  const S = SB.S, App = SB.App;
  const c = ink(200, 200), id = App.newInk(c.r, c.x, c.y);
  await App.commit(true); // id merged into default
  void id;
  const d = ink(300, 300), seg = App.newId();
  App.op('main', seg, 'NEW', [d.x, d.y, d.r.w, d.r.h, d.r]);
  App.select(seg, false);
  const e = ink(310, 305), ie = App.newInk(e.r, e.x, e.y);
  assert.deepStrictEqual(S.sel, [seg, ie]);
  assert.deepStrictEqual(S.premerge.main[seg], [ie]);
  assert.ok(await App.commit(true));
  assert.ok(!App.state().segs[ie]); assert.ok(App.state().segs[seg]);
});

test('undoing a merge selects its segments again (auto-merge targets)', async () => {
  const S = SB.S, App = SB.App;
  const last = App.state();
  App.undo();
  const e = S.doc.entry(S.doc.cursor);
  assert.strictEqual(e.op, 'MRG');
  assert.deepStrictEqual(S.sel, [e.seg].concat(e.params));
  assert.deepStrictEqual(S.premerge.main[e.seg], e.params);
  App.unselect();
  assert.deepStrictEqual(S.sel, []); assert.ok(!S.premerge.main[e.seg]);
  App.redo();
  assert.deepStrictEqual(Object.keys(App.state().segs).sort(), Object.keys(last.segs).sort());
  assert.ok(await App.commit(true));
});

test('erase subtracts from every segment it meets (one copy per extra target)', async () => {
  const S = SB.S, App = SB.App;
  App.unselect();
  const st = App.state(), ids = st.order.slice();
  const mask = global.SBRaster.filled(2000, 2000, [0, 0, 0, 255]);
  assert.ok(App.erase(mask, 0, 0));
  const tail = S.actions.map(String).slice(-(2 * ids.length));
  assert.ok(tail.some(l => /\+SUB:/.test(l)));
  assert.strictEqual(S.actions.filter(l => /\+DUP:/.test(l)).length, ids.length - 1);
  assert.ok(await App.commit(true));
});

test('a stale pad is refused until it flips; flip keeps its own changes on top', async () => {
  const S = SB.S, App = SB.App;
  // someone else commits first
  const fetch = global.__realFetch; const r = await fetch(base + '/inst', { redirect: 'manual' }); const other = r.headers.get('location').slice(1);
  const hdr = { 'x-sb-instance': other, 'content-type': 'application/json' };
  const ap = await (await fetch(`${base}/api/canvases/${S.cid}/approve`, { method: 'POST', headers: hdr, body: JSON.stringify({ rev: S.rev }) })).json();
  const o = ink(500, 500);
  const line = `x1+NEW:${o.x},${o.y},${o.r.w},${o.r.h},${global.SBCodec.encodeSource(o.r)}`;
  const cr = await fetch(`${base}/api/canvases/${S.cid}/commit`, { method: 'POST', headers: hdr, body: JSON.stringify({ approval: ap.approval, actions: [line] }) });
  assert.strictEqual(cr.status, 200);
  const mine = ink(700, 100); const id = App.newInk(mine.r, mine.x, mine.y);
  assert.strictEqual(await App.commit(true), false);
  assert.ok(S.stale);
  await App.sync(); // flip
  assert.ok(App.state().segs.x1); // theirs arrived; mine (already merged into default at the refused commit) is on top
  assert.deepStrictEqual(S.actions.map(a => a.split(':')[0]), [id + '+NEW', 'default+MRG']);
  assert.ok(await App.commit(true));
  const doc = await SB.Net.get(`/canvases/${S.cid}`);
  assert.ok(doc.history.some(l => l.includes(id + '+NEW')));
});

test('virtual segments stay local (never committed) and convert to common ones', async () => {
  const S = SB.S, App = SB.App, F = SB.Features;
  S.settings.virtualMode = true;
  const v = ink(50, 600), vid = App.newInk(v.r, v.x, v.y);
  S.settings.virtualMode = false;
  assert.ok(S.vdoc.state().segs[vid]); assert.ok(!App.state().segs[vid]);
  assert.strictEqual(S.actions.length, 0);
  App.select(vid, false);
  F.virtualToCommon();
  assert.ok(!S.vdoc.state().segs[vid]);
  assert.strictEqual(S.actions.filter(a => /\+NEW:/.test(a)).length, 1);
  assert.ok(await App.commit(true));
});

test('canvas resize goes through the history (CSZ with a temporary segment id)', async () => {
  const S = SB.S, App = SB.App, F = SB.Features;
  const z = F.csize(); z.w = 2000; z.h = 1200;
  F.resizeCanvas();
  assert.ok(/\+CSZ:2000,1200$/.test(S.actions[S.actions.length - 1]));
  assert.ok(await App.commit(true));
  assert.deepStrictEqual([App.state().w, App.state().h], [2000, 1200]);
});

test('a tap picks a segObj before any raster drawn over it (segObj always on top)', async () => {
  const S = SB.S, App = SB.App, C = global.SBCodec;
  const o = App.newId(), r = App.newId(), big = global.SBRaster.filled(300, 300, [0, 0, 0, 255]);
  App.op('main', o, 'NEW', [900, 900, 64, 64, { t: 'o', mime: 'text/plain', name: 'n.txt', role: 'segobj', data: C.utf8.encode('x') }]);
  App.op('main', r, 'NEW', [850, 850, 300, 300, big]); // later, so above it in z-order
  assert.strictEqual(App.hit(910, 910), o);
  assert.strictEqual(App.hit(1100, 1100), r);
  App.clear(); void S;
});

test('.skbd encode / decode round trip of a canvas document', async () => {
  const X = SB.Exchange;
  const d = await X.canvasDoc();
  const back = X.decode(X.encode(d, 'skbd'));
  assert.strictEqual(back.kind, 'canvas'); assert.deepStrictEqual(back.canvas.history, d.canvas.history);
  for (const id of Object.keys(d.segmentSources.default)) assert.ok(back.sources[d.segmentSources.default[id]]);
  const sbml = X.encode(d, 'sbml'); assert.ok(sbml.startsWith('<?xml') && sbml.includes('<sbml format="sbml"'));
  await app.close();
});

run(__filename);
