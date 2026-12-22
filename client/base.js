/* sboard pad: base helpers — the SB namespace, text, DOM, dialogs (with the 6-button English touch keyboard), sboard
 * colour themes, the client data storage model and the network. */
(function (root) {
  'use strict';
  /* UI text: written in Korean; _t(text, ...args) fills {0} {1} ... */
  root._t = root._t || function (s) { const a = arguments; return String(s).replace(/\{(\d+)\}/g, (m, i) => a[+i + 1] == null ? m : a[+i + 1]); };
  const SB = root.SB = root.SB || {};
  const $ = (sel, el) => (el || document).querySelector(sel);
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v; else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'html') el.innerHTML = v; else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
    return el;
  };
  /* fill an element with children: arrays are flattened and null/false left out. The DOM's own replaceChildren() does
     neither, and would show an array as "[object HTMLButtonElement],…" and a null as "null". */
  const fill = (el, ...kids) => { el.replaceChildren(...kids.flat(Infinity).filter(c => c != null && c !== false)); return el; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let toastT;
  function toast(msg, ms) {
    const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms || 2600);
  }
  SB.util = { $, h, fill, esc, toast };

  /* ---------------- dialogs ---------------- */
  const dlg = () => $('#dialog');
  function closeDialog() { dlg().classList.add('hidden'); dlg().innerHTML = ''; }
  function openDialog(title, body, buttons) {
    return new Promise(resolve => {
      const d = dlg(); d.innerHTML = '';
      const done = v => { closeDialog(); resolve(v); };
      const box = h('div', { class: 'box' }, h('h3', null, title), body);
      box.append(h('div', { class: 'row', style: 'justify-content:flex-end' }, (buttons || [['닫기', null]]).map(([label, val, primary]) =>
        h('button', { class: primary ? 'primary' : '', onclick: () => done(typeof val === 'function' ? val() : val) }, label))));
      d.append(box); d.classList.remove('hidden');
      d.onpointerdown = e => { if (e.target === d) done(null); };
    });
  }
  /* 6-button English touch keyboard: a, g, m, s, y, 0 pick a range, the second tap picks the character; 0 goes to the
     digits / symbols menu (its own square menu). The field takes an ordinary keyboard too. */
  const K6 = { a: 'abcdef', g: 'ghijkl', m: 'mnopqr', s: 'stuvwx', y: 'yz .,?' };
  const K6NUM = ['012345', '6789+-', '*/=()^', '!@#$%&', '_:;"\'~', '<>[]{}'];
  function keyboard6(input) {
    const pad = h('div', { class: 'k6' });
    let shift = false;
    const ins = s => { const a = input.selectionStart ?? input.value.length, b = input.selectionEnd ?? a; input.value = input.value.slice(0, a) + s + input.value.slice(b); input.selectionStart = input.selectionEnd = a + s.length; input.dispatchEvent(new Event('input')); };
    const top = () => {
      pad.className = 'k6'; pad.innerHTML = '';
      for (const k of Object.keys(K6)) pad.append(h('button', { onclick: () => second(K6[k]) }, shift ? k.toUpperCase() : k));
      pad.append(h('button', { onclick: nums }, '0'));
      const ctl = h('div', { class: 'k6 wide', style: 'grid-column: span 6' },
        h('button', { class: shift ? 'on' : '', onclick: () => { shift = !shift; top(); } }, '⇧'),
        h('button', { onclick: () => ins(' ') }, '␣'),
        h('button', { onclick: () => { const a = input.selectionStart ?? input.value.length; if (a > 0) { input.value = input.value.slice(0, a - 1) + input.value.slice(a); input.selectionStart = input.selectionEnd = a - 1; } } }, '⌫'),
        h('button', { onclick: () => ins('\n') }, '⏎'));
      if (input.tagName !== 'TEXTAREA') ctl.lastChild.remove();
      pad.append(ctl);
    };
    const second = chars => {
      pad.innerHTML = '';
      for (const ch of chars) pad.append(h('button', { onclick: () => { ins(shift ? ch.toUpperCase() : ch); top(); } }, ch === ' ' ? '␣' : shift ? ch.toUpperCase() : ch));
    };
    const nums = () => { pad.innerHTML = ''; K6NUM.forEach(row => pad.append(h('button', { onclick: () => second(row) }, row[0] + '…'))); };
    top();
    return pad;
  }
  /** a line (or more) of text; the field has the 6-button keyboard under it */
  function askText(title, value, o) {
    o = o || {};
    const input = o.multiline ? h('textarea', { rows: 5 }) : h('input', { type: o.type || 'text', style: 'width:100%' });
    input.value = value == null ? '' : value;
    const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, o.hint ? h('div', { style: 'color:var(--muted);font-size:13px' }, o.hint) : null, input, o.keyboard === false ? null : keyboard6(input));
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !o.multiline) { e.preventDefault(); $('#dialog .primary').click(); } });
    setTimeout(() => input.focus(), 30);
    return openDialog(title, body, [['취소', null], ['확인', () => input.value, true]]);
  }
  /** pick one of items [{ label, value, desc }] */
  function choose(title, items, o) {
    return new Promise(resolve => {
      const list = h('div', { class: 'list' }, items.map(it => h('button', { onclick: () => { closeDialog(); resolve(it.value); } }, it.label, it.desc ? h('div', { style: 'font-size:12px;color:var(--muted)' }, it.desc) : null)));
      openDialog(title, h('div', null, (o && o.hint) ? h('div', { style: 'color:var(--muted);font-size:13px;margin-bottom:6px' }, o.hint) : null, list), [['닫기', null]]).then(v => resolve(v));
    });
  }
  const confirm = (title, text) => openDialog(title, h('div', null, text), [['취소', false], ['확인', true, true]]);
  SB.dialog = { openDialog, closeDialog, askText, choose, confirm, keyboard6, K6 };

  /* ---------------- sboard colour themes ----------------
     A theme preset is four choices: accent (main theme colour), alter (the accent alteration effect), secondary (the
     background colour and the supporting colour) and point (the emphasis colour). Light and dark palettes both come from
     them. Presets are grouped by mood; custom presets live on the server (/api/themes). */
  const MOODS = [{ id: 'warm', ko: '따뜻함' }, { id: 'cool', ko: '시원함' }, { id: 'creative', ko: '창작과 열정' }, { id: 'calm', ko: '차분한 집중' }, { id: 'clean', ko: '정갈함' }];
  const ALTERS = { flat: '그대로', lift: '밝게 띄움', deep: '깊게 눌림', glow: '선명하게', soft: '차분하게' };
  const PRESETS = [
    { name: 'Terracotta', mood: 'warm', accent: '#c2552d', alter: 'deep', secondary: '#c9b99a', point: '#1f7a6d' },
    { name: 'Amber Hearth', mood: 'warm', accent: '#d9822b', alter: 'lift', secondary: '#c8b58f', point: '#2d6cdf' },
    { name: 'Rosewood', mood: 'warm', accent: '#a8324a', alter: 'deep', secondary: '#c7aea6', point: '#2f8f5b' },
    { name: 'Glacier', mood: 'cool', accent: '#2d6cdf', alter: 'lift', secondary: '#a9bccc', point: '#e0700f' },
    { name: 'Lagoon', mood: 'cool', accent: '#11847c', alter: 'flat', secondary: '#9fc2be', point: '#d6336c' },
    { name: 'Nordic', mood: 'cool', accent: '#5e81ac', alter: 'soft', secondary: '#b2bccb', point: '#bf616a' },
    { name: 'Neon Studio', mood: 'creative', accent: '#d6336c', alter: 'glow', secondary: '#b9a7c9', point: '#13a89e' },
    { name: 'Saffron Ink', mood: 'creative', accent: '#e8a400', alter: 'glow', secondary: '#c4b48a', point: '#7048e8' },
    { name: 'Ultraviolet', mood: 'creative', accent: '#7048e8', alter: 'lift', secondary: '#b3abc9', point: '#f08c00' },
    { name: 'Sage Desk', mood: 'calm', accent: '#5c7f67', alter: 'soft', secondary: '#b8c1ad', point: '#a8572e' },
    { name: 'Slate Focus', mood: 'calm', accent: '#4a5d73', alter: 'flat', secondary: '#b4bac2', point: '#c08a12' },
    { name: 'Dusk Library', mood: 'calm', accent: '#6b5b95', alter: 'soft', secondary: '#bdb5c4', point: '#3c8d5a' },
    { name: 'Paper', mood: 'clean', accent: '#222222', alter: 'flat', secondary: '#c8c8c8', point: '#e03131' },
    { name: 'Ink & Rice', mood: 'clean', accent: '#1c3d5a', alter: 'flat', secondary: '#cfcac0', point: '#c2255c' },
    { name: 'Mono Mint', mood: 'clean', accent: '#2f9e77', alter: 'lift', secondary: '#c5cbc8', point: '#1c1c1c' },
  ];
  const hex = c => { let m = /^#?([0-9a-f]{6})$/i.exec(String(c).trim()); if (m) { const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; } m = /^#?([0-9a-f]{3})$/i.exec(String(c).trim()); if (m) return [0, 1, 2].map(i => parseInt(m[1][i] + m[1][i], 16)); return null; };
  const toHex = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const lum = rgb => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const gray = rgb => { const g = (rgb[0] + rgb[1] + rgb[2]) / 3; return [g, g, g]; };
  function derive(t, dark) {
    const A = hex(t.accent) || [194, 85, 45], S = hex(t.secondary) || [200, 190, 170], P = hex(t.point) || [31, 122, 109];
    const W = [255, 255, 255], K = [16, 16, 18];
    let hi = A, lo = A, acc = A;
    if (t.alter === 'lift') { hi = mix(A, W, 0.25); lo = mix(A, W, 0.08); }
    else if (t.alter === 'deep') { hi = A; lo = mix(A, K, 0.3); }
    else if (t.alter === 'glow') { acc = A.map(v => v > 127 ? Math.min(255, v * 1.08) : v * 0.92); hi = mix(acc, W, 0.18); lo = mix(acc, K, 0.12); }
    else if (t.alter === 'soft') { acc = mix(A, gray(A), 0.25); hi = mix(acc, W, 0.12); lo = mix(acc, K, 0.12); }
    let point = P;
    const pal = dark
      ? { bg: mix(S, K, 0.86), panel: mix(S, K, 0.8), panel2: mix(S, K, 0.68), line: mix(S, K, 0.52), muted: mix(S, W, 0.35), fg: [236, 236, 238], paper: mix(S, K, 0.9) }
      : { bg: mix(S, W, 0.72), panel: mix(S, W, 0.88), panel2: mix(S, W, 0.6), line: mix(S, W, 0.35), muted: mix(S, K, 0.55), fg: [29, 29, 31], paper: [255, 255, 255] };
    if (dark) { acc = mix(acc, W, 0.08); point = mix(P, W, 0.18); }
    for (let i = 0; i < 6 && contrast(pal.muted, pal.panel) < 3.2; i++) pal.muted = mix(pal.muted, pal.fg, 0.25);
    for (let i = 0; i < 6 && contrast(point, pal.panel) < 2.6; i++) point = mix(point, dark ? W : K, 0.2);
    const fgOn = contrast(acc, W) >= contrast(acc, K) ? W : K;
    const out = { '--accent': acc, '--accent-hi': hi, '--accent-lo': lo, '--accent-fg': fgOn, '--point': point };
    for (const k in pal) out['--' + k] = pal[k];
    for (const k in out) out[k] = toHex(out[k]);
    out['--danger'] = dark ? '#ff6b6b' : '#c0392b';
    return out;
  }
  const Theme = {
    MOODS, ALTERS, PRESETS, derive, hex, custom: [],
    all() { return PRESETS.concat(this.custom); },
    find(name) { return this.all().find(t => t.name === name) || PRESETS[0]; },
    apply(name, dark, el) {
      const vars = derive(this.find(name), dark), st = (el || document.documentElement).style;
      for (const k in vars) st.setProperty(k, vars[k]);
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
      return vars;
    },
  };
  SB.Theme = Theme;

  /* ---------------- storage ----------------
     IndexedDB key/value (localStorage when IDB is missing). The client data storage model, chosen per instance:
       cache  all client data in the browser
       file   client data in an .sbml file; the browser keeps where the file is (a file handle, where the browser has the
              File System Access API) and reads it back on start; 저장 downloads the client's .sbml */
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(res => {
      if (!root.indexedDB) return res(null);
      const r = indexedDB.open('sboard', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    });
    return dbp;
  }
  const KV = {
    async get(k) { const d = await db(); if (!d) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } } return new Promise(res => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result == null ? null : r.result); r.onerror = () => res(null); }); },
    async set(k, v) { const d = await db(); if (!d) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full */ } return; } return new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => res(); }); },
    async del(k) { const d = await db(); if (!d) { localStorage.removeItem(k); return; } return new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => res(); }); },
  };
  SB.KV = KV;

  /* ---------------- network ---------------- */
  const Net = {
    inst: 'root',
    async gzip(text) {
      if (!root.CompressionStream) return null;
      const s = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Uint8Array(await new Response(s).arrayBuffer());
    },
    async api(method, path, body, o) {
      o = o || {};
      const headers = { 'x-sb-instance': this.inst };
      let data;
      if (body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array) data = body;
      else if (body !== undefined) {
        const text = JSON.stringify(body); headers['content-type'] = 'application/json';
        if (o.gzip) { const z = await this.gzip(text); if (z) { data = z; headers['content-encoding'] = 'gzip'; } else data = text; } else data = text;
      }
      const r = await fetch('/api' + path, { method, headers, body: data, credentials: 'same-origin' });
      if (o.raw) { if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status }); return r; }
      let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
      if (!r.ok) throw Object.assign(new Error((j && j.error) || ('HTTP ' + r.status)), { status: r.status, code: j && j.code, retryAfter: j && j.retryAfter, until: j && j.until });
      return j;
    },
    get(p) { return this.api('GET', p); }, post(p, b, o) { return this.api('POST', p, b || {}, o); }, del(p) { return this.api('DELETE', p); },
  };
  SB.Net = Net;

  /* long polling of /api/events */
  SB.events = function (on) {
    let epoch = '', seq = -1, stop = false;
    (async function loop() {
      while (!stop) {
        try {
          const r = await Net.get(`/events?after=${seq}&epoch=${epoch}&wait=1`);
          if (r.reset || r.epoch !== epoch) { const first = !epoch; epoch = r.epoch; seq = r.seq; if (!first) on({ type: 'reset' }); continue; }
          seq = r.seq; for (const e of r.events) on(Object.assign({ type: e.type }, e.data));
        } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
      }
    })();
    return () => { stop = true; };
  };
})(typeof self !== 'undefined' ? self : this);
