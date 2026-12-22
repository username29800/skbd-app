/* acosmosu (advas color selector module - sophisticated, universal): the selector the advas canvas uses for its brush.
 *
 * Wheels and sliders first. One integrated menu offers every part at once, and each part also stands alone, so a
 * settings menu can link one part (or a few parts combined) under its own entry:
 *   kind    the brush kind, picked on a wheel (a sector a kind; the mouse wheel turns it)
 *   radius  the brush radius, in folding (dropdown) sections: integer presets on a stepped slider; direct entry
 *           (a text field and stepped buttons); input by a drawn circle or a tapped point (a 2-step DIP switch) on a
 *           square field that answers live around its reference point; the radius function and which value of a
 *           drawn circle counts (a field and a 3-step DIP switch)
 *   color   a colour, three ways (a hue / saturation wheel with a value slider, palettes by mood, numbers and sliders),
 *           and up to 64 colours kept as presets. It takes any target (the advas colour by default; also the pen and
 *           the text colour), which is what makes it universal
 *   scratch the scratch brush's colour combination: picked from the presets, the mood palettes or the brush colour
 * The plain parts (colour maths, the wheel's geometry, presets, the circle's value) are exported for the tests. */
(function (root) {
  'use strict';
  const SB = root.SB || (root.SB = {});
  const A = SB.Acosmosu = {};

  /* ---------------- plain parts ---------------- */
  A.KINDS = [['flat', '평면'], ['scratch', '스크래치'], ['soft', '소프트'], ['soft-pastel', '소프트 파스텔'], ['soft-alpha', '소프트 알파'], ['scribe', '스크라이브']];
  A.R_PRESETS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
  A.R_STEPS = [10, 1, 0.1, 0.01];
  A.R_MIN = 0.01; A.R_MAX = 500;
  A.MAX_PRESETS = 64;
  A.MOODS = [
    ['기본', ['#1b1b1b', '#e03131', '#f08c00', '#fab005', '#2f9e44', '#1971c2', '#7048e8', '#ffffff']],
    ['따뜻함', ['#7f1d1d', '#9f1239', '#c2410c', '#ea580c', '#b45309', '#f59e0b', '#facc15', '#fde68a']],
    ['차가움', ['#0c4a6e', '#0369a1', '#0ea5e9', '#7dd3fc', '#0f766e', '#14b8a6', '#4338ca', '#a5b4fc']],
    ['파스텔', ['#ffd6e0', '#ffe5b4', '#fff3b0', '#d8f3dc', '#cde7ff', '#e0d4ff', '#f1c0e8', '#cfbaf0']],
    ['자연', ['#283618', '#606c38', '#2d6a4f', '#40916c', '#95d5b2', '#8d6e63', '#a1887f', '#d4a373']],
    ['노을', ['#03045e', '#2b2d42', '#5a189a', '#9d4edd', '#e85d75', '#ff7b54', '#ffb26b', '#ffd56b']],
    ['네온', ['#ff00e6', '#7a00ff', '#00f0ff', '#00ff9c', '#39ff14', '#fff01f', '#ff8c00', '#ff3131']],
    ['빈티지', ['#6b4226', '#7f5539', '#9c6644', '#a0522d', '#b08968', '#c19a6b', '#ddb892', '#e6ccb2']],
    ['모노크롬', ['#000000', '#262626', '#4d4d4d', '#737373', '#999999', '#bfbfbf', '#e6e6e6', '#ffffff']],
  ];
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  /** '#abc', '#aabbcc' (with or without #) -> '#aabbcc', or null */
  A.norm = c => {
    let m = /^#?([0-9a-f]{6})$/i.exec(String(c == null ? '' : c).trim()); if (m) return '#' + m[1].toLowerCase();
    m = /^#?([0-9a-f]{3})$/i.exec(String(c == null ? '' : c).trim()); if (m) return '#' + Array.from(m[1].toLowerCase(), x => x + x).join('');
    return null;
  };
  A.hex2rgb = c => { const n = A.norm(c); if (!n) return null; const v = parseInt(n.slice(1), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
  A.rgb2hex = rgb => '#' + rgb.map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
  /** h 0..360, s and v 0..1 -> [r, g, b] 0..255 */
  A.hsv2rgb = (h, s, v) => {
    h = ((h % 360) + 360) % 360 / 60; const i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
    return [r, g, b].map(x => Math.round(x * 255));
  };
  A.rgb2hsv = ([r, g, b]) => {
    r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [((h * 60) + 360) % 360, mx ? d / mx : 0, mx];
  };
  /** the wheel's sector under (x, y): sectors run clockwise from the top; -1 outside the ring r0..r1 */
  A.sectorAt = (x, y, cx, cy, r0, r1, n) => {
    const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy); if (d < r0 || d > r1) return -1;
    const a = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI);
    return Math.floor(a / (2 * Math.PI / n)) % n;
  };
  /** the hue / saturation disc: (x, y) -> [h, s] (angle -> hue, distance -> saturation), null outside it */
  A.discAt = (x, y, cx, cy, R) => {
    const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy); if (d > R + 1) return null;
    return [((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360, Math.min(1, d / R)];
  };
  /** a colour kept as a preset: never twice, at most 64 */
  A.addPreset = (list, c) => {
    const n = A.norm(c), l = (list || []).slice();
    if (!n) return { list: l, added: false, why: 'bad' };
    if (l.includes(n)) return { list: l, added: false, why: 'dup' };
    if (l.length >= A.MAX_PRESETS) return { list: l, added: false, why: 'full' };
    l.push(n); return { list: l, added: true };
  };
  /** the scratch colour list as it is kept in the settings (comma separated) <-> colours */
  A.parseColors = s => String(s || '').split(/[,\s]+/).map(A.norm).filter(Boolean);
  A.joinColors = l => l.map(A.norm).filter(Boolean).join(',');
  /** the value of a drawn circle that counts: the smallest, the middle or the largest distance from the centre */
  A.pickRadius = (ds, mode) => {
    if (!ds.length) return NaN; const s = ds.slice().sort((a, b) => a - b);
    return mode === 'min' ? s[0] : mode === 'max' ? s[s.length - 1] : s[Math.floor(s.length / 2)];
  };
  /** the radius function f(r) (any expression of r) -> a function, or an Error */
  A.radiusFn = expr => {
    const Calc = root.SBCalc, src = String(expr || 'r').trim() || 'r';
    const f = Calc.compile(src.replace(/\br\b/g, 'x'));
    const t = f(10); if (typeof t !== 'number') throw new Error('f(r)');
    return f;
  };
  A.clampR = v => clamp(Math.round(+v * 100) / 100, A.R_MIN, A.R_MAX);
  /** the integer preset nearest a radius (its index on the stepped slider) */
  A.presetIndex = r => { let best = 0; A.R_PRESETS.forEach((p, i) => { if (Math.abs(p - r) < Math.abs(A.R_PRESETS[best] - r)) best = i; }); return best; };

  /* ---------------- the parts (DOM) ---------------- */
  const U = () => SB.util, S = () => SB.S, st = () => SB.S.settings, adv = () => st().advas;
  const save = () => { SB.App.save(); if (SB.App.render) SB.App.render(); };
  const h = (...a) => U().h(...a), toast = m => U().toast(m);
  const presets = () => (Array.isArray(adv().colorPresets) ? adv().colorPresets : (adv().colorPresets = []));
  /** a part changed something another open part shows: they redraw */
  const listeners = new Set();
  const changed = () => { for (const f of Array.from(listeners)) { try { f(); } catch (e) { /* a closed part */ } } };
  const watch = (el, f) => { listeners.add(f); el.refresh = f; return el; };

  /** a DIP switch: a row of levers, one of them up (the chosen position) */
  A.dip = function (options, get, set, title) {
    const el = h('div', { class: 'dip', role: 'radiogroup', title: title || '' });
    const draw = () => {
      el.innerHTML = '';
      for (const [v, l] of options) el.append(h('button', { type: 'button', role: 'radio', class: 'dip-pos' + (get() === v ? ' on' : ''), 'aria-checked': String(get() === v), onclick: () => { set(v); draw(); } }, h('span', { class: 'lever' }), h('span', { class: 'lab' }, l)));
    };
    draw(); el.refresh = draw; return el;
  };
  /** the mouse wheel steps a value (sliders and wheels answer it) */
  const onWheel = (el, f) => el.addEventListener('wheel', e => { e.preventDefault(); f(e.deltaY > 0 ? -1 : 1); }, { passive: false });
  const slider = (min, max, step, get, set) => {
    const i = h('input', { type: 'range', min, max, step, value: get(), style: 'flex:1' });
    i.addEventListener('input', () => set(+i.value));
    onWheel(i, d => { i.value = clamp(+i.value + d * step, min, max); set(+i.value); });
    return i;
  };
  const section = (title, body, open) => h('details', open === false ? { class: 'ac-sec' } : { class: 'ac-sec', open: '' }, h('summary', null, title), body);
  /** a pointer's place on a square canvas of n by n pixels, whatever size it is shown at */
  const pos = (cv, e, n) => { const r = cv.getBoundingClientRect ? cv.getBoundingClientRect() : { left: 0, top: 0, width: n, height: n }; return [(e.clientX - r.left) * n / (r.width || n), (e.clientY - r.top) * n / (r.height || n)]; };

  /* the brush kind, on a wheel */
  A.kindPart = function () {
    const n = A.KINDS.length, size = 240, c = size / 2, r0 = 44, r1 = 114;
    const cv = h('canvas', { width: size, height: size, class: 'ac-wheel', title: _t('눌러서 브러시 종류를 고릅니다. 마우스 휠로 돌릴 수 있습니다') });
    const label = h('div', { class: 'ac-cap' });
    const cur = () => Math.max(0, A.KINDS.findIndex(k => k[0] === adv().kind));
    const draw = () => {
      const g = cv.getContext('2d'); g.clearRect(0, 0, size, size);
      for (let i = 0; i < n; i++) {
        const a0 = -Math.PI / 2 + i * 2 * Math.PI / n, a1 = a0 + 2 * Math.PI / n;
        g.beginPath(); g.arc(c, c, r1, a0, a1); g.arc(c, c, r0, a1, a0, true); g.closePath();
        g.fillStyle = i === cur() ? '#c2552d' : (i % 2 ? '#ece7dc' : '#e2dccf'); g.fill(); g.strokeStyle = '#fffdf8'; g.lineWidth = 2; g.stroke();
        const am = (a0 + a1) / 2, lr = (r0 + r1) / 2;
        g.fillStyle = i === cur() ? '#fff' : '#1d1d1f'; g.font = '12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(_t(A.KINDS[i][1]), c + Math.cos(am) * lr, c + Math.sin(am) * lr);
      }
      g.beginPath(); g.arc(c, c, r0 - 6, 0, Math.PI * 2); g.fillStyle = adv().color || '#1b1b1b'; g.fill();
      label.textContent = _t('브러시 종류: {0}', _t(A.KINDS[cur()][1]));
    };
    const setKind = i => { adv().kind = A.KINDS[(i + n) % n][0]; save(); changed(); };
    cv.addEventListener('pointerdown', e => { const [x, y] = pos(cv, e, size), i = A.sectorAt(x, y, c, c, r0, r1, n); if (i >= 0) setKind(i); });
    onWheel(cv, d => setKind(cur() - d));
    const el = h('div', { class: 'ac-part ac-kind' }, cv, label);
    draw(); return watch(el, draw);
  };

  /* the brush radius */
  A.radiusPart = function (o) {
    o = o || {};
    if (o.mode) adv().rMode = o.mode;
    const mode = () => (adv().rMode === 'circle' ? 'circle' : 'tap');
    const readout = h('div', { class: 'ac-big' });
    const setR = v => { adv().r = A.clampR(v); save(); changed(); };
    // 1. integer presets: a stepped slider over them
    const ticks = h('div', { class: 'ac-ticks' }, A.R_PRESETS.map(p => h('span', null, String(p))));
    const step = slider(0, A.R_PRESETS.length - 1, 1, () => A.presetIndex(adv().r), i => setR(A.R_PRESETS[i]));
    // 2. direct entry: a text field and stepped buttons
    const field = h('input', { type: 'text', inputmode: 'decimal', style: 'width:90px;text-align:right', value: adv().r });
    field.addEventListener('change', () => { const v = parseFloat(field.value); if (isFinite(v) && v > 0) setR(v); else field.value = adv().r; });
    const stepBtn = d => h('button', { type: 'button', onclick: () => setR((+adv().r || 0) + d) }, (d > 0 ? '+' : '−') + Math.abs(d));
    const direct = h('div', { class: 'ac-col' }, h('div', { class: 'row' }, field, h('span', null, 'px')),
      h('div', { class: 'row ac-steps' }, A.R_STEPS.map(s => stepBtn(-s))), h('div', { class: 'row ac-steps' }, A.R_STEPS.slice().reverse().map(s => stepBtn(s))));
    // 3. by a drawn circle or a tapped point: a square field that answers live around its reference point
    const size = 240, cx = size / 2, cy = size / 2;
    const sq = h('canvas', { width: size, height: size, class: 'ac-square' });
    const info = h('div', { class: 'ac-cap' });
    const fn = () => { try { return A.radiusFn(adv().rFn); } catch (e) { return x => x; } };
    const ofDist = d => { let r; try { r = fn()(d); } catch (e) { r = NaN; } return r; };
    const base = (extra) => {
      const g = sq.getContext('2d'); g.clearRect(0, 0, size, size);
      g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 1;
      for (let k = 20; k < size; k += 20) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, size); g.moveTo(0, k); g.lineTo(size, k); g.stroke(); }
      g.strokeStyle = 'rgba(224,49,49,0.5)'; g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, size); g.moveTo(0, cy); g.lineTo(size, cy); g.stroke();
      g.fillStyle = '#e03131'; g.beginPath(); g.arc(cx, cy, 3.5, 0, Math.PI * 2); g.fill(); // the reference point
      if (extra) extra(g);
    };
    const idle = () => {
      base(g => { if ((adv().rFn || 'r').trim() === 'r' && adv().r < size / 2) { g.strokeStyle = 'rgba(25,113,194,0.35)'; g.setLineDash && g.setLineDash([4, 4]); g.beginPath(); g.arc(cx, cy, adv().r, 0, Math.PI * 2); g.stroke(); g.setLineDash && g.setLineDash([]); } });
      info.textContent = mode() === 'tap' ? _t('기준점에서 떨어진 곳을 누르거나 끌면 그 거리가 반지름이 됩니다') : _t('기준점을 중심으로 원을 그리세요. 그린 선에 닿거나 손을 떼면 끝납니다');
    };
    const show = (d, final) => {
      const r = ofDist(d);
      if (!isFinite(r) || r <= 0) { info.textContent = _t('함수 결과가 양수가 아닙니다'); return; }
      info.textContent = _t('인식 {0} → 반지름 {1}', +d.toFixed(2), A.clampR(r)) + (final ? '' : ' …');
      if (final) setR(r);
    };
    let pts = null, done = true;
    const GAP = 18, NEAR = 5;
    const drawPath = (k, est) => base(g => {
      g.strokeStyle = '#1971c2'; g.lineWidth = 2; g.beginPath();
      for (let i = 0; i <= k; i++) i ? g.lineTo(pts[i][0], pts[i][1]) : g.moveTo(pts[i][0], pts[i][1]);
      g.stroke();
      if (isFinite(est)) { g.strokeStyle = 'rgba(194,85,45,0.6)'; g.setLineDash && g.setLineDash([5, 4]); g.beginPath(); g.arc(cx, cy, est, 0, Math.PI * 2); g.stroke(); g.setLineDash && g.setLineDash([]); }
    });
    const tapAt = (p, final) => { const d = Math.hypot(p[0] - cx, p[1] - cy); base(g => { g.strokeStyle = '#1971c2'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, d, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.stroke(); }); show(d, final); };
    const finishCircle = () => { done = true; const ds = pts.map(p => Math.hypot(p[0] - cx, p[1] - cy)); if (ds.length < 3) { idle(); return; } show(A.pickRadius(ds, adv().pick), true); };
    sq.addEventListener('pointerdown', e => {
      if (sq.setPointerCapture) sq.setPointerCapture(e.pointerId);
      const p = pos(sq, e, size);
      if (mode() === 'tap') { pts = [p]; done = false; tapAt(p, false); } else { pts = [p]; done = false; base(); }
    });
    sq.addEventListener('pointermove', e => {
      if (!pts || done) return;
      const p = pos(sq, e, size);
      if (mode() === 'tap') { tapAt(p, false); return; }
      // the stroke is laid only behind the pen, at least GAP away from it; touching a laid part ends the input
      let along = 0, k = pts.length - 1;
      while (k > 0 && along < GAP) { along += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); k--; }
      for (let i = 1; i <= k; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L, 0, 1) : 0;
        if (Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < NEAR) { finishCircle(); return; }
      }
      pts.push(p);
      const est = A.pickRadius(pts.map(q => Math.hypot(q[0] - cx, q[1] - cy)), adv().pick);
      drawPath(k, est); if (pts.length >= 3) show(est, false);
    });
    sq.addEventListener('pointerup', e => {
      if (!pts || done) return;
      if (mode() === 'tap') { done = true; tapAt(pos(sq, e, size), true); } else finishCircle();
    });
    const modeSw = A.dip([['tap', _t('점 찍기')], ['circle', _t('원 그리기')]], mode, v => { adv().rMode = v; save(); idle(); }, _t('입력 방식 (2단 DIP 스위치)'));
    // 4. the radius function and the value of a drawn circle that counts
    const fnIn = h('input', { type: 'text', style: 'flex:1', value: adv().rFn || 'r', title: _t('r은 인식한 거리입니다. 예: r, r/2, sqrt(r)*3') });
    const fnMsg = h('span', { class: 'ac-cap' });
    fnIn.addEventListener('change', () => {
      const v = fnIn.value.trim() || 'r';
      try { A.radiusFn(v); adv().rFn = v; save(); fnMsg.textContent = ''; idle(); } catch (e) { fnMsg.textContent = _t('식을 읽을 수 없습니다'); }
    });
    const pickSw = A.dip([['min', _t('최솟값')], ['median', _t('중간값')], ['max', _t('최댓값')]], () => adv().pick || 'median', v => { adv().pick = v; save(); }, _t('원 인식값 (3단 DIP 스위치)'));
    const el = h('div', { class: 'ac-part ac-radius' }, readout,
      section(_t('정수 프리셋'), h('div', { class: 'ac-col' }, h('div', { class: 'row' }, step), ticks)),
      section(_t('직접 입력'), direct, false),
      section(_t('원을 그려 입력 / 점을 찍어 입력'), h('div', { class: 'ac-col ac-center' }, modeSw, sq, info), false),
      section(_t('반지름 함수와 원 인식값'), h('div', { class: 'ac-col' }, h('div', { class: 'row' }, h('span', null, 'f(r) ='), fnIn), fnMsg, h('div', { class: 'row' }, h('span', null, _t('원 인식값')), pickSw)), false));
    const refresh = () => {
      readout.textContent = _t('반지름 {0}px', adv().r);
      step.value = A.presetIndex(adv().r);
      if (document.activeElement !== field) field.value = adv().r;
      modeSw.refresh(); pickSw.refresh();
      if (done) idle();
    };
    refresh(); return watch(el, refresh);
  };

  /* a colour, three ways, with presets. o.get / o.set: the target (the advas brush colour by default) */
  A.colorPart = function (o) {
    o = o || {};
    const get = o.get || (() => adv().color), set = o.set || (v => { adv().color = v; });
    const rgb = () => A.hex2rgb(get()) || [27, 27, 27];
    let hsv = A.rgb2hsv(rgb());
    const apply = (c, keepHsv) => { const n = A.norm(c); if (!n) return; set(n); if (!keepHsv) hsv = A.rgb2hsv(A.hex2rgb(n)); save(); changed(); };
    const swatch = h('span', { class: 'ac-swatch big' }), hexOut = h('code', null);
    // way 1: the hue / saturation wheel and a value slider
    const size = 220, R = size / 2 - 3, disc = h('canvas', { width: size, height: size, class: 'ac-wheel', title: _t('누르거나 끌어서 색상과 채도를 고릅니다. 마우스 휠은 명도를 바꿉니다') });
    let discV = -1;
    const drawDisc = () => {
      const g = disc.getContext('2d');
      if (discV !== hsv[2]) {
        discV = hsv[2];
        const img = g.createImageData(size, size), d = img.data;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          const hs = A.discAt(x, y, size / 2, size / 2, R), k = (y * size + x) * 4;
          if (!hs || Math.hypot(x - size / 2, y - size / 2) > R) { d[k + 3] = 0; continue; }
          const c = A.hsv2rgb(hs[0], hs[1], hsv[2]); d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255;
        }
        disc.base = img;
      }
      g.putImageData(disc.base, 0, 0);
      const a = hsv[0] * Math.PI / 180, mx = size / 2 + Math.cos(a) * hsv[1] * R, my = size / 2 + Math.sin(a) * hsv[1] * R;
      g.strokeStyle = hsv[2] > 0.5 ? '#000' : '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(mx, my, 6, 0, Math.PI * 2); g.stroke();
    };
    let dragging = false;
    const pickDisc = e => { const [x, y] = pos(disc, e, size), hs = A.discAt(x, y, size / 2, size / 2, R); if (!hs) return; hsv = [hs[0], hs[1], hsv[2]]; apply(A.rgb2hex(A.hsv2rgb(...hsv)), true); };
    disc.addEventListener('pointerdown', e => { if (disc.setPointerCapture) disc.setPointerCapture(e.pointerId); dragging = true; pickDisc(e); });
    disc.addEventListener('pointermove', e => { if (dragging) pickDisc(e); });
    disc.addEventListener('pointerup', () => { dragging = false; });
    const setV = v => { hsv = [hsv[0], hsv[1], clamp(v, 0, 1)]; apply(A.rgb2hex(A.hsv2rgb(...hsv)), true); };
    onWheel(disc, d => setV(hsv[2] + d * 0.05));
    const vSlider = slider(0, 100, 1, () => Math.round(hsv[2] * 100), v => setV(v / 100));
    const wayWheel = h('div', { class: 'ac-col ac-center' }, disc, h('div', { class: 'row', style: 'width:100%' }, h('span', null, _t('명도')), vSlider));
    // way 2: palettes by mood
    const wayMood = h('div', { class: 'ac-col' }, A.MOODS.map(([name, cs]) => h('div', { class: 'row ac-mood' }, h('span', { class: 'ac-mood-name' }, _t(name)),
      cs.map(c => h('button', { type: 'button', class: 'ac-swatch', style: `background:${c}`, title: c, onclick: () => apply(c) })))));
    // way 3: numbers and sliders (RGB, HSV and the hex code)
    const chan = (label, max, getv, setv) => {
      const num = h('input', { type: 'number', min: 0, max, step: 1, style: 'width:64px' });
      const sl = slider(0, max, 1, getv, v => { setv(v); });
      num.addEventListener('change', () => setv(clamp(+num.value || 0, 0, max)));
      const row = h('div', { class: 'row' }, h('span', { class: 'ac-lab' }, label), sl, num);
      row.refresh = () => { const v = Math.round(getv()); sl.value = v; if (document.activeElement !== num) num.value = v; };
      return row;
    };
    const rgbSet = i => v => { const c = rgb(); c[i] = v; apply(A.rgb2hex(c)); };
    const hsvSet = (i, k) => v => { hsv = hsv.slice(); hsv[i] = v / k; apply(A.rgb2hex(A.hsv2rgb(...hsv)), true); };
    const chans = [chan('R', 255, () => rgb()[0], rgbSet(0)), chan('G', 255, () => rgb()[1], rgbSet(1)), chan('B', 255, () => rgb()[2], rgbSet(2)),
      chan('H', 359, () => hsv[0], hsvSet(0, 1)), chan('S', 100, () => hsv[1] * 100, hsvSet(1, 100)), chan('V', 100, () => hsv[2] * 100, hsvSet(2, 100))];
    const hexIn = h('input', { type: 'text', style: 'width:96px', title: _t('#rrggbb 또는 #rgb') });
    hexIn.addEventListener('change', () => { if (A.norm(hexIn.value)) apply(hexIn.value); else hexIn.value = A.norm(get()) || get(); });
    const wayNum = h('div', { class: 'ac-col' }, chans, h('div', { class: 'row' }, h('span', { class: 'ac-lab' }, '#'), hexIn));
    // the three ways, one shown at a time
    const ways = [['wheel', _t('색상 휠'), wayWheel], ['mood', _t('분위기 팔레트'), wayMood], ['num', _t('숫자·슬라이더')]];
    ways[2].push(wayNum);
    let way = st().acWay || 'wheel';
    const tabs = h('div', { class: 'row ac-tabs' }), body = h('div');
    const showWay = () => { tabs.innerHTML = ''; for (const [k, l] of ways) tabs.append(h('button', { type: 'button', class: way === k ? 'primary' : '', onclick: () => { way = k; st().acWay = k; showWay(); } }, l)); body.innerHTML = ''; body.append(ways.find(w => w[0] === way)[2]); };
    // presets (up to 64), shared by every target
    let removing = false;
    const grid = h('div', { class: 'ac-grid' }), count = h('span', { class: 'ac-cap' });
    const drawGrid = () => {
      grid.innerHTML = '';
      presets().forEach((c, i) => grid.append(h('button', { type: 'button', class: 'ac-swatch' + (removing ? ' rm' : ''), style: `background:${c}`, title: c, onclick: () => {
        if (removing) { presets().splice(i, 1); save(); changed(); } else apply(c);
      } })));
      count.textContent = `${presets().length}/${A.MAX_PRESETS}`;
    };
    const keep = () => { const r = A.addPreset(presets(), get()); if (r.added) { adv().colorPresets = r.list; save(); changed(); } else toast(r.why === 'full' ? _t('프리셋은 최대 {0}개입니다', A.MAX_PRESETS) : r.why === 'dup' ? _t('이미 저장한 색입니다') : _t('저장할 수 없는 색입니다')); };
    const rmSw = A.dip([[false, _t('고르기')], [true, _t('지우기')]], () => removing, v => { removing = v; drawGrid(); }, _t('프리셋을 누르면 할 일'));
    const el = h('div', { class: 'ac-part ac-color' },
      h('div', { class: 'row' }, swatch, hexOut, o.label ? h('span', { class: 'ac-cap' }, o.label) : null),
      tabs, body,
      section(_t('색 프리셋'), h('div', { class: 'ac-col' }, h('div', { class: 'row' }, h('button', { type: 'button', onclick: keep }, _t('지금 색 저장')), rmSw, count), grid)));
    const refresh = () => {
      const n = A.norm(get()) || String(get());
      swatch.style.background = n; hexOut.textContent = n;
      if (A.rgb2hex(A.hsv2rgb(...hsv)) !== A.norm(get())) hsv = A.rgb2hsv(rgb()); // changed from elsewhere
      drawDisc(); vSlider.value = Math.round(hsv[2] * 100);
      for (const c of chans) c.refresh();
      if (document.activeElement !== hexIn) hexIn.value = n;
      drawGrid();
    };
    showWay(); refresh(); return watch(el, refresh);
  };

  /* the scratch brush's colour combination */
  A.scratchPart = function () {
    const list = () => A.parseColors(adv().colors);
    const setList = l => { adv().colors = A.joinColors(l); save(); changed(); };
    const chips = h('div', { class: 'ac-grid' });
    const fromPresets = h('div', { class: 'ac-grid' });
    const add = c => { const n = A.norm(c); if (n) setList(list().concat([n])); };
    const el = h('div', { class: 'ac-part ac-scratch' },
      h('div', { class: 'ac-cap' }, _t('지금 조합 (누르면 뺍니다). 획을 따라 이 순서로 색이 이어집니다')), chips,
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => add(adv().color) }, _t('브러시 색 추가')), h('button', { type: 'button', onclick: () => setList([]) }, _t('비우기'))),
      section(_t('저장한 프리셋에서 추가'), fromPresets, false),
      section(_t('분위기 팔레트로 조합'), h('div', { class: 'ac-col' }, A.MOODS.map(([name, cs]) => h('div', { class: 'row ac-mood' },
        h('button', { type: 'button', class: 'ac-mood-name', title: _t('이 팔레트 전체를 조합으로 씁니다'), onclick: () => setList(cs) }, _t(name)),
        cs.map(c => h('button', { type: 'button', class: 'ac-swatch', style: `background:${c}`, title: _t('{0} 추가', c), onclick: () => add(c) }))))), false));
    const refresh = () => {
      chips.innerHTML = '';
      const l = list();
      if (!l.length) chips.append(h('span', { class: 'ac-cap' }, _t('비어 있으면 브러시 색 한 가지로 그립니다')));
      l.forEach((c, i) => chips.append(h('button', { type: 'button', class: 'ac-swatch rm', style: `background:${c}`, title: c, onclick: () => { const x = list(); x.splice(i, 1); setList(x); } })));
      fromPresets.innerHTML = '';
      if (!presets().length) fromPresets.append(h('span', { class: 'ac-cap' }, _t('저장한 색 프리셋이 없습니다')));
      presets().forEach(c => fromPresets.append(h('button', { type: 'button', class: 'ac-swatch', style: `background:${c}`, title: c, onclick: () => add(c) })));
    };
    refresh(); return watch(el, refresh);
  };

  A.PARTS = { kind: ['브러시 종류', A.kindPart], radius: ['브러시 반지름', A.radiusPart], color: ['브러시 색', A.colorPart], scratch: ['스크래치 색 조합', A.scratchPart] };
  A.ALL = ['kind', 'radius', 'color', 'scratch'];
  /** the parts asked for, built (each in its own folding section when there are several) */
  A.build = function (parts, o) {
    o = o || {};
    parts = (parts && parts.length ? parts : A.ALL).filter(p => A.PARTS[p]);
    const one = parts.length === 1;
    return h('div', { class: 'acosmosu' }, parts.map(p => {
      const [label, make] = A.PARTS[p], el = make(o[p] || o);
      return one ? el : section(_t(o[p] && o[p].title || label), el);
    }));
  };
  /** open the selector: every part (the integrated menu), one part, or a few combined */
  A.open = function (parts, o) {
    o = o || {};
    listeners.clear(); // a dialog shows one selector at a time: the parts of a closed one stop listening
    const body = A.build(parts, o);
    const title = o.title || (parts && parts.length === 1 ? _t(A.PARTS[parts[0]][0]) : _t('acosmosu 통합 선택기'));
    return SB.dialog.openDialog(title, body).then(v => { listeners.clear(); return v; });
  };
  if (SB.Features) {
    SB.Features.acosmosu = A.open;
    // the old entries open the radius part with its input mode chosen
    SB.Features.radiusPanel = mode => A.open(['radius'], { mode });
  }
})(typeof self !== 'undefined' ? self : this);
