/* sboard pad: the segment source buffer on the browser side and drawing a state (shared by the pad and the display). */
(function (root) {
  'use strict';
  const SB = root.SB, H = root.SBHistory;
  const sources = new H.Sources();
  const bitmaps = new Map(), images = new Map();
  const wanted = new Set();
  let fetchT = null;
  const Render = { sources, onReady: null };

  const ICONS = [[/^image\//, '🖼'], [/^audio\//, '🎵'], [/^video\//, '🎬'], [/pdf/, '📕'], [/markdown/, '📝'], [/xml|html/, '🏷'], [/^text\//, '📄'], [/plc/, '🗂'], [/vobj|octet/, '📦']];
  Render.iconOf = mime => { for (const [re, ic] of ICONS) if (re.test(mime || '')) return ic; return '📦'; };

  /** a canvas element with the source's pixels, or null (then it is fetched and onReady() runs when it is here) */
  Render.drawable = function (id) {
    if (bitmaps.has(id)) return bitmaps.get(id);
    let s = null;
    try { s = sources.get(id); } catch (e) { s = null; }
    if (!s) { want(id); return null; }
    if (s.t !== 'r') return null;
    const c = document.createElement('canvas'); c.width = Math.max(1, s.w); c.height = Math.max(1, s.h);
    if (s.w && s.h) c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(s.data), s.w, s.h), 0, 0);
    bitmaps.set(id, c);
    return c;
  };
  /** an object source (segObj / attachment) or null (fetched) */
  Render.object = function (id) { const s = sources.get(id); if (!s) want(id); return s && s.t === 'o' ? s : null; };
  function want(id) {
    if (!id || wanted.has(id)) return;
    wanted.add(id);
    clearTimeout(fetchT); fetchT = setTimeout(Render.fetchWanted, 20);
  }
  Render.fetchWanted = async function () {
    const ids = Array.from(wanted).filter(id => !sources.has(id)); wanted.clear();
    if (!ids.length) return;
    try {
      for (let i = 0; i < ids.length; i += 400) {
        const r = await SB.Net.post('/sources', { ids: ids.slice(i, i + 400) });
        for (const id in r.sources) sources.putText(id, r.sources[id]);
      }
    } catch (e) { setTimeout(() => ids.forEach(want), 3000); return; }
    if (Render.onReady) Render.onReady();
  };
  /** make sure every source of a state is here (or on its way) */
  Render.prefetch = function (st) { for (const id of st.order) { const g = st.segs[id]; if (g.k === 'o') Render.object(g.src); else Render.drawable(g.src); } };
  Render.ensure = async function (ids) { ids.forEach(id => { try { if (!sources.get(id)) want(id); } catch (e) { want(id); } }); await Render.fetchWanted(); };

  function imageOf(id, s) {
    if (images.has(id)) return images.get(id);
    images.set(id, null);
    const blob = new Blob([s.data], { type: s.mime });
    (root.createImageBitmap ? createImageBitmap(blob) : Promise.reject()).then(b => { images.set(id, b); if (Render.onReady) Render.onReady(); }).catch(() => images.set(id, false));
    return null;
  }
  function drawObject(ctx, g, s, scale) {
    ctx.save();
    if (s && s.role === 'attachment' && /^image\//.test(s.mime)) {
      const img = imageOf(g.src, s);
      if (img) { ctx.drawImage(img, g.x, g.y, g.w, g.h); ctx.restore(); return; }
    }
    const side = Math.min(g.w, g.h);
    ctx.fillStyle = 'rgba(127,127,127,0.12)'; ctx.strokeStyle = 'rgba(127,127,127,0.6)'; ctx.lineWidth = 1 / scale;
    ctx.fillRect(g.x, g.y, side, side); ctx.strokeRect(g.x, g.y, side, side);
    ctx.font = `${Math.round(side * 0.42)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#333';
    ctx.fillText(s ? Render.iconOf(s.mime) : '…', g.x + side / 2, g.y + side * 0.42);
    const name = s ? s.name : '';
    ctx.font = `${Math.max(9, Math.round(side * 0.13))}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.65)'; const tw = Math.min(ctx.measureText(name).width + 8, side * 2);
    ctx.fillRect(g.x + side / 2 - tw / 2, g.y + side * 0.78, tw, side * 0.18);
    ctx.fillStyle = '#fff'; ctx.fillText(name.length > 28 ? name.slice(0, 26) + '…' : name, g.x + side / 2, g.y + side * 0.87, side * 2);
    ctx.restore();
  }
  /** segObj segments (not attachments) are always shown on top; one still loading counts as segObj */
  Render.isTop = function (g) {
    if (!g || g.k !== 'o') return false;
    let s = null; try { s = sources.get(g.src); } catch (e) { s = null; }
    return !s || s.role !== 'attachment';
  };
  /** draws the segments of st (ctx in canvas coordinates). o: { alpha, scale, layer: 'base' | 'top' (default: both),
      smooth: 'smooth' (default) | 'pixel' (how a zoomed-in view shows the stretched pixels; 'aa', the smooth viewport,
      is drawn by drawSmoothViewport and falls back to 'smooth' here) } */
  Render.drawState = function (ctx, st, o) {
    o = o || {};
    ctx.save();
    if (o.alpha != null) ctx.globalAlpha = o.alpha;
    /* segments are stored at the canvas's own resolution, so a zoomed-in view stretches each canvas pixel over several
       screen pixels: o.smooth 'pixel' shows them as crisp squares, anything else (the default) interpolates them smoothly */
    const smooth = o.smooth !== 'pixel';
    ctx.imageSmoothingEnabled = smooth;
    if (smooth) ctx.imageSmoothingQuality = 'high';
    const order = root.SBHistory.displayOrder(st, (id, g) => Render.isTop(g));
    for (const id of order) {
      const g = st.segs[id];
      if (o.layer && (o.layer === 'top') !== Render.isTop(g)) continue;
      if (o.skip && o.skip.has(id)) continue;
      if (g.k === 'o') { drawObject(ctx, g, Render.object(g.src), o.scale || 1); continue; }
      const c = Render.drawable(g.src);
      if (c) ctx.drawImage(c, g.x, g.y);
    }
    ctx.restore();
  };
  /** several states (main, then the virtual layer): every raster first, then every segObj on top */
  Render.drawLayers = function (ctx, states, o) {
    states = states.filter(Boolean);
    for (const layer of ['base', 'top']) for (const st of states) Render.drawState(ctx, st, Object.assign({}, o, { layer }));
  };
  /* smooth viewport: whenever the view's scale is over 1 (a viewport, or with none a small canvas or a high-density
     screen), the raster segments of the visible region are composited at canvas
     resolution and then antialiased at screen resolution from their edge points (SBRaster.aaUpscale); segObj segments
     are drawn on top as usual. The result is kept until the states, the view or the region change.
     Returns false (nothing drawn) when it does not apply or is not ready yet: then draw the usual way. */
  let aaCache = null, aaRunning = false, aaRetry = null, aaLastInput = -Infinity, aaPenDown = false;
  const AA_MAX = 16e6; // screen pixels (a whole 4K screen fits): past this the usual smoothing is used
  const AA_IDLE = 300, AA_SLICE = 8; // ms: quiet time after the last input before AA work goes on; work per slice
  const now = () => (root.performance ? root.performance.now() : Date.now());
  /* The AA queue: AA work is never done inside a draw. A draw that needs a new AA picture registers a job here (one
     per target; a newer job for the same target replaces the queued one), and the queue works through its jobs in
     short slices (SBRaster.aaSteps yields after every row). New input (a pen down, a stroke, a pen up) holds the
     queue: the job in progress keeps what it has done and waits, and the queue goes on once the pen is up and AA_IDLE
     ms have passed with no input. Meanwhile the view is drawn the usual way (smooth) and the finished AA replaces it. */
  const aaQueue = [];
  Render.aaInput = function (down) {
    aaLastInput = now();
    if (down === true) aaPenDown = true; else if (down === false) aaPenDown = false;
    if (!aaPenDown) aaWake();
  };
  /** whether AA work is held by input now */
  Render.aaHeld = () => aaPenDown || now() - aaLastInput < AA_IDLE;
  /** the queue as it stands: [{ target, key, rows: rows done so far }] */
  Render.aaQueue = () => aaQueue.map(j => ({ target: j.target, key: j.key, rows: j.rows }));
  Render.aaBusy = () => aaQueue.length > 0;
  function aaWake() { // go on (and draw again) once the input has been quiet long enough
    clearTimeout(aaRetry);
    aaRetry = setTimeout(() => { aaRetry = null; if (Render.onReady) Render.onReady(); aaPump(); }, Math.max(0, AA_IDLE - (now() - aaLastInput)) + 16);
  }
  function aaEnqueue(job) {
    for (let i = aaQueue.length - 1; i >= 0; i--) if (aaQueue[i].target === job.target) aaQueue.splice(i, 1);
    aaQueue.push(job); aaPump();
  }
  function aaPump() { if (!aaRunning && aaQueue.length) { aaRunning = true; setTimeout(aaSlice, 0); } }
  function aaSlice() {
    aaRunning = false;
    if (!aaQueue.length) return;
    if (Render.aaHeld()) { if (!aaPenDown) aaWake(); return; } // held: the job keeps its place and its progress
    const job = aaQueue[0], t0 = now();
    if (!job.it) job.it = job.start(); // the composite is taken when the job first runs
    while (now() - t0 < AA_SLICE) {
      const r = job.it.next(); job.rows++;
      if (r.done) {
        aaQueue.shift();
        const out = document.createElement('canvas'); out.width = job.ow; out.height = job.oh;
        out.getContext('2d').putImageData(new ImageData(r.value, job.ow, job.oh), 0, 0);
        job.done(out);
        break;
      }
    }
    aaPump();
  }
  Render.drawSmoothViewport = function (ctx, states, v, r, o) {
    states = states.filter(Boolean);
    const ow = Math.ceil(r.w * v.scale), oh = Math.ceil(r.h * v.scale), dist = o && o.aaDist != null ? +o.aaDist : 1;
    if (!(v.scale > 1) || !states.length || ow * oh > AA_MAX || typeof document === 'undefined') return false;
    const key = [v.scale, r.x, r.y, r.w, r.h, dist].concat(states.map(st => st.w + 'x' + st.h + ';' + st.order.map(id => { const g = st.segs[id]; return id + ':' + g.src + ':' + g.x + ',' + g.y + (Render.drawable(g.src) ? '' : '?'); }).join('|'))).join('#');
    if (!aaCache || aaCache.key !== key) {
      if (!aaQueue.some(j => j.key === key)) aaEnqueue({
        target: 'view', key, ow, oh, rows: 0, it: null,
        start() {
          const comp = document.createElement('canvas'); comp.width = Math.max(1, r.w); comp.height = Math.max(1, r.h);
          const cg = comp.getContext('2d'); cg.translate(-r.x, -r.y);
          for (const st of states) Render.drawState(cg, st, { layer: 'base', smooth: 'pixel' });
          const img = cg.getImageData(0, 0, comp.width, comp.height);
          return root.SBRaster.aaSteps({ w: img.width, h: img.height, data: img.data }, v.scale, ow, oh, dist);
        },
        done(out) { aaCache = { key, out }; if (Render.onReady) Render.onReady(); },
      });
      return false; // drawn the usual way until the AA is ready
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(aaCache.out, Math.round(v.ox), Math.round(v.oy)); ctx.restore();
    for (const st of states) Render.drawState(ctx, st, Object.assign({}, o, { layer: 'top' }));
    return true;
  };
  /* exports: the smooth viewport AA at an export scale. raster { w, h, data } (canvas resolution) -> a Promise of
     { w: w * scale, h: h * scale, data }, worked out in slices so the page stays responsive during a long export */
  const EXPORT_MAX = 64e6; // output pixels
  Render.exportScale = function (w, h, want) {
    let s = Math.max(1, Math.min(8, Math.round(+want || 2)));
    while (s > 1 && w * s * h * s > EXPORT_MAX) s--;
    return s;
  };
  Render.aaRaster = async function (raster, scale, dist) {
    const ow = raster.w * scale, oh = raster.h * scale;
    const it = root.SBRaster.aaSteps(raster, scale, ow, oh, dist == null ? 1 : dist);
    let t0 = now();
    for (;;) {
      const r = it.next();
      if (r.done) return { w: ow, h: oh, data: r.value };
      if (now() - t0 > 30) { await new Promise(res => setTimeout(res, 0)); t0 = now(); }
    }
  };
  /** the canvas as one picture (exports; canvas to snippet): an offscreen canvas element */
  Render.compose = function (st, vst, bg) {
    const c = document.createElement('canvas'); c.width = st.w; c.height = st.h;
    const g = c.getContext('2d');
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, st.w, st.h); }
    Render.drawLayers(g, [st, vst]);
    return c;
  };
  /** pixels of a canvas element region -> raster source */
  Render.rasterOf = function (canvas, x, y, w, h) {
    const d = canvas.getContext('2d').getImageData(x || 0, y || 0, w || canvas.width, h || canvas.height);
    return { t: 'r', w: d.width, h: d.height, data: new Uint8ClampedArray(d.data) };
  };
  Render.forget = () => { bitmaps.clear(); };
  SB.Render = Render;
})(typeof self !== 'undefined' ? self : this);
