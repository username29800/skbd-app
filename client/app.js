/* sboard pad: state, the working canvas (committed history + local changes), segment dynamics, commit / flip, rendering. */
(function (root) {
  'use strict';
  const SB = root.SB, H = root.SBHistory, R = SB.Render, { toast } = SB.util;
  const DEFAULTS = {
    variant: null, storage: 'cache', theme: 'Terracotta', dark: false, editorTheme: 'sboard',
    brush: { rOut: 3, rIn: 0, color: '#1b1b1b' }, eraser: { rOut: 14, rIn: 0 }, modify: { rErase: 10, rDraw: 3 }, lineR: 3,
    autoClearLines: true, dyn: { enabled: true, defaultOn: true, small: 48 }, selectAddShown: false, virtualMode: false, objMode: false,
    angle: 60, angleUnit: 'deg', text: { size: 32, color: '#1b1b1b' },
    advas: { kind: 'flat', r: 6, color: '#1b1b1b', colors: '#e03131,#f08c00,#2f9e44,#1971c2,#7048e8', slope: 1, shuffle: false, rFn: 'r', pick: 'median', scribeGrow: 1, scribeShrink: 1, scribeK: 42 },
    calc: { expr: 'sin(x)', xr: [-10, 10], integ: false, ab: [0, 3.14159], w: 480, h: 320, angle: 'rad' },
    autovp: { anchor: 'tl', kx: 2, ky: 2 }, vpStep: 40, zoomView: 'smooth', aaDist: 1, exportScale: 2, quiverLast: {}, segObjLimit: 0,
  };
  const S = SB.S = {
    settings: JSON.parse(JSON.stringify(DEFAULTS)), info: null, canvases: [], cid: null,
    doc: null, vdoc: null, vdocs: {}, vlocal: {}, rev: 0, actions: [], syncJSON: null, shown: null,
    tool: 'draw', sel: [], selWorld: 'main', selVisible: false, objSel: null, premerge: { main: {}, virtual: {} },
    lineSrc: [], lineDst: [], contPts: [], shapePts: [], shapeKind: 'circle', pick: null,
    vp: null, explorer: null, traces: [], geom: false, live: null, ended: false,
  };
  const App = SB.App = {};
  App.DEFAULTS = DEFAULTS;
  const isRoot = () => SB.Net.inst === 'root';
  const variant = () => S.settings.variant || (S.info && S.info.instance.variant) || 'integrated';
  App.variant = variant;
  App.caps = () => (S.info && S.info.instance.caps) || [];
  App.can = c => App.caps().includes(c);
  App.canvasInfo = () => S.canvases.find(c => c.id === S.cid) || null;
  /** advas canvases: their background colour; every other canvas is white */
  App.background = () => (S.doc ? S.doc.background() : '#ffffff');

  /* ---------------- local client data (the data storage model) ---------------- */
  const key = () => 'sb:' + SB.Net.inst;
  let saveT = null;
  App.collect = function () {
    const vsrc = {};
    for (const cid in S.vdocs) { const v = S.vdocs[cid]; for (const id of liveOf(v)) { const t = R.sources.textOf(id); if (t) vsrc[id] = t; } }
    if (S.vdoc && S.cid) S.vdocs[S.cid] = S.vdoc;
    // vlocal: the virtual segObj files this client downloaded (where it keeps them, its app link): kept by the data
    // storage model like the rest (browser cache, or the sbml file)
    return { settings: S.settings, cid: S.cid, vlocal: S.vlocal, vdocs: Object.fromEntries(Object.entries(S.vdocs).map(([k, v]) => [k, v.toJSON ? v.toJSON() : v])), vsrc, pending: { cid: S.cid, rev: S.rev, actions: S.actions }, saved: Date.now() };
  };
  function liveOf(v) { try { return v.liveSources ? Array.from(v.liveSources()) : []; } catch (e) { return []; } }
  App.save = function (now) {
    clearTimeout(saveT);
    const go = async () => {
      const data = App.collect();
      await SB.KV.set(key(), data);
      if (S.settings.storage === 'file' && SB.Exchange) SB.Exchange.writeClientFile(data).catch(() => {});
    };
    if (now) return go();
    saveT = setTimeout(go, 600);
  };
  App.load = async function () {
    const d = await SB.KV.get(key());
    App.apply(d);
  };
  App.apply = function (d) {
    if (!d) return;
    S.settings = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), d.settings || {});
    for (const id in d.vsrc || {}) R.sources.putText(id, d.vsrc[id]);
    S.vlocal = d.vlocal && typeof d.vlocal === 'object' ? d.vlocal : {};
    S.vdocs = {};
    for (const cid in d.vdocs || {}) S.vdocs[cid] = H.Canvas.fromJSON(d.vdocs[cid], R.sources);
    S.savedPending = d.pending || null;
    S.cid = d.cid || null;
  };

  /* ---------------- worlds: main (committed) and virtual (local annotations) ---------------- */
  App.world = w => w === 'virtual' ? S.vdoc : S.doc;
  App.worldOf = id => S.vdoc && S.vdoc.state().segs[id] ? 'virtual' : S.doc && S.doc.state().segs[id] ? 'main' : null;
  App.inkWorld = () => (S.selWorld === 'virtual' && S.sel.length) || S.settings.virtualMode ? 'virtual' : 'main';
  App.newId = H.newSegId;
  /** one history entry on a world; main entries become commit actions. NEW takes a source object as its last param. */
  App.op = function (world, seg, OP, params) {
    if (S.explorer) throw new Error(_t('히스토리 탐색기 안에서는 캔버스를 바꿀 수 없습니다'));
    const p = (params || []).map(v => (v && typeof v === 'object' && v.t) ? SB.SBCodecText(v) : String(v));
    const line = `${seg}+${OP}:${p.join(',')}`;
    const doc = App.world(world);
    const stored = doc.append(line);
    if (world === 'main') S.actions.push(line); else S.vdocs[S.cid] = S.vdoc;
    App.changed();
    return stored;
  };
  SB.SBCodecText = src => root.SBCodec.encodeSource(src);
  App.changed = function () { App.save(); App.render(); if (SB.UI) SB.UI.refresh(); };
  App.state = w => App.world(w || 'main').state();

  /* ---------------- segment dynamics: default segment, pre-merge buffers, select add ---------------- */
  function inkTarget(world) {
    const d = S.settings.dyn;
    if (!d.enabled) return null;
    const st = App.state(world);
    const sel = S.selWorld === world ? S.sel.filter(id => st.segs[id] && st.segs[id].k !== 'o') : [];
    if (sel.length) return sel[0];
    if (world === 'main' && d.defaultOn) return 'default';
    return null;
  }
  /** new ink as a new segment (then merged into its target at commit) */
  App.newInk = function (r, x, y, o) {
    if (!r || !r.w || !r.h || root.SBRaster.isEmpty(r)) return null;
    const world = (o && o.world) || App.inkWorld(), id = App.newId();
    App.op(world, id, 'NEW', [x, y, r.w, r.h, r]);
    const t = inkTarget(world);
    if (t) {
      (S.premerge[world][t] = S.premerge[world][t] || []).push(id);
      if (t !== 'default') { S.sel.push(id); S.selWorld = world; if (S.settings.selectAddShown) S.selVisible = true; }
    }
    return id;
  };
  /** merges the pre-merge buffers (all, or one target's) into their targets: one MRG per target */
  App.flushPremerge = function (world, only) {
    const buf = S.premerge[world], doc = App.world(world);
    if (!doc) return;
    const targets = Object.keys(buf).filter(t => !only || t === only);
    // a target that waits in another buffer goes first
    targets.sort((a, b) => (Object.values(buf).some(l => l.includes(a)) ? -1 : 0) - (Object.values(buf).some(l => l.includes(b)) ? -1 : 0));
    for (const t of targets) {
      const st = doc.state(), ids = (buf[t] || []).filter(id => st.segs[id] && id !== t && st.segs[id].k !== 'o');
      delete buf[t];
      if (!ids.length) continue;
      if (t === 'default' && !st.segs.default) {
        const g = st.segs[ids[0]];
        App.op(world, 'default', 'NEW', [g.x, g.y, 1, 1, root.SBRaster.blank(1, 1)]);
      } else if (!st.segs[t]) continue;
      App.op(world, t, 'MRG', ids);
      S.sel = S.sel.filter(id => !ids.includes(id));
    }
  };
  App.waiting = (world, id) => Object.values(S.premerge[world]).some(l => l.includes(id));
  /** before an operation on target: merge what waits for it (unless the operation names a waiting segment itself) */
  App.prepare = function (world, target, named) {
    if (named && named.some(id => App.waiting(world, id))) return;
    if (S.premerge[world][target]) App.flushPremerge(world, target);
  };
  App.unselect = function () {
    for (const id of S.sel) delete S.premerge[S.selWorld][id];
    S.sel = []; S.selVisible = false; App.render(); if (SB.UI) SB.UI.refresh();
  };
  App.select = function (id, add) {
    const w = App.worldOf(id); if (!w) return;
    if (S.sel.length && S.selWorld === 'virtual' && w === 'main') { toast(_t('가상 세그먼트가 선택된 동안에는 일반 세그먼트를 선택할 수 없습니다')); return; }
    if (!add || S.selWorld !== w) S.sel = [];
    S.selWorld = w;
    if (!S.sel.includes(id)) S.sel.push(id);
    S.selVisible = true; App.render(); if (SB.UI) SB.UI.refresh();
  };
  /** the topmost segment at (x, y): the virtual layer first while a virtual one is selected or virtual mode is on */
  App.hit = function (x, y) {
    // the same order as on the screen: segObj segments (virtual, then main) above every raster segment
    const tryW = (w, top) => {
      const st = w === 'virtual' ? (S.vdoc && S.vdoc.state()) : App.state(w); if (!st) return null;
      for (let i = st.order.length - 1; i >= 0; i--) { const id = st.order[i], g = st.segs[id]; if (R.isTop(g) === top && x >= g.x && y >= g.y && x < g.x + g.w && y < g.y + g.h) return id; }
      return null;
    };
    const noMain = S.sel.length && S.selWorld === 'virtual'; // a virtual selection keeps common segments out
    for (const top of [true, false]) {
      const v = tryW('virtual', top); if (v) return v;
      const m = noMain ? null : tryW('main', top); if (m) return m;
    }
    return null;
  };

  /** the topmost object segment (segObj, plc, virtual segObj or attachment) at (x, y), or null: the segObj
      interactive mode only looks at these */
  App.hitObj = function (x, y) {
    for (const w of ['virtual', 'main']) {
      const st = w === 'virtual' ? (S.vdoc && S.vdoc.state()) : App.state(w); if (!st) continue;
      const ids = H.displayOrder(st, (id, g) => R.isTop(g));
      for (let i = ids.length - 1; i >= 0; i--) { const g = st.segs[ids[i]]; if (g && g.k === 'o' && x >= g.x && y >= g.y && x < g.x + g.w && y < g.y + g.h) return ids[i]; }
    }
    return null;
  };
  /** the segObj picked in the interactive mode (its own selection, apart from the segment selection) */
  App.objSelect = function (id) { S.objSel = id || null; App.render(); if (SB.UI) SB.UI.refresh(); };
  App.objSelected = function () { const id = S.objSel, w = id && App.worldOf(id); if (id && !w) S.objSel = null; return w ? id : null; };

  /* ---------------- erase / modify ---------------- */
  const meets = (g, x, y, w, h) => g.x < x + w && g.x + g.w > x && g.y < y + h && g.y + g.h > y;
  /** new segment holding the eraser mask, subtracted from every raster segment it meets (a copy per extra target) */
  App.erase = function (mask, x, y) {
    const world = App.inkWorld(), st = App.state(world);
    let targets = st.order.filter(id => st.segs[id].k !== 'o' && meets(st.segs[id], x, y, mask.w, mask.h));
    if (S.selVisible && S.sel.length && S.selWorld === world) targets = targets.filter(id => S.sel.includes(id));
    if (!targets.length || root.SBRaster.isEmpty(mask)) return false;
    const e = App.newId();
    App.op(world, e, 'NEW', [x, y, mask.w, mask.h, mask]);
    targets.forEach((t, i) => {
      let cut = e;
      if (i < targets.length - 1) { cut = App.newId(); App.op(world, cut, 'DUP', [e, x, y]); }
      App.op(world, t, 'SUB', [cut]);
    });
    return true;
  };

  /* ---------------- undo / redo (the history cursor) ---------------- */
  App.undo = function (world) {
    world = world || (S.explorer ? S.explorer.world : 'main');
    const doc = App.world(world); if (!doc || !doc.cursor) return;
    const n = doc.undo(), e = doc.entry(n);
    if (world === 'main') pushCursor(doc.cursor);
    if (e && e.op === 'MRG') { // the merged segments come back selected (select add): auto-merge targets again
      S.sel = [e.seg].concat(e.params); S.selWorld = world; S.selVisible = false;
      S.premerge[world][e.seg] = e.params.slice();
    }
    App.changed();
  };
  App.redo = function (world) {
    world = world || 'main';
    const doc = App.world(world); if (!doc || doc.cursor >= doc.length) return;
    doc.redo(); if (world === 'main') pushCursor(doc.cursor);
    App.changed();
  };
  function pushCursor(n) {
    const last = S.actions[S.actions.length - 1];
    if (last && typeof last === 'object') last.cursor = n; else S.actions.push({ cursor: n });
  }

  /* ---------------- commit / flip ---------------- */
  App.dirtyCount = () => S.actions.filter(a => typeof a === 'string').length + (S.actions.some(a => typeof a !== 'string') ? 1 : 0);
  App.commit = async function (quiet) {
    if (!S.doc) return false;
    App.flushPremerge('main'); App.flushPremerge('virtual');
    finishContinuous();
    await App.save(true); // the pad's temp buffer first
    if (!S.actions.length) { if (!quiet) toast(_t('커밋할 변경 사항이 없습니다')); return true; }
    if (!App.can('sync/write')) { toast(_t('이 인스턴스는 커밋 권한(sync/write)이 없습니다')); return false; }
    const actions = S.actions.slice();
    for (let attempt = 0; attempt < 40; attempt++) {
      let a;
      try { a = await SB.Net.post(`/canvases/${S.cid}/approve`, { rev: S.rev }); }
      catch (e) { if (e.code === 'stale') { S.stale = true; toast(_t('출력단이 바뀌었습니다. 먼저 플립으로 받아오세요')); App.render(); return false; } toast(e.message); return false; }
      try {
        const r = await SB.Net.post(`/canvases/${S.cid}/commit`, { approval: a.approval, actions }, { gzip: true });
        S.rev = r.rev; S.actions = S.actions.slice(actions.length); S.stale = false;
        const mine = S.doc.history.slice(-r.lines.length).map(H.stripId), theirs = r.lines.map(H.stripId);
        if (mine.join('\n') !== theirs.join('\n')) await App.sync();
        S.syncJSON = S.doc.toJSON(); S.shown = S.doc.state();
        App.save(); App.render(); if (SB.UI) SB.UI.refresh();
        if (!quiet) toast(_t('커밋했습니다 (rev {0})', r.rev));
        return true;
      } catch (e) {
        if (e.code === 'queued') { await new Promise(r => setTimeout(r, 250)); continue; }
        if (e.code === 'stale') { S.stale = true; toast(_t('출력단이 바뀌었습니다. 먼저 플립으로 받아오세요')); return false; }
        if (e.code === 'canvas-full') { toast(_t('캔버스의 히스토리가 가득 찼습니다: 새 캔버스에서 계속하기를 사용하세요')); return false; }
        toast(_t('커밋 실패: {0}', e.message)); return false;
      }
    }
    toast(_t('다른 커밋이 오래 걸리고 있습니다. 잠시 뒤 다시 시도하세요'));
    return false;
  };
  /** fetches the canvas (flip): local uncommitted changes are put back on top */
  App.sync = async function () {
    if (!S.cid) return;
    if (!App.can('sync/read')) { toast(_t('이 인스턴스는 읽기 권한(sync/read)이 없습니다')); return; }
    const j = await SB.Net.get(`/canvases/${S.cid}`);
    const doc = H.Canvas.fromJSON(j, R.sources);
    let dropped = 0;
    const kept = [];
    for (const a of S.actions) {
      if (typeof a !== 'string') continue; // a cursor move from before does not fit the new timeline
      try { doc.append(a); kept.push(a); } catch (e) { dropped++; }
    }
    S.doc = doc; S.rev = j.rev; S.actions = kept; S.syncJSON = j; S.stale = false;
    S.shown = H.Canvas.fromJSON(j, R.sources).state();
    if (j.info) { const i = S.canvases.findIndex(c => c.id === j.id); if (i >= 0) S.canvases[i] = j.info; }
    if (dropped) toast(_t('받아온 변경과 맞지 않는 로컬 변경 {0}건을 버렸습니다', dropped));
    R.prefetch(doc.state());
    App.render(); if (SB.UI) SB.UI.refresh();
  };
  App.flip = async function () {
    try {
      await App.sync();
      if (isRoot()) await SB.Net.post('/flip', { canvas: S.cid, viewport: S.vp });
      S.geom = App.variant() === 'synced'; App.render(); // the segment geometry shows after a flip in the synced variant only
    } catch (e) { toast(_t('플립 실패: {0}', e.message)); }
  };
  /** long press on flip: commit (temp save), then end this pad */
  App.commitAndExit = async function () {
    const ok = await App.commit(true);
    if (!ok) return;
    await App.save(true);
    S.ended = true;
    if (SB.Greeter) SB.Greeter.ended();
  };
  /** 지우기: the uncommitted input, the local preview and the point buffers */
  App.clear = function () {
    S.traces = []; S.lineSrc = []; S.lineDst = []; S.contPts = []; S.shapePts = []; S.pick = null;
    if (S.actions.length && S.syncJSON) {
      S.doc = H.Canvas.fromJSON(S.syncJSON, R.sources); S.actions = []; S.premerge.main = {};
      S.sel = S.sel.filter(id => S.doc.state().segs[id] || (S.vdoc && S.vdoc.state().segs[id]));
    }
    App.changed();
  };
  function finishContinuous() { if (S.contPts.length > 1 && SB.Tools) SB.Tools.finishContinuous(); }

  /* ---------------- canvases ---------------- */
  App.openCanvas = async function (cid) {
    if (S.actions.length && S.cid !== cid) {
      const ok = await SB.dialog.confirm(_t('커밋하지 않은 변경'), _t('커밋하지 않은 변경 {0}건이 있습니다. 커밋하고 이동할까요? (취소: 그대로 머무름)', App.dirtyCount()));
      if (!ok || !await App.commit(true)) return;
    }
    if (S.vdoc && S.cid) S.vdocs[S.cid] = S.vdoc;
    S.cid = cid; S.sel = []; S.objSel = null; S.premerge = { main: {}, virtual: {} }; S.explorer = null; S.vp = null;
    S.vdoc = S.vdocs[cid] || new H.Canvas({ id: 'v-' + cid, name: 'virtual' }, R.sources);
    S.vdocs[cid] = S.vdoc;
    const pend = S.savedPending; S.savedPending = null;
    S.actions = pend && pend.cid === cid ? (pend.actions || []) : [];
    await App.sync();
    if (S.vdoc) { const st = S.doc.state(); if (S.vdoc.base.w !== st.w) { S.vdoc.base.w = st.w; S.vdoc.base.h = st.h; } }
    App.save();
  };
  App.refreshCanvases = async function () {
    const r = await SB.Net.get('/canvases');
    S.canvases = r.canvases;
    if (SB.UI) SB.UI.refresh();
    return r;
  };

  /* ---------------- view & rendering ---------------- */
  const cv = () => document.getElementById('cv'), ov = () => document.getElementById('ov');
  App.view = { scale: 1, ox: 0, oy: 0, rx: 0, ry: 0 };
  App.resize = function () {
    const stage = document.getElementById('stage'), dpr = root.devicePixelRatio || 1;
    for (const c of [cv(), ov()]) { c.width = Math.round(stage.clientWidth * dpr); c.height = Math.round(stage.clientHeight * dpr); c.style.width = stage.clientWidth + 'px'; c.style.height = stage.clientHeight + 'px'; }
    App.render();
  };
  function region() {
    const st = S.doc ? S.doc.state() : { w: 1280, h: 800 };
    return S.vp ? S.vp : { x: 0, y: 0, w: st.w, h: st.h };
  }
  App.region = region;
  function computeView() {
    const c = cv(), r = region(), pad = 12 * (root.devicePixelRatio || 1);
    const s = Math.min((c.width - pad * 2) / r.w, (c.height - pad * 2) / r.h);
    const v = App.view; v.scale = s; v.rx = r.x; v.ry = r.y;
    v.ox = (c.width - r.w * s) / 2; v.oy = (c.height - r.h * s) / 2;
    return v;
  }
  App.toCanvas = function (clientX, clientY) {
    const rect = cv().getBoundingClientRect(), dpr = root.devicePixelRatio || 1, v = App.view;
    return [((clientX - rect.left) * dpr - v.ox) / v.scale + v.rx, ((clientY - rect.top) * dpr - v.oy) / v.scale + v.ry];
  };
  App.setTransform = function (g) { const v = App.view; g.setTransform(v.scale, 0, 0, v.scale, v.ox - v.rx * v.scale, v.oy - v.ry * v.scale); };
  let rafPending = false;
  App.render = function () {
    if (rafPending) return; rafPending = true;
    requestAnimationFrame(() => { rafPending = false; draw(); });
  };
  R.onReady = () => App.render();
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function draw() {
    const c = cv(); if (!c || !S.doc) return;
    const g = c.getContext('2d'), v = computeView(), r = region(), st = S.doc.state();
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    App.setTransform(g);
    g.fillStyle = App.background(); g.fillRect(r.x, r.y, r.w, r.h);
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    const mode = variant();
    if (S.explorer) {
      const ex = S.explorer, doc = App.world(ex.world);
      if (ex.world === 'virtual') R.drawState(g, S.doc.state(), { alpha: 0.35, scale: v.scale, smooth: S.settings.zoomView });
      R.drawState(g, doc.stateAt(ex.n), { scale: v.scale, smooth: S.settings.zoomView });
    } else if (mode === 'integrated') {
      const layers = [st, S.vdoc && S.vdoc.state()], o = { scale: v.scale, smooth: S.settings.zoomView, aaDist: S.settings.aaDist };
      if (!(o.smooth === 'aa' && R.drawSmoothViewport(g, layers, v, r, o))) R.drawLayers(g, layers, o);
    } else if (mode === 'synced') {
      const o = { scale: v.scale, smooth: S.settings.zoomView, aaDist: S.settings.aaDist };
      if (!(o.smooth === 'aa' && R.drawSmoothViewport(g, [S.shown || st], v, r, o))) R.drawState(g, S.shown || st, o);
    } else if (mode === 'local-cached') {
      g.strokeStyle = '#333'; g.fillStyle = '#333'; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const t of S.traces) drawTrace(g, t);
    }
    g.restore();
    if (mode !== 'dedicated' || S.explorer) drawMarkers(g, v, st, mode);
    // the canvas edge
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.strokeStyle = css('--line') || '#ccc'; g.lineWidth = 1; g.strokeRect(v.ox - 0.5, v.oy - 0.5, r.w * v.scale + 1, r.h * v.scale + 1);
    if (SB.UI) SB.UI.status();
  }
  function drawTrace(g, t) {
    // minimal local preview: the pen's contact path as dots and lines of the same radius
    g.lineWidth = t.r * 2; g.beginPath();
    t.pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]));
    if (t.pts.length === 1) { g.arc(t.pts[0][0], t.pts[0][1], t.r, 0, Math.PI * 2); g.fill(); } else g.stroke();
  }
  App.drawTrace = drawTrace;
  function dot(g, p, color, rad, label) {
    g.beginPath(); g.arc(p[0], p[1], rad, 0, Math.PI * 2); g.fillStyle = color; g.fill();
    g.lineWidth = rad / 3; g.strokeStyle = '#fff'; g.stroke();
    if (label) { g.fillStyle = color; g.font = `${rad * 2.2}px system-ui`; g.fillText(label, p[0] + rad * 1.4, p[1] - rad * 1.2); }
  }
  /** the dashed boxes on the overlay -> [[geometry, 'sel' | 'obj' | 'geom', line width]]: the segObj picked in the
      interactive mode, the selection (only when it was made visible) and, in the synced variant only, every segment's
      geometry after a flip (until the next touch). Other variants never show the segment boundaries on a flip. */
  App.markBoxes = function (st, mode) {
    const boxes = [];
    const os = App.objSelected && App.objSelected(), og = os && App.state(App.worldOf(os)).segs[os];
    if (og) boxes.push([og, 'obj', 3]);
    if (S.selVisible) for (const id of S.sel) { const w = App.worldOf(id); const gg = w && App.state(w).segs[id]; if (gg) boxes.push([gg, 'sel', id === S.sel[0] ? 2.5 : 1.5]); }
    if (S.geom && mode === 'synced') { const sh = S.shown || st; for (const id of sh.order) boxes.push([sh.segs[id], 'geom', 1]); }
    return boxes;
  };
  function drawMarkers(g, v, st, mode) {
    const u = 1 / v.scale, point = css('--point') || '#1f7a6d', acc = css('--accent') || '#c2552d';
    App.setTransform(g);
    S.lineSrc.forEach(p => dot(g, p, point, 5 * u, 'S'));
    S.lineDst.forEach(p => dot(g, p, acc, 5 * u, 'D'));
    S.contPts.forEach((p, i) => dot(g, p, point, 4 * u, String(i + 1)));
    S.shapePts.forEach((p, i) => dot(g, p, acc, 5 * u, String(i + 1)));
    if (S.pick) S.pick.pts.forEach((p, i) => dot(g, p, point, 5 * u, String(i + 1)));
    const boxes = App.markBoxes(st, mode).map(([gg, kind, lw]) => [gg, kind === 'geom' ? point : acc, lw]);
    for (const [gg, color, lw] of boxes) { g.setLineDash([6 * u, 4 * u]); g.strokeStyle = color; g.lineWidth = lw * u; g.strokeRect(gg.x, gg.y, gg.w, gg.h); }
    g.setLineDash([]);
    if (S.vpDraft) { g.strokeStyle = point; g.lineWidth = 2 * u; g.strokeRect(S.vpDraft.x, S.vpDraft.y, S.vpDraft.w, S.vpDraft.h); }
  }
})(typeof self !== 'undefined' ? self : this);
