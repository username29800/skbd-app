'use strict';
// witmed's screen on a small DOM: the text field mode. The field is one element while it is wanted, so a render (as the
// phone keyboard's resize brings) neither moves nor refocuses it; on a phone a new field every render made the keyboard
// close and open again and again.
const { test, run, assert } = require('./_lib.js');
const { El, makeDocument } = require('./_minidom.js');
const vm = require('vm'), fs = require('fs'), path = require('path');

const SB = require('./_dom.js').setup('http://127.0.0.1:1');
SB.util.toast = () => {};
SB.App.save = () => {};
for (const f of ['shared/syntax.js', 'shared/witmed.js', 'client/witmed-view.js'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), { filename: f });

// what the view needs of a DOM beyond the small one
let focused = null, focusCount = 0;
Object.assign(El.prototype, {
  insertBefore(n, ref) { if (n.parent) n.remove(); n.parent = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, n); n._moves = (n._moves || 0) + 1; },
  focus() { focused = this; focusCount++; },
  getBoundingClientRect() { return { left: 0, top: 0, width: 320 * 9, height: 19 }; },
  scrollBy() {},
  querySelectorAll(sel) { const [tag, cls] = sel.split('.'); return this.all().filter(e => (!tag || e.tagName === tag.toUpperCase()) && (!cls || e.cls.has(cls) || String(e.className).split(' ').includes(cls))); },
  querySelector(sel) { return this.querySelectorAll(sel)[0] || (sel === '.measure' ? new El('span') : null); }, // the screen's html is text here
});
Object.defineProperty(El.prototype, 'clientWidth', { get() { return 800; } });
Object.defineProperty(El.prototype, 'clientHeight', { get() { return 600; } });
Object.defineProperty(El.prototype, 'offsetTop', { get() { return 0; } });
const doc = makeDocument(['witmed']);
Object.defineProperty(doc, 'activeElement', { get: () => focused });
global.document = doc;
const winListeners = {};
global.addEventListener = (k, f) => { (winListeners[k] = winListeners[k] || []).push(f); };
global.removeEventListener = (k, f) => { winListeners[k] = (winListeners[k] || []).filter(x => x !== f); };

const wm = () => doc.byId.witmed;
const fields = () => wm().all().filter(e => e.tagName === 'INPUT' && e.className === 'tf');
const button = text => wm().all().find(e => e.tagName === 'BUTTON' && e.textContent === text);

test('text field mode: one field that renders and the keyboard resize leave in place, focused once', () => {
  SB.WitmedView.open({ text: 'alpha beta', name: 'a.txt', save: async () => ({}) });
  SB.WitmedView.model().key('w', {}); // the active window wants text
  for (const f of winListeners.resize) f(); // a render
  assert.strictEqual(fields().length, 0, 'key code mode: no field');
  button('키 코드').click(); // text field mode on
  assert.strictEqual(fields().length, 1);
  const tf = fields()[0];
  assert.strictEqual(focused, tf); assert.strictEqual(focusCount, 1, 'focused when it came');
  for (let i = 0; i < 5; i++) for (const f of winListeners.resize) f(); // the keyboard opens: the window resizes, the screen renders
  assert.strictEqual(fields().length, 1); assert.strictEqual(fields()[0], tf, 'the same field');
  assert.strictEqual(tf._moves, 1, 'never moved again (a move would blur it)');
  assert.strictEqual(focusCount, 1, 'not focused again');
  // typing a line through the field: Enter types it and breaks the line; the field stays
  tf.value = 'gamma'; let prevented = false;
  tf.dispatch('keydown', { key: 'Enter', preventDefault() { prevented = true; } });
  assert.ok(prevented); assert.strictEqual(tf.value, '');
  assert.deepStrictEqual(SB.WitmedView.model().win.lines, ['gamma', '']);
  assert.strictEqual(fields()[0], tf);
  // a tap on the button bar while the field has the focus keeps it there
  const bar = wm().children[0]; let kept = false;
  bar.dispatch('mousedown', { preventDefault() { kept = true; } });
  assert.ok(kept);
  // text field mode off: the field goes
  button('텍스트 필드').click();
  assert.strictEqual(fields().length, 0);
  SB.WitmedView.close();
});

run(__filename);
