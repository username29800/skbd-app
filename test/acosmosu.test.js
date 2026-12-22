'use strict';
// acosmosu: the advas selector. Its plain parts (colour maths, the wheel, presets, the circle's value) and its parts on
// a small DOM (the kind wheel, the radius sections, the colour ways and presets, the scratch combination).
const { test, run, assert } = require('./_lib.js');
const { makeDocument } = require('./_minidom.js');

const SB = require('./_dom.js').setup('http://127.0.0.1:1');
const A = SB.Acosmosu;
const adv = () => SB.S.settings.advas;
const toasts = [];
SB.util.toast = m => toasts.push(m);
SB.App.render = () => {};
global.document = makeDocument([]);
const els = (root, tag) => root.all().filter(e => !tag || e.tagName === tag.toUpperCase());
const button = (root, text) => els(root, 'button').find(b => b.textContent === text || b.attrs.title === text);

test('plain parts: colours, the wheel, presets (at most 64), the scratch list, the circle value, f(r)', () => {
  assert.strictEqual(A.norm('#ABC'), '#aabbcc'); assert.strictEqual(A.norm('1971c2'), '#1971c2'); assert.strictEqual(A.norm('red'), null);
  for (const c of ['#e03131', '#1971c2', '#2f9e44', '#000000', '#ffffff', '#7048e8']) assert.strictEqual(A.rgb2hex(A.hsv2rgb(...A.rgb2hsv(A.hex2rgb(c)))), c, c);
  assert.deepStrictEqual(A.hsv2rgb(120, 1, 1), [0, 255, 0]);
  // sectors run clockwise from the top; the hole and the outside are no sector
  assert.strictEqual(A.sectorAt(100, 20, 100, 100, 40, 110, 6), 0);
  assert.strictEqual(A.sectorAt(180, 100, 100, 100, 40, 110, 6), 1);
  assert.strictEqual(A.sectorAt(100, 180, 100, 100, 40, 110, 6), 3);
  assert.strictEqual(A.sectorAt(100, 100, 100, 100, 40, 110, 6), -1); assert.strictEqual(A.sectorAt(0, 0, 100, 100, 40, 110, 6), -1);
  assert.deepStrictEqual(A.discAt(200, 100, 100, 100, 100), [0, 1]); assert.strictEqual(A.discAt(100, 100, 100, 100, 100)[1], 0);
  let l = [];
  for (let i = 0; i < 70; i++) l = A.addPreset(l, A.rgb2hex([i * 3, 10, 20])).list;
  assert.strictEqual(l.length, 64);
  assert.strictEqual(A.addPreset(l, '#123456').why, 'full'); assert.strictEqual(A.addPreset([], 'nope').why, 'bad');
  assert.strictEqual(A.addPreset(['#aabbcc'], '#ABC').why, 'dup');
  assert.deepStrictEqual(A.parseColors('#e03131, #f08c00 #abc nope'), ['#e03131', '#f08c00', '#aabbcc']);
  assert.strictEqual(A.joinColors(['#abc', '#e03131']), '#aabbcc,#e03131');
  assert.strictEqual(A.pickRadius([5, 1, 9], 'min'), 1); assert.strictEqual(A.pickRadius([5, 1, 9], 'median'), 5); assert.strictEqual(A.pickRadius([5, 1, 9], 'max'), 9);
  assert.strictEqual(A.radiusFn('r/2')(10), 5); assert.throws(() => A.radiusFn('r +* ('));
  assert.strictEqual(A.R_PRESETS[A.presetIndex(13)], 12); assert.strictEqual(A.clampR(1000), 500); assert.strictEqual(A.clampR(0), 0.01);
});

