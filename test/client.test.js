'use strict';
// The pad's logic against a real output server: dynamics (default segment, pre-merge), erase, commit / flip, undo.
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require('../server.js');
let app, base, SB;

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbc-'));
  app = createApp({ dataDir: path.join(dir, 'data'), htmlFile: __filename, finalDelay: 30, pollWait: 100, rootPassword: 'rootpw' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  SB = require('./_dom.js').setup(base);
  await SB.Net.post('/login', { inst: 'root', password: 'rootpw' });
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
  const fetch = global.__realFetch; const other = app.inst.create({}).id; await app.inst.setPassword(other, 'other1');
  const lr = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inst: other, password: 'other1' }) });
  const hdr = { 'x-sb-instance': other, 'content-type': 'application/json', cookie: lr.headers.get('set-cookie').split(';')[0] };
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

async function segObjCanvas() {
  const c = await SB.Net.post('/canvases', { name: 'objs', w: 800, h: 600, segObj: { limit: 0 } });
  await SB.App.refreshCanvases(); await SB.App.openCanvas(c.id || (c.canvas && c.canvas.id));
}

test('segObj interactive mode: pick, open on a second press, drop elsewhere, long press / right click makes one', async () => {
  const S = SB.S, App = SB.App, Tools = SB.Tools, F = SB.Features, C = global.SBCodec;
  const home = S.cid;
  await segObjCanvas();
  const o = App.newId(), big = global.SBRaster.filled(200, 200, [0, 0, 0, 255]), r = App.newId();
  App.op('main', o, 'NEW', [100, 100, 64, 64, { t: 'o', mime: 'text/plain', name: 'n.txt', role: 'segobj', data: C.utf8.encode('x') }]);
  App.op('main', r, 'NEW', [80, 80, 200, 200, big]); // raster over it: the segObj still takes the press
  const opened = [], made = [], realOpen = F.openSegment, realCreate = F.objCreate;
  F.openSegment = id => { opened.push(id); }; F.objCreate = at => { made.push(at); };
  try {
    assert.strictEqual(Tools.objDown([110, 110]), 'pass', 'mode off: everything goes to the canvas');
    Tools.set('draw'); Tools.set('open');
    assert.strictEqual(S.settings.objMode, true); assert.strictEqual(S.tool, 'draw', 'the mode lies over the tool');
    assert.strictEqual(Tools.objDown([110, 110]), 'consume'); Tools.objUp(false);
    assert.strictEqual(S.objSel, o); assert.deepStrictEqual(opened, [], 'the first press only picks');
    assert.strictEqual(Tools.objDown([120, 120]), 'consume'); Tools.objUp(true);
    assert.deepStrictEqual(opened, [], 'dragged: not opened');
    assert.strictEqual(Tools.objDown([120, 120]), 'consume'); Tools.objUp(false);
    assert.deepStrictEqual(opened, [o], 'pressed again: opened');
    assert.strictEqual(Tools.objDown([400, 400]), 'quiet', 'elsewhere: the pick drops, a stroke still draws');
    assert.strictEqual(S.objSel, null);
    assert.strictEqual(Tools.objDown([400, 400]), 'pass', 'nothing picked: straight to the canvas');
    Tools.objLong(); assert.deepStrictEqual(made, [[400, 400]], 'long press away from segObj: a new one there');
    assert.strictEqual(Tools.objDown([500, 300], true), 'consume'); assert.deepStrictEqual(made[1], [500, 300], 'right click: a new one');
    assert.strictEqual(Tools.objDown([110, 110], true), 'consume'); assert.strictEqual(S.objSel, o, 'right click on a segObj picks it');
    assert.strictEqual(made.length, 2);
    Tools.set('open'); assert.strictEqual(S.settings.objMode, false); assert.strictEqual(S.objSel, null, 'mode off drops the pick');
  } finally { F.openSegment = realOpen; F.objCreate = realCreate; S.settings.objMode = false; App.clear(); }
  void home;
});

