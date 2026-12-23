'use strict';
// Every menu of the point-and-flip tree builds, has unique ids and stays within its own rules.
const { test, run, assert } = require('./_lib.js');
const fs = require('fs'), path = require('path'), vm = require('vm');

test('the menu tree builds for root and for an instance (session mode on / off)', () => {
  const SB = require('./_dom.js').setup('http://127.0.0.1:1');
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'client', 'menu.js'), 'utf8'), { filename: 'menu.js' });
  const H = global.SBHistory;
  SB.S.doc = new H.Canvas({ id: 'c1', w: 800, h: 600 }, SB.Render.sources); SB.S.vdoc = new H.Canvas({ id: 'v' }, SB.Render.sources); SB.S.cid = 'c1';
  for (const [inst, session, kind, segObj] of [['root', false, 'canvas', null], ['root', true, 'advas', { limit: 0 }], ['mango1234', true, 'canvas', null]]) {
    SB.Net.inst = inst;
    SB.S.info = { session, autoFlip: true, caps: ['sync/read', 'sync/write', 'sys/segment', 'sys/canvas', 'sys/destructive'], instance: { id: inst, name: inst, variant: 'integrated', caps: ['sync/read', 'sys/destructive'], password: false } };
    SB.S.canvases = [{ id: 'c1', name: 'one', kind, segObj, w: 800, h: 600 }];
    let n = 0;
    const walk = node => {
      n++;
      assert.ok(node.id && node.label != null && node.kind, 'node shape ' + JSON.stringify(node.id));
      if (node.kind === 'param') { assert.ok(node.param.get() !== undefined || node.param.type === 'text', node.id); node.value(); }
      if (node.kind === 'change') assert.ok(typeof node.run === 'function', node.id);
      if (node.kind !== 'sub') return;
      const items = (typeof node.items === 'function' ? node.items() : node.items).filter(x => !x.when || x.when());
      const ids = items.map(x => x.id);
      assert.strictEqual(new Set(ids).size, ids.length, 'unique ids in ' + node.id + ': ' + ids.join(' '));
      items.forEach(walk);
    };
    walk(SB.UI.tree());
    assert.ok(n > 120, 'a full tree (' + n + ' nodes)');
  }
});

test('segObj previews: images and documents previewed, XML (and markup like it) download-only', () => {
  const k = global.SB.Features.previewKind;
  assert.strictEqual(k('image/png', 'a.png'), 'image');
  assert.strictEqual(k('application/pdf', 'a.pdf'), 'pdf');
  assert.strictEqual(k('text/plain', 'a.txt'), 'text');
  assert.strictEqual(k('text/markdown', 'a.md'), 'markdown');
  for (const [m, n] of [['text/xml', 'a.xml'], ['application/xml', 'b.xml'], ['text/html', 'c.html'], ['image/svg+xml', 'd.svg'], ['text/plain', 'e.xml'], ['application/octet-stream', 'f.xhtml']]) assert.strictEqual(k(m, n), 'xml', m + ' ' + n);
  assert.strictEqual(k('audio/mpeg', 'a.mp3'), 'audio'); assert.strictEqual(k('application/zip', 'a.zip'), 'none');
});

/* what the DOM's own replaceChildren()/append() do with their arguments: a node stays a node, anything else (an array,
   null, a number) becomes text through String(). The fakes below behave the same, so a stringified child shows up. */
