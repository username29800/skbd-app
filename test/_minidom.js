'use strict';
// A minimal DOM for tests that look at what a screen holds: elements keep their children, and append / replaceChildren
// turn a non-node into text as browsers do.
class El {
  constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.style = { cssText: '', setProperty() {}, removeProperty() {} }; this.className = ''; this._text = ''; this.value = ''; this.id = ''; this.parent = null;
    const self = this; this.classList = { add: c => { self.cls.add(c); }, remove: c => { self.cls.delete(c); }, toggle: (c, on) => { const v = on === undefined ? !self.cls.has(c) : !!on; v ? self.cls.add(c) : self.cls.delete(c); return v; }, contains: c => self.cls.has(c) }; }
  get cls() { if (!this._cls) this._cls = new Set(String(this.className).split(/\s+/).filter(Boolean)); return this._cls; }
  get nodeType() { return 1; }
  _norm(c) { return c && c.nodeType ? c : { nodeType: 3, text: String(c) }; }
  append(...c) { for (const x of c) { const n = this._norm(x); n.parent = this; this.children.push(n); } }
  prepend(...c) { this.children.unshift(...c.map(x => this._norm(x))); }
  replaceChildren(...c) { this.children = []; this.append(...c); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'type') this.type = String(v); if (k === 'placeholder') this.placeholder = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); }
  dispatch(k, e) { for (const f of this.listeners[k] || []) f(Object.assign({ preventDefault() {}, stopPropagation() {}, target: this }, e)); if (this['on' + k]) this['on' + k](Object.assign({ preventDefault() {}, target: this }, e)); }
  focus() {} click() { this.dispatch('click', {}); }
  set textContent(v) { this.children = [{ nodeType: 3, text: String(v) }]; }
  get textContent() { return this.children.map(c => c.nodeType === 3 ? c.text : c.textContent).join(''); }
  set innerHTML(v) { this.children = v ? [{ nodeType: 3, text: String(v) }] : []; }
  all() { const out = []; const walk = n => { for (const c of n.children || []) if (c.nodeType === 1) { out.push(c); walk(c); } }; walk(this); return out; }
  querySelector() { return null; } querySelectorAll() { return []; }
  getContext() { return new Proxy({}, { get: () => () => ({ data: [] }) }); }
}
function makeDocument(ids) {
  const byId = {};
  for (const id of ids) { const e = new El('div'); e.id = id; byId[id] = e; }
  return { byId, readyState: 'complete', createElement: t => new El(t), getElementById: id => byId[id] || null, addEventListener() {}, querySelector: () => null, documentElement: new El('html'), head: new El('head'), body: new El('body') };
}
module.exports = { El, makeDocument };