test('segObj 만들기: a format and an optional file; without a file it starts empty in that format', async () => {
  const S = SB.S, App = SB.App, F = SB.Features, C = global.SBCodec, R = SB.Render;
  const src = id => { const g = App.state('main').segs[id]; return R.sources.get(g.src); };
  const t = await F.objMake({ format: 'text', name: 'memo', at: [10, 20] });
  let s = src(t); assert.strictEqual(s.mime, 'text/plain'); assert.strictEqual(s.name, 'memo.txt'); assert.strictEqual(s.data.length, 0);
  assert.deepStrictEqual([App.state('main').segs[t].x, App.state('main').segs[t].y], [10, 20]);
  s = src(await F.objMake({ format: 'markdown', at: [0, 0] })); assert.strictEqual(s.name, 'new.md'); assert.strictEqual(C.utf8.decode(s.data), '# \n');
  s = src(await F.objMake({ format: 'image', at: [0, 0] })); assert.strictEqual(s.mime, 'image/png'); assert.deepStrictEqual(Array.from(s.data.slice(0, 4)), [137, 80, 78, 71]);
  s = src(await F.objMake({ format: 'pdf', at: [0, 0] })); assert.ok(C.utf8.decode(s.data).startsWith('%PDF-1.4') && C.utf8.decode(s.data).trim().endsWith('%%EOF'));
  s = src(await F.objMake({ format: 'plc', at: [0, 0] })); assert.deepStrictEqual(JSON.parse(C.utf8.decode(s.data)), { posts: [] });
  await assert.rejects(F.objMake({ format: 'audio', at: [0, 0] }), /파일/, 'audio needs a file');
  const file = (name, type, text) => ({ name, type, size: text.length, arrayBuffer: async () => C.utf8.encode(text).buffer });
  s = src(await F.objMake({ format: 'json', file: file('a.json', 'application/json', '{"a":1}'), at: [0, 0] }));
  assert.strictEqual(s.name, 'a.json'); assert.strictEqual(C.utf8.decode(s.data), '{"a":1}');
  await assert.rejects(F.objMake({ format: 'image', file: file('a.txt', 'text/plain', 'x'), at: [0, 0] }), /다릅니다/, 'the file must fit the format');
  assert.ok(await App.commit(true), 'the new segObj segments commit');
  void S;
});