test('the kind wheel picks a brush kind by its sector and turns with the mouse wheel', () => {
  adv().kind = 'flat';
  const part = A.kindPart(), cv = els(part, 'canvas')[0];
  cv.dispatch('pointerdown', { clientX: 120 + 90 * Math.sin(Math.PI / 6 * 3), clientY: 120 - 90 * Math.cos(Math.PI / 6 * 3) }); // the middle of sector 1
  assert.strictEqual(adv().kind, 'scratch');
  cv.dispatch('wheel', { deltaY: 1 }); assert.strictEqual(adv().kind, 'soft', 'scrolling down: the next kind');
  cv.dispatch('wheel', { deltaY: -1 }); cv.dispatch('wheel', { deltaY: -1 }); cv.dispatch('wheel', { deltaY: -1 }); assert.strictEqual(adv().kind, 'scribe', 'it wraps around');
  assert.ok(part.textContent.includes('스크라이브'));
});

test('the radius: a stepped slider of integer presets, direct entry, a live square field (tap / circle), f(r) and the circle value', () => {
  adv().r = 6; adv().rFn = 'r'; adv().pick = 'median'; adv().rMode = 'tap';
  const part = A.radiusPart(), range = els(part, 'input').find(i => i.attrs.type === 'range');
  range.value = 7; range.dispatch('input'); assert.strictEqual(adv().r, 16);
  button(part, '+1').click(); button(part, '+0.01').click(); assert.strictEqual(adv().r, 17.01);
  button(part, '−10').click(); assert.strictEqual(adv().r, 7.01);
  const field = els(part, 'input').find(i => i.attrs.inputmode === 'decimal');
  field.value = '3.25'; field.dispatch('change'); assert.strictEqual(adv().r, 3.25);
  field.value = '-2'; field.dispatch('change'); assert.strictEqual(adv().r, 3.25, 'a bad entry is refused');
  // the square field, by a tapped point: the distance from the reference point (the field's centre); live while dragged
  const sq = els(part, 'canvas')[0];
  sq.dispatch('pointerdown', { clientX: 120 + 30, clientY: 120 }); sq.dispatch('pointermove', { clientX: 120 + 30, clientY: 120 + 40 });
  assert.strictEqual(adv().r, 3.25, 'set when the pen is lifted'); assert.ok(part.textContent.includes('…'), 'shown live');
  sq.dispatch('pointerup', { clientX: 120 + 30, clientY: 120 + 40 }); assert.strictEqual(adv().r, 50);
  // the radius function
  const fnIn = els(part, 'input').find(i => i.attrs.title && i.attrs.title.includes('sqrt'));
  fnIn.value = 'r/2'; fnIn.dispatch('change'); assert.strictEqual(adv().rFn, 'r/2');
  sq.dispatch('pointerdown', { clientX: 120 + 60, clientY: 120 }); sq.dispatch('pointerup', { clientX: 120 + 60, clientY: 120 }); assert.strictEqual(adv().r, 30);
  fnIn.value = 'r +* ('; fnIn.dispatch('change'); assert.strictEqual(adv().rFn, 'r/2', 'an expression it cannot read is kept out');
  fnIn.value = 'r'; fnIn.dispatch('change');
  // by a drawn circle (the 2-step switch), its largest distance (the 3-step switch)
  button(part, '원 그리기').click(); assert.strictEqual(adv().rMode, 'circle');
  button(part, '최댓값').click(); assert.strictEqual(adv().pick, 'max');
  const at = (a, d) => ({ clientX: 120 + Math.cos(a) * d, clientY: 120 + Math.sin(a) * d });
  sq.dispatch('pointerdown', at(0, 60));
  for (let i = 1; i <= 30; i++) sq.dispatch('pointermove', at(i * Math.PI / 20, 60 + (i === 10 ? 12 : 0)));
  sq.dispatch('pointerup', at(30 * Math.PI / 20, 60));
  assert.ok(Math.abs(adv().r - 72) < 0.5, 'the largest distance: ' + adv().r);
  button(part, '중간값').click();
  sq.dispatch('pointerdown', at(0, 60)); for (let i = 1; i <= 30; i++) sq.dispatch('pointermove', at(i * Math.PI / 20, 60)); sq.dispatch('pointerup', at(0, 60));
  assert.ok(Math.abs(adv().r - 60) < 0.5, 'the middle distance: ' + adv().r);
});

