'use strict';
// witmed's model (DOM-free): keyword completion in the active window.
const { test, run, assert } = require('./_lib.js');
const W = require('../shared/witmed.js');

const open = text => { const m = new W.Model(text, { history: [] }); m.key('w', {}); assert.strictEqual(m.win.state, 'active'); return m; };
const type = (m, s) => { for (const ch of s) m.key(ch, {}); };
const line = m => m.win.lines[m.win.r];

test('completion: Enter goes into the list, e / f move, d types the chosen word', () => {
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
  m.key('d', {});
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
  const labels = () => m.barKeys(false).map(k => k.label || k.action);
  type(m, 'zz');
  assert.ok(labels().includes('⏎') && labels().includes('Shift+⏎') && labels().includes('Mod+⏎'));
  m.key('Backspace', {}); m.key('Backspace', {}); type(m, 'al');
  assert.ok(labels().includes('⏎ 목록'), 'with suggestions Enter reads as going into the list');
  m.key('Enter', {});
  assert.deepStrictEqual(labels(), ['e 이전', 'f 다음', 'd 입력', '⌫ 나가기', '⏎ 줄바꿈', 'Esc']);
  const d = m.barKeys(false).find(k => k.key === 'd'); m.key(d.key, d.mods || {});
  assert.strictEqual(line(m), 'alphabet');
});

run(__filename);