test('segObj documents (text, markdown, XML, pdf, unknown): an upload is a text segObj or a cached segObj, as chosen', async () => {
  const App = SB.App, F = SB.Features, C = global.SBCodec, R = SB.Render, zlib = require('zlib');
  const src = id => { const g = App.state('main').segs[id]; return R.sources.get(g.src); };
  const file = (name, type, data) => new File([data], name, { type });
  // the document kinds; images, media and plc feeds are not documents
  const k = F.docKind;
  assert.deepStrictEqual([k('text/plain', 'a.txt'), k('text/markdown', 'a.md'), k('application/xml', 'a.xml'), k('text/html', 'a.html'), k('application/pdf', 'a.pdf'), k('application/octet-stream', 'a.docx'), k('', 'a.log')],
    ['text', 'markdown', 'xml', 'xml', 'pdf', 'unknown', 'unknown']);
  assert.deepStrictEqual([k('image/png', 'a.png'), k('audio/mpeg', 'a.mp3'), k('video/mp4', 'a.mp4'), k('application/x-sboard-plc', 'a.plc')], [null, null, null, null]);
  // a PDF's text: plain and Flate-compressed content streams, UTF-16 strings, line moves
  const s1 = 'BT /F1 12 Tf 72 700 Td (Hello World) Tj ET', s2 = zlib.deflateSync(Buffer.from('BT 72 680 Td [(Sec) -20 (ond)] TJ T* (line \\(2\\)) Tj 0 -14 Td <FEFFD55CAE00> Tj ET'));
  const img = Buffer.from('not text (Nope) Tj');
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + s1.length + ' >>\nstream\n' + s1 + '\nendstream\nendobj\n2 0 obj\n<< /Length ' + s2.length + ' /Filter /FlateDecode >>\nstream\n'), s2,
    Buffer.from('\nendstream\nendobj\n3 0 obj\n<< /Subtype /Image /Length ' + img.length + ' >>\nstream\n'), img, Buffer.from('\nendstream\nendobj\n%%EOF\n')]);
  const text = await F.pdfText(new Uint8Array(pdf));
  assert.ok(text.includes('Hello World') && text.includes('Second') && text.includes('line (2)') && text.includes('한글'), text);
  assert.ok(!text.includes('Nope'), 'image streams are skipped');
  // a text segObj: the PDF's text, the XML's source shown as text, an unknown format read as text
  let s = src(await F.objMake({ format: 'pdf', file: file('doc.pdf', 'application/pdf', pdf), at: [0, 0] }));
  assert.deepStrictEqual([s.mime, s.name, s.role], ['text/plain', 'doc.pdf.txt', 'segobj']); assert.ok(C.utf8.decode(s.data).includes('Hello World'));
  s = src(await F.placeDoc(file('feed.xml', 'application/xml', '<a><b>x</b></a>'), 'text', { at: [0, 0] }));
  assert.deepStrictEqual([s.mime, s.name, C.utf8.decode(s.data)], ['text/plain', 'feed.xml.txt', '<a><b>x</b></a>']);
  assert.strictEqual(F.previewKind(s.mime, s.name), 'text', 'shown as text (never rendered), editable in witmed');
  s = src(await F.objMake({ format: 'other', file: file('run.log', '', 'line 1\nline 2'), at: [0, 0] }));
  assert.deepStrictEqual([s.name, C.utf8.decode(s.data)], ['run.log.txt', 'line 1\nline 2']);
  s = src(await F.objMake({ format: 'markdown', file: file('n.md', 'text/markdown', '# hi'), at: [0, 0] }));
  assert.deepStrictEqual([s.mime, s.name, C.utf8.decode(s.data)], ['text/markdown', 'n.md', '# hi'], 'text and markdown as they are');
  const bin = await F.docAsText(new Uint8Array([0, 0, 255, 254, 0, 1, 2, 3]), 'unknown', 'x.bin');
  assert.ok(bin.warn, 'a binary file read as text is warned about');
  await assert.rejects(F.docAsText(new Uint8Array(Buffer.from('%PDF-1.4\n%%EOF')), 'pdf', 'empty.pdf'), /cached segObj/, 'no text in the PDF: try a cached segObj');
  // a cached segObj: the file as it is, on the server
  s = src(await F.objMake({ format: 'pdf', file: file('keep.pdf', 'application/pdf', pdf), as: 'cached', at: [0, 0] }));
  assert.deepStrictEqual([s.role, s.name, s.mime], ['cached', 'keep.pdf', 'application/pdf']);
  await assert.rejects(F.objMake({ format: 'xml', file: file('a.png', 'image/png', 'x'), at: [0, 0] }), /다릅니다/);
  assert.ok(await App.commit(true), 'they commit');
});

test('skbd-session: role build and assignment are button menus (tiles only, no forms)', async () => {
  const S = SB.S, F = SB.Features, Net = SB.Net;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const kids = async n => { for (let k = 0; k < 50; k++) { const it = n.items(); if (!(it[0] && /^불러오는/.test(it[0].label))) return it; await sleep(20); } throw new Error('still loading'); };
  const pick = (list, id) => { const n = list.find(x => x.id === id); assert.ok(n, 'tile ' + id + ' in ' + list.map(x => x.id).join(' ')); return n; };
  const press = async n => { const r = n.run(); if (r && r.then) await r; };
  const child = (await Net.post('/instances', {})).id;
  await Net.post('/session', { on: true }); S.info = await Net.get('/hello'); F.sessionStale();
  const top = F.sessionMenu();
  for (const n of top) assert.ok(['sub', 'param', 'change', 'action'].includes(n.kind), n.id + ' is a menu tile');
  // role build
  const bld = pick(top, 'ssBuild');
  await press(pick(await kids(bld), 'bStart'));
  let it = await kids(bld);
  await press(pick(await kids(pick(it, 'bTags')), 'bt:writer'));
  assert.strictEqual(pick(await kids(pick(await kids(bld), 'bTags')), 'bt:writer').cur(), true, 'the chosen tag is marked');
  await press(pick(await kids(bld), 'bCommit'));
  const over = pick(await kids(bld), 'bOver');
  const addCaps = pick(await kids(over), 'bAddC');
  await press(pick(await kids(addCaps), 'bo:add:caps:sys/segment'));
  assert.ok(pick(await kids(addCaps), 'bo:add:caps:sys/segment').cur(), 'a toggled capability shows as on');
  const remScope = pick(await kids(over), 'bRemS');
  assert.ok((await kids(remScope)).some(x => x.id === 'bo:remove:scope:*'), 'scopes are tiles: * and every canvas');
  it = await kids(bld);
  const name = pick(it, 'bName'); assert.strictEqual(name.kind, 'param'); name.param.set('pen');
  await press(pick(await kids(bld), 'bFinish'));
  const tags = (await Net.get('/roles')).tags;
  assert.ok(tags.root_pen, 'saved as root_pen'); assert.ok(tags.root_pen.caps.includes('sys/segment') && tags.root_pen.caps.includes('sync/write'));
  assert.strictEqual(pick(await kids(bld), 'bStart').kind, 'change', 'after saving, a new build can start');
  // assignment: instance tile, then role tile
  const asg = pick(top, 'ssAssign');
  const inst = pick(await kids(asg), 'as:' + child);
  const roleTile = pick(await kids(inst), `asr:${child}:root_pen`);
  assert.strictEqual(roleTile.kind, 'change', 'assigning asks for the second press');
  await press(roleTile);
  const after = (await Net.get('/instances')).instances.find(x => x.id === child);
  assert.strictEqual(after.role, 'root_pen');
  // the root's capability editing: instance tile, then one toggle tile per capability
  await Net.post('/session', { on: false }); S.info = await Net.get('/hello'); F.sessionStale();
  const caps = pick(F.adminMenu(), 'adCaps');
  const one = pick(await kids(caps), 'ac:' + child);
  const before = (await Net.get('/instances')).instances.find(x => x.id === child).caps;
  const t = pick(one.items(), `acc:${child}:sys/canvas`); await press(t);
  const now = (await Net.get('/instances')).instances.find(x => x.id === child).caps;
  assert.strictEqual(now.includes('sys/canvas'), !before.includes('sys/canvas'), 'the tile toggles the capability');
});

