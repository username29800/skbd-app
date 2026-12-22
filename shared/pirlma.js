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
 *   loop unit             = 'char', 'word' (the default) or 'sentence'. The input is taken a unit at a time, as one vector of a size
 *                            that can be set (the input size); in word and sentence units the output is words from a
 *                            vocabulary learnt from the input; and the heavy part of a step (the item access, the
 *                            interpreter's change, the next item) happens once a unit ends, with the finished unit fed
 *                            back as input to be read again (C4). Fast steps run inside a unit.
 *   learning              = (1) prediction: the output stage learns to predict the next unit that comes in (the
 *                            character, or the words); (2) reward: a like / dislike strengthens or weakens what it
 *                            put out lately and the state it was in. Both change only the output stage's last layer and
 *                            the interpreter net; everything else still changes only by itself.
 * C1 is a goal and is not claimed. C3d is deprecated and not built. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBPirlma = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const D = 24, H = 48, T = 4, MAX_ITEMS = 64, FIRST_ITEMS = 8, OUT_KEEP = 4000;
  const UNITS = ['char', 'word', 'sentence'], UNIT_DEFAULT = 'word', G_DEFAULT = 24, G_MIN = 8, G_MAX = 256, VOCAB_MAX = 2000, RECENT = 16;
  const UNIT_TICKS = { char: 1, word: 8, sentence: 48 }, SENTENCE_WORDS = 12;
  const WORD_END = /[\s.,?!~;:()\[\]{}"'`·…-]/, SENTENCE_END = /[.?!\n]/;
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
  /** the same for any size (input vectors of the set size, output word vectors) */
  function embedN(s, n) { const r = rng(hash(s)), v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = r.next() * 2 - 1; return normalize(v); }
  const wordsOf = text => String(text).split(WORD_END).filter(Boolean);
  /** a unit of input as one vector of size n: a character, a word, or a sentence (its words, each turned by its place) */
  function unitVec(text, unit, n) {
    if (unit === 'char') return embedN('c:' + text, n);
    const ws = wordsOf(text), v = new Float32Array(n);
    if (!ws.length) return embedN('c:' + String(text).trim(), n);
    ws.forEach((w, k) => { const e = embedN('w:' + w, n); for (let i = 0; i < n; i++) v[(i + k) % n] += e[i]; });
    return normalize(v);
  }
  function softmax(x, k) { const m = Math.max(...x), p = Array.from(x, v => Math.exp((v - m) * k)), s = p.reduce((a, b) => a + b, 0); return p.map(v => v / s); }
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
    /** the input of the last layer at the last forward (to learn from later) */
    lastInput() { return Float32Array.from(this.acts[this.acts.length - 2]); }
    /** supervised: rows from..to of the last layer move by err (out-sized to - from) on the saved input a */
    learn(from, to, err, lr, a) {
      const l = this.W.length - 1, n = this.sizes[l], w = this.W[l];
      for (let j = from; j < to; j++) {
        const e = err[j - from] * lr; if (!e) continue;
        let norm = 0;
        for (let i = 0; i <= n; i++) { const k = j * (n + 1) + i; w[k] += e * (i < n ? a[i] : 1); norm += w[k] * w[k]; }
        norm = Math.sqrt(norm); if (norm > 3) for (let i = 0; i <= n; i++) w[j * (n + 1) + i] *= 3 / norm;
      }
    }
    /** the first layer's inputs at..at+oldLen become newLen inputs (kept where they overlap, new ones small) */
    resizeInputs(at, oldLen, newLen, r) {
      const n = this.sizes[0], m = this.sizes[1], n2 = n - oldLen + newLen, w = this.W[0], w2 = new Float32Array(m * (n2 + 1)), k = 0.5 / Math.sqrt(n2);
      for (let j = 0; j < m; j++) {
        for (let i = 0; i < n2; i++) {
          let src = -1;
          if (i < at) src = i; else if (i < at + newLen) { if (i - at < oldLen) src = i; } else src = i - newLen + oldLen;
          w2[j * (n2 + 1) + i] = src >= 0 ? w[j * (n + 1) + src] : (r.next() * 2 - 1) * k;
        }
        w2[j * (n2 + 1) + n2] = w[j * (n + 1) + n];
      }
      this.W[0] = w2; this.sizes = [n2].concat(this.sizes.slice(1));
    }
    /** count more outputs (rows) in the last layer */
    addOutputs(count, r) {
      const l = this.W.length - 1, n = this.sizes[l], m = this.sizes[l + 1], w = new Float32Array((m + count) * (n + 1)), k = 1.2 / Math.sqrt(n);
      w.set(this.W[l]); for (let i = m * (n + 1); i < w.length; i++) w[i] = (r.next() * 2 - 1) * k;
      this.W[l] = w; this.sizes = this.sizes.slice(0, l + 1).concat([m + count]);
    }
    toJSON() { return { sizes: this.sizes, W: this.W.map(round) }; }
    static from(o) { const n = new Net(o.sizes.slice()); n.W = o.W.map(w => Float32Array.from(w)); return n; }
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

  /* the interpreter: input stage, its net, output stage; plus the parts that take no part in interpreting.
     The output stage gives: character logits (A), the gate, the transition command (T), the address of the next item
     (D), a word query (D) and a sentence end. */
  const O_GATE = A, O_CMD = A + 1, O_ADDR = A + 1 + T, O_QUERY = A + 1 + T + D, O_END = A + 1 + T + 2 * D, O_SIZE = O_END + 1;
  class Interpreter {
    constructor(r, g) {
      if (!r) return;
      this.inStage = new Net([D + D + g + H, 32, D], r); // item, environment, input unit, own state
      this.core = new Net([D + H, H], r);
      this.outStage = new Net([H, 32, O_SIZE], r);
      this.ext = { color: new Net([H, 8, 3], r) };
      this.h = new Float32Array(H);
      this.params = { temperature: 1, tempo: 1, rate: 0.2 };
      this.avg = { gate: 0, gvar: 0, cmd: [0, 0, 0, 0] }; // running means: the gate and the command act on what stands out of them
    }
    /** the item's vector and the input channels (environment, input unit) -> the output stage's output */
    interpret(v, env, inp) {
      const x = this.inStage.forward(cat(v, env, inp, this.h));
      this.h = Float32Array.from(this.core.forward(cat(x, this.h)));
      const o = this.outStage.forward(this.h);
      return { h: this.h, logits: o.subarray(0, A), gate: o[O_GATE], cmd: o.subarray(O_CMD, O_CMD + T), addr: o.subarray(O_ADDR, O_ADDR + D), query: o.subarray(O_QUERY, O_QUERY + D), end: o[O_END] };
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
    /** whether the gate stands out above its running mean (by its running spread): the output device shows something */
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

  const newAcc = () => ({ h: new Float32Array(H), cmd: [0, 0, 0, 0], n: 0, out: [], ticks: 0 });
  class Pirlma {
    constructor(seed) {
      if (seed === undefined) return;
      this.rng = rng(seed); this.tick = 0; this.seq = 0; this.out = []; this.inbox = []; this.env = new Float32Array(D);
      this.unit = UNIT_DEFAULT; this.G = G_DEFAULT; this.vocab = new Map(); this.echo = null; this.acc = newAcc(); this.pred = null;
      this.recent = []; this.lastReward = null; this.learnt = 0;
      this.interp = new Interpreter(this.rng, this.G);
      this.items = []; this.nextId = 0;
      for (let i = 0; i < FIRST_ITEMS; i++) this.spawn(Array.from({ length: D }, () => this.rng.next() * 2 - 1));
      this.cursor = 0; this.color = [128, 128, 128];
    }
    spawn(v) { const it = new Item('p' + (this.nextId++).toString(36), v, this.rng); it.born = this.tick; this.items.push(it); return it; }
    /** T2: text typed to it; it is taken a unit (character, word, sentence) a step */
    input(text) { for (const c of Array.from(String(text))) if (this.inbox.length < 4000) this.inbox.push(c); }
    /** T2: the environment (something that happened, how much) */
    sense(name, amount) { const e = embed('env:' + name), k = amount == null ? 1 : +amount; for (let i = 0; i < D; i++) this.env[i] = clamp(this.env[i] + e[i] * k, -3, 3); }
    setUnit(u) { if (!UNITS.includes(u)) throw new Error('unit: char | word | sentence'); if (u !== this.unit) { this.unit = u; this.acc = newAcc(); this.echo = null; } }
    /** the size of the input vector (a unit of input as one vector): the input stage's inputs are resized to it */
    setInputSize(g) {
      g = Math.round(+g);
      if (!(g >= G_MIN && g <= G_MAX)) throw new Error(`input size: ${G_MIN}..${G_MAX}`);
      if (g === this.G) return;
      this.interp.inStage.resizeInputs(2 * D, this.G, g, this.rng);
      this.G = g; this.echo = null;
    }
    /** one unit off the inbox: a character, or up to (and with) the end of a word / sentence, or what is left */
    take() {
      const b = this.inbox;
      if (this.unit === 'char') return b.shift();
      const end = this.unit === 'word' ? WORD_END : SENTENCE_END;
      let t = '';
      while (b.length && this.unit === 'word' && WORD_END.test(b[0])) t += b.shift(); // separators before a word
      while (b.length) { const c = b.shift(); t += c; if (end.test(c) && t.trim().length > 1) break; }
      return t;
    }
    learnWords(ws) {
      for (const w of ws) this.vocab.set(w, (this.vocab.get(w) || 0) + 1);
      while (this.vocab.size > VOCAB_MAX) { let lo = null, ln = Infinity; for (const [w, n] of this.vocab) if (n < ln) { ln = n; lo = w; } this.vocab.delete(lo); }
    }
    /** learning (1): the last step's output predicted what came in now: the character, or the unit's words */
    predictLearn(text) {
      const p = this.pred; if (!p) return;
      if (this.unit === 'char') {
        const i = CHARS.indexOf(text); if (i < 0) return;
        this.interp.outStage.learn(0, A, p.probs.map((q, j) => (j === i ? 1 : 0) - q), 0.05, p.a);
      } else {
        const ws = wordsOf(text); if (!ws.length) return;
        const t = new Float32Array(D); for (const w of ws) { const e = embedN('o:' + w, D); for (let i = 0; i < D; i++) t[i] += e[i]; }
        normalize(t);
        this.interp.outStage.learn(O_QUERY, O_QUERY + D, Array.from(t, (x, i) => x - p.query[i]), 0.05, p.a);
      }
      this.learnt++;
    }
    /** learning (2): a like (+1) or a dislike (-1) for what it put out lately and the state it was in */
    reward(r) {
      r = r > 0 ? 1 : -1;
      const n = this.recent.length;
      this.recent.forEach((x, k) => {
        const lr = 0.04 * Math.pow(0.85, n - 1 - k);
        if (x.k === 'c') this.interp.outStage.learn(0, A, x.probs.map((q, j) => r * ((j === x.i ? 1 : 0) - q)), lr, x.a);
        else { const e = embedN('o:' + x.w, D); this.interp.outStage.learn(O_QUERY, O_QUERY + D, Array.from(e, (v, i) => r * (v - x.query[i])), lr, x.a); }
      });
      this.interp.core.adapt(this.interp.h, 0.02 * r);
      this.lastReward = { value: r, tick: this.tick, outputs: n };
      return n;
    }
    pickWord(query) {
      const ws = Array.from(this.vocab.keys()), t = this.interp.params.temperature;
      const p = softmax(ws.map(w => cos(query, embedN('o:' + w, D))), 8 / t);
      let s = this.rng.next();
      for (let i = 0; i < p.length; i++) { s -= p[i]; if (s <= 0) return ws[i]; }
      return ws[ws.length - 1];
    }
    step() {
      const env = new Float32Array(D), inp = new Float32Array(this.G);
      for (let i = 0; i < D; i++) { env[i] += this.env[i]; this.env[i] *= 0.9; }
      env[0] += Math.sin(this.tick / 50); env[1] += Math.cos(this.tick / 50); // a clock
      for (let i = 0; i < D; i++) env[i] += (this.rng.next() - 0.5) * 0.3; // spontaneous activity: it never settles for good
      const got = this.inbox.length ? this.take() : null;
      if (got && got.trim()) { const v = unitVec(this.unit === 'char' ? got : got.trim(), this.unit, this.G); for (let i = 0; i < this.G; i++) inp[i] += v[i]; }
      if (got && this.unit !== 'char') this.learnWords(wordsOf(got));
      if (this.echo) { for (let i = 0; i < this.G; i++) inp[i] += this.echo[i] * 0.7; this.echo = null; } // C4: its own last unit, read again
      const item = this.items[this.cursor] || this.items[0];
      const o = this.interp.interpret(item.v, env, inp);
      if (got) this.predictLearn(got);
      const probs = softmax(o.logits, 4 / this.interp.params.temperature);
      this.pred = { a: this.interp.outStage.lastInput(), probs, query: Float32Array.from(o.query) };
      const acc = this.acc; for (let i = 0; i < H; i++) acc.h[i] += o.h[i]; for (let i = 0; i < T; i++) acc.cmd[i] += o.cmd[i]; acc.n++; acc.ticks++;
      let emitted = null;
      if (this.interp.gateOpen(o.gate)) {
        if (this.unit === 'char' || !this.vocab.size) {
          const i = this.sampleIndex(probs); emitted = CHARS[i]; this.emit(emitted);
          this.remember({ k: 'c', i, probs, a: this.pred.a });
        } else {
          emitted = this.pickWord(o.query); this.emit((acc.out.length || this.unit === 'word' ? ' ' : '') + emitted);
          this.remember({ k: 'w', w: emitted, query: this.pred.query, a: this.pred.a });
        }
        acc.out.push(emitted);
      }
      const ended = this.unit === 'char' ? true
        : this.unit === 'word' ? !!(emitted || (got && got.trim()) || acc.ticks >= UNIT_TICKS.word)
        : !!((emitted && (o.end > 0.5 || acc.out.length >= SENTENCE_WORDS)) || (got && SENTENCE_END.test(got)) || acc.ticks >= UNIT_TICKS.sentence);
      if (ended) this.endUnit(o);
      const c = this.interp.ext.color.forward(o.h); this.color = Array.from(c, x => Math.round((x + 1) * 127.5));
      this.tick++;
    }
    /** the end of a unit: the heavy part, once (D0 access, T1 change, the next item), and the unit read again */
    endUnit(o) {
      const acc = this.acc, n = acc.n || 1, item = this.items[this.cursor] || this.items[0];
      const h = acc.h.map(x => x / n);
      item.access(h, this.interp.params.rate);
      this.interp.transition(acc.cmd.map(x => x / n));
      if (this.unit !== 'char' && acc.out.length) {
        const text = acc.out.join(' ');
        this.echo = unitVec(text, this.unit, this.G);
        if (this.unit === 'sentence') this.emit('. ');
      }
      // the next item: the one the address points at, or a new one there (self-generative, finitely many)
      let best = 0, bc = -2;
      for (let i = 0; i < this.items.length; i++) { const k = cos(o.addr, this.items[i].v); if (k > bc) { bc = k; best = i; } }
      if (bc < 0.2 && this.items.length < MAX_ITEMS) { this.spawn(o.addr); best = this.items.length - 1; }
      this.cursor = best;
      this.acc = newAcc();
    }
    sampleIndex(p) { let s = this.rng.next(); for (let i = 0; i < p.length; i++) { s -= p[i]; if (s <= 0) return i; } return p.length - 1; }
    remember(x) { this.recent.push(x); if (this.recent.length > RECENT) this.recent.shift(); }
    emit(t) { for (const ch of Array.from(t)) { this.out.push(ch); this.seq++; } if (this.out.length > OUT_KEEP) this.out.splice(0, this.out.length - OUT_KEEP); }
    /** what the output device shows: the text after seq `since` (at most the kept tail) */
    status(since) {
      const n = Math.max(0, Math.min(this.out.length, this.seq - (since || 0)));
      return { tick: this.tick, seq: this.seq, text: this.out.slice(this.out.length - n).join(''), items: this.items.length, maxItems: MAX_ITEMS, cursor: (this.items[this.cursor] || {}).id, color: this.color, params: Object.assign({}, this.interp.params), inbox: this.inbox.length, unit: this.unit, inputSize: this.G, vocab: this.vocab.size, learnt: this.learnt, lastReward: this.lastReward };
    }
    toJSON() {
      return { v: 2, seed: this.rng.s, tick: this.tick, seq: this.seq, out: this.out.join(''), inbox: this.inbox.join(''), env: round(this.env), interp: this.interp.toJSON(), items: this.items.map(i => i.toJSON()), nextId: this.nextId, cursor: this.cursor, color: this.color,
        unit: this.unit, G: this.G, vocab: Array.from(this.vocab), echo: this.echo && round(this.echo), learnt: this.learnt, lastReward: this.lastReward,
        acc: { h: round(this.acc.h), cmd: this.acc.cmd, n: this.acc.n, out: this.acc.out, ticks: this.acc.ticks },
        pred: this.pred && { a: round(this.pred.a), probs: this.pred.probs, query: round(this.pred.query) } };
    }
    static from(o) {
      const p = new Pirlma();
      p.rng = rng(0); p.rng.s = o.seed >>> 0; p.tick = o.tick; p.seq = o.seq; p.out = Array.from(o.out || ''); p.inbox = Array.from(o.inbox || '');
      p.env = Float32Array.from(o.env); p.interp = Interpreter.from(o.interp); p.items = o.items.map(Item.from); p.nextId = o.nextId; p.cursor = o.cursor || 0; p.color = o.color || [128, 128, 128];
      p.recent = []; p.lastReward = o.lastReward || null; p.learnt = o.learnt || 0;
      if (!(o.v >= 2)) { // a state from before loop units: the input block and the new outputs are added
        p.interp.inStage.resizeInputs(2 * D, 0, G_DEFAULT, p.rng);
        p.interp.outStage.addOutputs(O_SIZE - p.interp.outStage.sizes[p.interp.outStage.sizes.length - 1], p.rng);
        p.unit = UNIT_DEFAULT; p.G = G_DEFAULT; p.vocab = new Map(); p.echo = null; p.acc = newAcc(); p.pred = null;
        return p;
      }
      p.unit = o.unit; p.G = o.G; p.vocab = new Map(o.vocab || []); p.echo = o.echo ? Float32Array.from(o.echo) : null;
      p.acc = o.acc ? { h: Float32Array.from(o.acc.h), cmd: o.acc.cmd.slice(), n: o.acc.n, out: o.acc.out.slice(), ticks: o.acc.ticks } : newAcc();
      p.pred = o.pred ? { a: Float32Array.from(o.pred.a), probs: o.pred.probs.slice(), query: Float32Array.from(o.pred.query) } : null;
      return p;
    }
  }
  /** a state from a file (JSON) -> a pirlma, or an Error: the shapes are checked and a copy is run a few steps first */
  function load(o) {
    if (!o || typeof o !== 'object' || !o.interp || !Array.isArray(o.items) || !o.items.length) throw new Error('not a pirlma state');
    const p = Pirlma.from(o);
    const I = p.interp, g = p.G, last = n => n.sizes[n.sizes.length - 1];
    const okNet = n => n.W.length === n.sizes.length - 1 && n.W.every((w, l) => w.length === n.sizes[l + 1] * (n.sizes[l] + 1) && w.every(Number.isFinite));
    if (!UNITS.includes(p.unit) || !(g >= G_MIN && g <= G_MAX)) throw new Error('bad unit or input size');
    if (I.inStage.sizes[0] !== 2 * D + g + H || last(I.inStage) !== D || I.core.sizes[0] !== D + H || last(I.core) !== H || I.outStage.sizes[0] !== H || last(I.outStage) !== O_SIZE || last(I.ext.color) !== 3) throw new Error('bad interpreter shape');
    if (![I.inStage, I.core, I.outStage, I.ext.color].every(okNet)) throw new Error('bad interpreter weights');
    if (p.items.length > MAX_ITEMS || !p.items.every(it => it.v.length === D && it.net.sizes[0] === H + D && last(it.net) === D && okNet(it.net))) throw new Error('bad items');
    if (p.cursor >= p.items.length) p.cursor = 0;
    const trial = Pirlma.from(JSON.parse(JSON.stringify(p)));
    for (let i = 0; i < 5; i++) trial.step();
    return p;
  }
  return { Pirlma, load, Net, Item, Interpreter, embed, embedN, unitVec, wordsOf, CHARS, D, H, T, MAX_ITEMS, UNITS, UNIT_DEFAULT, G_MIN, G_MAX, G_DEFAULT, VOCAB_MAX };
});
