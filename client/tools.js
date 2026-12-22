/* sboard pad: input tools — continuous writing (draw / erase / modify, advas brushes) and the point tools (line, continuous
 * line, shapes, text, select, open, point requests). Only writing is continuous; every other tool takes taps. */
(function (root) {
  'use strict';
  const SB = root.SB, S = SB.S, App = SB.App, R = SB.Render, { toast } = SB.util;
  const Tools = SB.Tools = {};
  const CONTINUOUS = new Set(['draw', 'erase', 'modify', 'brush']);
  Tools.CONTINUOUS = CONTINUOUS;

  /* ---------------- rasterising ---------------- */
  /** the canvas's own area: what a stroke can show. A pen that wanders off the canvas (past its edge, over a bar, off
      the screen: a zoomed-out large canvas turns a few screen pixels into many canvas pixels) would otherwise grow the
      stroke's box, and the work of drawing it, for pixels nobody sees */
  Tools.clipRect = function () { const st = S.doc && App.state(); return st ? { x: 0, y: 0, w: st.w, h: st.h } : null; };
  function box(polys, pad) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pl of polys) for (const p of pl) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    x0 = Math.floor(x0 - pad); y0 = Math.floor(y0 - pad); x1 = Math.ceil(x1 + pad) + 1; y1 = Math.ceil(y1 + pad) + 1;
    const c = Tools.clipRect();
    if (c) { x0 = Math.max(x0, c.x); y0 = Math.max(y0, c.y); x1 = Math.min(x1, c.x + c.w); y1 = Math.min(y1, c.y + c.h); }
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }
  const NONE = { r: null, x: 0, y: 0 }; // a stroke wholly off the canvas
  function surface(b) { const c = document.createElement('canvas'); c.width = Math.max(1, b.w); c.height = Math.max(1, b.h); const g = c.getContext('2d'); g.translate(-b.x, -b.y); g.lineCap = 'round'; g.lineJoin = 'round'; return { c, g }; }
  function path(g, pl, r) {
    g.beginPath();
    if (pl.length === 1) { g.arc(pl[0][0], pl[0][1], r, 0, Math.PI * 2); g.fill(); return; }
    pl.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]));
    g.lineWidth = r * 2; g.stroke();
  }
  /** di-radial (rIn > 0: a hollow brush) or mono-radial stroke -> { r, x, y } */
  Tools.strokeRaster = function (polys, rOut, rIn, color) {
    rOut = Math.max(0.5, +rOut || 1); rIn = Math.max(0, Math.min(+rIn || 0, rOut - 0.25));
    const b = box(polys, rOut + 2); if (!b.w || !b.h) return NONE;
    const { c, g } = surface(b);
    g.strokeStyle = g.fillStyle = color || '#111';
    for (const pl of polys) path(g, pl, rOut);
    if (rIn > 0) { g.globalCompositeOperation = 'destination-out'; g.strokeStyle = g.fillStyle = '#000'; for (const pl of polys) path(g, pl, rIn); }
    return { r: R.rasterOf(c), x: b.x, y: b.y };
  };
  /* advas brushes: dabs along the stroke */
  const hex = SB.Theme.hex;
  const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  function resample(pts, step) {
    const out = [pts[0].concat([0])]; let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!d) continue;
      let t = step - acc;
      while (t <= d) { const k = t / d, last = out[out.length - 1][3]; out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, last + step]); t += step; }
      acc = (acc + d) % step;
    }
    return out;
  }
  /** scribe (fountain pen): each short stroke between two pen samples has its own radius (SBRaster.scribeRadii: the
      time and distance of it and the k before it), drawn as dabs going from the previous short stroke's radius to its */
  function scribeDraw(g, pts, a, col) {
    const R0 = Math.max(0.25, +a.r || 1);
    const radii = root.SBRaster.scribeRadii(pts, R0, a.scribeGrow, a.scribeShrink, a.scribeK == null ? 42 : a.scribeK);
    g.fillStyle = rgba(col, 1);
    const dab = (x, y, r) => { if (r <= 0.05) return; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
    if (pts.length === 1) { dab(pts[0][0], pts[0][1], radii[0]); return; }
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], d = Math.hypot(q[0] - p[0], q[1] - p[1]), r0 = radii[i - 1], r1 = radii[i];
      const steps = Math.max(1, Math.ceil(d / Math.max(0.5, Math.min(r0, r1, R0) / 3 || 0.5)));
      for (let s = i === 1 ? 0 : 1; s <= steps; s++) { const f = s / steps; dab(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, r0 + (r1 - r0) * f); }
    }
  }
  Tools.scribeDraw = scribeDraw;
  /** pts: [x, y, ms since pen down]; a: the advas settings -> { r, x, y } */
  Tools.advasRaster = function (pts, a, bgColor) {
    const R0 = Math.max(0.25, +a.r || 1), kind = a.kind || 'flat', col = hex(a.color) || [17, 17, 17], bg = hex(bgColor || '#ffffff') || [255, 255, 255];
    if (kind === 'flat') return Tools.strokeRaster([pts.map(p => [p[0], p[1]])], R0, 0, a.color);
    // soft / soft-pastel: one monolithic stroke, weighted by the distance to the sampled pen path
    if (kind === 'soft' || kind === 'soft-pastel') { const s = root.SBRaster.softStroke(pts, R0, col, bg, kind, Math.max(0.5, R0 / 4), Tools.clipRect()); return s.r ? s : NONE; }
    const b = box([pts], R0 + 2); if (!b.w || !b.h) return NONE;
    const { c, g } = surface(b);
    if (kind === 'scribe') { scribeDraw(g, pts, a, col); return { r: R.rasterOf(c), x: b.x, y: b.y }; }
    const dabs = pts.length === 1 ? [pts[0].concat([0])] : resample(pts, Math.max(0.5, R0 / 3));
    const colors = String(a.colors || '').split(/[,\s]+/).map(hex).filter(Boolean);
    let order = colors.map((_, i) => i), seg = -1;
    const scratchColor = d => {
      if (colors.length < 2) return colors[0] || col;
      const p = d * Math.max(0.01, +a.slope || 1) / (R0 * 10), k = Math.floor(p), f = p - k;
      if (k !== seg) { // the next gradient colour: in turn, or always a random one when shuffled
        seg = k;
        if (a.shuffle) order = [order[1] == null ? 0 : order[1], Math.floor(Math.random() * colors.length)];
      }
      const i = a.shuffle ? order[0] : k % colors.length, j = a.shuffle ? order[1] : (k + 1) % colors.length;
      return lerp(colors[i], colors[j], f);
    };
    for (let i = 0; i < dabs.length; i++) {
      const [x, y, , d] = dabs[i];
      let r = R0;
      if (kind === 'scratch') { g.fillStyle = rgba(scratchColor(d), 1); g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); continue; }
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, rgba(col, 1)); grad.addColorStop(1, rgba(col, 0)); // soft-alpha (dabs along the stroke)
      g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    return { r: R.rasterOf(c), x: b.x, y: b.y };
  };

  /* ---------------- tool switching ---------------- */
  const AREA = { draw: 'draw', erase: 'draw', modify: 'draw', brush: 'draw', lineSrc: 'tools', lineDst: 'tools', cont: 'tools', shape: 'tools', text: 'tools', select: 'segment', selectAdd: 'segment', open: 'segment' };
  Tools.AREA = AREA;
  Tools.set = function (t) {
    if (t === 'open') { Tools.setObjMode(!S.settings.objMode); if (SB.UI) SB.UI.used(AREA.open, 'open'); return; } // a toggle, the tool stays
    if (S.tool === 'cont' && t !== 'cont') Tools.finishContinuous();
    if (t !== 'shape') S.shapePts = [];
    S.tool = t; S.pick = null;
    if (AREA[t]) SB.UI && SB.UI.used(AREA[t], t);
    App.render(); if (SB.UI) SB.UI.refresh();
  };
  /* ---------------- segObj interactive mode ----------------
     A toggle laid over the current tool (segObj 열기). A stroke that starts on a segObj picks it and draws nothing; any
     other stroke goes to the canvas with the current tool. A segObj that is picked opens when pressed again; a press
     elsewhere drops the pick (a mere tap there draws nothing). A long press or a right click away from every segObj
     makes a new segObj there. */
  const LONG_MS = 600;
  Tools.setObjMode = function (on) {
    S.settings.objMode = !!on; if (!on) S.objSel = null;
    App.save(); App.render(); if (SB.UI) SB.UI.refresh();
    toast(on ? _t('segObj 인터랙티브 모드: segObj를 눌러 고르고, 한 번 더 누르면 엽니다') : _t('segObj 인터랙티브 모드를 껐습니다'));
  };
  let objPress = null;
  /** pointer down in the interactive mode: 'consume' (the press is the mode's own), 'pass' (the canvas takes it) or
      'quiet' (the canvas takes it, but a tap that never moved draws nothing: it only dropped the pick) */
  Tools.objDown = function (p, secondary) {
    objPress = null;
    if (!S.settings.objMode || S.pick) return 'pass';
    const id = App.hitObj(p[0], p[1]);
    if (secondary) { if (id) App.objSelect(id); else Tools.objNew(p); return 'consume'; }
    if (id) { objPress = { id, again: App.objSelected() === id }; if (!objPress.again) App.objSelect(id); return 'consume'; }
    objPress = { at: p };
    if (App.objSelected()) { App.objSelect(null); return 'quiet'; }
    return 'pass';
  };
  /** pointer up: a picked segObj pressed again (and not dragged) opens */
  Tools.objUp = function (moved) {
    const k = objPress; objPress = null;
    if (k && k.id && k.again && !moved && SB.Features) { const r = SB.Features.openSegment(k.id); if (r && r.catch) r.catch(e => toast(e.message)); }
  };
  /** the long press away from every segObj: a new segObj at that point */
  Tools.objLong = function () { const k = objPress; objPress = null; if (k && k.at) Tools.objNew(k.at); };
  Tools.objNew = function (p) {
    if (!SB.Features) return;
    const r = SB.Features.objCreate([Math.round(p[0]), Math.round(p[1])]); if (r && r.catch) r.catch(e => toast(e.message));
  };

  /** a point request: n taps on the canvas, then done(points) */
  Tools.pick = function (label, n, done) {
    S.pick = { label, n, pts: [], done }; App.render(); if (SB.UI) SB.UI.refresh();
    toast(label);
  };
  Tools.finishContinuous = function () {
    const pts = S.contPts; S.contPts = [];
    if (pts.length < 2) { App.render(); return; }
    const s = Tools.strokeRaster([pts], S.settings.lineR, 0, S.settings.brush.color);
    App.newInk(s.r, s.x, s.y);
  };
  Tools.lineDraw = function () {
    if (!S.lineSrc.length || !S.lineDst.length) { toast(_t('src 점과 dst 점이 하나 이상 필요합니다')); return; }
    const polys = [];
    for (const a of S.lineSrc) for (const b of S.lineDst) polys.push([a, b]);
    const s = Tools.strokeRaster(polys, S.settings.lineR, 0, S.settings.brush.color);
    App.newInk(s.r, s.x, s.y);
    toast(_t('직선 {0}개를 그렸습니다', polys.length));
    if (S.settings.autoClearLines) Tools.lineClear();
  };
  Tools.lineClear = function () { S.lineSrc = []; S.lineDst = []; App.render(); };
  Tools.shapeDone = function () {
    const K = root.SBShapes.KINDS[S.shapeKind];
    if (S.shapePts.length < K.steps.length) return;
    try {
      const polys = root.SBShapes.build(S.shapeKind, S.shapePts, { angle: S.settings.angle, unit: S.settings.angleUnit });
      const s = Tools.strokeRaster(polys, S.settings.lineR, 0, S.settings.brush.color);
      App.newInk(s.r, s.x, s.y);
    } catch (e) { toast(e.message); }
    S.shapePts = []; App.render();
  };
  Tools.textAt = async function (p) {
    const v = await SB.dialog.askText(_t('텍스트 (영어)'), '', { hint: _t('선택한 위치에 영어 텍스트를 씁니다') });
    if (!v) return;
    const text = v.replace(/[^\x20-\x7e\n]/g, ''), size = +S.settings.text.size || 32;
    if (!text.trim()) { toast(_t('영어 텍스트만 쓸 수 있습니다')); return; }
    const lines = text.split('\n'), m = document.createElement('canvas').getContext('2d');
    m.font = `${size}px system-ui, sans-serif`;
    const w = Math.ceil(Math.max(...lines.map(l => m.measureText(l).width))) + 4, hh = Math.ceil(size * 1.25 * lines.length) + 4;
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const g = c.getContext('2d'); g.font = m.font; g.fillStyle = S.settings.text.color; g.textBaseline = 'top';
    lines.forEach((l, i) => g.fillText(l, 2, 2 + i * size * 1.25));
    App.newInk(R.rasterOf(c), Math.round(p[0]), Math.round(p[1]));
  };

  /* ---------------- pointer input ---------------- */
  let stroke = null, pressT = null;
  function overlay() { return document.getElementById('ov'); }
  /* The temporary stroke layer (the overlay canvas). It is cleared in screen pixels, whatever transform the last preview
     left on it: cleared under the canvas transform, a zoomed-out large canvas (scale < 1) only had its top-left part
     cleared, and a stroke beyond that part stayed behind as an afterimage. */
  function clearOverlay() { const o = overlay(), g = o.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, o.width, o.height); }
  Tools.clearPreview = clearOverlay;
  /* the preview is drawn at most once a frame (a pen can send hundreds of moves a second), and kept to the canvas,
     where the ink goes */
  let previewFrame = 0;
  function schedulePreview() { if (previewFrame) return; previewFrame = requestAnimationFrame(() => { previewFrame = 0; livePreview(); }); }
  function livePreview() {
    const o = overlay(), g = o.getContext('2d'), mode = App.variant();
    clearOverlay();
    if (!stroke || mode === 'dedicated' || mode === 'synced') return;
    g.save();
    try { previewStroke(g, mode); } finally { g.restore(); }
  }
  function previewStroke(g, mode) {
    App.setTransform(g); g.lineCap = 'round'; g.lineJoin = 'round';
    const reg = App.region(); g.beginPath(); g.rect(reg.x, reg.y, reg.w, reg.h); g.clip();
    const pts = stroke.pts, t = stroke.tool, st = S.settings;
    if (mode === 'local-cached') { g.strokeStyle = g.fillStyle = '#333'; App.drawTrace(g, { r: stroke.r, pts }); return; }
    if (t === 'erase' || t === 'modify') {
      g.strokeStyle = 'rgba(200,60,60,.35)'; g.fillStyle = g.strokeStyle;
      path(g, pts, t === 'erase' ? st.eraser.rOut : st.modify.rErase);
      if (t === 'erase') return;
    }
    if (t === 'brush' && st.advas.kind === 'scribe') { scribeDraw(g, pts, st.advas, hex(st.advas.color) || [17, 17, 17]); return; } // the radii as they will be
    const col = t === 'brush' ? st.advas.color : st.brush.color, r = t === 'brush' ? st.advas.r : t === 'modify' ? st.modify.rDraw : st.brush.rOut;
    g.strokeStyle = g.fillStyle = col; path(g, pts, r);
    if (t === 'draw' && st.brush.rIn > 0) { g.globalCompositeOperation = 'destination-out'; path(g, pts, st.brush.rIn); g.globalCompositeOperation = 'source-over'; }
  }
  function strokeEnd() {
    const s = stroke; stroke = null; clearOverlay();
    if (!s || !s.pts.length) return;
    const st = S.settings, pts = s.pts.map(p => [p[0], p[1]]);
    if (App.variant() === 'local-cached') S.traces.push({ r: s.r, pts });
    try {
      if (s.tool === 'draw') { const r = Tools.strokeRaster([pts], st.brush.rOut, st.brush.rIn, st.brush.color); App.newInk(r.r, r.x, r.y); }
      else if (s.tool === 'erase') { const r = Tools.strokeRaster([pts], st.eraser.rOut, st.eraser.rIn, '#000'); if (r.r) App.erase(r.r, r.x, r.y); App.changed(); }
      else if (s.tool === 'modify') { // erase with one radius, then draw with another (erase >= draw)
        const rE = Math.max(st.modify.rErase, st.modify.rDraw);
        const e = Tools.strokeRaster([pts], rE, 0, '#000'); if (e.r) App.erase(e.r, e.x, e.y);
        const d = Tools.strokeRaster([pts], st.modify.rDraw, 0, st.brush.color); App.newInk(d.r, d.x, d.y);
      } else if (s.tool === 'brush') { const r = Tools.advasRaster(s.pts, st.advas, App.background()); App.newInk(r.r, r.x, r.y); }
    } catch (e) { toast(e.message); }
  }
  function tap(p) {
    if (S.pick) {
      S.pick.pts.push(p);
      if (S.pick.pts.length >= S.pick.n) { const k = S.pick; S.pick = null; App.render(); try { const r = k.done(k.pts); if (r && r.catch) r.catch(e => toast(e.message)); } catch (e) { toast(e.message); } }
      App.render(); if (SB.UI) SB.UI.refresh(); return;
    }
    const t = S.tool;
    if (t === 'lineSrc') S.lineSrc.push(p);
    else if (t === 'lineDst') S.lineDst.push(p);
    else if (t === 'cont') S.contPts.push(p);
    else if (t === 'shape') { S.shapePts.push(p); Tools.shapeDone(); }
    else if (t === 'text') Tools.textAt(p);
    else if (t === 'select' || t === 'selectAdd') { const id = App.hit(p[0], p[1]); if (id) App.select(id, t === 'selectAdd'); else if (t === 'select') App.unselect(); }
    App.render(); if (SB.UI) SB.UI.refresh();
  }
  Tools.attach = function () {
    const o = overlay();
    let down = null, longT = null; // the press: where it started (screen px), whether it moved, the mode's verdict
    const stopLong = () => { clearTimeout(longT); longT = null; };
    o.addEventListener('contextmenu', e => { if (S.settings.objMode) e.preventDefault(); });
    o.addEventListener('pointerdown', e => {
      if (S.ended || !S.doc) return;
      R.aaInput(true); // new input: the smooth viewport AA waits
      o.setPointerCapture(e.pointerId);
      S.geom = false;
      if (S.explorer) { toast(_t('히스토리 탐색기를 닫으면 그릴 수 있습니다')); return; }
      const p = App.toCanvas(e.clientX, e.clientY);
      stopLong(); stroke = null; pressT = null;
      const verdict = Tools.objDown(p, e.button === 2);
      down = { cx: e.clientX, cy: e.clientY, moved: false, verdict };
      if (verdict === 'consume') { App.render(); return; }
      if (S.settings.objMode && !S.pick) longT = setTimeout(() => { // held still: the mode's own, whatever the tool started
        longT = null; if (!down || down.moved) return;
        stroke = null; pressT = null; clearOverlay(); down.verdict = 'consume'; Tools.objLong();
      }, LONG_MS);
      if (CONTINUOUS.has(S.tool) && !S.pick) {
        const st = S.settings;
        const r = S.tool === 'erase' ? st.eraser.rOut : S.tool === 'modify' ? st.modify.rDraw : S.tool === 'brush' ? st.advas.r : st.brush.rOut;
        stroke = { tool: S.tool, pts: [[p[0], p[1], 0]], t0: performance.now(), r };
        livePreview();
      } else { stroke = null; pressT = p; }
    });
    o.addEventListener('pointermove', e => {
      if (down && !down.moved && Math.hypot(e.clientX - down.cx, e.clientY - down.cy) > 6) { down.moved = true; stopLong(); }
      if (!stroke) return;
      R.aaInput();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs) { const p = App.toCanvas(ev.clientX, ev.clientY); stroke.pts.push([p[0], p[1], performance.now() - stroke.t0]); }
      schedulePreview();
    });
    const up = e => {
      stopLong(); R.aaInput(false);
      const d = down; down = null;
      if (d && d.verdict === 'consume') { stroke = null; pressT = null; if (e.type === 'pointerup') Tools.objUp(d.moved); App.render(); return; }
      if (d && d.verdict === 'quiet' && !d.moved) { stroke = null; pressT = null; clearOverlay(); App.render(); return; } // the tap only dropped the pick
      if (stroke) strokeEnd();
      else if (pressT) { const p = pressT; pressT = null; if (e.type === 'pointerup') tap([Math.round(p[0]), Math.round(p[1])]); }
      App.render();
    };
    o.addEventListener('pointerup', up);
    o.addEventListener('pointercancel', up);
  };
})(typeof self !== 'undefined' ? self : this);