test('a flip shows every segment boundary in the synced variant only', async () => {
  const S = SB.S, App = SB.App;
  const a = ink(40, 40), b = ink(400, 300); App.newInk(a.r, a.x, a.y); App.newInk(b.r, b.x, b.y);
  await App.commit(true);
  const geom = () => App.markBoxes(App.state(), App.variant()).filter(x => x[1] === 'geom').length;
  for (const v of ['integrated', 'local-cached', 'dedicated']) {
    S.settings.variant = v; await App.flip();
    assert.strictEqual(geom(), 0, v + ': no boundaries on a flip');
  }
  S.settings.variant = 'synced'; await App.flip();
  assert.strictEqual(geom(), Object.keys(App.state().segs).length, 'synced: every segment, as the spec says');
  S.geom = false; assert.strictEqual(geom(), 0, 'until the next touch');
  S.settings.variant = 'integrated';
});

test('strokes are kept inside the canvas: a pen off the edge does not grow the work (advas soft, pen, eraser)', async () => {
  const S = SB.S, App = SB.App, Tools = SB.Tools, st = App.state();
  const off = [[st.w - 20, 30, 0], [st.w + 20000, 30, 400], [st.w + 20000, st.h + 20000, 800]]; // runs far past the right and bottom edges
  const t0 = Date.now();
  const soft = Tools.advasRaster(off, Object.assign({}, S.settings.advas, { kind: 'soft', r: 24 }), '#ffffff');
  assert.ok(Date.now() - t0 < 1500, 'quick: ' + (Date.now() - t0) + ' ms');
  assert.ok(soft.r && soft.x + soft.r.w <= st.w && soft.y + soft.r.h <= st.h, 'clipped to the canvas');
  const outside = Tools.advasRaster([[-500, -500, 0], [-400, -450, 100]], Object.assign({}, S.settings.advas, { kind: 'soft', r: 8 }), '#ffffff');
  assert.strictEqual(outside.r, null, 'wholly off the canvas: nothing');
  assert.strictEqual(App.newInk(outside.r, outside.x, outside.y), null);
});