const asDom = c => c.map(x => x && typeof x === 'object' && 'tag' in x ? x : String(x));
const stray = kids => kids.filter(k => typeof k === 'string' && (/\[object /.test(k) || k === 'null' || k === 'undefined' || k === 'false'));

test('the menu has a vertical navigation bar: home, back and the top-level groups', () => {
  const SB = global.SB;
  const made = [];
  const realH = SB.util.h;
  const fake = (tag, attrs, ...kids) => { const n = { tag, attrs: attrs || {}, kids: kids.flat().filter(x => x != null && x !== false), append() {}, addEventListener() {}, replaceChildren(...c) { this.kids = asDom(c); } }; made.push(n); return n; };
  SB.util.h = fake;
  try {
    const src = fs.readFileSync(path.join(__dirname, '..', 'client', 'menu.js'), 'utf8');
    vm.runInThisContext(src, { filename: 'menu.js' }); // menu.js again, with the recording h
    const box = { id: 'side', classList: { contains: () => false }, replaceChildren(...c) { this.kids = asDom(c); } };
    global.document = new Proxy(global.document, { get: (t, key) => key === 'getElementById' ? (id => id === 'side' ? box : id === 'leftbar' ? null : t.getElementById(id)) : t[key] });
    SB.S.settings.variant = 'dedicated';
    SB.UI.refresh();
    const nav = made.find(n => n.attrs.class === 'menunav');
    assert.ok(nav, 'nav bar made');
    const labels = made.filter(n => n.attrs.class && /^nav/.test(n.attrs.class) && n.tag === 'button').map(n => n.kids[1].kids[0]);
    assert.deepStrictEqual(labels.slice(0, 2), ['처음', '뒤로']);
    for (const g of ['그리기', '그림 도구', '뷰포트', '교환', '계산', '설정']) assert.ok(labels.includes(g), g);
  } finally { SB.util.h = realH; }
});

test('screen-edge bars: left menu buttons (top-level groups), bottom tool bar (advas brush only on advas canvases)', () => {
  const SB = global.SB;
  const made = [], realH = SB.util.h;
  SB.util.h = (tag, attrs, ...kids) => { const n = { tag, attrs: attrs || {}, kids: kids.flat().filter(x => x != null && x !== false), append() {}, addEventListener() {}, replaceChildren(...c) { this.kids = asDom(c); } }; made.push(n); return n; };
  const boxes = {};
  for (const id of ['leftbar', 'toolbar', 'quiver', 'side', 'menuPop', 'main']) boxes[id] = { id, kids: [], classList: { contains: () => false, toggle() {}, add() {}, remove() {} }, append() {}, replaceChildren(...c) { this.kids = asDom(c); } };
  const base = global.document;
  global.document = new Proxy(base, { get: (t, key) => key === 'getElementById' ? (id => boxes[id] || t.getElementById(id)) : t[key] });
  try {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'client', 'menu.js'), 'utf8'), { filename: 'menu.js' });
    const label = b => b.kids[1].kids[0];
    SB.S.settings.variant = 'integrated';
    SB.S.canvases = [{ id: 'c1', name: 'one', kind: 'canvas', w: 800, h: 600 }];
    SB.UI.bars();
    assert.deepStrictEqual(stray(boxes.leftbar.kids), [], 'left bar children are elements, not text');
    assert.deepStrictEqual(stray(boxes.toolbar.kids), [], 'tool bar children are elements, not text');
    const left = boxes.leftbar.kids.filter(b => b.tag === 'button').map(label);
    assert.deepStrictEqual(left.slice(0, 2), ['메뉴 홈', '뒤로']);
    for (const g of ['그리기', '그림 도구', '캔버스 / 세그먼트', '뷰포트', '교환', '계산', '설정']) assert.ok(left.includes(g), g);
    const row = () => boxes.toolbar.kids[0].kids;
    assert.deepStrictEqual(row().map(label), ['그리기', '지우개', 'segObj 열기', '가상 세그먼트', '펼치기']);
    assert.strictEqual(boxes.toolbar.kids.length, 1, 'folded: the bar alone');
    SB.S.canvases = [{ id: 'c1', name: 'one', kind: 'advas', w: 800, h: 600 }];
    SB.UI.bars();
    assert.deepStrictEqual(stray(boxes.toolbar.kids), []);
    assert.deepStrictEqual(row().map(label), ['그리기', '지우개', 'advas 브러시', 'segObj 열기', '가상 세그먼트', '펼치기']);
    // 펼치기: a 6 x 2 grid under the bar
    row()[5].attrs.onclick({ stopPropagation() {} });
    assert.strictEqual(SB.S.settings.barOpen, true); assert.strictEqual(label(row()[5]), '접기');
    const grid = boxes.toolbar.kids[1];
    assert.strictEqual(grid.attrs.class, 'tbx'); assert.strictEqual(grid.kids.length, 12, '6 columns, 2 rows');
    const cell = n => n.tag === 'label' ? n.kids[0].kids[0] : label(n);
    assert.deepStrictEqual(grid.kids.map(cell), ['unselect', '위치', '왼쪽', '오른쪽', '위', '아래', '지우개 14', '지우개 14', 'STEP · 지우개', '펜 3', '펜 3', 'STEP · 펜']);
    // the radius buttons and the STEP fields
    SB.UI.radiusStep('erase', 1); assert.strictEqual(SB.S.settings.eraser.rOut, 15);
    assert.ok(SB.UI.stepInput('erase', '4')); SB.UI.radiusStep('erase', -1); assert.strictEqual(SB.S.settings.eraser.rOut, 11);
    assert.ok(!SB.UI.stepInput('erase', 'a'), 'the eraser step takes a number only'); assert.ok(!SB.UI.stepInput('pen', '-2')); assert.ok(!SB.UI.stepInput('pen', '0'));
    assert.ok(SB.UI.stepInput('pen', '0.5')); SB.UI.radiusStep('pen', 1); assert.strictEqual(SB.S.settings.brush.rOut, 3.5);
    for (let i = 0; i < 20; i++) SB.UI.radiusStep('pen', -1);
    assert.strictEqual(SB.S.settings.brush.rOut, 0.5, 'never under 0.5');
    SB.S.settings.advas.r = 6;
    assert.ok(SB.UI.stepInput('pen', 'a')); SB.UI.radiusStep('pen', 1); assert.strictEqual(SB.S.settings.advas.r, 6.5, 'a: the advas brush radius');
    assert.deepStrictEqual(boxes.toolbar.kids[1].kids.map(cell).slice(9), ['advas 6.5', 'advas 6.5', 'STEP · advas']);
    assert.ok(SB.UI.stepInput('pen', 'P')); assert.strictEqual(SB.S.settings.barSteps.target, 'p');
    // set segment position and auto viewport scroll
    const calls = []; const realAuto = SB.Features.autovp, realMove = SB.Features.segMove;
    SB.Features.autovp = (...a) => calls.push(a); SB.Features.segMove = async () => calls.push('move');
    try { boxes.toolbar.kids[1].kids[3].attrs.onclick({ stopPropagation() {} }); boxes.toolbar.kids[1].kids[1].attrs.onclick({ stopPropagation() {} }); }
    finally { SB.Features.autovp = realAuto; SB.Features.segMove = realMove; }
    assert.deepStrictEqual(calls, [['scroll', 1, 0], 'move']);
    // the select / unselect cycle: select -> select add -> unselect (back to the tool before) -> select
    SB.S.tool = 'erase'; SB.UI.bars();
    const cyc = () => { boxes.toolbar.kids[1].kids[0].attrs.onclick({ stopPropagation() {} }); return [SB.S.tool, cell(boxes.toolbar.kids[1].kids[0])]; };
    SB.S.sel = ['x']; SB.S.selWorld = 'main'; SB.S.premerge = { main: {}, virtual: {} };
    assert.deepStrictEqual(cyc(), ['select', 'select']);
    assert.deepStrictEqual(cyc(), ['selectAdd', 'select add']);
    assert.deepStrictEqual(cyc(), ['erase', 'unselect']); assert.deepStrictEqual(SB.S.sel, [], 'unselected');
    assert.deepStrictEqual(cyc(), ['select', 'select']);
    SB.S.settings.barOpen = false; SB.UI.bars();
    SB.S.settings.variant = 'dedicated'; // the menu is the side screen: no menu toggle on the bar
    SB.UI.bars();
    assert.deepStrictEqual(stray(boxes.leftbar.kids), []);
    assert.deepStrictEqual(boxes.leftbar.kids.filter(b => b.tag === 'button').map(label).slice(0, 2), ['메뉴 홈', '뒤로'], 'the side screen too: home and back');
    assert.strictEqual(boxes.leftbar.kids.filter(b => b.tag === 'button').length, 9, 'home, back, then one button per top-level group');
  } finally { SB.util.h = realH; global.document = base; }
});

