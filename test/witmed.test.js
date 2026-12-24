'use strict';
// witmed's model (DOM-free): keyword completion in the active window.
const { test, run, assert } = require('./_lib.js');
const W = require('../shared/witmed.js');

const open = text => { const m = new W.Model(text, { history: [] }); m.key('w', {}); assert.strictEqual(m.win.state, 'active'); return m; };
const type = (m, s) => { for (const ch of s) m.key(ch, {}); };
const line = m => m.win.lines[m.win.r];

test('completion: Enter goes into the list, e / p and f / k move, l types the chosen word', () => {
  const m = open('alphabet alphabet alpha beta');
  type(m, 'al');
  const ac = m.suggest();
  assert.deepStrictEqual(ac.items, ['alphabet', 'alpha'], 'document words around the cursor, most frequent first');
  assert.strictEqual(ac.i, -1, 'shown, nothing chosen yet');
  m.key('Enter', {});
  assert.strictEqual(m.win.lines.length, 1, 'Enter with suggestions does not break the line');
  assert.ok(m.suggest().inList); assert.strictEqual(m.suggest().i, 0);
  m.key('f', {}); assert.strictEqual(m.suggest().i, 1);
  m.key('f', {}); assert.strictEqual(m.suggest().i, 0, 'f wraps');
  m.key('e', {}); assert.strictEqual(m.suggest().i, 1, 'e wraps back');
  m.key('k', {}); assert.strictEqual(m.suggest().i, 0, 'k is next too'); m.key('p', {}); assert.strictEqual(m.suggest().i, 1, 'p is previous too');
  m.key('l', {});
  assert.strictEqual(line(m), 'alpha'); assert.strictEqual(m.suggest(), null, 'typed: the list goes until the text changes');
  assert.deepStrictEqual(m.history, ['alpha'], 'the typed word joins the keyword history');
});

test('completion: Backspace leaves the list, Enter in the list leaves it and breaks the line', () => {
  const m = open('alphabet');
  type(m, 'al'); m.key('Enter', {});
  m.key('Backspace', {});
  assert.strictEqual(line(m), 'al', 'Backspace in the list deletes nothing');
  assert.ok(!m.suggest().inList, 'out of the list'); assert.strictEqual(m.suggest().i, -1);
  m.key('Enter', {}); assert.ok(m.suggest().inList, 'Enter goes in again');
  m.key('Enter', {});
  assert.deepStrictEqual(m.win.lines, ['al', ''], 'Enter in the list: out, and a new line');
  type(m, 'al'); m.key('Enter', {}); m.key('x', {});
  assert.strictEqual(line(m), 'alx', 'another key leaves the list and types itself');
});

test('completion: Shift+Enter and Mod+Enter break the line past the completion; Tab indents', () => {
  for (const mods of [{ shift: true }, { ctrl: true }, { alt: true }, { meta: true }]) {
    const m = open('alphabet');
    type(m, 'al'); assert.ok(m.suggest());
    m.key('Enter', mods);
    assert.deepStrictEqual(m.win.lines, ['al', ''], JSON.stringify(mods));
  }
  const m = open('alphabet');
  type(m, 'al'); m.key('Tab', {});
  assert.strictEqual(line(m), 'al  ', 'Tab no longer walks the list');
});

test('completion: the key button bar follows the list', () => {
  const m = open('alphabet');
  const labels = () => m.barKeys().map(k => k.label || k.action);
  type(m, 'zz');
  assert.ok(labels().includes('Enter : 줄바꿈') && labels().includes('Shift+Enter : 줄바꿈') && labels().includes('Ctrl+Enter : 줄바꿈'));
  m.key('Backspace', {}); m.key('Backspace', {}); type(m, 'al');
  assert.ok(labels().includes('Enter : 자동완성 목록'), 'with suggestions Enter reads as going into the list');
  assert.ok(labels().includes('Esc : 목록 숨기기'));
  m.key('Enter', {});
  assert.deepStrictEqual(labels().slice(0, 8), ['e : 이전 항목', 'p : 이전 항목', 'f : 다음 항목', 'k : 다음 항목', 'l : 고른 단어 입력', 'Backspace : 목록 나가기', 'Enter : 목록 나가며 줄바꿈', 'Esc : 목록 숨기기']);
  const l = m.barKeys().find(k => k.key === 'l'); m.key(l.key, l.mods || {});
  assert.strictEqual(line(m), 'alphabet');
});

