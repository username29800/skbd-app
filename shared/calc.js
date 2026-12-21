/* sboard engineering / graphing calculator (no eval): parser, evaluator, integration, graph renderer. */
(function (root) {
  'use strict';

  function tokenize(src) {
    const toks = []; let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (num) { toks.push({ t: 'num', v: parseFloat(num[0]) }); i += num[0].length; continue; }
      const id = /^[A-Za-z_][A-Za-z_0-9]*/.exec(src.slice(i));
      if (id) { toks.push({ t: 'id', v: id[0].toLowerCase() }); i += id[0].length; continue; }
      if ('+-*/^%!(),|'.includes(ch)) { toks.push({ t: ch }); i++; continue; }
      if (ch === 'π') { toks.push({ t: 'id', v: 'pi' }); i++; continue; }
      throw new Error(`unexpected '${ch}'`);
    }
    return toks;
  }

  // grammar: add := mul (('+'|'-') mul)* ; mul := unary (('*'|'/'|'%'|implicit) unary)* ;
  // unary := ('-'|'+') unary | pow ; pow := post ('^' unary)? ; post := prim '!'* ;
  // prim := num | id | id '(' args ')' | '(' add ')' | '|' add '|'
  function parse(src) {
    const toks = tokenize(src); let p = 0;
    const peek = () => toks[p] || { t: 'end' };
    const eat = t => { if (peek().t !== t) throw new Error(`expected '${t}'`); return toks[p++]; };
    let absDepth = 0;
    function add() {
      let n = mul();
      while (peek().t === '+' || peek().t === '-') { const op = toks[p++].t; n = { k: 'bin', op, a: n, b: mul() }; }
      return n;
    }
    function startsPrimary(t) { return t.t === 'num' || t.t === 'id' || t.t === '(' || (t.t === '|' && absDepth === 0); }
    function mul() {
      let n = unary();
      for (;;) {
        const t = peek();
        if (t.t === '*' || t.t === '/' || t.t === '%') { p++; n = { k: 'bin', op: t.t, a: n, b: unary() }; }
        else if (startsPrimary(t)) n = { k: 'bin', op: '*', a: n, b: pow() };
        else return n;
      }
    }
    function unary() {
      if (peek().t === '-') { p++; return { k: 'neg', a: unary() }; }
      if (peek().t === '+') { p++; return unary(); }
      return pow();
    }
    function pow() {
      const b = post();
      if (peek().t === '^') { p++; return { k: 'bin', op: '^', a: b, b: unary() }; }
      return b;
    }
    function post() { let n = prim(); while (peek().t === '!') { p++; n = { k: 'fact', a: n }; } return n; }
    function prim() {
      const t = toks[p++] || { t: 'end' };
      if (t.t === 'num') return { k: 'num', v: t.v };
      if (t.t === '(') { const n = add(); eat(')'); return n; }
      if (t.t === '|') { absDepth++; const n = add(); absDepth--; eat('|'); return { k: 'call', f: 'abs', args: [n] }; }
      if (t.t === 'id') {
        if (peek().t === '(') {
          p++; const args = [];
          if (peek().t !== ')') { args.push(add()); while (peek().t === ',') { p++; args.push(add()); } }
          eat(')');
          return { k: 'call', f: t.v, args };
        }
        if (FUNCS[t.v] && startsPrimary(peek())) return { k: 'call', f: t.v, args: [pow()] }; // sin x
        return { k: 'var', v: t.v };
      }
      throw new Error(t.t === 'end' ? 'unexpected end' : `unexpected '${t.t}'`);
    }
    const tree = add();
    if (p < toks.length) throw new Error(`unexpected '${toks[p].t === 'num' || toks[p].t === 'id' ? toks[p].v : toks[p].t}'`);
    return tree;
  }

  function gamma(z) {
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
      -176.61503916999185, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    z -= 1; let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
  }
  function factorial(n) {
    if (Number.isInteger(n) && n >= 0) { if (n > 170) return Infinity; let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
    return gamma(n + 1);
  }
  const FUNCS = {
    sin: 'trig', cos: 'trig', tan: 'trig', asin: 'atrig', acos: 'atrig', atan: 'atrig',
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log10: Math.log10, log2: Math.log2,
    log: (x, b) => b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b),
    floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign, min: Math.min, max: Math.max,
    gamma, fact: factorial, ncr: (n, k) => factorial(n) / (factorial(k) * factorial(n - k)), npr: (n, k) => factorial(n) / factorial(n - k),
    mod: (a, b) => ((a % b) + b) % b, hypot: Math.hypot, atan2: Math.atan2,
  };
  const CONSTS = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, phi: (1 + Math.sqrt(5)) / 2 };

  function evaluate(tree, env) {
    env = env || {};
    const deg = env.angle === 'deg', k = deg ? Math.PI / 180 : 1;
    function ev(n) {
      switch (n.k) {
        case 'num': return n.v;
        case 'neg': return -ev(n.a);
        case 'fact': return factorial(ev(n.a));
        case 'var':
          if (n.v in env.vars) return env.vars[n.v];
          if (n.v in CONSTS) return CONSTS[n.v];
          throw new Error('unknown name ' + n.v);
        case 'bin': {
          const a = ev(n.a), b = ev(n.b);
          switch (n.op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; case '^': return Math.pow(a, b); }
          break;
        }
        case 'call': {
          const f = FUNCS[n.f];
          if (!f) throw new Error('unknown function ' + n.f);
          const args = n.args.map(ev);
          if (f === 'trig') return Math[n.f](args[0] * k);
          if (f === 'atrig') return Math[n.f](args[0]) / k;
          return f.apply(null, args);
        }
      }
      throw new Error('bad expression');
    }
    return ev(tree);
  }
  function compile(src, env) {
    const tree = parse(src);
    return x => evaluate(tree, { angle: env && env.angle, vars: Object.assign({}, env && env.vars, { x }) });
  }
  function fmt(v) {
    if (typeof v !== 'number' || !isFinite(v)) return String(v);
    if (Math.abs(v) >= 1e12 || (Math.abs(v) < 1e-6 && v !== 0)) return v.toExponential(8).replace(/\.?0+e/, 'e');
    return String(parseFloat(v.toPrecision(12)));
  }
  /** Composite Simpson; NaN samples are treated as 0. */
  function integrate(f, a, b, n) {
    n = n || 2000; if (n % 2) n++;
    const h = (b - a) / n; let s = 0;
    const F = x => { const y = f(x); return isFinite(y) ? y : 0; };
    for (let i = 0; i <= n; i++) s += F(a + i * h) * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
    return s * h / 3;
  }

  const PRESETS = [
    ['sin', 'sin(x)'], ['cos', 'cos(x)'], ['tan', 'tan(x)'], ['x²', 'x^2'], ['x³', 'x^3-3x'], ['√x', 'sqrt(x)'],
    ['eˣ', 'exp(x)'], ['ln', 'ln(x)'], ['1/x', '1/x'], ['|x|', 'abs(x)'], ['sinc', 'sin(x)/x'], ['gauss', 'exp(-x^2/2)'],
  ];

  /**
   * Draw a graph into a 2D context of size w×h (transparent background).
   * o: { expr, angle, xr:[a,b], yr:[a,b]|null, integ:bool, ab:[a,b], color }
   */
  function renderGraph(g, w, h, o) {
    const f = compile(o.expr, { angle: o.angle });
    const [x0, x1] = o.xr;
    const N = Math.max(200, Math.min(4000, w * 2));
    const xs = [], ys = [];
    for (let i = 0; i <= N; i++) { const x = x0 + (x1 - x0) * i / N; let y; try { y = f(x); } catch (e) { y = NaN; } xs.push(x); ys.push(y); }
    let y0, y1;
    if (o.yr) [y0, y1] = o.yr;
    else {
      const fin = ys.filter(isFinite).sort((a, b) => a - b);
      if (!fin.length) { y0 = -1; y1 = 1; }
      else { y0 = fin[Math.floor(fin.length * 0.02)]; y1 = fin[Math.floor(fin.length * 0.98)]; }
      if (y0 > 0) y0 = Math.min(0, y0); if (y1 < 0) y1 = Math.max(0, y1);
      if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
      const m = (y1 - y0) * 0.08; y0 -= m; y1 += m;
    }
    const PX = x => (x - x0) / (x1 - x0) * w, PY = y => h - (y - y0) / (y1 - y0) * h;
    const u = Math.max(1, Math.min(w, h) / 300);
    g.save();
    g.fillStyle = 'rgba(255,255,255,0.92)'; g.fillRect(0, 0, w, h);
    // grid
    const step = v => { const r = Math.pow(10, Math.floor(Math.log10(v / 8))); for (const m of [1, 2, 5, 10]) if (v / (r * m) <= 10) return r * m; return r * 10; };
    const sx = step(x1 - x0), sy = step(y1 - y0);
    g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = u;
    g.beginPath();
    for (let x = Math.ceil(x0 / sx) * sx; x <= x1; x += sx) { g.moveTo(PX(x), 0); g.lineTo(PX(x), h); }
    for (let y = Math.ceil(y0 / sy) * sy; y <= y1; y += sy) { g.moveTo(0, PY(y)); g.lineTo(w, PY(y)); }
    g.stroke();
    // axes + labels
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1.2 * u; g.beginPath();
    const ax = Math.min(Math.max(PY(0), 0), h), ay = Math.min(Math.max(PX(0), 0), w);
    g.moveTo(0, ax); g.lineTo(w, ax); g.moveTo(ay, 0); g.lineTo(ay, h); g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.font = `${10 * u}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top';
    for (let x = Math.ceil(x0 / sx) * sx; x <= x1; x += sx) if (Math.abs(x) > sx / 2) g.fillText(fmt(+x.toPrecision(6)), PX(x), Math.min(ax + 3 * u, h - 12 * u));
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (let y = Math.ceil(y0 / sy) * sy; y <= y1; y += sy) if (Math.abs(y) > sy / 2) g.fillText(fmt(+y.toPrecision(6)), Math.max(ay - 3 * u, 28 * u), PY(y));
    // integral shading
    let integral = null;
    if (o.integ && o.ab) {
      const [a, b] = o.ab;
      integral = integrate(f, a, b);
      g.fillStyle = 'rgba(61,109,242,0.28)';
      g.beginPath(); g.moveTo(PX(a), PY(0));
      const M = 400;
      for (let i = 0; i <= M; i++) { const x = a + (b - a) * i / M; let y; try { y = f(x); } catch (e) { y = 0; } if (!isFinite(y)) y = 0; g.lineTo(PX(x), PY(Math.max(Math.min(y, y1 + (y1 - y0)), y0 - (y1 - y0)))); }
      g.lineTo(PX(b), PY(0)); g.closePath(); g.fill();
    }
    // curve
    g.strokeStyle = o.color || '#d6336c'; g.lineWidth = 2 * u; g.lineJoin = 'round'; g.beginPath();
    let pen = false;
    for (let i = 0; i <= N; i++) {
      const y = ys[i];
      if (!isFinite(y) || y < y0 - (y1 - y0) * 4 || y > y1 + (y1 - y0) * 4) { pen = false; continue; }
      if (pen && i && Math.abs(y - ys[i - 1]) > (y1 - y0) * 2) pen = false;
      pen ? g.lineTo(PX(xs[i]), PY(y)) : g.moveTo(PX(xs[i]), PY(y)); pen = true;
    }
    g.stroke();
    g.fillStyle = '#111'; g.font = `600 ${12 * u}px system-ui, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText('f(x) = ' + o.expr, 6 * u, 6 * u);
    if (integral != null) g.fillText(`∫[${fmt(o.ab[0])}, ${fmt(o.ab[1])}] f dx = ${fmt(integral)}`, 6 * u, 22 * u);
    g.restore();
    return { integral, yr: [y0, y1] };
  }

  root.SBCalc = { parse, evaluate, compile, fmt, integrate, renderGraph, PRESETS };
})(typeof self !== 'undefined' ? self : globalThis);
