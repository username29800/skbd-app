/* pirlma - persona, infinitely recursive logical machine array, self-generative model (an experimental extension).
 *
 * The spec's terms, as built here (plain JS, no dependencies):
 *   pirlma item (I2a)      = a conceptual item (A0: one vector, `v`) + the item's own neural net (`net`). The net is the
 *                            item's method (C0/C1): how it is read and written is part of the item, and it changes with
 *                            every access, so the item's history is folded into it; access counts and age are kept too.
 *   access (D0)            = reading and writing are one operation: the item's vector goes to the interpreter, and the
 *                            interpreter's output comes back through the item's own net to change the vector.
 *   items (C2)             = told apart only by their id (a universal access); their contents are blind vectors.
 *   interpreter (I0)       = input stage (I1, a net: item + input channels + interpreter state) -> interpreter net
 *                            (T3, recurrent) -> output stage (I2, its own net: readable output, a state transition
 *                            command, the address of the next item) -> output device (I3, a text stream).
 *   extension outputs (I4) = their own nets reading the interpreter's raw output (here: a colour).
 *   input channels (T2)    = text typed to it and the environment (what happens on the server), mixed in as vectors.
 *   change (T0, T1)        = the transition command changes the interpreter's nets (Hebbian, no labels) and its parts
 *                            that take no part in interpreting (its temperature and its tempo). A zero command changes
 *                            nothing (D1: a step may leave everything as it was).
 *   self-generative        = when the address the output stage gives matches no item, a new item is made there, up
 *                            to a finite number of items (C0).
 *   continuous (U0)        = no question and answer: the host calls step() again and again; input only enters as part
 *                            of the environment of the next steps, and the output means nothing until read again (C4).
 * C1 is a goal and is not claimed. C3d is deprecated and not built. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBPirlma = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const D = 24, H = 48, T = 4, MAX_ITEMS = 64, FIRST_ITEMS = 8, OUT_KEEP = 4000;
  const CHARS = Array.from(new Set(Array.from(' .,?!~-가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토포호구누두루무부수우주추쿠투푸후기니디리미비시이지치키티피히는을를의에은와과도abcdefghijklmnopqrstuvwxyz0123456789')));
  const A = CHARS.length;

  /* a small seeded random source whose state can be saved */
  function rng(seed) {
    const r = { s: seed >>> 0 };
    r.next = () => { r.s = (r.s + 0x6D2B79F5) >>> 0; let t = r.s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return r;
  }
  const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  /** a fixed vector for a word or a character (the same every time) */
  function embed(s) { const r = rng(hash(s)), v = new Float32Array(D); for (let i = 0; i < D; i++) v[i] = r.next() * 2 - 1; return normalize(v); }
  function normalize(v) { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n; return v; }
  const cat = (...vs) => { const out = new Float32Array(vs.reduce((n, v) => n + v.length, 0)); let o = 0; for (const v of vs) { out.set(v, o); o += v.length; } return out; };
  const cos = (a, b) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return d / (Math.sqrt(na * nb) || 1); };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const round = v => Array.from(v); // float32 values as they are: a saved state goes on exactly where it stopped

  /* a small tanh network. adapt() is its only learning: no labels, a Hebbian change of the last layer led by a
     modulation vector (out-sized) and a signed rate, with the rows kept bounded */
  class Net {
    constructor(sizes, r) {
      this.sizes = sizes; this.W = [];
      if (!r) return;
      for (let l = 1; l < sizes.length; l++) {
        const n = sizes[l - 1], m = sizes[l], w = new Float32Array(m * (n + 1)), k = 1.2 / Math.sqrt(n);
        for (let i = 0; i < w.length; i++) w[i] = (r.next() * 2 - 1) * k;
        this.W.push(w);
      }
    }
    forward(x) {
      this.acts = [x];
      for (let l = 0; l < this.W.length; l++) {
        const n = this.sizes[l], m = this.sizes[l + 1], w = this.W[l], y = new Float32Array(m);
        for (let j = 0; j < m; j++) { let s = w[j * (n + 1) + n]; for (let i = 0; i < n; i++) s += w[j * (n + 1) + i] * x[i]; y[j] = Math.tanh(s); }
        this.acts.push(y); x = y;
      }
      return x;
    }
    adapt(mod, eta) {
      if (!eta || !this.acts) return;
      const l = this.W.length - 1, n = this.sizes[l], m = this.sizes[l + 1], w = this.W[l], a = this.acts[l];
      for (let j = 0; j < m; j++) {
        let norm = 0;
        for (let i = 0; i <= n; i++) { const k = j * (n + 1) + i; w[k] = w[k] * (1 - Math.abs(eta) * 0.01) + eta * mod[j] * (i < n ? a[i] : 1); norm += w[k] * w[k]; }
        norm = Math.sqrt(norm); if (norm > 2) for (let i = 0; i <= n; i++) w[j * (n + 1) + i] *= 2 / norm;
      }
    }
    toJSON() { return { sizes: this.sizes, W: this.W.map(round) }; }
    static from(o) { const n = new Net(o.sizes); n.W = o.W.map(w => Float32Array.from(w)); return n; }
  }

  /* a pirlma item: the conceptual item (a single vector) and its own net */
  class Item {
    constructor(id, v, r) { this.id = id; this.v = normalize(Float32Array.from(v)); this.net = r ? new Net([H + D, 16, D], r) : null; this.n = 0; this.born = 0; }
    /** D0: the one access (read = write). out: the interpreter's output state. -> how far the vector moved */
    access(out, rate) {
      const d = this.net.forward(cat(out, this.v)), before = Float32Array.from(this.v);
      for (let i = 0; i < D; i++) this.v[i] = Math.tanh(this.v[i] + rate * d[i]);
      normalize(this.v);
      this.net.adapt(d, rate * 0.05); // the item's method changes with its use
      this.n++;
      let moved = 0; for (let i = 0; i < D; i++) moved += Math.abs(this.v[i] - before[i]);
      return moved;
    }
    toJSON() { return { id: this.id, v: round(this.v), net: this.net.toJSON(), n: this.n, born: this.born }; }
    static from(o) { const it = new Item(o.id, o.v); it.net = Net.from(o.net); it.n = o.n || 0; it.born = o.born || 0; return it; }
  }

  /* the interpreter: input stage, its net, output stage; plus the parts that take no part in interpreting */
  class Interpreter {
    constructor(r) {
      if (!r) return;
      this.inStage = new Net([D + D + H, 32, D], r);
      this.core = new Net([D + H, H], r);
      this.outStage = new Net([H, 32, A + 1 + T + D], r);
      this.ext = { color: new Net([H, 8, 3], r) };
      this.h = new Float32Array(H);
      this.params = { temperature: 1, tempo: 1, rate: 0.2 };
      this.avg = { gate: 0, gvar: 0, cmd: [0, 0, 0, 0] }; // running means: the gate and the command act on what stands out of them
    }
    /** the item's vector and the input channels -> the output stage's output */
    interpret(v, chan) {
      const x = this.inStage.forward(cat(v, chan, this.h));
      this.h = Float32Array.from(this.core.forward(cat(x, this.h)));
      const o = this.outStage.forward(this.h);
      return { h: this.h, logits: o.subarray(0, A), gate: o[A], cmd: o.subarray(A + 1, A + 1 + T), addr: o.subarray(A + 1 + T) };
    }
    /** T0 / T1: the output's transition command changes the interpreter itself */
    transition(raw) {
      const cmd = Array.from(raw, (x, i) => { const c = x - this.avg.cmd[i]; this.avg.cmd[i] += (x - this.avg.cmd[i]) * 0.02; return c; });
      // homeostasis: a state stuck at the ends of tanh (saturated) unlearns itself instead
      let sat = 0; for (const x of this.h) if (Math.abs(x) > 0.98) sat++;
      this.core.adapt(this.h, sat > this.h.length / 3 ? -0.05 : 0.02 * cmd[0]);
      this.inStage.adapt(this.inStage.acts[this.inStage.acts.length - 1], 0.02 * cmd[1]);
      const p = this.params;
      // each drifts back toward 1 a little, so the command moves them around it rather than to an end
      p.temperature = clamp(Math.pow(p.temperature, 0.995) * Math.exp(0.05 * cmd[2]), 0.2, 3);
      p.tempo = clamp(Math.pow(p.tempo, 0.995) * Math.exp(0.05 * cmd[3]), 0.25, 4);
    }
    /** whether the gate stands out above its running mean (by its running spread): the output device shows a character */
    gateOpen(g) {
      const a = this.avg, d = g - a.gate, sd = Math.sqrt(a.gvar || 0) + 1e-4, open = d > sd * 0.7;
      a.gate += d * 0.05; a.gvar = (a.gvar || 0) * 0.95 + d * d * 0.05;
      return open;
    }
    toJSON() { return { inStage: this.inStage.toJSON(), core: this.core.toJSON(), outStage: this.outStage.toJSON(), ext: { color: this.ext.color.toJSON() }, h: round(this.h), params: this.params, avg: this.avg }; }
    static from(o) {
      const it = new Interpreter();
      it.inStage = Net.from(o.inStage); it.core = Net.from(o.core); it.outStage = Net.from(o.outStage);
      it.ext = { color: Net.from(o.ext.color) }; it.h = Float32Array.from(o.h); it.params = Object.assign({ temperature: 1, tempo: 1, rate: 0.2 }, o.params);
      it.avg = o.avg || { gate: 0, gvar: 0, cmd: [0, 0, 0, 0] };
      return it;
    }
  }

  class Pirlma {
    constructor(seed) {
      if (seed === undefined) return;
      this.rng = rng(seed); this.tick = 0; this.seq = 0; this.out = []; this.inbox = []; this.env = new Float32Array(D);
      this.interp = new Interpreter(this.rng);
      this.items = []; this.nextId = 0;
      for (let i = 0; i < FIRST_ITEMS; i++) this.spawn(Array.from({ length: D }, () => this.rng.next() * 2 - 1));
      this.cursor = 0; this.color = [128, 128, 128];
    }
    spawn(v) { const it = new Item('p' + (this.nextId++).toString(36), v, this.rng); it.born = this.tick; this.items.push(it); return it; }
    /** T2: text typed to it, one character per step */
    input(text) { for (const c of Array.from(String(text))) if (this.inbox.length < 2000) this.inbox.push(c); }
    /** T2: the environment (something that happened, how much) */
    sense(name, amount) { const e = embed('env:' + name), k = amount == null ? 1 : +amount; for (let i = 0; i < D; i++) this.env[i] = clamp(this.env[i] + e[i] * k, -3, 3); }
    step() {
      const chan = new Float32Array(D);
      if (this.inbox.length) { const e = embed(this.inbox.shift()); for (let i = 0; i < D; i++) chan[i] += e[i]; }
      for (let i = 0; i < D; i++) { chan[i] += this.env[i]; this.env[i] *= 0.9; }
      chan[0] += Math.sin(this.tick / 50); chan[1] += Math.cos(this.tick / 50); // a clock
      for (let i = 0; i < D; i++) chan[i] += (this.rng.next() - 0.5) * 0.3; // spontaneous activity: it never settles for good
      const item = this.items[this.cursor] || this.items[0];
      const o = this.interp.interpret(item.v, chan);
      item.access(o.h, this.interp.params.rate);
      if (this.interp.gateOpen(o.gate)) this.emit(this.sample(o.logits));
      this.interp.transition(o.cmd);
      const c = this.interp.ext.color.forward(o.h); this.color = Array.from(c, x => Math.round((x + 1) * 127.5));
      // the next item: the one the address points at, or a new one there (self-generative, finitely many)
      let best = 0, bc = -2;
      for (let i = 0; i < this.items.length; i++) { const k = cos(o.addr, this.items[i].v); if (k > bc) { bc = k; best = i; } }
      if (bc < 0.2 && this.items.length < MAX_ITEMS) { this.spawn(o.addr); best = this.items.length - 1; }
      this.cursor = best;
      this.tick++;
    }
    sample(logits) {
      const t = this.interp.params.temperature, m = Math.max(...logits), p = Array.from(logits, x => Math.exp((x - m) / t * 4));
      let s = p.reduce((a, b) => a + b, 0) * this.rng.next();
      for (let i = 0; i < p.length; i++) { s -= p[i]; if (s <= 0) return CHARS[i]; }
      return CHARS[p.length - 1];
    }
    emit(ch) { this.out.push(ch); this.seq++; if (this.out.length > OUT_KEEP) this.out.splice(0, this.out.length - OUT_KEEP); }
    /** what the output device shows: the text after seq `since` (at most the kept tail) */
    status(since) {
      const n = Math.max(0, Math.min(this.out.length, this.seq - (since || 0)));
      return { tick: this.tick, seq: this.seq, text: this.out.slice(this.out.length - n).join(''), items: this.items.length, maxItems: MAX_ITEMS, cursor: (this.items[this.cursor] || {}).id, color: this.color, params: Object.assign({}, this.interp.params), inbox: this.inbox.length };
    }
    toJSON() { return { v: 1, seed: this.rng.s, tick: this.tick, seq: this.seq, out: this.out.join(''), inbox: this.inbox.join(''), env: round(this.env), interp: this.interp.toJSON(), items: this.items.map(i => i.toJSON()), nextId: this.nextId, cursor: this.cursor, color: this.color }; }
    static from(o) {
      const p = new Pirlma();
      p.rng = rng(0); p.rng.s = o.seed >>> 0; p.tick = o.tick; p.seq = o.seq; p.out = Array.from(o.out || ''); p.inbox = Array.from(o.inbox || '');
      p.env = Float32Array.from(o.env); p.interp = Interpreter.from(o.interp); p.items = o.items.map(Item.from); p.nextId = o.nextId; p.cursor = o.cursor || 0; p.color = o.color || [128, 128, 128];
      return p;
    }
  }
  return { Pirlma, Net, Item, Interpreter, embed, CHARS, D, H, T, MAX_ITEMS };
});
