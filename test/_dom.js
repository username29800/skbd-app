'use strict';
// A tiny stand-in for the browser so the pad's logic (client/*.js) runs in node: every DOM call is accepted and does
// nothing; storage is in memory; fetch goes to the test server.
const vm = require('vm'), fs = require('fs'), path = require('path');
function stub() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (k === 'style') return { setProperty() {}, cssText: '' };
      if (['clientWidth', 'clientHeight', 'width', 'height', 'offsetTop', 'length'].includes(k)) return 0;
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 100, height: 100 });
      if (k === 'getPropertyValue') return () => '';
      if (k === 'textContent' || k === 'value' || k === 'id') return '';
      return proxy;
    },
    set() { return true; },
    apply() { return proxy; },
    construct() { return proxy; },
  });
  return proxy;
}
function setup(base) {
  const S = stub(), store = new Map();
  const g = global;
  g.self = g; g.window = g;
  g.document = S; g.getComputedStyle = () => ({ getPropertyValue: () => '' });
  g.requestAnimationFrame = () => 0; g.devicePixelRatio = 1;
  g.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  g.addEventListener = () => {}; g.location = { pathname: '/', origin: base, reload() {} };
  g.ImageData = class { constructor(d, w, h) { this.data = d; this.width = w; this.height = h; } };
  const realFetch = g.__realFetch || fetch; g.__realFetch = realFetch;
  const jar = {}; g.__jar = jar;
  g.fetch = async (url, o) => {
    o = Object.assign({}, o); o.headers = Object.assign({}, o.headers);
    const ck = Object.entries(jar).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join('; '); // like a browser: every cookie
    if (ck) o.headers.cookie = ck;
    const r = await realFetch(base + url, o);
    const sc = r.headers.get('set-cookie'); if (sc) { const [k, v] = sc.split(';')[0].split('='); jar[k] = /Max-Age=0/.test(sc) ? '' : v; }
    return r;
  };
  const root = path.join(__dirname, '..');
  for (const f of ['shared/codec.js', 'shared/raster.js', 'shared/history.js', 'shared/names.js', 'shared/shapes.js', 'shared/calc.js', 'client/base.js', 'client/render.js', 'client/app.js', 'client/tools.js', 'client/features.js', 'client/acosmosu.js'])
    vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
  return g.SB;
}
module.exports = { setup, stub };
