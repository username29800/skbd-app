/*
 * sboard raster operations (shared by the server and the pad). Pure JS on { t:'r', w, h, data: RGBA straight alpha },
 * so both ends compute the same derived rasters from the same recipe (see history.js):
 *
 *   resize(r, w, h)                    top-left anchored; destructive on shrink, transparent where it grows
 *   merge(box, parts)                  parts [{ r, x, y }] (canvas coords) composited bottom-first into the box
 *   subtract(base, bx, by, cuts)       base keeps its box; its alpha is cut by every cut's alpha
 *   capture(box, mask, parts)          parts composited in the box, then kept only where the mask has ink
 *   filled(w, h, rgba)                 a fully filled raster (extract segment)
 *   strokeRaster(polys, rOut, rIn, rgba)  di-radial stroke: pixels whose distance to the path is in [rIn, rOut]
 *   compose(state, getRaster, bg)      the whole canvas (tests, server-side exports)
 *   encodePNG(r, deflateSync)          RGBA PNG bytes
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBRaster = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const blank = (w, h) => ({ t: 'r', w: Math.max(0, w | 0), h: Math.max(0, h | 0), data: new Uint8ClampedArray(Math.max(0, w | 0) * Math.max(0, h | 0) * 4) });

  function resize(r, w, h) {
    const out = blank(w, h), cw = Math.min(w, r.w), ch = Math.min(h, r.h);
    for (let y = 0; y < ch; y++) out.data.set(r.data.subarray(y * r.w * 4, (y * r.w + cw) * 4), y * w * 4);
    return out;
  }
  /** source-over of src (at ox, oy in dst coords) onto dst, in place */
  function over(dst, src, ox, oy) {
    const x0 = Math.max(0, ox), y0 = Math.max(0, oy), x1 = Math.min(dst.w, ox + src.w), y1 = Math.min(dst.h, oy + src.h);
    const D = dst.data, S = src.data;
    for (let y = y0; y < y1; y++) {
      let di = (y * dst.w + x0) * 4, si = ((y - oy) * src.w + (x0 - ox)) * 4;
      for (let x = x0; x < x1; x++, di += 4, si += 4) {
        const sa = S[si + 3];
        if (!sa) continue;
        if (sa === 255 || !D[di + 3]) { D[di] = S[si]; D[di + 1] = S[si + 1]; D[di + 2] = S[si + 2]; D[di + 3] = sa; continue; }
        const a = sa / 255, b = D[di + 3] / 255 * (1 - a), oa = a + b;
        D[di] = Math.round((S[si] * a + D[di] * b) / oa);
        D[di + 1] = Math.round((S[si + 1] * a + D[di + 1] * b) / oa);
        D[di + 2] = Math.round((S[si + 2] * a + D[di + 2] * b) / oa);
        D[di + 3] = Math.round(oa * 255);
      }
    }
    return dst;
  }
  function merge(box, parts) {
    const out = blank(box.w, box.h);
    for (const p of parts) over(out, p.r, p.x - box.x, p.y - box.y);
    return out;
  }
  function subtract(base, bx, by, cuts) {
    const out = { t: 'r', w: base.w, h: base.h, data: new Uint8ClampedArray(base.data) };
    for (const c of cuts) {
      const ox = c.x - bx, oy = c.y - by;
      const x0 = Math.max(0, ox), y0 = Math.max(0, oy), x1 = Math.min(out.w, ox + c.r.w), y1 = Math.min(out.h, oy + c.r.h);
      for (let y = y0; y < y1; y++) {
        let di = (y * out.w + x0) * 4 + 3, si = ((y - oy) * c.r.w + (x0 - ox)) * 4 + 3;
        for (let x = x0; x < x1; x++, di += 4, si += 4) {
          const ca = c.r.data[si];
          if (ca) out.data[di] = Math.round(out.data[di] * (255 - ca) / 255);
        }
      }
    }
    return out;
  }
  function capture(box, mask, parts) {
    const out = merge(box, parts), ox = mask.x - box.x, oy = mask.y - box.y;
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      const i = (y * out.w + x) * 4 + 3, mx = x - ox, my = y - oy;
      const ma = mx >= 0 && my >= 0 && mx < mask.r.w && my < mask.r.h ? mask.r.data[(my * mask.r.w + mx) * 4 + 3] : 0;
      out.data[i] = Math.round(out.data[i] * ma / 255);
    }
    return out;
  }
  function filled(w, h, rgba) {
    const r = blank(w, h), c = rgba || [0, 0, 0, 255];
    for (let i = 0; i < r.data.length; i += 4) { r.data[i] = c[0]; r.data[i + 1] = c[1]; r.data[i + 2] = c[2]; r.data[i + 3] = c[3]; }
    return r;
  }
  const isEmpty = r => { for (let i = 3; i < r.data.length; i += 4) if (r.data[i]) return false; return true; };

  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  /** -> { x, y, r } | null (the stroke's own box, canvas coords) */
  function strokeRaster(polys, rOut, rIn, rgba) {
    rOut = Math.max(0.5, +rOut || 0); rIn = Math.max(0, Math.min(+rIn || 0, rOut));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pl of polys) for (const p of pl) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    if (!isFinite(x0)) return null;
    const X = Math.floor(x0 - rOut - 1), Y = Math.floor(y0 - rOut - 1), W = Math.ceil(x1 + rOut + 1) - X, H = Math.ceil(y1 + rOut + 1) - Y;
    const r = blank(W, H), c = rgba || [17, 17, 17, 255];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = X + x + 0.5, py = Y + y + 0.5;
      let d = Infinity;
      for (const pl of polys) {
        if (pl.length === 1) d = Math.min(d, Math.hypot(px - pl[0][0], py - pl[0][1]));
        for (let i = 1; i < pl.length; i++) d = Math.min(d, segDist(px, py, pl[i - 1][0], pl[i - 1][1], pl[i][0], pl[i][1]));
      }
      let a = Math.min(1, Math.max(0, rOut + 0.5 - d));
      if (rIn > 0) a = Math.min(a, Math.min(1, Math.max(0, d - rIn + 0.5)));
      if (a > 0) { const i = (y * W + x) * 4; r.data[i] = c[0]; r.data[i + 1] = c[1]; r.data[i + 2] = c[2]; r.data[i + 3] = Math.round(a * c[3]); }
    }
    return { x: X, y: Y, r };
  }
  /* advas monolithic soft strokes: the pen path is sampled every `step` px; every pixel inside the stroke gets a weight
     from its distance to that sampled path (1 on the path, 0 at the radius), and the whole stroke is filled once (no dabs
     piling up). soft: colour fades toward the canvas background and alpha fades too; soft-pastel: colour fades, alpha stays. */
  function samplePath(pts, step) {
    const out = [[pts[0][0], pts[0][1]]]; let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!d) continue;
      let t = step - carry;
      while (t <= d) { out.push([a[0] + (b[0] - a[0]) * t / d, a[1] + (b[1] - a[1]) * t / d]); t += step; }
      carry = (carry + d) % step;
    }
    const last = pts[pts.length - 1];
    if (Math.hypot(last[0] - out[out.length - 1][0], last[1] - out[out.length - 1][1]) > 0.01) out.push([last[0], last[1]]);
    return out;
  }
  /** -> { x, y, w, h, weight: Float32Array } (weight 0..1 for every pixel of the stroke's box); clip { x, y, w, h }:
      the box kept inside it (the canvas), w / h 0 when the stroke is wholly outside */
  function strokeWeights(pts, radius, step, clip) {
    const r = Math.max(0.5, +radius || 1), S = samplePath(pts, Math.max(0.5, step || r / 4));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of S) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    let X = Math.floor(x0 - r - 1), Y = Math.floor(y0 - r - 1), XE = Math.ceil(x1 + r + 1), YE = Math.ceil(y1 + r + 1);
    if (clip) { X = Math.max(X, clip.x); Y = Math.max(Y, clip.y); XE = Math.min(XE, clip.x + clip.w); YE = Math.min(YE, clip.y + clip.h); }
    const W = Math.max(0, XE - X), Hh = Math.max(0, YE - Y);
    const dist = new Float32Array(W * Hh).fill(Infinity);
    const segs = S.length === 1 ? [[S[0], S[0]]] : S.slice(1).map((p, i) => [S[i], p]);
    for (const [a, b] of segs) { // each sampled piece only touches the pixels within r of it
      const bx0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r - 1 - X)), bx1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0]) + r + 1 - X));
      const by0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r - 1 - Y)), by1 = Math.min(Hh - 1, Math.ceil(Math.max(a[1], b[1]) + r + 1 - Y));
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
        const d = segDist(X + x + 0.5, Y + y + 0.5, a[0], a[1], b[0], b[1]), k = y * W + x;
        if (d < dist[k]) dist[k] = d;
      }
    }
    const weight = new Float32Array(W * Hh);
    for (let k = 0; k < weight.length; k++) { const w = 1 - dist[k] / r; weight[k] = w > 0 ? w : 0; }
    return { x: X, y: Y, w: W, h: Hh, weight };
  }
  /** mode 'soft' | 'soft-pastel'; rgb / bg: [r, g, b] -> { x, y, r } (r null: nothing inside clip) */
  function softStroke(pts, radius, rgb, bg, mode, step, clip) {
    const f = strokeWeights(pts, radius, step, clip);
    if (!f.w || !f.h) return { x: f.x, y: f.y, r: null };
    const out = blank(f.w, f.h), D = out.data;
    for (let k = 0; k < f.weight.length; k++) {
      const w = f.weight[k]; if (!w) continue;
      const i = k * 4;
      D[i] = Math.round(bg[0] + (rgb[0] - bg[0]) * w); D[i + 1] = Math.round(bg[1] + (rgb[1] - bg[1]) * w); D[i + 2] = Math.round(bg[2] + (rgb[2] - bg[2]) * w);
      D[i + 3] = mode === 'soft' ? Math.round(255 * w) : 255;
    }
    return { x: f.x, y: f.y, r: out };
  }
  /* scribe (fountain pen): the radius grows with the time the pen is down (a logarithm of the time) and shrinks with
     the distance moved (a rational function: 1 / decrease = (d + D) / (R d)); kGrow / kShrink set how fast.
     0 <= radius <= R (the brush radius). */
  const SCRIBE_T = 30, SCRIBE_D = 150;
  function scribeRadius(R, tMs, dist, kGrow, kShrink) {
    const kg = Math.max(0.01, +kGrow || 1), ks = Math.max(0.01, +kShrink || 1);
    const grow = Math.min(R, R * Math.log(1 + kg * Math.max(0, tMs) / SCRIBE_T) / Math.log(1 + 10));
    const D = SCRIBE_D / ks, shrink = R * dist / (dist + D);
    return Math.max(0, Math.min(R, grow - shrink));
  }
  /* The scribe radius is not one value for the whole pen stroke. The stroke is the chain of short strokes between the
     pen's samples, and each one gets its own radius, worked out when it is made at the current pen position: from the
     time the pen spent and the distance it moved over that new short stroke and the k short strokes just before it in
     time (default 42). A pause makes the next short strokes thick, a quick move thin, and a long stroke does not thin
     out for good.
     pts: [[x, y, ms since pen down], ...] -> radii[i] for the short stroke from pts[i - 1] to pts[i] (radii[0]: the
     first point alone). */
  function scribeRadii(pts, R, kGrow, kShrink, k) {
    k = Math.max(0, Math.round(k == null ? 42 : +k));
    const n = pts.length, radii = new Array(n).fill(0), len = [0];
    for (let i = 1; i < n; i++) len.push(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    let dist = 0;
    for (let i = 0; i < n; i++) {
      // the window: the new short stroke (i) and the k before it (i - k .. i), timed from the point before them
      dist += len[i];
      const from = i - k - 1;
      if (from >= 1) dist -= len[from];
      const t0 = from >= 0 ? (pts[from][2] || 0) : 0;
      radii[i] = scribeRadius(R, Math.max(0, (pts[i][2] || 0) - t0), Math.max(0, dist), kGrow, kShrink);
    }
    return radii;
  }
  function compose(state, getRaster, bg) {
    const out = bg ? filled(state.w, state.h, bg) : blank(state.w, state.h);
    for (const id of state.order) {
      const g = state.segs[id], r = getRaster(g.src);
      if (r && r.t === 'r') over(out, r, g.x, g.y);
    }
    return out;
  }

  /* ---------------- PNG (RGBA 8-bit) ---------------- */
  let CRC;
  function crc32(u8) {
    if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  /* a small zlib stream for encodePNG where no deflate is at hand (the browser pad): one fixed-Huffman block whose only
     matches are runs (distance 1). Flat pictures, like a new blank image segObj, come out a few kilobytes. */
  const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  function deflateRuns(u8) {
    const out = [0x78, 0x01]; let acc = 0, nb = 0;
    const bits = (v, n) => { for (let i = 0; i < n; i++) { acc |= ((v >> i) & 1) << nb; if (++nb === 8) { out.push(acc); acc = 0; nb = 0; } } };
    const huff = (code, len) => { for (let i = len - 1; i >= 0; i--) bits((code >> i) & 1, 1); };
    const sym = v => { if (v < 144) huff(0x30 + v, 8); else if (v < 256) huff(0x190 + v - 144, 9); else if (v < 280) huff(v - 256, 7); else huff(0xc0 + v - 280, 8); };
    bits(1, 1); bits(1, 2); // the last block, fixed Huffman codes
    const n = u8.length;
    for (let i = 0; i < n;) {
      if (i > 0 && u8[i] === u8[i - 1]) {
        let L = 0; while (L < 258 && i + L < n && u8[i + L] === u8[i - 1]) L++;
        if (L >= 3) {
          let k = LEN_BASE.length - 1; while (LEN_BASE[k] > L) k--;
          sym(257 + k); bits(L - LEN_BASE[k], LEN_EXTRA[k]); huff(0, 5); // distance 1: code 0, no extra bits
          i += L; continue;
        }
      }
      sym(u8[i++]);
    }
    sym(256); if (nb) out.push(acc);
    let a = 1, b = 0; for (let i = 0; i < n; i++) { a = (a + u8[i]) % 65521; b = (b + a) % 65521; }
    out.push(b >>> 8 & 255, b & 255, a >>> 8 & 255, a & 255);
    return Uint8Array.from(out);
  }
  function encodePNG(r, deflateSync) {
    const raw = new Uint8Array((r.w * 4 + 1) * r.h);
    for (let y = 0; y < r.h; y++) { raw[y * (r.w * 4 + 1)] = 0; raw.set(r.data.subarray(y * r.w * 4, (y + 1) * r.w * 4), y * (r.w * 4 + 1) + 1); }
    const chunks = [];
    const chunk = (type, data) => {
      const len = new Uint8Array(4), body = new Uint8Array(4 + data.length), crc = new Uint8Array(4);
      new DataView(len.buffer).setUint32(0, data.length);
      for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
      body.set(data, 4);
      new DataView(crc.buffer).setUint32(0, crc32(body));
      chunks.push(len, body, crc);
    };
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
    dv.setUint32(0, r.w); dv.setUint32(4, r.h); ihdr[8] = 8; ihdr[9] = 6;
    chunk('IHDR', ihdr); chunk('IDAT', new Uint8Array((deflateSync || deflateRuns)(raw))); chunk('IEND', new Uint8Array(0));
    const total = 8 + chunks.reduce((n, c) => n + c.length, 0), out = new Uint8Array(total);
    out.set([137, 80, 78, 71, 13, 10, 26, 10]);
    let o = 8; for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
  /* smooth viewport: a zoomed-in view (scale > 1 screen px per canvas px) antialiased from the stroke's edge points.
     src { w, h, data } is the visible part of the canvas, composited at canvas resolution (straight, not premultiplied,
     RGBA). Edge points are the pixels where ink meets empty canvas (a 3x3 alpha range near full). Their colour is
     diffused outward first (every empty pixel next to ink takes the alpha-weighted colour of the ink around it), so the
     edge never fades toward black; then each screen pixel takes the bilinear alpha and colour, and near edge points the
     alpha is steepened so the edge is `dist` screen pixels wide wherever the canvas pixel's coverage puts it (the AA
     distance: default 1, at most one canvas pixel, i.e. `scale` screen pixels, where it is the plain bilinear edge).
     Soft brushes (gradual alpha) keep their gradient. -> Uint8ClampedArray, ow x oh, screen pixel (i, j) at canvas pixel
     ((i + 0.5) / scale - 0.5, (j + 0.5) / scale - 0.5) of src
     aaSteps is the same work as a generator: it yields after every row, so a caller can spread it over many short
     slices and pause it when new input arrives */
  function* aaSteps(src, scale, ow, oh, dist) {
    const W = src.w, Hh = src.h, D = src.data, N = W * Hh;
    const s = Math.max(1, scale), aaw = Math.min(s, Math.max(0.25, dist == null ? 1 : +dist || 1)); // AA width, screen px
    const A = new Float32Array(N), C = new Float32Array(N * 3), has = new Uint8Array(N);
    for (let k = 0; k < N; k++) { const a = D[k * 4 + 3]; A[k] = a / 255; if (a) { has[k] = 1; C[k * 3] = D[k * 4]; C[k * 3 + 1] = D[k * 4 + 1]; C[k * 3 + 2] = D[k * 4 + 2]; } }
    for (let pass = 0; pass < 2; pass++) { // colour diffusion: two rings out from the ink (as far as the bilinear reach)
      const add = [];
      for (let y = 0; y < Hh; y++, yield) for (let x = 0; x < W; x++) {
        const k = y * W + x; if (has[k]) continue;
        let wsum = 0, r = 0, g = 0, b = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= Hh) continue;
          const q = yy * W + xx; if (has[q] !== 1) continue;
          const w = pass ? 1 : Math.max(A[q], 1e-3); wsum += w; r += C[q * 3] * w; g += C[q * 3 + 1] * w; b += C[q * 3 + 2] * w;
        }
        if (wsum) add.push(k, r / wsum, g / wsum, b / wsum);
      }
      for (let i = 0; i < add.length; i += 4) { const k = add[i]; has[k] = 2; C[k * 3] = add[i + 1]; C[k * 3 + 1] = add[i + 2]; C[k * 3 + 2] = add[i + 3]; }
      for (let k = 0; k < N; k++) if (has[k] === 2) has[k] = 1;
    }
    const E = new Float32Array(N); // edge strength: the alpha range of the 3x3 around each pixel
    for (let y = 0; y < Hh; y++, yield) for (let x = 0; x < W; x++) {
      let lo = 1, hi = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy, a = xx < 0 || yy < 0 || xx >= W || yy >= Hh ? 0 : A[yy * W + xx];
        if (a < lo) lo = a; if (a > hi) hi = a;
      }
      const t = Math.min(1, Math.max(0, (hi - lo - 0.5) / 0.4)); E[y * W + x] = t * t * (3 - 2 * t);
    }
    const out = new Uint8ClampedArray(ow * oh * 4);
    const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= Hh ? -1 : y * W + x);
    for (let j = 0; j < oh; j++) {
      const v = (j + 0.5) / s - 0.5, y0 = Math.floor(v), fy = v - y0;
      for (let i = 0; i < ow; i++) {
        const u = (i + 0.5) / s - 0.5, x0 = Math.floor(u), fx = u - x0;
        const ks = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
        const ws = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
        let a = 0, e = 0, cw = 0, r = 0, g = 0, b = 0;
        for (let n = 0; n < 4; n++) {
          const k = ks[n]; if (k < 0) continue;
          a += A[k] * ws[n]; if (E[k] > e) e = E[k];
          if (has[k]) { cw += ws[n]; r += C[k * 3] * ws[n]; g += C[k * 3 + 1] * ws[n]; b += C[k * 3 + 2] * ws[n]; }
        }
        if (e > 0) { const sharp = Math.min(1, Math.max(0, (a - 0.5) * s / aaw + 0.5)); a += (sharp - a) * e; }
        if (a <= 0 || !cw) continue;
        const o = (j * ow + i) * 4;
        out[o] = r / cw; out[o + 1] = g / cw; out[o + 2] = b / cw; out[o + 3] = a * 255;
      }
      yield;
    }
    return out;
  }
  /** aaSteps run to the end in one go */
  function aaUpscale(src, scale, ow, oh, dist) {
    const it = aaSteps(src, scale, ow, oh, dist);
    for (;;) { const r = it.next(); if (r.done) return r.value; }
  }
  return { blank, resize, over, merge, subtract, capture, filled, isEmpty, strokeRaster, samplePath, strokeWeights, softStroke, scribeRadius, scribeRadii, aaSteps, aaUpscale, compose, encodePNG, deflateRuns, crc32 };
});