test('colour: a wheel, palettes by mood, numbers and sliders, 64 presets; any target (universal)', () => {
  adv().color = '#1b1b1b'; adv().colorPresets = [];
  const part = A.colorPart();
  button(part, '분위기 팔레트').click();
  button(part, '#0ea5e9').click(); assert.strictEqual(adv().color, '#0ea5e9');
  button(part, '숫자·슬라이더').click();
  const nums = els(part, 'input').filter(i => i.attrs.type === 'number');
  nums[0].value = '255'; nums[0].dispatch('change'); assert.strictEqual(adv().color, '#ffa5e9', 'R');
  const hexIn = els(part, 'input').find(i => i.attrs.title === '#rrggbb 또는 #rgb');
  hexIn.value = '#0f0'; hexIn.dispatch('change'); assert.strictEqual(adv().color, '#00ff00');
  nums[5].value = '50'; nums[5].dispatch('change'); assert.strictEqual(adv().color, '#008000', 'V');
  button(part, '색상 휠').click();
  const disc = els(part, 'canvas')[0];
  disc.dispatch('pointerdown', { clientX: 110 + 107, clientY: 110 }); disc.dispatch('pointerup', {}); // hue 0, full saturation, the value kept
  assert.strictEqual(adv().color, '#800000');
  // presets: kept once, at most 64; picking one sets the colour; the switch turns picking into removing
  button(part, '지금 색 저장').click(); button(part, '지금 색 저장').click();
  assert.deepStrictEqual(adv().colorPresets, ['#800000']); assert.ok(toasts.pop().includes('이미'));
  adv().color = '#123456'; button(part, '#800000').click(); assert.strictEqual(adv().color, '#800000');
  for (let i = 1; i < 64; i++) adv().colorPresets.push(A.rgb2hex([i, 0, 0]));
  adv().color = '#abcdef'; button(part, '지금 색 저장').click(); assert.strictEqual(adv().colorPresets.length, 64); assert.ok(toasts.pop().includes('64'));
  button(part, '지우기').click(); button(part, '#800000').click(); assert.strictEqual(adv().colorPresets.length, 63);
  // another target: the pen colour
  SB.S.settings.brush.color = '#000000';
  const pen = A.build(['color'], { get: () => SB.S.settings.brush.color, set: v => { SB.S.settings.brush.color = v; } });
  button(pen, '분위기 팔레트').click(); button(pen, '#ffd6e0').click();
  assert.strictEqual(SB.S.settings.brush.color, '#ffd6e0'); assert.notStrictEqual(adv().color, '#ffd6e0');
});

test('the scratch combination: from the brush colour, the presets or a mood palette; a tap takes one out', () => {
  adv().colors = '#e03131'; adv().color = '#00ff00'; adv().colorPresets = ['#123456'];
  const part = A.scratchPart();
  button(part, '브러시 색 추가').click(); assert.strictEqual(adv().colors, '#e03131,#00ff00');
  button(part, '#123456').click(); assert.strictEqual(adv().colors, '#e03131,#00ff00,#123456');
  button(part, '#00ff00').click(); assert.strictEqual(adv().colors, '#e03131,#123456', 'a chip tapped is taken out');
  button(part, '네온').click(); assert.strictEqual(A.parseColors(adv().colors).length, 8);
  button(part, '비우기').click(); assert.strictEqual(adv().colors, '');
});

test('the integrated menu holds every part; a part alone or a few combined; the settings menus link them', () => {
  const all = A.build();
  assert.strictEqual(els(all, 'details').filter(d => d.className === 'ac-sec' && ['브러시 종류', '브러시 반지름', '브러시 색', '스크래치 색 조합'].includes(d.children[0].textContent)).length, 4);
  const two = A.build(['color', 'scratch']);
  assert.ok(two.textContent.includes('브러시 색') && two.textContent.includes('스크래치 색 조합') && !two.textContent.includes('브러시 종류'));
  assert.ok(typeof SB.Features.acosmosu === 'function' && typeof SB.Features.radiusPanel === 'function');
});

run(__filename);
