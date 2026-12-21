/*
 * sboard history model (shared by the server and the pad).
 *
 * One history entry per change, per canvas:
 *     <compressCount>:<historyIndex> = <segmentId>+<OP>:<p1>,<p2>,...
 *
 *   NEW  seg = the new segment     x,y,w,h,<src>      <src>: "src:<id>" stored, or the source text on the wire (codec.js)
 *   DEL  seg = target              -
 *   RSZ  seg = target              w,h                top-left anchored, destructive on shrink (derived raster)
 *   POS  seg = target              x,y                top-left
 *   DUP  seg = the new segment     from,x,y           shares the source of `from`
 *   MRG  seg = target              other,...          the others are composited into the target (z-order kept) and their
 *                                                     references are removed (copied into this line, kept in history)
 *   SUB  seg = target              other,...          the others' ink is cut out of the target; their references removed
 *   CAP  seg = the new segment     mask,src,...       capture: the sources composited on the mask's box, kept only where the
 *                                                     mask has ink, as a new segment on top; mask and sources unchanged
 *   ORD  seg = target              top | bottom       z-order
 *   CSZ  seg = a temporary 1x1     w,h                canvas resize: the id of a temporary empty 1x1 segment that is created
 *                                                     for the entry and removed again (canvas size has no upper limit)
 *
 * Buffers of a canvas: base (snapshot before the backup), backup (latest KEEP entries of the last compaction), history
 * (indices 0..1023), cursor (how many timeline entries are applied: undo / redo move it, no branching: an entry appended
 * behind an undone one drops the undone tail).
 * Compaction (history full): new backup -> recent history saved -> base snapshot saved -> new history -> reference moved
 * -> old buffers deleted (STATUS.COMPACT + step). After 65535 compactions the canvas is full: continue in a new canvas
 * (migrate), whose backup holds the old canvas compacted the same way and whose compaction count starts at 0.
 *
 * State (the segment reference buffer): { w, h, segs: { id: { src, x, y, w, h, k? } }, order: [id...] bottom first, last }
 *   k: 'o' for object segments (segObj / attachment), whose source is not a raster
 * The segment reference buffer (the state) holds every segment of the current state; the segment source buffer holds
 * every source some reference reaches. The transforms (merge / subtract / resize / capture: MRG, SUB, RSZ, CAP) make a
 * new source ("d" id, named after its recipe); MRG and SUB copy the references of their argument segments into the
 * history line and delete them from the state. The output end stores a new source's pixels as a source of its own
 * (server/derive.js, off the request path), and from then on it needs none of its inputs: the sources the transform took
 * in are reached only by history entries (states within the timeline). When compaction drops the entries outside the
 * latest KEEP (32) changes, a source no reference reaches any more is isolated, and the source GC that runs after the
 * compaction removes it (or the source GC by hand). Until its pixels are stored, a new source is a recipe that keeps its
 * inputs alive (the pads compute recipes themselves).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./codec.js'), require('./raster.js'));
  else root.SBHistory = factory(root.SBCodec, root.SBRaster);
})(typeof self !== 'undefined' ? self : this, function (C, R) {
  'use strict';
  const LIMITS = Object.freeze({ HIST: 1024, MAX_INDEX: 1023, MAX_COMPRESS: 65535, KEEP: 32 });
  const STATUS = Object.freeze({ NORMAL: 0, COMMITTED: 1, COMPACT: 10 });
  const COMPACT_STEPS = ['-', 'backup-created', 'recent-history-saved', 'base-snapshot-saved', 'history-created', 'reference-moved', 'old-buffers-deleted'];
  const OPS = ['NEW', 'DEL', 'RSZ', 'POS', 'DUP', 'MRG', 'SUB', 'CAP', 'ORD', 'CSZ'];
  const SEG_RE = /^[A-Za-z0-9_.-]{1,64}$/;
  /** an HTML colour: #rgb[a] / #rrggbb[aa], a colour name, rgb[a]() or hsl[a]() */
  const COLOR_RE = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]{3,30}|(?:rgba?|hsla?)\([0-9.,%\s/deg+-]{1,60}\))$/i;

  class SBError extends Error { constructor(msg, code) { super(msg); this.code = code || 'invalid'; } }
  const bad = (m, code) => { throw new SBError(m, code); };

  /* ---------------- lines ---------------- */
  const LINE_RE = /^(?:(\d+):(\d+) = )?([^+\s]+)\+([A-Z]{3}):(.*)$/;
  function parseLine(line) {
    const m = LINE_RE.exec(String(line));
    if (!m) bad('bad history line: ' + String(line).slice(0, 80));
    if (!OPS.includes(m[4])) bad('unknown op ' + m[4]);
    if (!SEG_RE.test(m[3])) bad('bad segment id ' + m[3]);
    return { c: m[1] == null ? null : +m[1], i: m[2] == null ? null : +m[2], seg: m[3], op: m[4], params: m[5] === '' ? [] : m[5].split(',') };
  }
  function formatLine(e) {
    const body = `${e.seg}+${e.op}:${(e.params || []).join(',')}`;
    return e.c == null ? body : `${e.c}:${e.i} = ${body}`;
  }
  const stripId = line => String(line).replace(/^\d+:\d+ = /, '');

  /* ---------------- sources ---------------- */
  class Sources {
    /** loader(id) -> source | recipe-holder | undefined (sync); onAdd(id, text) / onRecipe(id, recipe): persistence hooks */
    /** stored(id): the source's own text is stored (a derived source whose pixels were saved needs no recipe any more) */
    constructor(o) { o = o || {}; this.map = new Map(); this.recipes = new Map(); this.loader = o.loader || null; this.onAdd = o.onAdd || null; this.onRecipe = o.onRecipe || null; this.stored = o.stored || null; this.texts = new Map(); }
    /** source text (wire) -> id; the decoded source is kept */
    addText(text) {
      const id = C.newSourceId(text);
      if (!this.map.has(id)) { this.map.set(id, C.decodeSource(text)); this.texts.set(id, text); if (this.onAdd) this.onAdd(id, text); }
      return id;
    }
    add(src) { return this.addText(C.encodeSource(src)); }
    /** a source received from elsewhere under its id (no hash check for derived ids) */
    putText(id, text) { if (!this.map.has(id)) { this.map.set(id, C.decodeSource(text)); this.texts.set(id, text); } }
    textOf(id) { if (!this.texts.has(id)) { const s = this.get(id); if (!s) return null; this.texts.set(id, C.encodeSource(s)); } return this.texts.get(id); }
    recipe(r) {
      const id = 'd' + C.hashStr(JSON.stringify(r));
      if (this.recipes.has(id) || this.texts.has(id) || (this.stored && this.stored(id))) return id; // known, or already its own source
      this.recipes.set(id, r); if (this.onRecipe) this.onRecipe(id, r);
      return id;
    }
    /** the recipe of a derived source whose pixels are not stored yet (null once they are) */
    recipeOf(id) {
      if (this.recipes.has(id)) return this.recipes.get(id);
      if (this.texts.has(id) || !this.loader || (this.stored && this.stored(id))) return null;
      const got = this.loader(id);
      if (got && got.recipe) { this.recipes.set(id, got.recipe); return got.recipe; }
      return null;
    }
    /** a derived source's pixels were stored as its own source text: it no longer needs its recipe's inputs */
    materialized(id, text) { this.texts.set(id, text); this.recipes.delete(id); }
    has(id) { return this.map.has(id); }
    /** the source (materialising a derived raster from its recipe), or null when it (or an input) is not here */
    get(id) {
      if (this.map.has(id)) return this.map.get(id);
      let r = this.recipes.get(id);
      if (!r && this.loader) {
        const got = this.loader(id);
        if (got && got.text) { this.putText(id, got.text); return this.map.get(id); }
        if (got && got.recipe) { this.recipes.set(id, got.recipe); r = got.recipe; }
      }
      if (!r) return null;
      const g = sid => { const s = this.get(sid); if (!s || s.t !== 'r') throw new SBError('missing source ' + sid, 'missing'); return s; };
      let out;
      try {
        if (r.k === 'RSZ') out = R.resize(g(r.src), r.w, r.h);
        else if (r.k === 'MRG') out = R.merge(r.box, r.parts.map(p => ({ r: g(p.src), x: p.x, y: p.y })));
        else if (r.k === 'SUB') out = R.subtract(g(r.base.src), r.base.x, r.base.y, r.cuts.map(p => ({ r: g(p.src), x: p.x, y: p.y })));
        else if (r.k === 'CAP') out = R.capture(r.box, { r: g(r.mask.src), x: r.mask.x, y: r.mask.y }, r.parts.map(p => ({ r: g(p.src), x: p.x, y: p.y })));
        else return null;
      } catch (e) { if (e.code === 'missing') return null; throw e; }
      this.map.set(id, out);
      return out;
    }
    /** ids a source needs to be computed (its recipe inputs), recursively, plus itself */
    closure(id, into) {
      into = into || new Set();
      if (into.has(id)) return into;
      into.add(id);
      const r = this.recipeOf(id); // a pending recipe keeps its inputs (also one only on disk, after a restart)
      if (r) for (const s of recipeInputs(r)) this.closure(s, into);
      return into;
    }
    missing(ids) { return ids.filter(id => !this.map.has(id) && !this.recipes.has(id)); }
  }
  function recipeInputs(r) {
    if (r.k === 'RSZ') return [r.src];
    if (r.k === 'SUB') return [r.base.src].concat(r.cuts.map(p => p.src));
    if (r.k === 'CAP') return [r.mask.src].concat(r.parts.map(p => p.src));
    return r.parts.map(p => p.src);
  }

  /* ---------------- applying one entry ---------------- */
  const int = (v, name, min, max) => {
    const n = Number(v);
    if (!Number.isInteger(n)) bad(`${name} must be an integer`);
    if (min != null && n < min) bad(`${name} must be >= ${min}`);
    if (max != null && n > max) bad(`${name} must be <= ${max}`);
    return n;
  };
  const cloneState = s => ({ w: s.w, h: s.h, segs: Object.assign({}, s.segs), order: s.order.slice(), last: s.last || null });
  const emptyState = (w, h) => ({ w, h, segs: {}, order: [], last: null });
  const need = (st, id) => st.segs[id] || bad('no segment ' + id, 'no-segment');
  const raster = g => g.k === 'o' ? bad('object segments take no raster operation', 'object') : g;
  const union = gs => {
    const x0 = Math.min(...gs.map(g => g.x)), y0 = Math.min(...gs.map(g => g.y));
    return { x: x0, y: y0, w: Math.max(...gs.map(g => g.x + g.w)) - x0, h: Math.max(...gs.map(g => g.y + g.h)) - y0 };
  };
  const inZ = (st, ids) => st.order.filter(id => ids.includes(id));
  function others(st, e, n) {
    const list = e.params;
    if (list.length < (n || 1)) bad(e.op + ' needs other segments');
    const seen = new Set([e.seg]);
    for (const id of list) { if (seen.has(id)) bad('segment named twice: ' + id); seen.add(id); raster(need(st, id)); }
    return list;
  }
  /** applies e (parsed) to st in place; sources gets the derived recipes. Returns st. */
  function apply(st, e, sources) {
    const P = e.params;
    switch (e.op) {
      case 'NEW': {
        if (st.segs[e.seg]) bad('segment exists: ' + e.seg, 'exists');
        if (P.length < 5) bad('NEW needs x,y,w,h,src');
        const x = int(P[0], 'x'), y = int(P[1], 'y'), w = int(P[2], 'w', 1), h = int(P[3], 'h', 1);
        let ref = P.slice(4).join(',');
        if (!ref.startsWith('src:')) bad('NEW source must be stored (src:<id>)');
        const src = ref.slice(4), s = sources && sources.get(src);
        const g = { src, x, y, w, h };
        if (s && s.t === 'o') g.k = 'o';
        else if (s && (s.w !== w || s.h !== h)) bad('raster size does not match w,h');
        st.segs[e.seg] = g; st.order.push(e.seg); break;
      }
      case 'DEL': need(st, e.seg); delete st.segs[e.seg]; st.order = st.order.filter(id => id !== e.seg); break;
      case 'POS': { const g = need(st, e.seg); st.segs[e.seg] = Object.assign({}, g, { x: int(P[0], 'x'), y: int(P[1], 'y') }); break; }
      case 'RSZ': {
        const g = need(st, e.seg), w = int(P[0], 'w', 1), h = int(P[1], 'h', 1);
        const src = g.k === 'o' ? g.src : sources.recipe({ k: 'RSZ', src: g.src, w, h });
        st.segs[e.seg] = Object.assign({}, g, { src, w, h }); break;
      }
      case 'DUP': {
        if (st.segs[e.seg]) bad('segment exists: ' + e.seg, 'exists');
        const g = need(st, P[0]);
        st.segs[e.seg] = Object.assign({}, g, { x: int(P[1], 'x'), y: int(P[2], 'y') }); st.order.push(e.seg); break;
      }
      case 'MRG': {
        const t = raster(need(st, e.seg)), list = others(st, e), ids = inZ(st, [e.seg].concat(list));
        const box = union(ids.map(id => st.segs[id]));
        const src = sources.recipe({ k: 'MRG', box, parts: ids.map(id => ({ src: st.segs[id].src, x: st.segs[id].x, y: st.segs[id].y })) });
        st.segs[e.seg] = Object.assign({}, t, box, { src });
        for (const id of list) delete st.segs[id];
        st.order = st.order.filter(id => !list.includes(id)); break;
      }
      case 'SUB': {
        const t = raster(need(st, e.seg)), list = others(st, e);
        const src = sources.recipe({ k: 'SUB', base: { src: t.src, x: t.x, y: t.y }, cuts: list.map(id => ({ src: st.segs[id].src, x: st.segs[id].x, y: st.segs[id].y })) });
        st.segs[e.seg] = Object.assign({}, t, { src });
        for (const id of list) delete st.segs[id];
        st.order = st.order.filter(id => !list.includes(id)); break;
      }
      case 'CAP': {
        if (st.segs[e.seg]) bad('segment exists: ' + e.seg, 'exists');
        if (P.length < 2) bad('CAP needs a mask and sources');
        const m = raster(need(st, P[0])), list = P.slice(1);
        for (const id of list) raster(need(st, id));
        const box = { x: m.x, y: m.y, w: m.w, h: m.h };
        const src = sources.recipe({ k: 'CAP', box, mask: { src: m.src, x: m.x, y: m.y }, parts: inZ(st, list).map(id => ({ src: st.segs[id].src, x: st.segs[id].x, y: st.segs[id].y })) });
        st.segs[e.seg] = Object.assign({ src }, box); st.order.push(e.seg); break;
      }
      case 'ORD': {
        need(st, e.seg);
        if (P[0] !== 'top' && P[0] !== 'bottom') bad('ORD takes top | bottom');
        st.order = st.order.filter(id => id !== e.seg);
        P[0] === 'top' ? st.order.push(e.seg) : st.order.unshift(e.seg); break;
      }
      case 'CSZ': {
        if (st.segs[e.seg]) bad('CSZ needs a fresh temporary segment id', 'exists');
        st.w = int(P[0], 'w', 1); st.h = int(P[1], 'h', 1); break; // the temporary 1x1 segment is created and removed here
      }
    }
    st.last = e.op;
    return st;
  }

  /* ---------------- a canvas ---------------- */
  class Canvas {
    /** meta: { id, name, w, h, kind ('canvas' | 'advas'), segObj ({ limit } | null), created, migratedFrom } */
    constructor(meta, sources) {
      meta = meta || {};
      this.sources = sources || new Sources();
      this.id = meta.id || 'c' + Date.now().toString(36);
      this.name = meta.name || this.id;
      this.kind = meta.kind === 'advas' ? 'advas' : 'canvas';
      this.segObj = meta.segObj || null;
      this.bg = this.kind === 'advas' && meta.bg ? String(meta.bg) : null; // background colour: advas only (others white)
      this.created = meta.created || Date.now();
      this.migratedFrom = meta.migratedFrom || null;
      this.compressCount = 0;
      this.base = emptyState(meta.w || 1280, meta.h || 800);
      this.backup = []; this.history = []; this.cursor = 0;
      this.rev = 0; this.status = STATUS.NORMAL;
      this._cache = null;
    }
    timeline() { return this.backup.concat(this.history); }
    get length() { return this.backup.length + this.history.length; }
    /** the state after the first n timeline entries */
    stateAt(n) {
      n = Math.max(0, Math.min(n == null ? this.cursor : n, this.length));
      const c = this._cache;
      let st, from;
      if (c && c.gen === this._gen && c.n <= n) { st = cloneState(c.st); from = c.n; } else { st = cloneState(this.base); from = 0; }
      const tl = this.timeline();
      for (let k = from; k < n; k++) apply(st, parseLine(tl[k]), this.sources);
      this._cache = { gen: this._gen, n, st: cloneState(st) };
      return st;
    }
    state() { return this.stateAt(this.cursor); }
    entry(k) { const tl = this.timeline(); return tl[k] == null ? null : parseLine(tl[k]); }
    /** moves the cursor (undo / redo / explorer) */
    setCursor(n) { if (!Number.isInteger(n) || n < 0 || n > this.length) bad('cursor out of range'); this.cursor = n; }
    undo() { if (this.cursor > 0) this.cursor--; return this.cursor; }
    redo() { if (this.cursor < this.length) this.cursor++; return this.cursor; }
    _dropTail() {
      if (this.cursor >= this.length) return;
      if (this.cursor >= this.backup.length) this.history = this.history.slice(0, this.cursor - this.backup.length);
      else { this.backup = this.backup.slice(0, this.cursor); this.history = []; }
      this._gen = (this._gen || 0) + 1;
    }
    full() { return this.history.length >= LIMITS.HIST && this.compressCount >= LIMITS.MAX_COMPRESS; }
    /** appends one change. op: a line (with or without its id) or { seg, op, params }. Wire sources in NEW are stored.
     *  onStep(n, canvas) is told every compaction step. Returns the stored line. */
    append(op, onStep) {
      const e = typeof op === 'string' ? parseLine(op) : { seg: op.seg, op: op.op, params: (op.params || []).map(String) };
      if (!SEG_RE.test(e.seg)) bad('bad segment id');
      if (!OPS.includes(e.op)) bad('unknown op ' + e.op);
      if (e.op === 'NEW' && e.params.length >= 5) {
        const ref = e.params.slice(4).join(',');
        if (!ref.startsWith('src:')) e.params = e.params.slice(0, 4).concat(['src:' + this.sources.addText(ref)]);
        else if (!this.sources.get(ref.slice(4)) && !this.sources.has(ref.slice(4))) bad('unknown source ' + ref.slice(4), 'missing');
      }
      const st = this.state();
      apply(st, e, this.sources); // validates (throws before anything changes)
      this._dropTail();
      if (this.history.length >= LIMITS.HIST) this.compact(onStep);
      e.c = this.compressCount; e.i = this.history.length;
      const line = formatLine(e);
      this.history.push(line);
      this.cursor = this.length;
      this._cache = { gen: this._gen, n: this.cursor, st };
      return line;
    }
    /** history compaction, atomic in its order of steps (onStep(n, canvas, parts) after each) */
    compact(onStep) {
      if (this.compressCount >= LIMITS.MAX_COMPRESS) bad('the canvas reached its last compaction: continue in a new canvas', 'canvas-full');
      const step = (n, parts) => { this.status = STATUS.COMPACT + n; if (onStep) onStep(n, this, parts); };
      const parts = {};
      parts.backup = []; step(1, parts);
      parts.backup = this.history.slice(-LIMITS.KEEP); step(2, parts);
      parts.base = this.stateAt(this.length - parts.backup.length); step(3, parts);
      parts.history = []; step(4, parts);
      this.base = parts.base; this.backup = parts.backup; this.history = parts.history; this.compressCount++;
      this.cursor = this.backup.length; this._gen = (this._gen || 0) + 1; this._cache = null;
      step(5, parts);
      step(6, parts);
      this.status = STATUS.NORMAL;
    }
    /** continue in a new canvas: the current state compacted into the new canvas's backup, compaction count 0 */
    migrate(meta, onStep) {
      const nc = new Canvas(Object.assign({ name: this.name, kind: this.kind, segObj: this.segObj, bg: this.bg, migratedFrom: this.id }, meta), this.sources);
      const step = n => { nc.status = STATUS.COMPACT + n; if (onStep) onStep(n, nc); };
      step(0);                                              // new canvas created
      nc.backup = []; step(1);                              // new backup buffer
      const applied = this.timeline().slice(0, this.cursor);
      nc.backup = applied.slice(-LIMITS.KEEP); step(2);       // the old history compacted the same way
      nc.base = this.stateAt(this.cursor - nc.backup.length); step(3);
      nc.history = []; step(4);                             // new history buffer
      nc.compressCount = 0; nc.cursor = nc.backup.length; nc.status = STATUS.NORMAL;
      return nc;
    }
    /** every source id the timeline (and the base) can reach */
    liveSources() {
      const live = new Set();
      const addState = st => { for (const id in st.segs) this.sources.closure(st.segs[id].src, live); };
      addState(this.base);
      const st = cloneState(this.base);
      for (const line of this.timeline()) {
        const e = parseLine(line);
        if (e.op === 'NEW') live.add(e.params.slice(4).join(',').slice(4));
        apply(st, e, this.sources);
        addState(st);
      }
      return live;
    }
    meta() { return { id: this.id, name: this.name, kind: this.kind, segObj: this.segObj, bg: this.bg, created: this.created, migratedFrom: this.migratedFrom }; }
    /** the canvas background: an HTML colour on advas canvases, always white on the others */
    background() { return this.kind === 'advas' && this.bg ? this.bg : '#ffffff'; }
    toJSON() {
      return Object.assign(this.meta(), { compressCount: this.compressCount, base: this.base, backup: this.backup, history: this.history, cursor: this.cursor, rev: this.rev, status: this.status });
    }
    static fromJSON(j, sources) {
      const c = new Canvas(j, sources);
      c.compressCount = j.compressCount | 0; c.base = j.base || emptyState(j.w || 1280, j.h || 800);
      c.backup = (j.backup || []).slice(); c.history = (j.history || []).slice();
      c.cursor = j.cursor == null ? c.length : j.cursor; c.rev = j.rev | 0; c.status = j.status | 0;
      return c;
    }
  }

  /** a compact snapshot description (the temp buffer metadata): segments, last op, status */
  function snapshot(c) {
    const st = c.state();
    return { canvas: c.id, rev: c.rev, w: st.w, h: st.h, order: st.order, segs: st.segs, last: st.last, status: c.status };
  }
  /** the drawing order: segObj segments always on top (their own z-order kept among themselves), the rest below in theirs */
  const displayOrder = (st, isTop) => st.order.filter(id => !isTop(id, st.segs[id])).concat(st.order.filter(id => isTop(id, st.segs[id])));
  const newSegId = () => 's' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36).padStart(3, '0');

  return { COLOR_RE, LIMITS, STATUS, COMPACT_STEPS, OPS, SEG_RE, SBError, parseLine, formatLine, stripId, Sources, recipeInputs, apply, cloneState, emptyState, Canvas, snapshot, newSegId, displayOrder };
});