test('the left bar has a back button: back to the previous menu, off at the top; the groups stay the top-level ones', () => {
  const SB = global.SB;
  const made = [], realH = SB.util.h;
  SB.util.h = (tag, attrs, ...kids) => { const n = { tag, attrs: attrs || {}, kids: kids.flat().filter(x => x != null && x !== false), append() {}, addEventListener() {}, replaceChildren(...c) { this.kids = asDom(c); } }; made.push(n); return n; };
  const boxes = {};
  for (const id of ['leftbar', 'toolbar', 'quiver', 'side', 'menuPop', 'main', 'title', 'dirty']) boxes[id] = { id, kids: [], classList: { contains: () => false, toggle() {}, add() {}, remove() {} }, append() {}, replaceChildren(...c) { this.kids = asDom(c); } };
  const base = global.document;
  global.document = new Proxy(base, { get: (t, key) => key === 'getElementById' ? (id => boxes[id] || t.getElementById(id)) : t[key] });
  try {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'client', 'menu.js'), 'utf8'), { filename: 'menu.js' });
    const UI = SB.UI, label = b => b.kids[1].kids[0];
    const backBtn = () => boxes.leftbar.kids.find(b => b.tag === 'button' && label(b) === '뒤로');
    const groups = () => boxes.leftbar.kids.filter(b => b.tag === 'button' && !['메뉴 홈', '뒤로'].includes(label(b))).map(label);
    SB.S.settings.variant = 'integrated'; SB.S.canvases = [{ id: 'c1', name: 'one', kind: 'canvas', w: 800, h: 600 }];
    UI.reset(); UI.bars();
    assert.deepStrictEqual(boxes.leftbar.kids.filter(b => b.tag === 'button').slice(0, 2).map(label), ['메뉴 홈', '뒤로']);
    assert.ok(backBtn().attrs.disabled, 'nothing to go back to at the top menu');
    const top = groups();
    UI.openGroup('m-draw'); UI.bars();
    assert.ok(made.some(n => n.attrs.class === 'menuwrap'), 'the menu panel was drawn');
    assert.ok(!made.some(n => n.attrs.class === 'menunav'), 'the panel beside the left bar has no second navigation bar');
    assert.ok(!backBtn().attrs.disabled, 'inside a group: back is on');
    assert.deepStrictEqual(groups(), top, 'inside a group the bar still shows the top-level groups');
    UI.openAt({ id: 'm-brush', kind: 'sub' }); // two levels down (그리기 › 브러시 설정)
    UI.bars(); assert.deepStrictEqual(groups(), top);
    UI.back(); UI.bars(); assert.ok(!backBtn().attrs.disabled, 'back to 그리기');
    UI.back(); UI.bars(); assert.ok(backBtn().attrs.disabled, 'back to the top menu');
    UI.back(); UI.bars(); assert.ok(backBtn().attrs.disabled, 'stays at the top');
  } finally { SB.util.h = realH; global.document = base; }
});