test('the key button bar: every state shows its keys as "key : what it does", and every one of them is taken', () => {
  const states = {
    nav: () => new W.Model('one\ntwo', { history: [], host: { help() {} } }),
    del: () => { const m = new W.Model('one\ntwo', { history: [] }); m.key('d', {}); return m; },
    dup: () => { const m = new W.Model('one\ntwo', { history: [] }); m.key('m', {}); return m; },
    active: () => { const m = open('one two'); type(m, 'x'); return m; },
    activeAtEscape: () => { const m = open('one'); type(m, m.win.esc); return m; },
    list: () => { const m = open('alpha alpha'); type(m, 'al'); m.key('Enter', {}); return m; },
    standby: () => { const m = open('one'); type(m, 'x'); m.key('Enter', {}); type(m, m.win.esc); m.key('Enter', {}); assert.strictEqual(m.win.state, 'standby'); return m; },
    search: () => { const m = open('one one'); type(m, 'one'); m.key('Enter', {}); type(m, m.win.esc); m.key('Enter', {}); m.key('f', {}); assert.ok(m.win.hidden); return m; },
    prompt: () => { const m = new W.Model('one', { history: [] }); m.key('r', {}); m.key('j', {}); m.key('r', {}); assert.ok(m.prompt); return m; },
  };
  for (const [name, make] of Object.entries(states)) {
    const keys = make().barKeys().filter(k => !k.action);
    assert.ok(keys.length > 3, name);
    for (const k of keys) {
      assert.match(k.label, /^\S+ : \S.*$/, name + ': ' + k.label);
      const r = make().key(k.key, k.mods || {});
      assert.ok(r, name + ': ' + k.label + ' is taken');
    }
  }
  assert.ok(states.activeAtEscape().barKeys().some(k => k.label === 'Enter : 대기 상태로'));
  assert.ok(!states.nav().barKeys().some(k => k.key === 't'), 'no theme key without a theme to switch');
});

test('navigation r: the repeat count prompt starts empty; the number typed repeats the last move', async () => {
  const m = new W.Model('a\nb\nc\nd\ne', { history: [] });
  m.key('j', {});
  const done = m.key('r', {});
  assert.strictEqual(m.prompt.label, '반복 횟수'); assert.strictEqual(m.prompt.value, '', 'nothing typed in for you');
  m.key('3', {}); m.key('Enter', {}); await done;
  assert.strictEqual(m.cur.l, 4);
  const again = m.key('r', {}); assert.strictEqual(m.prompt.value, ''); m.key('Enter', {}); await again;
  assert.strictEqual(m.cur.l, 4, 'Enter on the empty prompt moves nothing');
});

test('line wrapping (e in navigation) holds in the window too: its lines wrap at the document\'s width', () => {
  const m = new W.Model('a', { history: [], wrap: true });
  m.view.cols = m.view.gutter + 10;
  m.key('w', {}); type(m, 'abcdefghijklmnopqrstuvwxy');
  let v = m.winVisualRows();
  assert.deepStrictEqual(v.rows.map(r => [r.k, r.start, r.end]), [[0, 0, 10], [0, 10, 20], [0, 20, 25]]);
  assert.strictEqual(v.cur, 2, 'the cursor at the end: the last row');
  m.key('Home', {}); assert.strictEqual(m.winVisualRows().cur, 0);
  for (let i = 0; i < 10; i++) m.key('ArrowRight', {});
  assert.strictEqual(m.winVisualRows().cur, 1, 'at a break the cursor is on the next row');
  m.key('End', {}); m.key('Enter', {}); type(m, '가나다라마바'); // wide characters: two cells each
  v = m.winVisualRows();
  assert.deepStrictEqual(v.rows.slice(3).map(r => [r.k, r.start, r.end]), [[1, 0, 5], [1, 5, 6]]);
  assert.strictEqual(v.cur, 4);
  m.toggleWrap(); // off: one row a line, as before
  assert.deepStrictEqual(m.winVisualRows().rows.map(r => r.k), [0, 1]);
  assert.strictEqual(m.mode, 'window', 'still in the window');
});

