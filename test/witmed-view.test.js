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
  focus() { focused = this; focusCount++; this._focus = (this._focus || 0) + 1; },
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
  assert.strictEqual(focused, tf); assert.strictEqual(tf._focus, 1, 'focused when it came');
  for (let i = 0; i < 5; i++) for (const f of winListeners.resize) f(); // the keyboard opens: the window resizes, the screen renders
  assert.strictEqual(fields().length, 1); assert.strictEqual(fields()[0], tf, 'the same field');
  assert.strictEqual(tf._moves, 1, 'never moved again (a move would blur it)');
  assert.strictEqual(tf._focus, 1, 'not focused again');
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
  assert.strictEqual(focused, ime(), 'the focus goes back to the key code mode\'s IME area');
  SB.WitmedView.close();
});

const ime = () => wm().all().find(e => e.tagName === 'TEXTAREA' && e.className === 'ime');
const screenText = () => wm().children[1].textContent;
const keydown = e => { let prevented = false; const ev = Object.assign({ target: ime(), preventDefault() { prevented = true; }, stopPropagation() {} }, e); for (const f of winListeners.keydown) f(ev); return prevented; };

test('key code mode takes IME text: composing keys are left alone, the composition shows at the cursor, the finished text is typed', () => {
  SB.WitmedView.open({ text: 'alpha beta', name: 'a.txt', save: async () => ({}) });
  const area = ime(), m = SB.WitmedView.model();
  assert.ok(area); assert.strictEqual(focused, area, 'focused on open (not a touch screen)');
  m.key('w', {}); for (const f of winListeners.resize) f();
  assert.strictEqual(keydown({ key: 'Process', keyCode: 229 }), false, 'a key the IME takes is not stopped');
  assert.strictEqual(keydown({ key: 'ㅎ', keyCode: 229, isComposing: true }), false);
  assert.deepStrictEqual(m.win.lines, [''], 'and not run as a key');
  area.dispatch('compositionstart', {});
  area.dispatch('compositionupdate', { data: '하' });
  assert.ok(screenText().includes('<span class="imec">하</span>'), 'the composing text at the cursor');
  area.dispatch('compositionupdate', { data: '한' });
  area.dispatch('compositionend', { data: '한' });
  assert.deepStrictEqual(m.win.lines, ['한']); assert.ok(!screenText().includes('imec'));
  area.dispatch('compositionstart', {}); area.dispatch('compositionend', { data: '글' });
  assert.deepStrictEqual(m.win.lines, ['한글']);
  // a plain key still goes through the key code path
  assert.strictEqual(keydown({ key: '!', keyCode: 49 }), true);
  assert.deepStrictEqual(m.win.lines, ['한글!']);
  // a phone keyboard with no key codes: its text and its Enter / Backspace
  let p = false; area.dispatch('beforeinput', { inputType: 'insertText', data: '😀', preventDefault() { p = true; } });
  assert.ok(p); assert.deepStrictEqual(m.win.lines, ['한글!😀']);
  area.dispatch('beforeinput', { inputType: 'deleteContentBackward', preventDefault() {} });
  assert.deepStrictEqual(m.win.lines, ['한글!']);
  area.dispatch('beforeinput', { inputType: 'insertLineBreak', preventDefault() {} });
  assert.deepStrictEqual(m.win.lines, ['한글!', '']);
  SB.WitmedView.close();
});