test('the menu is a list of wide entries; a group is a dropdown whose entries come right under its anchor', () => {
  const SB = global.SB, base = global.document;
  const { makeDocument } = require('./_minidom.js');
  const doc = makeDocument(['menuPop', 'side', 'leftbar', 'toolbar', 'quiver', 'title', 'dirty', 'bMenu', 'main']);
  global.document = doc;
  try {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'client', 'menu.js'), 'utf8'), { filename: 'menu.js' });
    const UI = SB.UI;
    SB.S.settings.variant = 'integrated'; SB.Net.inst = 'root';
    SB.S.canvases = [{ id: 'c1', name: 'one', kind: 'canvas', w: 800, h: 600 }];
    UI.reset(); UI.openGroup('m-draw'); // the left bar's 그리기: the panel opens on that group
    const panel = doc.byId.menuPop, all = () => panel.all();
    const entries = () => all().filter(e => /(^| )entry( |$)/.test(e.className));
    const labelOf = e => e.all().find(x => x.className === 'lb').textContent;
    assert.ok(entries().length > 3, 'entries');
    assert.ok(!all().some(e => /tile|grid/.test(e.className)), 'no tiles or grid any more');
    assert.strictEqual(all().filter(e => /^scroll/.test(e.className)).length, 2, 'a scroll margin above and below the list');
    const before = entries().map(labelOf);
    const anchor = entries().find(e => labelOf(e) === '브러시 설정');
    assert.ok(/anchor/.test(anchor.className) && anchor.textContent.includes('▸'), 'a folded dropdown anchor');
    anchor.dispatch('click', {});
    const after = entries().map(labelOf), at = after.indexOf('브러시 설정');
    assert.strictEqual(after[at + 1], '펜 외부 반지름', 'its entries come right under the anchor');
    assert.ok(after.length > before.length && after.slice(at + 1).join() !== before.slice(at + 1).join());
    assert.deepStrictEqual(after.slice(0, at + 1), before.slice(0, at + 1), 'what is above stays');
    assert.ok(entries().find(e => labelOf(e) === '브러시 설정').textContent.includes('▾'));
    const inner = entries().find(e => labelOf(e) === '펜 외부 반지름');
    assert.ok(/margin-left/.test(inner.style.cssText || ''), 'indented one step');
    // back folds the dropdown opened last, then goes up to home
    assert.ok(UI.canBack()); UI.back();
    assert.deepStrictEqual(entries().map(labelOf), before, 'folded again');
    assert.ok(UI.canBack()); UI.back();
    assert.ok(!UI.canBack(), 'home');
    // a change entry still asks for the second press (enlarged)
    UI.openAt({ id: 'm-canvas', kind: 'sub' });
    const ch = UI.entries().find(e => e.kind === 'change'); assert.ok(ch, 'a change entry somewhere: ' + UI.entries().map(e => e.id).join(' '));
    entries().find(e => /act/.test(e.className)).dispatch('click', {});
    assert.ok(all().some(e => /zoom/.test(e.className)), 'enlarged confirmation');
  } finally { global.document = base; }
});

test('the built pad is one self-contained html file', () => {
  const html = require('../build.js').build();
  assert.ok(!/<script[^>]+src=/.test(html), 'no external scripts');
  assert.ok(!/<link[^>]+href=/.test(html), 'no external styles');
  for (const name of ['SBHistory', 'SBWitmed', 'SBShapes', 'SBCalc', 'gas2']) assert.ok(html.includes(name), name);
});

run(__filename);
