/*
 * sboard shape tool geometry: turns a buffer of tapped points into the polylines of a predefined shape.
 * Canvas pixels, y down ("up" = smaller y). Some reference points only lend one component (see `steps`).
 *
 *   KINDS[kind]                      -> { label, icon, steps: [what each point gives] }  (points needed = steps.length)
 *   build(kind, pts, { angle, unit }) -> [polyline, ...]   (angle tool only: angle value, unit 'deg' | 'rad')
 *   toRadians(value, unit)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBShapes = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const KINDS = {
    vline: { label: 'vertical line', icon: '│', steps: ['start point', 'height point (y only)'] },
    hline: { label: 'horizontal line', icon: '─', steps: ['start point', 'width point (x only)'] },
    angle: { label: 'angle', icon: '∠', steps: ['start point (one end)', 'vertex (x only)', 'end point (x + above/below start)'] },
    circle: { label: 'circle', icon: '○', steps: ['center', 'radius point'] },
    ellipse: { label: 'ellipse', icon: '⬭', steps: ['center', 'horizontal radius point (x only)', 'vertical radius point (y only)'] },
    rect: { label: 'rectangle', icon: '▭', steps: ['top-left corner', 'width point (x only)', 'height point (y only)'] },
    square: { label: 'square', icon: '□', steps: ['top-left corner', 'bottom-right corner (larger side wins)'] },
    para: { label: 'parallelogram', icon: '▱', steps: ['left side top', 'left side bottom', 'top side right end (x only)'] },
    rhombus: { label: 'rhombus', icon: '◇', steps: ['top center', 'right end'] },
    rtri: { label: 'right triangle', icon: '◺', steps: ['hypotenuse top end', 'hypotenuse bottom end'] },
  };

  const toRadians = (v, unit) => unit === 'rad' ? v : v * Math.PI / 180;
  const closed = pts => pts.concat([pts[0]]);
  /** Points around an ellipse (a circle when rx = ry); about one vertex per 4 px of perimeter. */
  function ellipse(cx, cy, rx, ry) {
    const per = 2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2);
    const n = Math.max(24, Math.min(720, Math.ceil(per / 4)));
    const pts = [];
    for (let k = 0; k < n; k++) { const t = 2 * Math.PI * k / n; pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    return closed(pts);
  }

  /*
   * Angle: the first side runs horizontally from the start point S to the vertex V = (V.x, S.y). The second side
   * leaves V at the given angle from the first side, turning up when the end point E is above S (E.y < S.y), else down.
   * It ends at E's x; on a near-vertical side (|cos| < 0.2 from horizontal) its length is |E.x - V.x| instead.
   */
  function angleSides(S, Vp, E, theta) {
    const V = [Vp[0], S[1]];
    const ux = Math.sign(S[0] - V[0]);
    if (!ux) throw new Error('the vertex must lie left or right of the start point');
    if (!(theta > 0 && theta < 2 * Math.PI)) throw new Error('the angle must be between 0 and 360° (2π)');
    const up = E[1] < S[1];
    const d = [ux * Math.cos(theta), (up ? -1 : 1) * Math.sin(theta)];
    const hx = Math.abs(E[0] - V[0]);
    let L = Math.abs(d[0]) >= 0.2 ? hx / Math.abs(d[0]) : hx;
    if (L < 1) L = Math.abs(S[0] - V[0]);
    return [[S, V, [V[0] + d[0] * L, V[1] + d[1] * L]]];
  }

  function build(kind, pts, opt) {
    const K = KINDS[kind];
    if (!K) throw new Error(`unknown shape: ${kind}`);
    if (!pts || pts.length < K.steps.length) throw new Error(`${K.label} needs ${K.steps.length} points`);
    const [a, b, c] = pts;
    switch (kind) {
      case 'vline': return [[a, [a[0], b[1]]]];
      case 'hline': return [[a, [b[0], a[1]]]];
      case 'angle': return angleSides(a, b, c, toRadians(Number((opt || {}).angle), (opt || {}).unit));
      case 'circle': { const r = Math.hypot(b[0] - a[0], b[1] - a[1]); return [ellipse(a[0], a[1], r, r)]; }
      case 'ellipse': return [ellipse(a[0], a[1], Math.abs(b[0] - a[0]), Math.abs(c[1] - a[1]))];
      case 'rect': { const x = b[0], y = c[1]; return [closed([a, [x, a[1]], [x, y], [a[0], y]])]; }
      case 'square': {
        const dx = b[0] - a[0], dy = b[1] - a[1], s = Math.max(Math.abs(dx), Math.abs(dy));
        const x = a[0] + (dx < 0 ? -s : s), y = a[1] + (dy < 0 ? -s : s);
        return [closed([a, [x, a[1]], [x, y], [a[0], y]])];
      }
      case 'para': { const w = c[0] - a[0]; return [closed([a, [a[0] + w, a[1]], [b[0] + w, b[1]], b])]; }
      case 'rhombus': {
        // four right triangles around the center (top.x, right.y); only their hypotenuses are kept
        const cx = a[0], cy = b[1], hw = Math.abs(b[0] - cx), hh = cy - a[1];
        return [closed([a, [cx + hw, cy], [cx, cy + hh], [cx - hw, cy]])];
      }
      case 'rtri': return [closed([a, b, [a[0], b[1]]])]; // right angle below the top end
    }
  }

  return { KINDS, build, toRadians };
});