test('witmed\'s prompts start empty, but the file name of S, which the spec fills with the opened file\'s', async () => {
  const saved = [];
  const m = new W.Model('one\ntwo', { history: [], name: 'a', ext: 'txt', eid: 'seg', host: { commit: async text => { saved.push(text); return { version: 2 }; }, here: () => '/docs', folders: async () => ['/docs'] } });
  // navigation r
  m.key('j', {}); let p = m.key('r', {}); assert.strictEqual(m.prompt.value, ''); m.key('Escape', {}); await p;
  // standby: b (K), c (size and pattern), Shift+S (file name, then a new name's folder)
  m.key('w', {}); type(m, 'x'); m.key('Enter', {}); type(m, m.win.esc); m.key('Enter', {}); assert.strictEqual(m.win.state, 'standby');
  p = m.key('b', {}); assert.strictEqual(m.prompt.value, ''); m.key('Escape', {}); await p;
  p = m.key('c', {}); assert.strictEqual(m.prompt.value, ''); assert.ok(!m.prompt.label.includes('지금'), 'no value shown'); m.key('Escape', {}); await p;
  m.key('i', {}); // the window's text into the document, so there is a change to save
  m.key('w', {}); type(m, m.win.esc); m.key('Enter', {});
  p = m.key('S', {}); assert.strictEqual(m.prompt.value, 'a.txt', 'the spec\'s default: the opened file\'s name');
  m.key('Enter', {}); await p; assert.strictEqual(saved.length, 1, 'Enter saves the same file');
  p = m.key('S', {}); for (let i = 0; i < 5; i++) m.key('Backspace', {}); type(m, 'b.txt'); m.key('Enter', {});
  await new Promise(r => setTimeout(r, 0));
  assert.strictEqual(m.prompt.value, '', 'the folder prompt starts empty'); assert.ok(!m.prompt.label.includes('/docs'));
  m.key('Escape', {}); await p;
});

test('duplicate mode: r / b in its window read the selected range into the window, line by line in line order', async () => {
  const toStandby = m => { type(m, m.win.esc); m.key('Enter', {}); assert.strictEqual(m.win.state, 'standby'); };
  // r: the range's lines, whole, one window line each, in line order (src below dst too)
  let m = new W.Model('zero\none\ntwo\nthree\nfour', { history: [] });
  m.key('m', {}); m.key('j', {}); m.key('j', {}); m.key('j', {}); m.key('s', {}); m.key('k', {}); m.key('k', {}); m.key('d', {}); // src line 3, dst line 1
  m.key('w', {}); toStandby(m);
  m.key('r', {});
  assert.deepStrictEqual(m.win.lines, ['one', 'two', 'three']);
  assert.deepStrictEqual(m.lines, ['zero', '', '', '', 'four'], 'taken out of the document, as r takes');
  assert.strictEqual(m.mode, 'window'); assert.ok(m.dup, 'still a window of duplicate mode');
  // b: K characters from each line's start of the range
  m = new W.Model('alpha\nbeta\ngamma\ndelta', { history: [] });
  m.key('m', {}); m.key('j', {}); m.key('s', {}); m.key('j', {}); m.key('d', {}); // lines 1-2
  m.key('w', {}); type(m, 'X'); m.key('Enter', {}); toStandby(m);
  const p = m.key('b', {}); assert.strictEqual(m.prompt.value, ''); type(m, '3'); m.key('Enter', {}); await p;
  assert.deepStrictEqual(m.win.lines, ['X', 'bet', 'gam'], 'after the window\'s text, a line for each document line');
  assert.deepStrictEqual(m.lines, ['alpha', 'a', 'ma', 'delta']);
  // no range: the lines of the cursor markers, in line order
  m = new W.Model('a1\nb2\nc3', { history: [] });
  m.key('m', {}); m.key('j', {}); m.key('j', {}); m.key('r', {}); m.key('k', {}); m.key('k', {}); m.key('r', {}); // markers on lines 2 and 0
  m.key('w', {}); toStandby(m); m.key('r', {});
  assert.deepStrictEqual(m.win.lines, ['a1', 'c3']);
});

run(__filename);