test('the snippet menu shows as a box joined to the window: the list with the choice marked, then a snippet\'s text', async () => {
  const kvGet = SB.KV.get;
  SB.KV.get = async () => [{ name: 'greet', text: 'hello\nworld' }, { name: 'bye', text: 'so long' }];
  try {
    SB.WitmedView.open({ text: 'alpha', name: 'a.txt', save: async () => ({}) });
    const m = SB.WitmedView.model();
    m.key('w', {}); for (const ch of 'x') m.key(ch, {}); m.key('Enter', {}); for (const ch of m.win.esc) m.key(ch, {}); m.key('Enter', {});
    assert.strictEqual(m.win.state, 'standby');
    await m.key('D', {}); for (const f of winListeners.resize) f();
    const box = () => wm().all().find(e => e.className === 'smenu');
    const rows = () => box().children.map(c => c.textContent);
    assert.ok(box(), 'the menu box is drawn');
    assert.deepStrictEqual(rows(), ['스니펫 1/2', 'greet', 'bye']);
    assert.strictEqual(box().children[1].className, 'sel');
    m.key('j', {}); for (const f of winListeners.resize) f();
    assert.strictEqual(box().children[2].className, 'sel');
    m.key('Enter', {}); for (const f of winListeners.resize) f();
    assert.deepStrictEqual(rows(), ['스니펫: bye', 'so long', '아무 키: 목록으로']);
    m.key('x', {}); m.key('Escape', {}); for (const f of winListeners.resize) f();
    assert.ok(!box(), 'gone when the menu closes');
    SB.WitmedView.close();
  } finally { SB.KV.get = kvGet; }
});

test('with line wrapping on, the window\'s long line is drawn over as many rows as it needs', () => {
  SB.S.settings.witmedWrap = true;
  try {
    SB.WitmedView.open({ text: 'alpha', name: 'a.txt', save: async () => ({}) });
    const m = SB.WitmedView.model();
    assert.ok(m.wrap);
    m.key('w', {}); const TC = m.textCols();
    m.type('x'.repeat(TC + 5)); for (const f of winListeners.resize) f();
    const html = wm().children[1].textContent, rows = html.split('<div class="ln win">').slice(1).map(r => r.split('</div>')[0].replace(/<[^>]+>/g, '').trim());
    assert.strictEqual(rows[0], 'x'.repeat(TC)); assert.strictEqual(rows[1], 'x'.repeat(5), 'the rest on the next row, the cursor after it');
    SB.WitmedView.close();
  } finally { SB.S.settings.witmedWrap = false; }
});

test('witmed\'s own themes: t in navigation steps default -> 레트로-0 -> 레트로-10 -> elegant -> default, saved, with their colours', () => {
  const styles = {}; const style = { cssText: '', setProperty: (k, v) => { styles[k] = v; }, removeProperty: k => { delete styles[k]; } };
  wm().style = style;
  SB.S.settings.witmedTheme = 'default';
  SB.WitmedView.open({ text: 'alpha', name: 'a.js', save: async () => ({}) });
  wm().style = style; // open keeps the element; its style is this recorder
  const m = SB.WitmedView.model();
  const t = () => { keydown({ key: 't', keyCode: 84 }); };
  assert.ok(m.barKeys().some(k => k.label === 't : 테마 바꾸기'), 't is on the key button bar');
  assert.ok(String(wm().className).includes('wt-default'));
  t();
  assert.strictEqual(SB.S.settings.witmedTheme, 'retro0'); assert.ok(String(wm().className).includes('wt-retro0'));
  assert.strictEqual(styles['--wm-bg'], '#140b00'); assert.strictEqual(styles['--wm-fg'], '#ffb000'); assert.ok(styles['--tk-keyword']);
  assert.ok(m.msg.includes('레트로-0'));
  t(); assert.strictEqual(SB.S.settings.witmedTheme, 'retro10'); assert.strictEqual(styles['--wm-bg'], '#0000aa'); assert.strictEqual(styles['--wm-pop'], '#aaaaaa');
  t(); assert.strictEqual(SB.S.settings.witmedTheme, 'elegant'); assert.strictEqual(styles['--wm-bg'], '#e9e9ec');
  t(); assert.strictEqual(SB.S.settings.witmedTheme, 'default'); assert.ok(String(wm().className).includes('wt-default'));
  assert.ok(!('--wm-pop' in styles) && !('--wm-sel' in styles), 'the default look: what only the themes set is gone (sboard\'s theme or the plain look applies)');
  SB.WitmedView.close();
});

run(__filename);