test('a zoomed-in view shows the stretched canvas pixels smoothly by default, or as crisp pixels', () => {
  const R = SB.Render, st = { w: 10, h: 10, segs: {}, order: [] };
  const seen = []; const ctx = { save() {}, restore() {}, set imageSmoothingEnabled(v) { seen.push(v); }, set imageSmoothingQuality(v) { seen.push(v); } };
  R.drawState(ctx, st, { scale: 8 }); assert.deepStrictEqual(seen.splice(0), [true, 'high'], 'smooth by default');
  R.drawState(ctx, st, { scale: 8, smooth: 'pixel' }); assert.deepStrictEqual(seen.splice(0), [false], 'crisp pixels');
  assert.strictEqual(SB.App.DEFAULTS.zoomView, 'smooth');
  // smooth viewport: only on a zoomed-in view; otherwise the caller draws the usual way
  assert.strictEqual(R.drawSmoothViewport(ctx, [st], { scale: 1, ox: 0, oy: 0 }, { x: 0, y: 0, w: 10, h: 10 }, {}), false);
  assert.strictEqual(R.drawSmoothViewport(ctx, [], { scale: 4, ox: 0, oy: 0 }, { x: 0, y: 0, w: 10, h: 10 }, {}), false);
});

test('smooth viewport AA: jobs in its own queue, in short slices, held while new input comes in', async () => {
  const R = SB.Render, base = global.document, wait = ms => new Promise(r => setTimeout(r, ms));
  const W = 60, Hh = 40, ink = new Uint8ClampedArray(W * Hh * 4);
  for (let k = 0; k < W * Hh; k++) if (k % W > 20) { ink[k * 4] = 200; ink[k * 4 + 3] = 255; }
  const fake = () => ({ width: 0, height: 0, getContext() { return { translate() {}, save() {}, restore() {}, putImageData() {}, getImageData: (x, y, w, h) => ({ width: w, height: h, data: ink }) }; } });
  global.document = new Proxy(base, { get: (t, k) => k === 'createElement' ? (n => n === 'canvas' ? fake() : t.createElement(n)) : t[k] });
  const onReady = R.onReady; let readies = 0; R.onReady = () => { readies++; };
  try {
    const st = { w: W, h: Hh, segs: {}, order: [] }, r = { x: 0, y: 0, w: W, h: Hh };
    const drawn = [], ctx = { save() {}, restore() {}, setTransform() {}, drawImage: c => drawn.push(c) };
    R.aaInput(false); await wait(350); // no recent input
    // a draw registers a job and is drawn the usual way; a newer view replaces the queued job (one per target)
    assert.strictEqual(R.drawSmoothViewport(ctx, [st], { scale: 9, ox: 0, oy: 0 }, r, { aaDist: 1 }), false);
    assert.strictEqual(R.drawSmoothViewport(ctx, [st], { scale: 10, ox: 0, oy: 0 }, r, { aaDist: 2 }), false);
    assert.strictEqual(R.aaQueue().length, 1, 'one job for the view'); assert.ok(/^10#/.test(R.aaQueue()[0].key));
    // new input while it runs: held, keeping its progress
    for (let i = 0; i < 50 && !R.aaQueue()[0].rows; i++) await wait(2);
    R.aaInput(true);
    const rows = R.aaQueue()[0].rows; assert.ok(rows > 0, 'it had started');
    await wait(60);
    assert.strictEqual(R.aaQueue()[0].rows, rows, 'no AA work while the pen is down');
    R.aaInput(false); assert.ok(R.aaHeld(), 'held for a moment after the pen is up');
    await wait(30); assert.strictEqual(R.aaQueue()[0].rows, rows);
    await wait(350); assert.ok(readies > 0, 'a redraw once the input is quiet');
    for (let i = 0; i < 300 && R.aaBusy(); i++) await wait(10);
    assert.ok(!R.aaBusy(), 'then it went on from where it stopped and finished');
    assert.strictEqual(R.drawSmoothViewport(ctx, [st], { scale: 10, ox: 0, oy: 0 }, r, { aaDist: 2 }), true, 'the AA picture is drawn');
    assert.strictEqual(drawn.length, 1);
    // another AA distance is another picture
    assert.strictEqual(R.drawSmoothViewport(ctx, [st], { scale: 10, ox: 0, oy: 0 }, r, { aaDist: 3 }), false);
    for (let i = 0; i < 300 && R.aaBusy(); i++) await wait(10);
  } finally { global.document = base; R.onReady = onReady; }
});

test('exports carry the smooth viewport AA at the export scale, worked out in slices', async () => {
  const R = SB.Render;
  const W = 12, Hh = 8, d = new Uint8ClampedArray(W * Hh * 4);
  for (let k = 0; k < W * Hh; k++) if (k % W > 5) { d[k * 4 + 2] = 180; d[k * 4 + 3] = 255; }
  const out = await R.aaRaster({ w: W, h: Hh, data: d }, 3, 1);
  assert.strictEqual(out.w, 36); assert.strictEqual(out.h, 24);
  assert.deepStrictEqual(Array.from(out.data), Array.from(global.SBRaster.aaUpscale({ w: W, h: Hh, data: d }, 3, 36, 24, 1)), 'the same picture as the view');
  assert.strictEqual(R.exportScale(1000, 800, 2), 2, 'default 2');
  assert.strictEqual(R.exportScale(1000, 800, 8), 8);
  assert.ok(R.exportScale(20000, 20000, 8) === 1, 'kept within the export size: a huge canvas goes out at 1');
  assert.strictEqual(SB.App.DEFAULTS.exportScale, 2);
});

test('pirlma: an intro paragraph and sample texts by field, each one request under the input limit', () => {
  const F = SB.Features;
  assert.ok(F.pirlmaIntro.length > 100 && Array.from(F.pirlmaIntro).length < 500);
  assert.deepStrictEqual(F.pirlmaSamples.map(x => x[0]), ['과학', '역사', '수학', '문학', '일상', '컴퓨터']);
  for (const [field, text] of F.pirlmaSamples) assert.ok(Array.from(text).length > 100 && Array.from(text).length < 499, field);
});

test('the temporary stroke layer is cleared over the whole screen, whatever transform the preview left (no afterimage)', async () => {
  const Tools = SB.Tools, base = global.document;
  // a 2D context that keeps its transform, as a browser's does, and records what each clearRect really covers
  const cleared = [];
  let m = [1, 0, 0, 1, 0, 0];
  const ctx = new Proxy({}, { get: (t, k) => k === 'setTransform' ? (...a) => { m = a; } : k === 'clearRect' ? (x, y, w, h) => cleared.push([x * m[0] + m[4], y * m[3] + m[5], w * m[0], h * m[3]]) : () => {} });
  const ov = { width: 1600, height: 1000, getContext: () => ctx };
  global.document = new Proxy(base, { get: (t, k) => k === 'getElementById' ? (id => id === 'ov' ? ov : t.getElementById(id)) : t[k] });
  try {
    m = [0.1, 0, 0, 0.1, 40, 12]; // what a preview of a large canvas leaves behind: zoomed out to a tenth
    Tools.clearPreview();
    assert.deepStrictEqual(cleared.pop(), [0, 0, 1600, 1000], 'the whole layer, in screen pixels');
  } finally { global.document = base; }
});

test('over the size limit a segObj is a cached segObj: on the server, committed with the canvas', async () => {
  const S = SB.S, App = SB.App, F = SB.Features, Net = SB.Net;
  const c = await Net.post('/canvases', { name: 'limited', w: 800, h: 600, segObj: { limit: 16 } });
  await App.refreshCanvases(); await App.openCanvas(c.id);
  // an upload over the limit
  const file = new File(['a file well over sixteen bytes'], 'clip.bin', { type: 'application/octet-stream' });
  const id = await F.placeCached(file, 'clip.bin', 'application/octet-stream', [40, 40]);
  assert.strictEqual(App.worldOf(id), 'main');
  // a segObj that grows past the limit when it is saved (witmed, plc) becomes a cached one from then on
  const small = await F.segObjSource('main', { t: 'o', mime: 'text/plain', name: 'a.txt', role: 'segobj', data: new TextEncoder().encode('short') });
  assert.strictEqual(small.role, 'segobj', 'within the limit: a segObj');
  const grown = await F.segObjSource('main', { t: 'o', mime: 'text/plain', name: 'a.txt', role: 'segobj', data: new TextEncoder().encode('now longer than sixteen bytes') });
  assert.strictEqual(grown.role, 'cached');
  assert.ok(await App.commit(true), 'committed');
  const st = app.store.canvases.get(S.cid).state(), src = app.store.sources.get(st.segs[id].src);
  assert.strictEqual(src.role, 'cached'); assert.strictEqual(src.name, 'clip.bin');
  const ref = JSON.parse(new TextDecoder().decode(src.data));
  assert.strictEqual((await Net.get(`/canvases/${ref.canvas}/cached`)).files.find(x => x.id === ref.id).name, 'clip.bin', 'the file on the server');
});

test('a cached segObj, once downloaded, loads as a virtual segObj (local only) with its path and linked app, kept as client data', async () => {
  const S = SB.S, App = SB.App, F = SB.Features, Net = SB.Net;
  const bytes = new TextEncoder().encode('hello local copy');
  const rec = await Net.api('POST', `/canvases/${S.cid}/cached?name=${encodeURIComponent('note.txt')}&mime=text%2Fplain`, bytes);
  const ref = { canvas: S.cid, id: rec.id };
  assert.strictEqual(F.vobjLocal(ref), null, 'not downloaded yet');
  // before the download: no virtual segObj, no path
  const t0 = SB.util.toast; SB.util.toast = () => {};
  try { assert.strictEqual(await F.vobjLoad(ref, 'note.txt', 'text/plain', [10, 10]), null); assert.strictEqual(await F.vobjSetPath(ref), null); } finally { SB.util.toast = t0; }
  // the download (this browser cannot choose a place: a plain download) records it
  const l = await F.vobjDownload(ref, 'note.txt', 'text/plain');
  assert.ok(l.downloaded && l.size === bytes.length && l.serverAt === rec.at);
  // loaded as a virtual segObj: a local virtual segment, never committed (the server refuses one)
  const vid = await F.vobjLoad(ref, 'note.txt', 'text/plain', [10, 10]);
  assert.strictEqual(App.worldOf(vid), 'virtual');
  assert.ok(!S.actions.some(a => String(a).includes(vid + '+NEW')), 'not among the changes to commit');
  const vsrc = SB.Render.sources.get(App.state('virtual').segs[vid].src);
  const rev = (await Net.get(`/canvases/${S.cid}`)).rev, ap = await Net.post(`/canvases/${S.cid}/approve`, { rev });
  await assert.rejects(Net.post(`/canvases/${S.cid}/commit`, { approval: ap.approval, actions: ['zz+NEW:1,1,96,96,' + global.SBCodec.encodeSource(vsrc)] }), e => e.code === 'vobj-local');
  // its path and linked app, given by the user
  const ask = SB.dialog.askText; SB.dialog.askText = async () => 'C:\\Users\\me\\Downloads\\note.txt';
  try { assert.strictEqual((await F.vobjSetPath(ref)).path, 'C:\\Users\\me\\Downloads\\note.txt'); } finally { SB.dialog.askText = ask; }
  SB.dialog.askText = async () => 'vscode://file/{path}';
  try { assert.strictEqual(await F.vobjSetApp(ref, 'note.txt'), 'vscode://file/{path}'); } finally { SB.dialog.askText = ask; }
  // the preview reads the copy on this device (the picked file), not the server's
  const file = new File(['hello local copy'], 'note.txt', { type: 'text/plain' });
  global.showOpenFilePicker = async () => [{ name: 'note.txt', getFile: async () => file }];
  try { const got = await F.vobjPickLocal(ref); assert.strictEqual(got, file); } finally { delete global.showOpenFilePicker; }
  assert.strictEqual(F.vobjLocal(ref).local, 'note.txt');
  // kept as client data (the data storage model): saved with the rest and read back
  const saved = App.collect();
  const kept = saved.vlocal[`${ref.canvas}/${ref.id}`];
  assert.strictEqual(kept.path, 'C:\\Users\\me\\Downloads\\note.txt'); assert.strictEqual(kept.appLink, 'vscode://file/{path}');
  S.vlocal = {}; App.apply(JSON.parse(JSON.stringify(saved)));
  assert.ok(F.vobjLocal(ref).downloaded, 'read back');
  // the linked app opens with the path in it
  const opened = []; const doc = global.document;
  global.document = new Proxy(doc, { get: (t, k) => k === 'body' ? { append: a => opened.push(a) } : t[k] });
  try { await F.vobjExternal(ref, 'note.txt'); } finally { global.document = doc; }
  assert.strictEqual(opened.length, 1, 'the app link was opened');
  assert.strictEqual(F.vobjAppUrl('vscode://file/{path}', 'C:\\Users\\me\\My Docs\\a#1.txt'), 'vscode://file/C:/Users/me/My%20Docs/a%231.txt');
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
